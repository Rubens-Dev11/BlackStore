/**
 * Widget d'achat : pages à intégrer sur un autre site (carte d'un produit, vitrine d'une boutique) et lien
 * d'achat direct. Seules les pages sous /integrer acceptent d'être affichées dans le cadre d'un autre site.
 */
export const EMBED_PREFIX = '/integrer';

export const isEmbedPath = (path: string | null | undefined) =>
  Boolean(path && (path === EMBED_PREFIX || path.startsWith(`${EMBED_PREFIX}/`)));

/** Provenance enregistrée pour les visites venues d'un widget (statistiques des vendeurs). */
export const WIDGET_SOURCE = 'widget';

export type EmbedTheme = 'sombre' | 'clair';

export const embedTheme = (value: string | string[] | undefined): EmbedTheme => (value === 'clair' ? 'clair' : 'sombre');

/** Lien d'achat direct : le produit est mis dans le panier et l'acheteur arrive sur la commande. */
export const buyPath = (slug: string, source?: string) =>
  `/acheter/${encodeURIComponent(slug)}${source ? `?utm_source=${encodeURIComponent(source)}` : ''}`;

export const productPath = (slug: string, source?: string) =>
  `/produits/${encodeURIComponent(slug)}${source ? `?utm_source=${encodeURIComponent(source)}` : ''}`;

export const storePath = (slug: string, source?: string) =>
  `/boutique/${encodeURIComponent(slug)}${source ? `?utm_source=${encodeURIComponent(source)}` : ''}`;
