'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, Tag, X } from 'lucide-react';
import {
  fetchPromotions,
  recordPromotionEvent,
  rememberPromoCode,
  type PagePromotions,
  type PromotionColor,
  type PromotionPage,
  type PublicPromotion,
} from '@/lib/api/promotions';

/** Couleurs : texte blanc lisible (contraste suffisant) sur chaque fond. */
const COLORS: Record<PromotionColor, { band: string; button: string }> = {
  orange: { band: 'bg-orange-700', button: 'bg-orange-700 hover:bg-orange-800 text-white' },
  violet: { band: 'bg-violet-700', button: 'bg-violet-700 hover:bg-violet-800 text-white' },
  vert: { band: 'bg-emerald-700', button: 'bg-emerald-700 hover:bg-emerald-800 text-white' },
  bleu: { band: 'bg-blue-700', button: 'bg-blue-700 hover:bg-blue-800 text-white' },
  rouge: { band: 'bg-red-700', button: 'bg-red-700 hover:bg-red-800 text-white' },
  noir: { band: 'bg-zinc-950 border-b border-zinc-800', button: 'bg-white hover:bg-zinc-200 text-zinc-950' },
};
const colorsOf = (color: string) => COLORS[color as PromotionColor] ?? COLORS.orange;

/** Une popup déjà vue ne revient pas avant 7 jours. */
const POPUP_REPEAT_MS = 7 * 24 * 3600 * 1000;
const popupKey = (id: string) => `blackstore-popup-${id}`;
const bannerKey = (id: string) => `blackstore-banniere-${id}`;

function readStorage(storage: 'local' | 'session', key: string): string | null {
  try {
    return (storage === 'local' ? localStorage : sessionStorage).getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(storage: 'local' | 'session', key: string, value: string) {
  try {
    (storage === 'local' ? localStorage : sessionStorage).setItem(key, value);
  } catch {
    // navigation privée : la bannière ou la popup pourra simplement revenir
  }
}

/** Bouton « Copier » d'un code promo ; le code est aussi gardé pour la page de commande. */
function PromoCodeChip({ code, label, tone }: { code: string; label: string; tone: 'band' | 'card' }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    rememberPromoCode(code);
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // presse-papiers refusé : le code reste visible et sera proposé à la commande
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2500);
  };
  const box =
    tone === 'band'
      ? 'border-white/40 bg-white/10 hover:bg-white/20'
      : 'border-orange-500/60 bg-orange-500/10 text-orange-200 hover:bg-orange-500/20';
  return (
    <button
      type="button"
      onClick={copy}
      className={`inline-flex items-center gap-2 rounded-lg border border-dashed px-2.5 py-1 text-sm transition-colors ${box}`}
      aria-label={`Copier le code promo ${code} (${label})`}
    >
      <Tag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="font-mono font-semibold tracking-wide">{code}</span>
      <span className="opacity-80">{label}</span>
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      <span className="sr-only" aria-live="polite">
        {copied ? 'Code copié' : ''}
      </span>
    </button>
  );
}

function Banner({ promotion, onClose }: { promotion: PublicPromotion; onClose: () => void }) {
  const colors = colorsOf(promotion.color);
  const follow = () => {
    if (promotion.promoCode) rememberPromoCode(promotion.promoCode.code);
    recordPromotionEvent(promotion.id, 'clic');
  };
  return (
    <aside aria-label="Annonce" data-promotion="banner" className={`w-full text-white ${colors.band}`}>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-center gap-x-4 gap-y-2 py-2.5 pl-4 pr-12 text-sm sm:text-center relative">
        <p className="font-medium">{promotion.message}</p>
        {promotion.promoCode && <PromoCodeChip code={promotion.promoCode.code} label={promotion.promoCode.label} tone="band" />}
        {promotion.href && promotion.buttonLabel && (
          <a
            href={promotion.href}
            onClick={follow}
            className="rounded-lg bg-white/15 px-3 py-1 font-semibold underline-offset-2 transition-colors hover:bg-white/25 hover:underline"
          >
            {promotion.buttonLabel}
          </a>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer l'annonce"
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-white/80 hover:bg-white/15 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}

function Popup({ promotion, onClose }: { promotion: PublicPromotion; onClose: () => void }) {
  const colors = colorsOf(promotion.color);
  const closeButton = useRef<HTMLButtonElement>(null);
  const titleId = `popup-${promotion.id}-titre`;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [onClose]);

  const follow = () => {
    if (promotion.promoCode) rememberPromoCode(promotion.promoCode.code);
    recordPromotionEvent(promotion.id, 'clic');
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-promotion="popup"
        className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-900 text-zinc-100 shadow-2xl"
      >
        <button
          ref={closeButton}
          type="button"
          onClick={onClose}
          aria-label="Fermer"
          className="absolute right-3 top-3 z-10 rounded-full bg-black/50 p-1.5 text-zinc-200 hover:bg-black/70 hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
        {promotion.imageUrl && (
          // Adresse signée du stockage : pas d'optimisation Next nécessaire.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={promotion.imageUrl} alt="" className="aspect-[16/9] w-full object-cover" />
        )}
        <div className="space-y-4 p-6">
          <h2 id={titleId} className="pr-6 text-xl font-bold text-white">
            {promotion.title || 'Offre spéciale'}
          </h2>
          <p className="whitespace-pre-line text-zinc-300">{promotion.message}</p>
          {promotion.promoCode && (
            <div className="space-y-1">
              <PromoCodeChip code={promotion.promoCode.code} label={promotion.promoCode.label} tone="card" />
              <p className="text-xs text-zinc-500">Code à saisir au moment de payer (il sera proposé automatiquement).</p>
            </div>
          )}
          <div className="flex flex-col gap-2 pt-1">
            {promotion.href && promotion.buttonLabel && (
              <a
                href={promotion.href}
                onClick={follow}
                className={`rounded-xl px-4 py-3 text-center font-semibold transition-colors ${colors.button}`}
              >
                {promotion.buttonLabel}
              </a>
            )}
            <button type="button" onClick={onClose} className="py-1 text-sm text-zinc-400 hover:text-white">
              Non merci
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Bannière (bandeau en haut de la page) et popup d'une boutique ou de BlackStore. `initial` vient du
 * serveur (fiche produit, boutique) ; sans lui, le navigateur les demande (accueil).
 */
export function PromotionSlot({ initial, ...page }: PromotionPage & { initial?: PagePromotions | null }) {
  const [data, setData] = useState<PagePromotions | null>(initial ?? null);
  const [bannerClosed, setBannerClosed] = useState(false);
  const [popupOpen, setPopupOpen] = useState(false);
  const { store, product } = page;

  useEffect(() => {
    if (initial !== undefined) return;
    let cancelled = false;
    fetchPromotions({ store, product }).then((result) => {
      if (!cancelled) setData(result);
    });
    return () => {
      cancelled = true;
    };
  }, [initial, store, product]);

  const banner = data?.banner ?? null;
  const popup = data?.popup ?? null;

  useEffect(() => {
    if (banner && readStorage('session', bannerKey(banner.id))) setBannerClosed(true);
  }, [banner]);

  // Popup : après son délai, une fois par visiteur (pas avant 7 jours), jamais par-dessus le bandeau
  // d'accord des cookies.
  useEffect(() => {
    if (!popup) return;
    const seen = Number(readStorage('local', popupKey(popup.id)) ?? 0);
    if (seen && Date.now() - seen < POPUP_REPEAT_MS) return;
    let timer: number;
    const tryOpen = (attempt: number) => {
      if (document.querySelector('[data-consent-banner]') && attempt < 120) {
        timer = window.setTimeout(() => tryOpen(attempt + 1), 1000);
        return;
      }
      writeStorage('local', popupKey(popup.id), String(Date.now()));
      recordPromotionEvent(popup.id, 'affichage');
      setPopupOpen(true);
    };
    timer = window.setTimeout(() => tryOpen(0), Math.max(0, popup.delaySeconds) * 1000);
    return () => window.clearTimeout(timer);
  }, [popup]);

  const closeBanner = useCallback(() => {
    if (banner) writeStorage('session', bannerKey(banner.id), '1');
    setBannerClosed(true);
  }, [banner]);
  const closePopup = useCallback(() => setPopupOpen(false), []);

  return (
    <>
      {banner && !bannerClosed && <Banner promotion={banner} onClose={closeBanner} />}
      {popup && popupOpen && <Popup promotion={popup} onClose={closePopup} />}
    </>
  );
}
