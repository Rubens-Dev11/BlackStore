import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Jeton du lien « Ne plus recevoir ces annonces » : l'adresse (base64url) et une signature HMAC.
 * Il n'est rien enregistré : seule une adresse signée par le serveur peut être désinscrite.
 */
const sign = (key: Buffer, email: string) => createHmac('sha256', key).update(`desabonnement:${email}`).digest('base64url').slice(0, 32);

export function unsubscribeToken(key: Buffer, email: string): string {
  return `${Buffer.from(email, 'utf8').toString('base64url')}.${sign(key, email)}`;
}

/** Adresse du jeton, ou null s'il est mal formé ou falsifié. */
export function readUnsubscribeToken(key: Buffer, token: string | undefined): string | null {
  if (!token || token.length > 400 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32}$/.test(token)) return null;
  const [payload, signature] = token.split('.');
  const email = Buffer.from(payload, 'base64url').toString('utf8');
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return null;
  const expected = Buffer.from(sign(key, email));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given) ? email : null;
}

/** « rubens@exemple.com » → « ru•••@exemple.com ». */
export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 2)}•••@${domain}`;
}
