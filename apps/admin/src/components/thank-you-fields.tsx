import { ExternalLink, MessageCircleHeart } from 'lucide-react';
import { INPUT_CLASS } from '@/components/form-field';

export const THANK_YOU_MESSAGE_MAX = 2000;
export const THANK_YOU_LABEL_MAX = 40;
export const THANK_YOU_URL_MAX = 500;

export interface ThankYouValues {
  thankYouMessage: string;
  thankYouButtonLabel: string;
  thankYouButtonUrl: string;
}

const isHttpsUrl = (value: string) => {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.');
  } catch {
    return false;
  }
};

/** Même règle que l'API : bouton complet (texte + lien https) ou aucun bouton. Null si tout va bien. */
export function thankYouError(values: ThankYouValues): string | null {
  const label = values.thankYouButtonLabel.trim();
  const url = values.thankYouButtonUrl.trim();
  if (values.thankYouMessage.length > THANK_YOU_MESSAGE_MAX) return 'Le message de remerciement doit faire au plus 2 000 caractères';
  if (label.length > THANK_YOU_LABEL_MAX) return 'Le texte du bouton doit faire au plus 40 caractères';
  if (!label !== !url) return 'Pour le bouton de la page de remerciement, indiquez son texte et son lien (ou laissez les deux vides).';
  if (url && !isHttpsUrl(url)) return 'Le lien du bouton doit être une adresse complète en https://';
  return null;
}

interface Props {
  values: ThankYouValues;
  /** Boutique affichée dans l'aperçu (« Message de … »). */
  from: string;
  onChange: (field: keyof ThankYouValues, value: string) => void;
  /** Titre de la section ; false quand la page l'affiche déjà (cadre « Page de remerciement » de l'admin). */
  title?: boolean;
}

/**
 * Page de remerciement du produit (vendeurs et admin) : message et bouton montrés à l'acheteur une fois la
 * commande payée, sur la page de confirmation, dans « Mes achats » et dans l'e-mail de ses liens.
 */
export function ThankYouFields({ values, from, onChange, title = true }: Props) {
  const label = values.thankYouButtonLabel.trim();
  const url = values.thankYouButtonUrl.trim();
  const error = thankYouError(values);
  const hasContent = values.thankYouMessage.trim() !== '' || (label !== '' && isHttpsUrl(url));
  return (
    <div className="space-y-3 rounded-md border border-dashed p-3" data-testid="thank-you-fields">
      <div>
        {title && <p className="text-sm font-medium">Page de remerciement (facultatif)</p>}
        <p className="text-xs text-muted-foreground">
          Ce que l'acheteur voit juste après avoir payé, puis dans « Mes achats » et dans l'e-mail de ses liens : un mot de remerciement,
          les étapes pour bien démarrer, un lien vers votre groupe WhatsApp ou Telegram, une prise de rendez-vous… Rien n'est montré avant
          le paiement.
        </p>
      </div>
      <div>
        <label htmlFor="thankYouMessage" className="mb-1 block text-sm font-medium">Message</label>
        <textarea
          id="thankYouMessage"
          rows={5}
          maxLength={THANK_YOU_MESSAGE_MAX}
          value={values.thankYouMessage}
          onChange={(e) => onChange('thankYouMessage', e.target.value)}
          className={INPUT_CLASS}
          placeholder={'Merci pour votre confiance !\n\n1. Téléchargez le fichier ci-dessous.\n2. Rejoignez le groupe des acheteurs pour poser vos questions.'}
        />
        <p className="mt-1 text-right text-xs text-muted-foreground">{values.thankYouMessage.length} / 2 000</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="thankYouButtonLabel" className="mb-1 block text-sm font-medium">Texte du bouton</label>
          <input
            id="thankYouButtonLabel"
            value={values.thankYouButtonLabel}
            maxLength={THANK_YOU_LABEL_MAX}
            onChange={(e) => onChange('thankYouButtonLabel', e.target.value)}
            className={INPUT_CLASS}
            placeholder="Ex. : Rejoindre le groupe WhatsApp"
          />
        </div>
        <div>
          <label htmlFor="thankYouButtonUrl" className="mb-1 block text-sm font-medium">Lien du bouton</label>
          <input
            id="thankYouButtonUrl"
            type="url"
            inputMode="url"
            value={values.thankYouButtonUrl}
            maxLength={THANK_YOU_URL_MAX}
            onChange={(e) => onChange('thankYouButtonUrl', e.target.value)}
            className={INPUT_CLASS}
            placeholder="https://chat.whatsapp.com/…"
          />
        </div>
      </div>
      {error && (label || url || values.thankYouMessage) && <p className="text-xs text-red-600">{error}</p>}
      {hasContent && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">Aperçu pour l'acheteur</p>
          <div className="rounded-lg bg-zinc-950 p-4" data-testid="thank-you-preview">
            <div className="rounded-lg border border-orange-500/40 bg-orange-500/5 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-orange-300">
                <MessageCircleHeart className="h-4 w-4" aria-hidden="true" />
                Message de {from}
              </p>
              {values.thankYouMessage.trim() && (
                <p className="mt-2 whitespace-pre-line break-words text-sm text-zinc-100">{values.thankYouMessage.trim()}</p>
              )}
              {label && isHttpsUrl(url) && (
                <span className="mt-3 inline-flex items-center gap-2 rounded-md bg-orange-500 px-4 py-2 text-sm font-semibold text-white">
                  {label}
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </span>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
