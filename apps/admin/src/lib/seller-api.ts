import { getApiUrl } from './env';
import { MAINTENANCE_ERROR } from './errors';

export type SellerStatus = 'pending' | 'approved' | 'suspended';

export interface SellerProfile {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  status: SellerStatus;
  emailVerifiedAt: string | null;
  statusChangedAt: string | null;
  lastLogin: string | null;
  /** Code PIN : date de création (null s'il n'y en a pas) et fin d'un blocage après 5 erreurs. */
  pinSetAt: string | null;
  pinLockedUntil: string | null;
  createdAt: string;
  store: { name: string; slug: string } | null;
  /** Dernière vérification d'identité (vide si le vendeur n'a rien envoyé). */
  identityChecks: { status: IdentityCheckStatus; reviewedAt: string | null }[];
}

export type IdentityCheckStatus = 'pending' | 'approved' | 'rejected';
export type IdentityDocumentType = 'cni' | 'passport';

/** État de la vérification d'identité, vu par le vendeur. */
export interface SellerIdentity {
  status: IdentityCheckStatus | 'none';
  documentType: IdentityDocumentType | null;
  fullName: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export const IDENTITY_STATUS_LABELS: Record<IdentityCheckStatus | 'none', { label: string; tone: 'gray' | 'yellow' | 'green' | 'red' }> = {
  none: { label: 'Non envoyée', tone: 'gray' },
  pending: { label: 'À vérifier', tone: 'yellow' },
  approved: { label: 'Vérifiée', tone: 'green' },
  rejected: { label: 'Refusée', tone: 'red' },
};

/** Photos de la pièce et selfie : 8 Mo au plus chacune (même limite que l'API). */
export const IDENTITY_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

export interface SellerStore {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  tiktokUrl: string | null;
  whatsapp: string | null;
  metaPixelId: string | null;
  tiktokPixelId: string | null;
  googleAnalyticsId: string | null;
  logoUrl: string | null;
  /** Adresse publique de la boutique sur le site. */
  publicUrl: string;
}

/** Adresse de boutique proposée à partir de son nom : « Awa Digital » → « awa-digital ». */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');
}

export interface SellerTokens {
  accessToken: string;
  refreshToken: string;
}

/** Erreur d'une page publique vendeur : message affichable + code éventuel (ex. EMAIL_NOT_VERIFIED). */
export class SellerApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

const DEFAULT_MESSAGES: Record<number, string> = {
  429: 'Trop de tentatives. Réessayez dans une minute.',
  500: 'Erreur serveur. Réessayez.',
  502: MAINTENANCE_ERROR,
  503: MAINTENANCE_ERROR,
  504: MAINTENANCE_ERROR,
};

/**
 * Appel des routes publiques /seller/auth/* (inscription, connexion, liens reçus
 * par e-mail). Le cookie de session vendeur est accepté (credentials: include).
 */
export async function sellerAuthRequest<T>(path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${getApiUrl()}/seller/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
  } catch {
    throw new SellerApiError(0, 'Serveur injoignable. Vérifiez votre connexion internet.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Les erreurs de validation arrivent sous forme de liste de messages.
    const message = Array.isArray(data.message) ? data.message[0] : data.message;
    throw new SellerApiError(res.status, DEFAULT_MESSAGES[res.status] ?? message ?? 'Erreur. Réessayez.', data.code);
  }
  return data as T;
}

// ── Produits des vendeurs ───────────────────────────────────────────────

export type ProductReviewStatus = 'draft' | 'pending' | 'approved' | 'rejected';
export type FileScanStatus = 'pending' | 'clean' | 'infected' | 'failed';
export type ProductPlatform = 'android' | 'desktop' | 'multiplatform';

export interface SellerProduct {
  id: string;
  name: string;
  slug: string;
  shortDescription: string | null;
  description: string | null;
  price: number;
  originalPrice: number | null;
  categoryId: string | null;
  categoryName: string | null;
  platform: ProductPlatform;
  version: string | null;
  tags: string[];
  /** Vidéo de présentation YouTube, affichée en tête de la fiche (comme sur le Play Store). */
  demoVideoUrl: string | null;
  pdfWatermark: boolean;
  pdfPassword: boolean;
  /** Page de remerciement : message et bouton montrés à l'acheteur après le paiement. */
  thankYouMessage: string | null;
  thankYouButtonLabel: string | null;
  thankYouButtonUrl: string | null;
  coverUrl: string | null;
  screenshotUrls: string[];
  file: { name: string; sizeMb: number | null } | null;
  scanStatus: FileScanStatus | null;
  /** Nom de la menace quand l'antivirus a refusé le fichier. */
  scanThreat: string | null;
  reviewStatus: ProductReviewStatus;
  /** Motif d'un refus par l'administrateur. */
  reviewNote: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  isActive: boolean;
  /** Visible et achetable sur le site en ce moment. */
  isPublic: boolean;
  publicUrl: string;
  orderCount: number;
  createdAt: string;
  updatedAt: string;
}

export const PLATFORM_LABELS: Record<ProductPlatform, string> = {
  android: 'Android',
  desktop: 'Ordinateur (Windows, Mac)',
  multiplatform: 'Tous les appareils',
};

/** Fichier du produit : 450 Mo au plus (même limite que l'API). */
export const SELLER_FILE_MAX_BYTES = 450 * 1024 * 1024;
export const SELLER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const SELLER_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Étiquette d'état d'un produit, du point de vue du vendeur. */
export function sellerProductState(p: SellerProduct): { label: string; tone: 'gray' | 'yellow' | 'green' | 'red' | 'blue' } {
  if (p.scanStatus === 'infected') return { label: "Fichier refusé par l'antivirus", tone: 'red' };
  if (p.reviewStatus === 'draft') return { label: 'Brouillon', tone: 'gray' };
  if (p.reviewStatus === 'pending') return { label: 'En attente de validation', tone: 'yellow' };
  if (p.reviewStatus === 'rejected') return { label: 'Refusé', tone: 'red' };
  if (p.scanStatus === 'pending') return { label: 'Analyse du nouveau fichier', tone: 'blue' };
  if (!p.isActive) return { label: 'Masqué', tone: 'gray' };
  return p.isPublic ? { label: 'En ligne', tone: 'green' } : { label: 'Validé', tone: 'green' };
}

export const TONE_CLASSES: Record<'gray' | 'yellow' | 'green' | 'red' | 'blue', string> = {
  gray: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-200',
  yellow: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900 dark:text-yellow-200',
  green: 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-200',
  red: 'bg-red-100 text-red-700 dark:bg-red-900 dark:text-red-200',
  blue: 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-200',
};

// ── Portefeuille ────────────────────────────────────────────────────────

export type MobileMoneyOperator = 'orange' | 'mtn';
export type WithdrawalStatus = 'pending' | 'processing' | 'paid' | 'rejected' | 'cancelled';

export const OPERATOR_LABELS: Record<MobileMoneyOperator, string> = {
  orange: 'Orange Money',
  mtn: 'MTN Mobile Money',
};

export const WITHDRAWAL_STATUS_LABELS: Record<WithdrawalStatus, { label: string; tone: 'gray' | 'yellow' | 'green' | 'red' }> = {
  pending: { label: 'En attente d’envoi', tone: 'yellow' },
  processing: { label: 'Envoi en cours', tone: 'yellow' },
  paid: { label: 'Payé', tone: 'green' },
  rejected: { label: 'Refusé', tone: 'red' },
  cancelled: { label: 'Annulé', tone: 'gray' },
};

export interface Withdrawal {
  id: string;
  amount: number;
  operator: MobileMoneyOperator;
  phone: string;
  accountName: string;
  status: WithdrawalStatus;
  transferReference: string | null;
  adminNote: string | null;
  processedAt: string | null;
  createdAt: string;
  /** Envoi automatique par SasPay possible à partir de cette date (absent : l'équipe décide). */
  sendAfter: string | null;
  /** Pourquoi le retrait attend (délai de sécurité, plafond, échec d'un envoi…). */
  waitReason: string | null;
  paidVia: 'saspay' | 'manual' | null;
  /** Frais d'envoi SasPay déduits, et montant reçu par le vendeur. */
  fee: number | null;
  netAmount: number | null;
}

/** Palier de frais d'envoi SasPay (pourcentage + fixe, plancher et plafond). */
export interface PayoutFeeTier {
  min_amount?: string;
  max_amount?: string | null;
  percent?: string;
  fixed?: string;
  floor_amount?: string | null;
  cap_amount?: string | null;
}

export interface PayoutInfo {
  automatic: boolean;
  delayHours: number;
  fees: Record<MobileMoneyOperator, PayoutFeeTier[] | null>;
}

/** Délai de sécurité des retraits en toutes lettres (24 heures en production, quelques secondes en essai). */
export function formatDelay(hours: number): string {
  if (hours >= 1) {
    const rounded = Math.round(hours);
    return `${rounded} heure${rounded > 1 ? 's' : ''}`;
  }
  const minutes = Math.round(hours * 60);
  if (minutes >= 1) return `${minutes} minute${minutes > 1 ? 's' : ''}`;
  return 'quelques secondes';
}

/** Frais estimés d'un envoi SasPay (même calcul que l'API ; null : inconnus). */
export function estimatePayoutFee(amount: number, tiers: PayoutFeeTier[] | null | undefined): number | null {
  if (!tiers || tiers.length === 0 || !Number.isFinite(amount) || amount <= 0) return null;
  const tier = tiers.find((t) => amount >= Number(t.min_amount ?? 0) && (t.max_amount == null || amount <= Number(t.max_amount)));
  if (!tier) return null;
  let fee = (amount * Number(tier.percent ?? 0)) / 100 + Number(tier.fixed ?? 0);
  if (tier.floor_amount != null) fee = Math.max(fee, Number(tier.floor_amount));
  if (tier.cap_amount != null) fee = Math.min(fee, Number(tier.cap_amount));
  return Number.isFinite(fee) ? Math.ceil(fee) : null;
}

/** Envoi d'argent par SasPay (retrait ou remboursement), tel que l'admin le voit. */
export interface PayoutView {
  id: string;
  kind: 'withdrawal' | 'refund';
  amount: number;
  operator: MobileMoneyOperator;
  phone: string;
  trigger: 'auto' | 'admin';
  status: 'sending' | 'pending' | 'success' | 'failed';
  saspayId: string | null;
  reference: string | null;
  fee: number | null;
  netAmount: number | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}

export const PAYOUT_STATUS_LABELS: Record<PayoutView['status'], { label: string; tone: 'gray' | 'yellow' | 'green' | 'red' }> = {
  sending: { label: 'Demande sans réponse', tone: 'yellow' },
  pending: { label: 'Chez l’opérateur', tone: 'yellow' },
  success: { label: 'Envoyé', tone: 'green' },
  failed: { label: 'Échoué', tone: 'red' },
};

export interface MarketplaceSettings {
  commissionRate: number;
  holdDays: number;
  minWithdrawal: number;
  updatedAt?: string;
}

export interface WalletSummary {
  /** blocked : ventes en litige, comptées ni dans le retirable ni dans l'attente jusqu'à la décision. */
  balance: { available: number; pending: number; blocked: number; total: number; withdrawable: number };
  nextRelease: { date: string } | null;
  /** Litiges en cours sur les produits du vendeur. */
  openDisputes: number;
  stats: { salesCount: number; grossSales: number; commissions: number; netEarnings: number; withdrawn: number };
  settings: MarketplaceSettings;
  identity: { status: IdentityCheckStatus | 'none'; fullName: string | null };
  defaultPhone: string | null;
  /** Code PIN demandé pour retirer. */
  pin: { set: boolean; lockedUntil: string | null };
  pendingWithdrawal: Withdrawal | null;
  canWithdraw: boolean;
  /** Ce qui empêche un retrait (null si rien). */
  blocker: string | null;
}

export type WalletEntryType = 'sale' | 'refund' | 'withdrawal' | 'withdrawal_reversal';

export interface WalletEntry {
  id: string;
  type: WalletEntryType;
  amount: number;
  grossAmount: number | null;
  commission: number | null;
  commissionRate: number | null;
  availableAt: string;
  available: boolean;
  createdAt: string;
  productName: string | null;
  orderNumber: string | null;
  withdrawal: { operator: MobileMoneyOperator; phone: string; status: WithdrawalStatus; reference: string | null } | null;
  /** Vente en litige : montant bloqué jusqu'à la décision. */
  dispute: { reference: string } | null;
}

// ── Litiges (demandes de remboursement) ─────────────────────────────────

export type DisputeStatus = 'open' | 'review' | 'accepted' | 'refunded' | 'rejected';
export type DisputeReason = 'unusable' | 'not_as_described' | 'not_received' | 'double_payment' | 'removed';

export const DISPUTE_STATUS_LABELS: Record<DisputeStatus, { label: string; tone: 'gray' | 'yellow' | 'green' | 'red' | 'blue' }> = {
  open: { label: 'Réponse du vendeur attendue', tone: 'yellow' },
  review: { label: 'Décision de BlackStore attendue', tone: 'blue' },
  accepted: { label: 'Remboursement accordé', tone: 'red' },
  refunded: { label: 'Acheteur remboursé', tone: 'gray' },
  rejected: { label: 'Clos sans remboursement', tone: 'green' },
};

/** Litige vu par le vendeur (l'administrateur voit en plus l'acheteur et le compte de remboursement). */
export interface SellerDispute {
  id: string;
  reference: string;
  status: DisputeStatus;
  reason: DisputeReason;
  reasonLabel: string;
  description: string;
  createdAt: string;
  sellerDeadline: string | null;
  /** Délai du vendeur dépassé sans réponse. */
  late: boolean;
  sellerResponse: string | null;
  sellerAcceptsRefund: boolean | null;
  sellerRespondedAt: string | null;
  decisionNote: string | null;
  decidedAt: string | null;
  productName: string;
  orderNumber: string;
  /** Prénom et initiale de l'acheteur. */
  buyerName: string;
  paidAt: string;
  amount: number;
  /** Part du vendeur sur la vente (commission déduite), bloquée pendant le litige. */
  sellerAmount: number | null;
  canRespond: boolean;
}
