/**
 * Règles de l'API des agents (n8n). Les agents préparent et préviennent ; ils ne voient ni e-mail, ni téléphone,
 * ni pièce d'identité, et n'ont aucun accès à l'argent (retraits, remboursements, réglages).
 */

const HOUR_MS = 3600_000;
export const DAY_MS = 24 * HOUR_MS;

/** Brouillons déposés par les agents et pas encore mis en vente : au-delà, un agent s'est sans doute emballé. */
export const MAX_AGENT_DRAFTS = 10;
/** Fichier d'un produit déposé par un agent. */
export const AGENT_FILE_MAX_BYTES = 100 * 1024 * 1024;

/** Étape où un vendeur validé s'est arrêté, avant son premier produit en vente. */
export const SELLER_STEPS = ['sans_boutique', 'sans_produit', 'produit_a_finir'] as const;
export type SellerStep = (typeof SELLER_STEPS)[number];

/** Minuit au Cameroun (UTC+1, sans changement d'heure). */
export function startOfDayInDouala(date: Date): Date {
  return new Date(Math.floor((date.getTime() + HOUR_MS) / DAY_MS) * DAY_MS - HOUR_MS);
}

/**
 * Étape d'un vendeur validé et date depuis laquelle il y est ; null s'il a déjà un produit soumis ou en vente.
 * Un produit retiré par l'administrateur (refusé) est à corriger, comme un brouillon.
 */
export function sellerStep(seller: {
  approvedAt: Date;
  store: { createdAt: Date; products: { reviewStatus: string; updatedAt: Date }[] } | null;
}): { step: SellerStep; since: Date } | null {
  if (!seller.store) return { step: 'sans_boutique', since: seller.approvedAt };
  // Une boutique créée avant la validation du compte : l'attente ne compte qu'à partir de la validation.
  const storeSince = seller.store.createdAt > seller.approvedAt ? seller.store.createdAt : seller.approvedAt;
  const { products } = seller.store;
  if (products.length === 0) return { step: 'sans_produit', since: storeSince };
  if (products.some((p) => p.reviewStatus === 'pending' || p.reviewStatus === 'approved')) return null;
  const last = products.reduce((latest, p) => (p.updatedAt > latest ? p.updatedAt : latest), products[0].updatedAt);
  return { step: 'produit_a_finir', since: last > storeSince ? last : storeSince };
}

const stripHtml = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Signes à vérifier avant de valider un produit de vendeur : une aide pour l'administrateur, jamais une décision. */
export function productWarnings(product: {
  name: string;
  shortDescription: string | null;
  description: string | null;
  price: number;
  hasCover: boolean;
  sameFileAs: string | null;
  sameNameAs: string | null;
}): string[] {
  const warnings: string[] = [];
  const description = stripHtml(product.description ?? '');
  const text = plain(`${product.name} ${product.shortDescription ?? ''} ${description}`);
  if (/\b(crack|cracke|cracked|pirate|piratage|mod apk|apk mod|debloque|nulled|keygen|licence gratuite|gratuit a vie)\b/.test(text)) {
    warnings.push('Mots qui font penser à une copie piratée.');
  }
  if (/\b(canva|netflix|spotify|capcut|adobe|photoshop|office|windows|chatgpt|antivirus|vpn)\b.{0,40}\b(pro|premium|plus|a vie|illimite)\b/.test(text)) {
    warnings.push('Vend peut-être l’accès à un logiciel d’un autre éditeur : demandez la preuve des droits.');
  }
  if (/(gagne[rz]?|revenus?|profits?).{0,60}(\d[\d .]{2,}\s?(f|fcfa|xaf|euros?|€|\$)|par (jour|semaine|mois)|garanti)|argent facile|devenir riche|100 ?% garanti/.test(text)) {
    warnings.push('Promet des gains d’argent : à faire reformuler.');
  }
  if (/(gueri[rt]|guerison|soigne[rz]?) .{0,40}(cancer|sida|vih|diabete|hypertension|hepatite)|espionner|lire (tous )?les messages/.test(text)) {
    warnings.push('Promesse de guérison ou espionnage : contraire aux règles.');
  }
  if (product.sameFileAs) warnings.push(`Même fichier que « ${product.sameFileAs} ».`);
  if (product.sameNameAs) warnings.push(`Même nom que « ${product.sameNameAs} », d’une autre boutique.`);
  if (description.length < 80) warnings.push('Description très courte.');
  if (!product.hasCover) warnings.push('Pas d’image de couverture.');
  if (product.price === 0) warnings.push('Produit gratuit.');
  return warnings;
}
