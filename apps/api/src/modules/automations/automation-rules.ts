import { AutomationTrigger } from '@prisma/client';

/** Plafond d'automatisations par boutique (et pour BlackStore), en pause comprises. */
export const MAX_AUTOMATIONS_PER_OWNER = 10;
export const SUBJECT_MAX = 120;
export const MESSAGE_MAX = 2000;
export const BUTTON_MAX = 40;

/**
 * Délai entre l'événement et l'e-mail. Après un achat : tout de suite (0) jusqu'à 30 jours. Commande non
 * finalisée : au moins 1 heure (l'acheteur est peut-être encore en train de payer), au plus 7 jours.
 */
export const DELAY_LIMITS: Record<AutomationTrigger, { min: number; max: number }> = {
  purchase: { min: 0, max: 30 * 24 },
  abandoned: { min: 1, max: 7 * 24 },
};

/** Une commande n'est plus traitée 7 jours après l'heure prévue (automatisation en pause entre-temps…). */
export const CATCH_UP_HOURS = 7 * 24;
/** La même automatisation n'écrit qu'une fois par 24 h à une adresse… */
export const SAME_AUTOMATION_GAP_HOURS = 24;
/** …et une boutique envoie au plus 3 e-mails automatiques par 24 h à une même adresse. */
export const MAX_PER_ADDRESS_PER_DAY = 3;

/** Provenance des visites venues de ces e-mails (statistiques « E-mails automatiques »). */
export const AUTOMATION_UTM_SOURCE = 'email-auto';

/** Mots remplacés dans l'objet et le message. */
export const PLACEHOLDERS = ['{client}', '{produit}', '{boutique}'] as const;

/**
 * Texte saisi par un vendeur, envoyé comme du texte (jamais comme du HTML) : on retire les caractères de
 * contrôle et les espaces en trop. L'objet tient sur une ligne ; le message garde ses retours à la ligne
 * (deux au plus d'affilée, pour séparer les paragraphes).
 */
export function cleanText(value: string, keepLineBreaks: boolean): string {
  const withoutControls = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ');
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

/** Prénom de l'acheteur (premier mot du nom saisi à la commande), ou rien. */
export function firstName(buyerName: string | null | undefined): string {
  return (buyerName ?? '').trim().split(/\s+/)[0]?.slice(0, 40) ?? '';
}

/** Remplace {client}, {produit} et {boutique} ; un prénom absent laisse « Bonjour , » propre. */
export function fillPlaceholders(text: string, values: { client: string; produit: string; boutique: string }): string {
  return text
    .replace(/\{client\}/gi, values.client)
    .replace(/\{produit\}/gi, values.produit)
    .replace(/\{boutique\}/gi, values.boutique)
    .replace(/ +([,.!?])/g, (_, mark: string) => (mark === ',' || mark === '.' ? mark : ` ${mark}`))
    .replace(/ {2,}/g, ' ');
}
