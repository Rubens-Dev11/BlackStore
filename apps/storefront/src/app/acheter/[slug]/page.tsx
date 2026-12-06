import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchProductBySlug } from '@/lib/api/products';
import { AutoBuy } from './auto-buy';

interface Props {
  params: { slug: string };
}

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Préparation de votre commande',
  robots: { index: false, follow: false },
};

/**
 * Lien d'achat direct (widget, bouton sur un autre site, lien partagé) : le produit est mis dans le panier et
 * l'acheteur arrive sur la page de commande.
 */
export default async function BuyPage({ params }: Props) {
  const product = await fetchProductBySlug(params.slug);
  if (!product) notFound();
  return (
    <AutoBuy
      product={{
        id: product.id,
        name: product.name,
        slug: product.slug,
        price: product.price,
        coverImageUrl: product.coverImageUrl,
      }}
    />
  );
}
