import { ExternalLink, MessageCircleHeart } from 'lucide-react';

/** Page de remerciement d'un produit : message et bouton choisis par la boutique, après l'achat payé. */
export interface ThankYou {
  /** Boutique qui parle à l'acheteur (BlackStore pour ses propres produits). */
  from: string;
  message: string | null;
  button: { label: string; url: string } | null;
}

/** Seuls les liens https:// deviennent un bouton (l'API les vérifie déjà). */
const isSafeUrl = (url: string) => /^https:\/\//i.test(url);

export function ThankYouCard({ thankYou, compact = false }: { thankYou: ThankYou; compact?: boolean }) {
  const button = thankYou.button && isSafeUrl(thankYou.button.url) ? thankYou.button : null;
  if (!thankYou.message && !button) return null;
  return (
    <div className={`rounded-lg border border-orange-500/40 bg-orange-500/5 ${compact ? 'mt-2 p-3' : 'mb-4 p-4'}`} data-testid="thank-you">
      <p className={`flex items-center gap-2 font-semibold text-orange-300 ${compact ? 'text-xs' : 'text-sm'}`}>
        <MessageCircleHeart className="h-4 w-4" aria-hidden="true" />
        Message de {thankYou.from}
      </p>
      {thankYou.message && (
        <p className={`mt-2 whitespace-pre-line break-words text-zinc-100 ${compact ? 'text-sm' : ''}`}>{thankYou.message}</p>
      )}
      {button && (
        <a
          href={button.url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className={`inline-flex items-center gap-2 rounded-md bg-orange-500 font-semibold text-white hover:bg-orange-600 ${compact ? 'mt-2 px-3 py-1.5 text-sm' : 'mt-3 px-4 py-2'}`}
        >
          {button.label}
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
