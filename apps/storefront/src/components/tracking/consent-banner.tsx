'use client';

import Link from 'next/link';
import type { ConsentChoice } from '@/lib/tracking/consent';
import type { TrackingConfig } from './tracking-provider';

/** Outils réellement présents sur la page, pour les nommer au visiteur. */
function toolsOf(config: TrackingConfig | null): string[] {
  if (!config) return [];
  const all = [config.platform, ...config.sellers];
  const tools: string[] = [];
  if (all.some((p) => p.metaPixelId)) tools.push('Meta (Facebook, Instagram)');
  if (all.some((p) => p.tiktokPixelId)) tools.push('TikTok');
  if (all.some((p) => p.googleAnalyticsId) || config.platform.googleTagManagerId) tools.push('Google');
  return tools;
}

const listFr = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} et ${items[items.length - 1]}`;

const BUTTON = 'min-w-[8.5rem] rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-400';

/**
 * Bandeau d'accord : « Refuser » est aussi visible et aussi simple que « Accepter ». Il ne cache pas la page ;
 * tant que le visiteur n'a pas répondu, aucun outil n'est chargé.
 */
export function ConsentBanner({
  config,
  current,
  onChoose,
  onClose,
}: {
  config: TrackingConfig | null;
  current: ConsentChoice | null;
  onChoose: (choice: ConsentChoice) => void;
  onClose?: () => void;
}) {
  const tools = toolsOf(config);
  const withSeller = Boolean(config?.sellers.some((s) => s.metaPixelId || s.tiktokPixelId || s.googleAnalyticsId));

  return (
    <div data-consent-banner="" className="fixed inset-x-0 bottom-0 z-50 p-3 sm:p-4">
      <section
        role="dialog"
        aria-modal="false"
        aria-labelledby="consent-title"
        className="relative mx-auto max-w-3xl rounded-xl border border-zinc-700 bg-zinc-900 p-4 text-sm text-zinc-300 shadow-2xl sm:p-5"
      >
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="absolute right-3 top-3 rounded p-1 text-zinc-500 hover:text-white"
          >
            ✕
          </button>
        )}
        <h2 id="consent-title" className="pr-8 font-semibold text-white">
          Mesure des visites et des publicités
        </h2>
        {tools.length > 0 ? (
          <p className="mt-2">
            {withSeller ? 'BlackStore et le vendeur de cette page aimeraient' : 'BlackStore aimerait'} utiliser les outils de{' '}
            {listFr(tools)} pour savoir d’où viennent les visiteurs et mesurer leurs publicités. Ces outils déposent des
            cookies et reçoivent les pages vues, les produits consultés et les achats (montants), sans votre nom ni votre
            e-mail.
          </p>
        ) : (
          <p className="mt-2">
            Aucun outil de mesure publicitaire n’est utilisé sur cette page pour l’instant. Votre choix s’appliquera s’il y
            en a un plus tard.
          </p>
        )}
        <p className="mt-2 text-xs text-zinc-500">
          Le site fonctionne de la même façon si vous refusez. Vous pouvez changer d’avis à tout moment avec le lien
          « Cookies » en bas de page.{' '}
          <Link href="/confidentialite#cookies" className="text-orange-400 underline hover:text-orange-300">
            En savoir plus
          </Link>
          {current && <> · Choix actuel : {current === 'accepted' ? 'accepté' : 'refusé'}.</>}
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-end sm:gap-3">
          <button type="button" onClick={() => onChoose('refused')} className={`${BUTTON} border border-zinc-500 text-white hover:bg-zinc-800`}>
            Refuser
          </button>
          <button type="button" onClick={() => onChoose('accepted')} className={`${BUTTON} border border-orange-500 bg-orange-500 text-white hover:bg-orange-600`}>
            Accepter
          </button>
        </div>
      </section>
    </div>
  );
}
