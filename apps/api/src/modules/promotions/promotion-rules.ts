/** Couleurs proposées (fond du bandeau, bouton de la popup) : la boutique les traduit en classes. */
export const PROMOTION_COLORS = ['orange', 'violet', 'vert', 'bleu', 'rouge', 'noir'] as const;
export type PromotionColor = (typeof PROMOTION_COLORS)[number];

/** Plafond de bannières et popups par boutique (et pour BlackStore), anciennes comprises. */
export const MAX_PROMOTIONS_PER_OWNER = 20;
export const MAX_POPUP_DELAY_SECONDS = 60;
export const MESSAGE_MAX = 160;
export const TITLE_MAX = 60;
export const BUTTON_MAX = 30;

/**
 * Texte saisi par un vendeur, affiché tel quel (jamais comme du HTML) : on retire les caractères de
 * contrôle et les espaces en trop. Le bandeau tient sur une ligne ; la popup garde ses retours à la ligne
 * (deux au plus d'affilée).
 */
export function cleanText(value: string, keepLineBreaks: boolean): string {
  const withoutControls = value.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ');
  if (!keepLineBreaks) {
    return withoutControls.replace(/\s+/g, ' ').trim();
  }
  return withoutControls
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type PromotionState = 'active' | 'waiting' | 'scheduled' | 'ended' | 'paused' | 'removed';

/** État d'une bannière ou d'une popup à un instant donné (sans savoir si une plus récente passe devant). */
export function promotionState(
  p: { isActive: boolean; disabledByAdmin: boolean; startsAt: Date | null; endsAt: Date | null },
  now = Date.now(),
): Exclude<PromotionState, 'waiting'> {
  if (p.disabledByAdmin) return 'removed';
  if (!p.isActive) return 'paused';
  if (p.endsAt && p.endsAt.getTime() <= now) return 'ended';
  if (p.startsAt && p.startsAt.getTime() > now) return 'scheduled';
  return 'active';
}
