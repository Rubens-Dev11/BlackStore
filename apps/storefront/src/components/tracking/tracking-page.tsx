'use client';

import { useEffect, useRef } from 'react';
import type { TrackItem, TrackPayload } from '@/lib/tracking/pixels';
import { OPEN_CONSENT_EVENT, useTracking } from './tracking-provider';

/**
 * Déclare ce que la page concerne (boutique, produits) : les pixels du vendeur concerné s'y chargent, après
 * l'accord du visiteur. Avec `viewItem`, envoie aussi « fiche produit vue ».
 */
export function TrackingPage({ store, productIds, viewItem }: { store?: string; productIds?: string[]; viewItem?: TrackItem }) {
  const { setPage, clearPage, track } = useTracking();
  const ids = Array.from(new Set(productIds ?? [])).sort();
  const key = `${store ?? ''}|${ids.join(',')}`;
  const latest = useRef({ store, ids });
  latest.current = { store, ids };

  useEffect(() => {
    const ctx = { store: latest.current.store, productIds: latest.current.ids };
    setPage(ctx);
    return () => clearPage(ctx);
  }, [key, setPage, clearPage]);

  const viewed = useRef<string | null>(null);
  useEffect(() => {
    if (!viewItem || viewed.current === viewItem.id) return;
    viewed.current = viewItem.id;
    track({ name: 'view_item', items: [viewItem] });
  }, [viewItem, track]);

  return null;
}

/** Envoi d'un événement (ajout au panier, début de commande, achat) aux pixels de la page. */
export function useTrack(): (payload: TrackPayload) => void {
  return useTracking().track;
}

/** Lien « Cookies » du pied de page : rouvre le choix. */
export function ConsentSettingsButton({ className }: { className?: string }) {
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_CONSENT_EVENT))} className={className}>
      Cookies
    </button>
  );
}
