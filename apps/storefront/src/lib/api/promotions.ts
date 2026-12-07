import { getApiUrl, getServerApiUrl } from '@/lib/env';

export type PromotionColor = 'orange' | 'violet' | 'vert' | 'bleu' | 'rouge' | 'noir';

/** Bannière ou popup d'une boutique (ou de BlackStore), telle que l'API la renvoie. */
export interface PublicPromotion {
  id: string;
  kind: 'banner' | 'popup';
  title: string | null;
  message: string;
  buttonLabel: string | null;
  /** Chemin dans la boutique (fiche produit ou page de la boutique), ou null : pas de bouton. */
  href: string | null;
  color: PromotionColor;
  delaySeconds: number;
  imageUrl: string | null;
  promoCode: { code: string; label: string } | null;
}

export interface PagePromotions {
  banner: PublicPromotion | null;
  popup: PublicPromotion | null;
}

/** Page affichée : une fiche produit, une boutique, ou l'accueil (ni l'une ni l'autre). */
export interface PromotionPage {
  store?: string;
  product?: string;
}

const query = (page: PromotionPage) => {
  const params = new URLSearchParams();
  if (page.product) params.set('product', page.product);
  else if (page.store) params.set('store', page.store);
  const text = params.toString();
  return text ? `?${text}` : '';
};

/**
 * Côté serveur (fiche produit, boutique) : rien n'est affiché si l'API tarde ou échoue, la page ne doit
 * jamais attendre une bannière.
 */
export async function fetchPromotionsServer(page: PromotionPage): Promise<PagePromotions | null> {
  try {
    const res = await fetch(`${getServerApiUrl()}/promotions${query(page)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    return res.ok ? ((await res.json()) as PagePromotions) : null;
  } catch {
    return null;
  }
}

/** Côté navigateur (accueil). */
export async function fetchPromotions(page: PromotionPage): Promise<PagePromotions | null> {
  try {
    const res = await fetch(`${getApiUrl()}/promotions${query(page)}`);
    return res.ok ? ((await res.json()) as PagePromotions) : null;
  } catch {
    return null;
  }
}

/** Ouverture d'une popup ou clic sur le bouton : compteur indicatif, silencieux. */
export function recordPromotionEvent(id: string, type: 'affichage' | 'clic'): void {
  fetch(`${getApiUrl()}/promotions/${encodeURIComponent(id)}/evenement`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type }),
    keepalive: true,
  }).catch(() => undefined);
}

/** Code promo proposé par une bannière ou une popup : la page de commande le pré-remplit. */
export const SUGGESTED_PROMO_KEY = 'blackstore-code-promo';

export function rememberPromoCode(code: string): void {
  try {
    sessionStorage.setItem(SUGGESTED_PROMO_KEY, code);
  } catch {
    // navigation privée : le client saisira le code lui-même
  }
}

export function suggestedPromoCode(): string | null {
  try {
    return sessionStorage.getItem(SUGGESTED_PROMO_KEY);
  } catch {
    return null;
  }
}
