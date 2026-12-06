'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { getApiUrl } from '@/lib/env';
import { isEmbedPath } from '@/lib/embed';
import { clearTrackerCookies, readConsent, writeConsent, type ConsentChoice } from '@/lib/tracking/consent';
import { anyPixelLoaded, loadPixels, sendEvent, type PixelIds, type Targets, type TrackPayload } from '@/lib/tracking/pixels';
import { ConsentBanner } from './consent-banner';

/** Ce que la page affichée concerne : une boutique et/ou des produits (fiche, commande). */
export interface PageContext {
  store?: string;
  productIds?: string[];
}

interface SellerPixels extends PixelIds {
  store: string;
  productIds: string[];
}

export interface TrackingConfig {
  platform: PixelIds & { googleTagManagerId: string | null };
  sellers: SellerPixels[];
}

interface LoadedPage {
  platform: Targets;
  sellers: { productIds: string[]; targets: Targets }[];
}

const EMPTY_CONFIG: TrackingConfig = {
  platform: { metaPixelId: null, tiktokPixelId: null, googleAnalyticsId: null, googleTagManagerId: null },
  sellers: [],
};

/** Événement envoyé par le lien « Cookies » du pied de page pour rouvrir le choix. */
export const OPEN_CONSENT_EVENT = 'blackstore:open-consent';

// Pages dont l'adresse contient un jeton personnel (lien de téléchargement, connexion, désabonnement) :
// aucun outil n'y est chargé, pour que l'adresse ne parte jamais chez Meta, TikTok ou Google.
const SENSITIVE_PREFIXES = ['/telechargement', '/mon-espace/connexion', '/desabonnement'];
export const isSensitivePath = (path: string) =>
  SENSITIVE_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));

export const configHasPixels = (config: TrackingConfig | null) =>
  Boolean(
    config &&
      (Object.values(config.platform).some(Boolean) ||
        config.sellers.some((s) => s.metaPixelId || s.tiktokPixelId || s.googleAnalyticsId)),
  );

const hasTargets = (t: Targets) => t.meta.length > 0 || t.tiktok.length > 0 || t.ga.length > 0 || t.gtm;

interface TrackingApi {
  setPage: (ctx: PageContext) => void;
  clearPage: (ctx: PageContext) => void;
  track: (payload: TrackPayload) => void;
}

const TrackingContext = createContext<TrackingApi>({ setPage: () => {}, clearPage: () => {}, track: () => {} });
export const useTracking = () => useContext(TrackingContext);

/**
 * Pixels publicitaires de BlackStore et des vendeurs. Rien n'est chargé avant l'accord du visiteur ; un pixel
 * de vendeur ne sert que sur sa page boutique, ses fiches produit et ses commandes, et ne reçoit que ses ventes.
 */
export function TrackingProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  const [consent, setConsent] = useState<ConsentChoice | null | undefined>(undefined);
  const consentRef = useRef<ConsentChoice | null | undefined>(undefined);
  const [pageConfig, setPageConfig] = useState<TrackingConfig | null>(null);
  const [bannerOpen, setBannerOpen] = useState(false);

  const ctxRef = useRef<PageContext | null>(null);
  const keyRef = useRef<string | null>(null);
  const tokenRef = useRef(0);
  const readyRef = useRef<Promise<LoadedPage | null>>(Promise.resolve(null));
  const sellerLoadedRef = useRef(false);
  const configCache = useRef(new Map<string, Promise<TrackingConfig>>());

  const fetchConfig = useCallback((ctx: PageContext | null) => {
    const params = new URLSearchParams();
    if (ctx?.store) params.set('store', ctx.store);
    if (ctx?.productIds?.length) params.set('products', ctx.productIds.slice(0, 50).join(','));
    const query = params.toString();
    let pending = configCache.current.get(query);
    if (!pending) {
      pending = fetch(`${getApiUrl()}/tracking${query ? `?${query}` : ''}`, { credentials: 'omit' })
        .then((res) => (res.ok ? (res.json() as Promise<TrackingConfig>) : EMPTY_CONFIG))
        .catch(() => EMPTY_CONFIG);
      configCache.current.set(query, pending);
    }
    return pending;
  }, []);

  /** Met les pixels en accord avec la page affichée et le choix du visiteur (sans rien refaire si rien n'a changé). */
  const apply = useCallback(() => {
    // Les pages déclarent leur contexte (et leurs événements) avant les effets du fournisseur : le choix du
    // visiteur est donc lu ici dès le premier appel, sinon « fiche produit vue » serait perdue à l'arrivée.
    if (consentRef.current === undefined) consentRef.current = readConsent();
    const ctx = ctxRef.current;
    // Widget intégré sur un autre site : ni pixel ni bandeau (le visiteur est sur le site de quelqu'un d'autre).
    const sensitive = isSensitivePath(pathRef.current) || isEmbedPath(pathRef.current);
    const ids = Array.from(new Set(ctx?.productIds ?? [])).sort();
    const key = JSON.stringify([sensitive, consentRef.current ?? null, ctx?.store ?? null, ids]);
    if (key === keyRef.current) return;
    keyRef.current = key;
    const token = ++tokenRef.current;

    readyRef.current = (async (): Promise<LoadedPage | null> => {
      if (isEmbedPath(pathRef.current)) return null;
      const config = await fetchConfig(ctx ? { store: ctx.store, productIds: ids } : null);
      if (token !== tokenRef.current) return null; // la page a changé entre-temps
      setPageConfig(config);
      if (consentRef.current !== 'accepted' || sensitive) return null;
      const platform = loadPixels(config.platform);
      const sellers = config.sellers.map((seller) => {
        const targets = loadPixels(seller);
        // Un pixel déjà présent pour BlackStore ne reçoit pas l'événement deux fois.
        return {
          productIds: seller.productIds,
          targets: {
            meta: targets.meta.filter((id) => !platform.meta.includes(id)),
            tiktok: targets.tiktok.filter((id) => !platform.tiktok.includes(id)),
            ga: targets.ga.filter((id) => !platform.ga.includes(id)),
            gtm: false,
          },
        };
      });
      if (sellers.some((s) => hasTargets(s.targets))) sellerLoadedRef.current = true;
      return { platform, sellers };
    })();
  }, [fetchConfig]);

  const setPage = useCallback(
    (ctx: PageContext) => {
      ctxRef.current = ctx;
      apply();
    },
    [apply],
  );

  const clearPage = useCallback(
    (ctx: PageContext) => {
      if (ctxRef.current !== ctx) return;
      ctxRef.current = null;
      // Laisse la page suivante déclarer son contexte avant de recalculer.
      queueMicrotask(apply);
    },
    [apply],
  );

  const track = useCallback((payload: TrackPayload) => {
    void readyRef.current.then((page) => {
      if (!page) return;
      sendEvent(page.platform, payload);
      for (const seller of page.sellers) {
        const items = payload.items.filter((item) => seller.productIds.includes(item.id));
        if (items.length === 0 || !hasTargets(seller.targets)) continue;
        sendEvent(seller.targets, { ...payload, items, value: items.reduce((sum, item) => sum + item.price, 0) });
      }
    });
  }, []);

  // Choix déjà fait (lu après l'affichage : le serveur ne connaît pas le navigateur).
  useEffect(() => {
    if (consentRef.current === undefined) consentRef.current = readConsent();
    setConsent(consentRef.current);
    apply();
  }, [apply]);

  // Changement de page (déclaré après les pages, qui ont alors déjà donné leur contexte).
  useEffect(() => {
    apply();
  }, [pathname, apply]);

  useEffect(() => {
    const open = () => setBannerOpen(true);
    window.addEventListener(OPEN_CONSENT_EVENT, open);
    return () => window.removeEventListener(OPEN_CONSENT_EVENT, open);
  }, []);

  // Une fois un pixel de vendeur chargé (ou vers une page à jeton), les liens chargent la page entière : le pixel
  // ne suit pas le visiteur sur les autres pages du site, et une adresse à jeton ne lui est jamais transmise.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (!anyPixelLoaded() || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement)) return;
      if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      if (!sellerLoadedRef.current && !isSensitivePath(url.pathname)) return;
      // Next ne voit pas ce clic : le navigateur suit le lien normalement (chargement complet).
      event.stopPropagation();
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, []);

  const choose = useCallback(
    (choice: ConsentChoice) => {
      const wasActive = consentRef.current === 'accepted' || anyPixelLoaded();
      writeConsent(choice);
      consentRef.current = choice;
      setConsent(choice);
      setBannerOpen(false);
      if (choice === 'refused' && wasActive) {
        // Retrait : cookies des outils effacés, et la page rechargée sans eux.
        clearTrackerCookies();
        window.location.reload();
        return;
      }
      apply();
    },
    [apply],
  );

  const api = useMemo(() => ({ setPage, clearPage, track }), [setPage, clearPage, track]);
  const showBanner =
    consent !== undefined && !isEmbedPath(pathname) && (bannerOpen || (consent === null && configHasPixels(pageConfig)));

  return (
    <TrackingContext.Provider value={api}>
      {children}
      {showBanner && (
        <ConsentBanner
          config={pageConfig}
          current={consent ?? null}
          onChoose={choose}
          onClose={consent ? () => setBannerOpen(false) : undefined}
        />
      )}
    </TrackingContext.Provider>
  );
}
