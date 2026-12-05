/**
 * Accord du visiteur pour les outils de mesure publicitaire (Meta, TikTok, Google). Gardé dans le
 * navigateur 6 mois au plus, puis redemandé ; rien n'est chargé tant qu'il n'a pas accepté.
 */
export type ConsentChoice = 'accepted' | 'refused';

const KEY = 'blackstore_consent';
const VERSION = 1;
export const CONSENT_MAX_AGE_MS = 182 * 24 * 3600 * 1000;

export function readConsent(now = Date.now()): ConsentChoice | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { v?: number; choice?: string; at?: string };
    const at = saved.at ? Date.parse(saved.at) : NaN;
    if (saved.v !== VERSION || !Number.isFinite(at) || now - at > CONSENT_MAX_AGE_MS || at > now + 60_000) return null;
    return saved.choice === 'accepted' || saved.choice === 'refused' ? saved.choice : null;
  } catch {
    return null;
  }
}

export function writeConsent(choice: ConsentChoice): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ v: VERSION, choice, at: new Date().toISOString() }));
  } catch {
    // Stockage refusé (navigation privée stricte) : le choix vaut pour la page en cours seulement.
  }
}

// Cookies déposés par Meta (_fbp, _fbc), TikTok (_ttp, _tt_enable_cookie, ttcsid…) et Google (_ga, _gid, _gcl…).
const TRACKER_COOKIE = /^(_fbp|_fbc|_ttp|_tt_enable_cookie|ttcsid.*|_ga|_ga_.+|_gid|_gat.*|_gcl_.+)$/;

/** Retrait de l'accord : efface les cookies des outils, sur ce domaine et ses domaines parents. */
export function clearTrackerCookies(): void {
  const names = document.cookie
    .split(';')
    .map((part) => part.split('=')[0].trim())
    .filter((name) => TRACKER_COOKIE.test(name));
  const labels = window.location.hostname.split('.');
  const domains = [''];
  for (let i = 0; i < labels.length - 1; i++) domains.push(`; domain=.${labels.slice(i).join('.')}`);
  for (const name of names) {
    for (const domain of domains) {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}`;
    }
  }
}
