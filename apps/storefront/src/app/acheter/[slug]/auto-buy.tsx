'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { trackPageView } from '@/lib/api/products';
import { useCartStore } from '@/stores/use-cart-store';
import { TrackingPage, useTrack } from '@/components/tracking/tracking-page';

interface BuyProduct {
  id: string;
  name: string;
  slug: string;
  price: number;
  coverImageUrl: string | null;
}

/** Met le produit dans le panier puis remplace la page par celle de la commande. */
export function AutoBuy({ product }: { product: BuyProduct }) {
  const router = useRouter();
  const addItem = useCartStore((s) => s.addItem);
  const track = useTrack();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Visite comptée sur le produit, avec sa provenance (utm_source=widget pour les widgets).
    void trackPageView({ productId: product.id });
    addItem({
      productId: product.id,
      name: product.name,
      slug: product.slug,
      price: product.price,
      coverImageUrl: product.coverImageUrl,
    });
    track({ name: 'add_to_cart', items: [{ id: product.id, name: product.name, price: product.price }] });
    router.replace('/commande');
  }, [addItem, product, router, track]);

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-24 text-center">
      <TrackingPage productIds={[product.id]} />
      <Loader2 className="h-8 w-8 animate-spin text-orange-400" aria-hidden="true" />
      <p className="text-lg font-semibold text-white">Préparation de votre commande…</p>
      <p className="text-sm text-zinc-400">{product.name}</p>
      <Link href="/commande" className="text-sm font-medium text-orange-400 hover:underline">
        Continuer vers la commande
      </Link>
    </div>
  );
}
