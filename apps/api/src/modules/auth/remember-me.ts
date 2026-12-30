/** « Rester connecté » : la session dure 30 jours, repris à chaque utilisation (admin et vendeurs). */
export const REMEMBER_TTL = '30d';
const REMEMBER_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Sans la case, le cookie n'a pas de durée : le navigateur l'efface à sa fermeture. */
export const refreshCookieLifetime = (remember: boolean) => (remember ? { maxAge: REMEMBER_MAX_AGE_MS } : {});
