import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'crypto';
import { isIP } from 'net';

/** Événements envoyés aux webhooks. */
export const WEBHOOK_EVENTS = ['sale.completed', 'sale.refunded'] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number] | 'test';

/** Plafonds par boutique (et pour BlackStore). */
export const MAX_INTEGRATIONS_PER_OWNER = 10;
export const MAX_API_KEYS_PER_OWNER = 5;
/** Un branchement qui échoue 20 fois d'affilée est mis en pause (l'outil a sûrement été supprimé). */
export const MAX_CONSECUTIVE_FAILURES = 20;
/** Essais d'un envoi : 1 minute, 2, 4… soit environ 2 heures avant d'abandonner. */
export const DELIVERY_ATTEMPTS = 8;
export const DELIVERY_BACKOFF_MS = 60_000;
/** Journal des envois gardé 30 jours (il contient l'e-mail des acheteurs d'accord). */
export const DELIVERY_KEEP_DAYS = 30;

/** Préfixe des clés d'API : « bs_ » puis 40 caractères aléatoires. */
export const API_KEY_PREFIX = 'bs_';

/** store : API publique d'une boutique (ou de BlackStore) ; agents : API des agents, clé créée par l'admin. */
export const API_KEY_SCOPES = ['store', 'agents'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];

// ─────────────────────────────────────────────
// Secrets chiffrés (clés Brevo et Mailchimp, clé de signature des webhooks)
// ─────────────────────────────────────────────

const secretKey = (jwtSecret: string) => createHash('sha256').update(`integrations:${jwtSecret}`).digest();

/** AES-256-GCM : « iv.tag.chiffré » en base64url. */
export function encryptSecret(jwtSecret: string, plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKey(jwtSecret), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((b) => b.toString('base64url')).join('.');
}

/** Secret en clair, ou null s'il est illisible (secret du serveur changé entre-temps). */
export function decryptSecret(jwtSecret: string, stored: string): string | null {
  try {
    const [iv, tag, encrypted] = stored.split('.').map((part) => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', secretKey(jwtSecret), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** « xkeysib-…abcd » → « ••••abcd ». */
export const maskSecret = (secret: string | null) => (secret ? `••••${secret.slice(-4)}` : '••••');

// ─────────────────────────────────────────────
// Webhooks : signature et adresses autorisées
// ─────────────────────────────────────────────

export const newWebhookSecret = () => `whsec_${randomBytes(24).toString('base64url')}`;

/** En-tête « t=<secondes>,v1=<HMAC-SHA256 hex de "t.corps"> », comme Stripe. */
export function signPayload(secret: string, body: string, timestamp: number): string {
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return `t=${timestamp},v1=${signature}`;
}

/** Adresse IP interne (serveur lui-même, réseau privé, Docker, métadonnées du cloud…) : jamais appelée. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.replace(/^::ffff:/i, '');
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  if (isIP(ip) === 6) {
    const lower = ip.toLowerCase();
    return lower === '::' || lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff');
  }
  return true;
}

/**
 * Adresse d'un webhook : https (http accepté seulement pour les essais), sans identifiants, ni nom
 * local ni adresse IP interne. La résolution DNS est revérifiée à chaque envoi.
 */
export function checkWebhookUrl(raw: string, allowPrivate: boolean): { url: string } | { error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: 'Adresse invalide : copiez l’adresse complète donnée par Zapier, Make ou n8n (https://…).' };
  }
  if (url.protocol !== 'https:' && !(allowPrivate && url.protocol === 'http:')) {
    return { error: 'L’adresse doit commencer par https://.' };
  }
  if (url.username || url.password) {
    return { error: 'L’adresse ne doit pas contenir d’identifiant ni de mot de passe.' };
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!allowPrivate && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || (isIP(host) && isPrivateAddress(host)) || (!isIP(host) && !host.includes('.')))) {
    return { error: 'Cette adresse n’est pas joignable depuis Internet.' };
  }
  url.hash = '';
  return { url: url.toString() };
}

// ─────────────────────────────────────────────
// Clés d'API
// ─────────────────────────────────────────────

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';

export function newApiKey(): { key: string; prefix: string; hash: string } {
  const bytes = randomBytes(40);
  const body = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
  const key = `${API_KEY_PREFIX}${body}`;
  return { key, prefix: key.slice(0, 10), hash: hashApiKey(key) };
}

export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');

// ─────────────────────────────────────────────
// Brevo et Mailchimp
// ─────────────────────────────────────────────

/** Clé Mailchimp « …-us21 » : le suffixe donne le serveur de l'API. */
export function mailchimpDataCenter(apiKey: string): string | null {
  return /-([a-z]{2,3}\d{1,3})$/.exec(apiKey.trim())?.[1] ?? null;
}

/** Prénom et nom séparés (« Mireille Nkoa Mballa » → « Mireille », « Nkoa Mballa »). */
export function splitName(fullName: string): { first: string; last: string } {
  const [first = '', ...rest] = fullName.trim().split(/\s+/);
  return { first: first.slice(0, 50), last: rest.join(' ').slice(0, 80) };
}
