import { MobileMoneyOperator, SellerStatus } from '@prisma/client';
import { SaspayError, FeeTier } from '../payments/saspay.client';

/** File BullMQ des envois d'argent (retraits automatiques, remboursements, suivi). */
export const PAYOUTS_QUEUE = 'payouts';

/** Code SasPay du réseau du bénéficiaire. */
export const SASPAY_PAYOUT_METHOD: Record<MobileMoneyOperator, string> = { orange: 'orange_cm', mtn: 'mtn_cm' };

/** Demandes d'envoi refaites au plus (même clé d'idempotence) quand SasPay ne répond pas. */
export const MAX_SEND_ATTEMPTS = 6;

/** Échecs d'affilée d'envois automatiques qui mettent l'envoi automatique en pause. */
export const FAILURES_BEFORE_PAUSE = 3;

const DAY_MS = 24 * 3600_000;

/**
 * Délai de sécurité (24 heures) : premier envoi vers un nouveau numéro, ou envoi après un changement
 * de mot de passe ou de code PIN. Raccourci seulement pour les essais (PAYOUT_SECURITY_DELAY_MS).
 */
export function payoutSecurityDelayMs(): number {
  const value = Number(process.env.PAYOUT_SECURITY_DELAY_MS);
  return Number.isFinite(value) && value >= 0 ? value : DAY_MS;
}

/** Date jusqu'à laquelle les envois automatiques d'un vendeur attendent après un changement sensible. */
export function securityHoldUntil(now = new Date()): Date {
  return new Date(now.getTime() + payoutSecurityDelayMs());
}

/** « +237 6XX XX XX XX » → « 6XXXXXXXX » : le numéro local, comme dans l'exemple de SasPay. */
export function localMsisdn(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.startsWith('237') && digits.length === 12 ? digits.slice(3) : digits;
}

/** Même nom, sans tenir compte de l'ordre des mots, des accents ni de la casse (« DUPONT Jean » = « Jean Dupont »). */
export function sameName(a: string, b: string): boolean {
  const words = (s: string) =>
    s
      .normalize('NFD')
      .replace(/[^\p{L}\s]/gu, '')
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .sort()
      .join(' ');
  return words(a) !== '' && words(a) === words(b);
}

const fcfa = (amount: number) => `${amount.toLocaleString('fr-FR')} FCFA`;

export interface PlanInput {
  now: Date;
  /** Date de la demande : les délais de sécurité partent d'elle. */
  requestedAt: Date;
  /** Envoi automatique activé par l'admin, et SasPay installé. */
  automatic: boolean;
  sellerStatus: SellerStatus | null;
  heldUntil: Date | null;
  amount: number;
  /** Ce numéro a déjà reçu un retrait payé de ce vendeur. */
  trustedNumber: boolean;
  /** Le titulaire indiqué correspond au nom de la pièce d'identité vérifiée. */
  nameMatches: boolean;
  /** Envois automatiques des 24 dernières heures (en cours ou réussis) : de ce vendeur, et de toute la marketplace. */
  sellerSent24h: number;
  totalSent24h: number;
  sellerDaily: number;
  dailyTotal: number;
  delayMs: number;
}

/**
 * Quand un retrait peut partir tout seul. sendAfter absent : l'équipe BlackStore décide (envoi par
 * SasPay en un clic, ou paiement à la main) ; waitReason explique pourquoi il attend.
 */
export function planWithdrawal(input: PlanInput): { sendAfter: Date | null; waitReason: string | null } {
  if (!input.automatic) return { sendAfter: null, waitReason: null };
  if (input.sellerStatus !== 'approved') {
    return { sendAfter: null, waitReason: "Votre compte vendeur n'est pas actif : l'équipe BlackStore traite ce retrait." };
  }
  if (!input.nameMatches) {
    return {
      sendAfter: null,
      waitReason: "Le titulaire indiqué ne correspond pas au nom de votre pièce d'identité : l'équipe BlackStore vérifie avant l'envoi.",
    };
  }
  if (input.sellerSent24h + input.amount > input.sellerDaily) {
    return {
      sendAfter: null,
      waitReason: `Au-delà de ${fcfa(input.sellerDaily)} envoyés en 24 heures, l'envoi est validé par l'équipe BlackStore.`,
    };
  }
  if (input.totalSent24h + input.amount > input.dailyTotal) {
    return { sendAfter: null, waitReason: "Plafond d'envois de la journée atteint : l'équipe BlackStore valide l'envoi." };
  }
  let sendAfter = input.requestedAt;
  let reason: string | null = null;
  if (!input.trustedNumber) {
    sendAfter = new Date(input.requestedAt.getTime() + input.delayMs);
    reason = 'Premier retrait vers ce numéro : par sécurité, il part 24 heures après la demande.';
  }
  if (input.heldUntil && input.heldUntil > sendAfter) {
    sendAfter = input.heldUntil;
    reason = 'Mot de passe ou code PIN changé récemment : par sécurité, les retraits attendent 24 heures.';
  }
  return { sendAfter, waitReason: sendAfter > input.now ? reason : null };
}

/**
 * Que faire après un refus de SasPay à la demande d'envoi :
 * - retry : issue inconnue (coupure, erreur du serveur, trop d'appels) → redemander plus tard avec la même clé ;
 * - reject : cet envoi est refusé (numéro, réseau) → rien n'est parti, l'équipe BlackStore reprend la main ;
 * - pause : réglage à corriger chez SasPay (clé, IP, solde) → rien n'est parti et l'envoi automatique s'arrête.
 */
export function classifyInitError(error: unknown): { kind: 'retry' | 'reject' | 'pause'; message: string } {
  if (!(error instanceof SaspayError)) return { kind: 'retry', message: 'réponse inattendue de SasPay' };
  const code = (error.code || '').toLowerCase();
  const text = `${code} ${error.message}`.toLowerCase();
  if (error.status === 0) {
    return code === 'not_configured' ? { kind: 'pause', message: "SasPay n'est pas configuré sur le serveur" } : { kind: 'retry', message: 'SasPay injoignable' };
  }
  if (error.status >= 500 || error.status === 429 || error.status === 409) return { kind: 'retry', message: `SasPay indisponible (${error.status})` };
  if (error.status === 401) return { kind: 'pause', message: 'SasPay refuse la clé installée sur le serveur' };
  if (error.status === 403) {
    if (code === 'ip_not_whitelisted') return { kind: 'pause', message: "l'adresse IP du serveur n'est pas autorisée chez SasPay pour les envois" };
    if (code === 'payout_not_enabled') return { kind: 'pause', message: "les envois d'argent (payouts) ne sont pas activés sur le compte SasPay" };
    return { kind: 'pause', message: "la clé SasPay n'a pas le droit d'envoyer de l'argent (droit PAYOUT ou BOTH)" };
  }
  if (/insufficient|insuffisant/.test(text)) return { kind: 'pause', message: 'solde SasPay insuffisant' };
  if (code === 'wallet_frozen') return { kind: 'pause', message: 'solde SasPay gelé' };
  if (code === 'currency_country_mismatch' || code === 'invalid_country') return { kind: 'pause', message: `réglage refusé par SasPay (${code})` };
  if (error.status === 404) return { kind: 'pause', message: "SasPay ne propose pas l'envoi d'argent sur ce compte" };
  if (code === 'invalid_customer') return { kind: 'reject', message: 'numéro Mobile Money refusé par SasPay' };
  if (code === 'invalid_method' || code === 'no_route_available') return { kind: 'reject', message: "pas d'envoi possible vers ce réseau pour le moment" };
  const detail = error.message && error.message !== code ? error.message.slice(0, 160) : code || `erreur ${error.status}`;
  return { kind: 'reject', message: `envoi refusé par SasPay : ${detail}` };
}

/** Frais estimés d'un envoi selon les paliers de SasPay (null : pas de palier pour ce montant). */
export function estimateFee(amount: number, tiers: FeeTier[] | undefined | null): number | null {
  if (!tiers || tiers.length === 0) return null;
  const tier = tiers.find((t) => amount >= Number(t.min_amount ?? 0) && (t.max_amount == null || amount <= Number(t.max_amount)));
  if (!tier) return null;
  let fee = (amount * Number(tier.percent ?? 0)) / 100 + Number(tier.fixed ?? 0);
  if (tier.floor_amount != null) fee = Math.max(fee, Number(tier.floor_amount));
  if (tier.cap_amount != null) fee = Math.min(fee, Number(tier.cap_amount));
  return Number.isFinite(fee) ? Math.ceil(fee) : null;
}

/** Montant SasPay (« 9850.00 ») en FCFA entiers, ou null. */
export function fcfaOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : null;
}
