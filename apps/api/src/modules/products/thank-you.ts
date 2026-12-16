import { applyDecorators, BadRequestException } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { EmptyToNull } from '../sellers/dto/seller-fields';

/**
 * Page de remerciement d'un produit : un message (texte brut) et un bouton facultatif (« Rejoindre le
 * groupe WhatsApp », « Réserver mon appel »…) que l'acheteur voit après l'achat, dans « Mes achats » et
 * dans l'e-mail de ses liens. Montrés seulement une fois la commande payée : le lien peut mener à un
 * contenu réservé aux acheteurs.
 */
export const THANK_YOU_MESSAGE_MAX = 2000;
export const THANK_YOU_LABEL_MAX = 40;
export const THANK_YOU_URL_MAX = 500;

export const ThankYouMessage = () =>
  applyDecorators(
    ApiPropertyOptional({ description: `Message de remerciement en texte brut (${THANK_YOU_MESSAGE_MAX} caractères au plus) ; chaîne vide pour le retirer` }),
    IsOptional(),
    EmptyToNull(),
    IsString(),
    MaxLength(THANK_YOU_MESSAGE_MAX, { message: 'Le message de remerciement doit faire au plus 2 000 caractères' }),
  );

export const ThankYouButtonLabel = () =>
  applyDecorators(
    ApiPropertyOptional({ example: 'Rejoindre le groupe WhatsApp' }),
    IsOptional(),
    EmptyToNull(),
    IsString(),
    MaxLength(THANK_YOU_LABEL_MAX, { message: 'Le texte du bouton doit faire au plus 40 caractères' }),
  );

export const ThankYouButtonUrl = () =>
  applyDecorators(
    ApiPropertyOptional({ example: 'https://chat.whatsapp.com/…' }),
    IsOptional(),
    EmptyToNull(),
    IsString(),
    MaxLength(THANK_YOU_URL_MAX, { message: 'Le lien du bouton doit faire au plus 500 caractères' }),
    IsUrl(
      { protocols: ['https'], require_protocol: true, disallow_auth: true },
      { message: 'Le lien du bouton doit être une adresse complète en https://' },
    ),
  );

export interface ThankYouFields {
  thankYouMessage: string | null;
  thankYouButtonLabel: string | null;
  thankYouButtonUrl: string | null;
}

/** Le bouton a besoin de son texte et de son lien : l'un sans l'autre est refusé. */
export function assertThankYouButton(label: string | null | undefined, url: string | null | undefined): void {
  if (!label !== !url) {
    throw new BadRequestException('Pour le bouton de la page de remerciement, indiquez son texte et son lien (ou laissez les deux vides).');
  }
}

export interface ThankYouView {
  /** Boutique qui parle à l'acheteur (BlackStore pour ses propres produits). */
  from: string;
  message: string | null;
  button: { label: string; url: string } | null;
}

/** Ce que voit l'acheteur, ou null si le produit n'a pas de page de remerciement. */
export function thankYouOf(product: ThankYouFields & { store?: { name: string } | null }): ThankYouView | null {
  const button =
    product.thankYouButtonLabel && product.thankYouButtonUrl ? { label: product.thankYouButtonLabel, url: product.thankYouButtonUrl } : null;
  if (!product.thankYouMessage && !button) return null;
  return { from: product.store?.name ?? 'BlackStore', message: product.thankYouMessage, button };
}

/** Montrée pour un achat payé, pas pour un achat remboursé (litige accordé ou remboursement envoyé). */
export function thankYouVisible(orderStatus: string, disputeStatus?: string | null): boolean {
  return orderStatus === 'paid' && disputeStatus !== 'accepted' && disputeStatus !== 'refunded';
}
