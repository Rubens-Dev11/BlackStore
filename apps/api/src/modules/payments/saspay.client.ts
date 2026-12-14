import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { errorDetails, resolveSaspayConfig, SaspayConfig, SaspayMode, unwrap } from './saspay-rules';

/** Erreur renvoyée par SasPay (status 0 : pas de réponse, ou paiement non configuré). */
export class SaspayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message || code);
  }
}

export interface CheckoutSession {
  id: string;
  checkout_url: string;
  amount?: string;
  currency?: string;
  status?: string;
  expires_at?: string | null;
}

export interface SessionStatus {
  id?: string;
  status?: string;
  transaction_id?: string | null;
  transaction_status?: string | null;
  transaction_reference?: string | null;
}

export interface VerifiedTransaction {
  id: string;
  reference?: string;
  status?: string;
  requested_amount?: string;
  debited_amount?: string;
  net_amount?: string;
  currency?: string;
  network?: string | null;
}

/** Envoi vers un numéro Mobile Money (payout), tel que relu par /payouts/{id}/verify/. */
export interface VerifiedPayout {
  id: string;
  reference?: string;
  status?: string;
  flow_direction?: string;
  transaction_type?: string;
  requested_amount?: string;
  client_fee?: string;
  debited_amount?: string;
  net_amount?: string;
  fee_charge_mode?: string;
  currency?: string;
}

/** Palier de frais SasPay (pourcentage + fixe, avec plancher et plafond). */
export interface FeeTier {
  min_amount?: string;
  max_amount?: string | null;
  percent?: string;
  fixed?: string;
  floor_amount?: string | null;
  cap_amount?: string | null;
  fee_charge_mode?: string;
}

export interface NetworkRate {
  network_code: string;
  currency?: string;
  payin?: { available?: boolean; tiers?: FeeTier[] } | null;
  payout?: { available?: boolean; tiers?: FeeTier[] } | null;
}

export interface MerchantBalance {
  country?: string;
  currency?: string;
  available_amount?: string;
  pending_amount?: string;
  is_frozen?: boolean;
}

const TIMEOUT_MS = 20_000;
const NETWORKS_TTL_MS = 6 * 3600_000;
const RATES_TTL_MS = 3600_000;

/**
 * Appels à l'API SasPay, uniquement depuis le serveur. La clé ne sort jamais d'ici :
 * ni dans les journaux (on n'y écrit que le code HTTP et le code d'erreur SasPay), ni dans les réponses.
 */
@Injectable()
export class SaspayClient {
  private readonly logger = new Logger('SasPay');
  private readonly config: SaspayConfig;
  private networks: { at: number; codes: Map<string, string> } | null = null;
  private rates: { at: number; list: NetworkRate[] } | null = null;

  constructor(configService: ConfigService) {
    this.config = resolveSaspayConfig({
      apiKey: configService.get<string>('SASPAY_API_KEY'),
      apiUrl: configService.get<string>('SASPAY_API_URL'),
      production: configService.get<string>('NODE_ENV') === 'production',
      allowSandbox: configService.get<string>('SASPAY_ALLOW_SANDBOX') === 'true',
    });
    if (this.config.ok) this.logger.log(`Paiement en ligne SasPay actif (${this.describe(this.config.mode)})`);
    else if (this.config.missing) this.logger.warn(this.config.reason);
    else this.logger.error(`Paiement en ligne désactivé : ${this.config.reason}`);
  }

  get configured(): boolean {
    return this.config.ok;
  }

  get mode(): SaspayMode | null {
    return this.config.ok ? this.config.mode : null;
  }

  /** Désactivé seulement parce que la clé n'est pas encore installée. */
  get keyMissing(): boolean {
    return !this.config.ok && this.config.missing;
  }

  /** Raison lisible quand SasPay est désactivé (sans aucun secret). */
  get problem(): string | null {
    return this.config.ok ? null : this.config.reason;
  }

  private describe(mode: SaspayMode): string {
    return mode === 'live' ? 'argent réel' : mode === 'sandbox' ? "bac à sable d'essai" : 'faux SasPay local';
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown, retry = false, extraHeaders: Record<string, string> = {}): Promise<T> {
    if (!this.config.ok) throw new SaspayError(0, 'not_configured', this.config.reason);
    const { baseUrl, apiKey } = this.config;
    for (let attempt = 1; ; attempt++) {
      let response;
      try {
        response = await axios.request({
          method,
          url: `${baseUrl}${path}`,
          data: body,
          headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
          timeout: TIMEOUT_MS,
          maxRedirects: 0,
          // Toutes les réponses sont lues ici : aucune exception axios (qui contiendrait l'en-tête de la clé).
          validateStatus: () => true,
        });
      } catch (error) {
        const code = axios.isAxiosError(error) ? error.code ?? 'network' : 'network';
        if (retry && attempt === 1) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        throw new SaspayError(0, 'network', `SasPay injoignable (${code})`);
      }
      if (response.status >= 200 && response.status < 300) return unwrap<T>(response.data);
      if (retry && attempt === 1 && response.status >= 500) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      const details = errorDetails(response.data);
      throw new SaspayError(response.status, details.code, details.message);
    }
  }

  /** Page de paiement hébergée : le client y choisit Orange Money, MTN… (pas d'Idempotency-Key sur cette route). */
  createCheckoutSession(input: {
    amount: string;
    currency: string;
    country: string;
    description: string;
    customer_email: string;
    customer_name: string;
    return_url: string;
    metadata: Record<string, string>;
    expires_at: string;
  }): Promise<CheckoutSession> {
    return this.request<CheckoutSession>('POST', '/checkout-sessions/', input);
  }

  /** Statut revérifié par SasPay auprès de l'opérateur à chaque appel. */
  sessionStatus(sessionId: string): Promise<SessionStatus> {
    return this.request<SessionStatus>('GET', `/checkout-sessions/${encodeURIComponent(sessionId)}/status/`, undefined, true);
  }

  cancelSession(sessionId: string): Promise<unknown> {
    return this.request('POST', `/checkout-sessions/${encodeURIComponent(sessionId)}/cancel/`, {});
  }

  /** Seul SUCCESS ici autorise la livraison. */
  verifyPayment(paymentId: string): Promise<VerifiedTransaction> {
    return this.request<VerifiedTransaction>('GET', `/payments/${encodeURIComponent(paymentId)}/verify/`, undefined, true);
  }

  /**
   * Envoi vers un numéro Mobile Money depuis le solde SasPay de BlackStore. La clé d'idempotence est
   * celle de l'envoi enregistré chez nous : la renvoyer après une coupure redonne la première réponse
   * au lieu d'envoyer l'argent une seconde fois. Jamais de nouvel essai automatique ici.
   */
  initializePayout(
    input: {
      amount: string;
      currency: string;
      country: string;
      description: string;
      customer: { phone: string; email?: string; first_name?: string; last_name?: string };
      method: string;
      recipient: { msisdn: string };
      fee_charge_mode: 'ADD_ON' | 'DEDUCTED';
      metadata: Record<string, string>;
    },
    idempotencyKey: string,
  ): Promise<{ id?: string; message?: string }> {
    return this.request('POST', '/payouts/initialize/', input, false, { 'Idempotency-Key': idempotencyKey });
  }

  /** État réel d'un envoi : SasPay revérifie auprès de l'opérateur tant qu'il est en attente. */
  verifyPayout(payoutId: string): Promise<VerifiedPayout> {
    return this.request<VerifiedPayout>('GET', `/payouts/${encodeURIComponent(payoutId)}/verify/`, undefined, true);
  }

  /** Soldes du compte marchand (un par pays). */
  async balances(): Promise<MerchantBalance[]> {
    const page = await this.request<{ results?: MerchantBalance[] } | MerchantBalance[]>('GET', '/merchant-balances/?page_size=100', undefined, true);
    return Array.isArray(page) ? page : page.results ?? [];
  }

  /** Tarifs et disponibilité par réseau (gardés 1 heure). */
  async myRates(): Promise<NetworkRate[]> {
    if (this.rates && Date.now() - this.rates.at < RATES_TTL_MS) return this.rates.list;
    const list = await this.request<NetworkRate[] | { results?: NetworkRate[] }>('GET', '/pricing/my-rates/', undefined, true);
    const rates = Array.isArray(list) ? list : list.results ?? [];
    this.rates = { at: Date.now(), list: rates };
    return rates;
  }

  /** Vérifie que SasPay accepte la clé (lecture seule). */
  async checkCredentials(): Promise<void> {
    await this.request('GET', '/pricing/my-rates/', undefined, true);
  }

  /**
   * Code du réseau (mtn_cm, orange_cm…) à partir de l'identifiant renvoyé par /verify/.
   * La liste des réseaux est gardée 6 heures ; un code déjà lisible est rendu tel quel.
   */
  async networkCode(network: string | null | undefined): Promise<string | null> {
    if (!network) return null;
    if (!/^[0-9a-f-]{36}$/i.test(network)) return network.slice(0, 40);
    try {
      if (!this.networks || Date.now() - this.networks.at > NETWORKS_TTL_MS) {
        const page = await this.request<{ results?: { id: string; code: string }[] } | { id: string; code: string }[]>('GET', '/networks/?page_size=100', undefined, true);
        const list = Array.isArray(page) ? page : page.results ?? [];
        this.networks = { at: Date.now(), codes: new Map(list.map((n) => [n.id, n.code])) };
      }
      return this.networks.codes.get(network) ?? null;
    } catch {
      return null;
    }
  }
}
