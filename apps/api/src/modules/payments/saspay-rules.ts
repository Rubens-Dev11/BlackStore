import { createHmac, timingSafeEqual } from 'crypto';
import { PaymentMethod } from '@prisma/client';

/**
 * Montant minimal d'une page de paiement SasPay en XAF. Constaté le 11/12/2026 (« Le montant minimum est de 200 XAF ») ;
 * la documentation ne le donne pas : à ajuster ici si SasPay le change.
 */
export const SASPAY_MIN_AMOUNT = 200;

/** Adresses officielles : c'est l'adresse appelée, pas le préfixe de la clé, qui décide argent réel ou essai. */
export const SASPAY_LIVE_URL = 'https://api.saspay.me/api/v1';
export const SASPAY_SANDBOX_URL = 'https://sandbox-api.saspay.me/api/v1';
/** Âge maximal d'une notification (secondes) : au-delà, elle pourrait être rejouée. */
export const WEBHOOK_TOLERANCE_SECONDS = 300;

export type SaspayMode = 'live' | 'sandbox' | 'local';

export type SaspayConfig =
  | { ok: true; baseUrl: string; apiKey: string; mode: SaspayMode }
  | { ok: false; reason: string; missing: boolean };

/**
 * Configuration SasPay à partir des variables d'environnement.
 * - `sk_live_…` va toujours vers l'adresse réelle, `sk_test_…` vers le bac à sable ;
 * - une autre adresse (faux SasPay des essais) n'est acceptée qu'en dehors de la production ;
 * - en production, une clé d'essai est refusée (commandes « payées » sans argent réel), sauf essai explicite.
 */
export function resolveSaspayConfig(input: {
  apiKey?: string | null;
  apiUrl?: string | null;
  production: boolean;
  allowSandbox: boolean;
}): SaspayConfig {
  const apiKey = (input.apiKey ?? '').trim();
  if (!apiKey) return { ok: false, missing: true, reason: 'SASPAY_API_KEY absente : paiement en ligne désactivé.' };
  const keyMode: 'live' | 'sandbox' | null = apiKey.startsWith('sk_live_') ? 'live' : apiKey.startsWith('sk_test_') ? 'sandbox' : null;
  if (!keyMode) return { ok: false, missing: false, reason: 'SASPAY_API_KEY ne commence ni par sk_live_ ni par sk_test_.' };

  const wanted = (input.apiUrl ?? '').trim().replace(/\/+$/, '');
  let baseUrl = keyMode === 'live' ? SASPAY_LIVE_URL : SASPAY_SANDBOX_URL;
  let mode: SaspayMode = keyMode;
  if (wanted) {
    if (wanted === SASPAY_LIVE_URL || wanted === SASPAY_SANDBOX_URL) {
      const urlMode = wanted === SASPAY_LIVE_URL ? 'live' : 'sandbox';
      if (urlMode !== keyMode) {
        return {
          ok: false,
          missing: false,
          reason: keyMode === 'sandbox'
            ? "Clé d'essai (sk_test_) avec l'adresse réelle de SasPay : refusé."
            : "Clé réelle (sk_live_) avec l'adresse d'essai de SasPay : refusé.",
        };
      }
    } else {
      if (input.production) return { ok: false, missing: false, reason: "SASPAY_API_URL inconnue : seules les adresses officielles de SasPay sont acceptées en production." };
      if (!/^https?:\/\/[^\s/]+/.test(wanted)) return { ok: false, missing: false, reason: 'SASPAY_API_URL mal formée.' };
      baseUrl = wanted;
      mode = 'local';
    }
  }
  if (input.production && keyMode === 'sandbox' && !input.allowSandbox) {
    return { ok: false, missing: false, reason: "Clé d'essai (sk_test_) refusée en production : les commandes seraient livrées sans argent réel (SASPAY_ALLOW_SANDBOX=true pour un essai ponctuel)." };
  }
  return { ok: true, baseUrl, apiKey, mode };
}

export type SignatureVerdict = 'ok' | 'missing' | 'stale' | 'invalid';

/**
 * Notification SasPay : X-Webhook-Signature = HMAC-SHA256(secret, "<horodatage>.<corps brut>") en hexadécimal,
 * X-Webhook-Timestamp en secondes. Le corps doit être celui reçu, octet pour octet (jamais re-sérialisé).
 */
export function checkWebhookSignature(
  rawBody: Buffer | string | undefined,
  signature: string | undefined,
  timestamp: string | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): SignatureVerdict {
  if (rawBody === undefined || !signature || !timestamp || !secret) return 'missing';
  if (!/^\d{1,12}$/.test(timestamp)) return 'invalid';
  if (Math.abs(nowSeconds - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) return 'stale';
  const body = typeof rawBody === 'string' ? Buffer.from(rawBody, 'utf8') : rawBody;
  const expected = createHmac('sha256', secret).update(Buffer.concat([Buffer.from(`${timestamp}.`, 'utf8'), body])).digest('hex');
  const given = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  return given.length === wanted.length && timingSafeEqual(given, wanted) ? 'ok' : 'invalid';
}

/** Montant SasPay : chaîne décimale (« 2500.00 »), jamais un nombre flottant. */
export function toSaspayAmount(fcfa: number): string {
  if (!Number.isSafeInteger(fcfa) || fcfa < 0) throw new Error(`Montant invalide : ${fcfa}`);
  return `${fcfa}.00`;
}

/** Une chaîne décimale de SasPay vaut-elle exactement ce montant en FCFA ? */
export function sameAmount(value: unknown, fcfa: number): boolean {
  if (typeof value !== 'string' && typeof value !== 'number') return false;
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return false;
  const [units, cents = ''] = text.split('.');
  return Number(units) === fcfa && Number(cents.padEnd(2, '0')) === 0;
}

/** Montant décimal de SasPay gardé tel quel pour la comptabilité (null s'il est absent ou mal formé). */
export function decimalOrNull(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return /^-?\d{1,12}(\.\d{1,2})?$/.test(text) ? text : null;
}

/** Code réseau SasPay (mtn_cm, orange_cm, card…) vers le moyen de paiement affiché dans l'admin. */
export function networkToMethod(code: string | null | undefined): PaymentMethod | null {
  if (!code) return null;
  if (code.startsWith('mtn_')) return 'mtn_mobile_money';
  if (code.startsWith('orange_')) return 'orange_money';
  if (code === 'card') return 'card';
  return null;
}

/** Réponse SasPay : enveloppe { success, data, code } ou objet nu (certaines routes publiques). */
export function unwrap<T>(body: unknown): T {
  if (body && typeof body === 'object' && 'success' in body && 'data' in body) return (body as { data: T }).data;
  return body as T;
}

/** Code et message d'erreur SasPay, quelle que soit la forme (métier, validation par champ, objet nu). */
export function errorDetails(body: unknown): { code: string; message: string } {
  if (!body || typeof body !== 'object') return { code: 'unknown', message: typeof body === 'string' ? body.slice(0, 200) : '' };
  const record = body as Record<string, unknown>;
  const error = record.error && typeof record.error === 'object' ? (record.error as Record<string, unknown>) : record;
  if (typeof error.message === 'string' || typeof error.code === 'string') {
    return { code: String(error.code ?? 'unknown').slice(0, 60), message: String(error.message ?? '').slice(0, 300) };
  }
  // Erreur de validation : { champ: ["message"] }
  const fields = Object.entries(error)
    .filter(([, v]) => Array.isArray(v))
    .map(([k, v]) => `${k} : ${(v as unknown[]).join(', ')}`);
  return { code: fields.length ? 'validation' : 'unknown', message: fields.join(' ; ').slice(0, 300) };
}
