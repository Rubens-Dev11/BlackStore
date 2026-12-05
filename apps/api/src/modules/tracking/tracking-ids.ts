import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';

/**
 * Identifiants des outils de mesure publicitaire. Seul l'identifiant est enregistré, jamais un bout de code :
 * la boutique construit elle-même les balises, aucun script fourni par un vendeur n'est exécuté.
 */
export const TRACKING_IDS = {
  metaPixelId: {
    pattern: /^\d{10,20}$/,
    example: '1234567890123456',
    message: 'Identifiant du pixel Meta invalide : 10 à 20 chiffres, sans espace (ex. 1234567890123456)',
  },
  tiktokPixelId: {
    pattern: /^[A-Z0-9]{15,30}$/,
    example: 'C4ABCDEFGH1234567890',
    message: 'Identifiant du pixel TikTok invalide : 15 à 30 lettres et chiffres (ex. C4ABCDEFGH1234567890)',
  },
  googleAnalyticsId: {
    pattern: /^G-[A-Z0-9]{4,16}$/,
    example: 'G-AB12CD34EF',
    message: 'Identifiant Google Analytics invalide : il commence par G- (ex. G-AB12CD34EF)',
  },
  googleTagManagerId: {
    pattern: /^GTM-[A-Z0-9]{4,12}$/,
    example: 'GTM-AB12CD3',
    message: 'Identifiant Google Tag Manager invalide : il commence par GTM- (ex. GTM-AB12CD3)',
  },
} as const;

export type TrackingIdField = keyof typeof TRACKING_IDS;

/** Champ vide = aucun outil ; espaces retirés ; lettres en majuscules (ex. « g-ab12 » devient « G-AB12 »). */
const NormalizeTrackingId = () =>
  Transform(({ value }) => {
    if (typeof value !== 'string') return value;
    const compact = value.replace(/\s+/g, '').toUpperCase();
    return compact === '' ? null : compact;
  });

/** Champ facultatif d'identifiant : absent = inchangé, vide = effacé (selon le service). */
export const TrackingIdProperty = (field: TrackingIdField) => {
  const { pattern, example, message } = TRACKING_IDS[field];
  return applyDecorators(
    ApiPropertyOptional({ example, nullable: true }),
    IsOptional(),
    NormalizeTrackingId(),
    Matches(pattern, { message }),
  );
};
