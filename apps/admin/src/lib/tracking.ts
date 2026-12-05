import { z } from 'zod';

/** Pixels publicitaires : mêmes règles que l'API (identifiant seul, jamais de code collé). */
export const TRACKING_FIELDS = {
  metaPixelId: {
    label: 'Pixel Meta (Facebook, Instagram)',
    placeholder: 'Ex. 1234567890123456',
    hint: 'Gestionnaire d’événements Meta → votre pixel (« jeu de données ») → son identifiant : 15 ou 16 chiffres.',
    pattern: /^\d{10,20}$/,
    message: 'Pixel Meta : 10 à 20 chiffres, sans espace',
  },
  tiktokPixelId: {
    label: 'Pixel TikTok',
    placeholder: 'Ex. C4ABCDEFGH1234567890',
    hint: 'TikTok Ads Manager → Outils → Événements → votre pixel : l’identifiant affiché sous son nom.',
    pattern: /^[A-Z0-9]{15,30}$/,
    message: 'Pixel TikTok : 15 à 30 lettres et chiffres',
  },
  googleAnalyticsId: {
    label: 'Google Analytics 4',
    placeholder: 'Ex. G-AB12CD34EF',
    hint: 'Google Analytics → Administration → Flux de données → « ID de mesure ».',
    pattern: /^G-[A-Z0-9]{4,16}$/,
    message: 'Google Analytics : l’identifiant commence par G-',
  },
  googleTagManagerId: {
    label: 'Google Tag Manager',
    placeholder: 'Ex. GTM-AB12CD3',
    hint: 'Pour d’autres balises (Google Ads…). Le conteneur ne se charge qu’après l’accord du visiteur.',
    pattern: /^GTM-[A-Z0-9]{4,12}$/,
    message: 'Google Tag Manager : l’identifiant commence par GTM-',
  },
} as const;

export type TrackingField = keyof typeof TRACKING_FIELDS;

/** Espaces retirés et majuscules, comme le fait l'API (« g-ab12 » devient « G-AB12 »). */
export const normalizeTrackingId = (value: string) => value.replace(/\s+/g, '').toUpperCase();

/** Règle zod d'un champ facultatif d'identifiant (vide = aucun pixel). */
export const optionalTrackingId = (field: TrackingField) =>
  z.string().refine((value) => {
    const id = normalizeTrackingId(value);
    return id === '' || TRACKING_FIELDS[field].pattern.test(id);
  }, TRACKING_FIELDS[field].message);

export interface PlatformTracking {
  metaPixelId: string | null;
  tiktokPixelId: string | null;
  googleAnalyticsId: string | null;
  googleTagManagerId: string | null;
}
