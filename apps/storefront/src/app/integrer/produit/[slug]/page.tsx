import type { Metadata } from 'next';
import { fetchProductBySlug, type ProductDetail } from '@/lib/api/products';
import { embedTheme } from '@/lib/embed';
import { EmbedFrame, EmbedProductCard, EmbedUnavailable } from '@/components/embed/embed-ui';

interface Props {
  params: { slug: string };
  searchParams: { theme?: string | string[] };
}

export const dynamic = 'force-dynamic';

const NO_INDEX: Metadata['robots'] = { index: false, follow: false };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await fetchProductBySlug(params.slug).catch(() => null);
  return { title: product ? product.name : 'Produit indisponible', robots: NO_INDEX };
}

/** Carte d'un produit à intégrer sur un autre site (widget d'achat). */
export default async function EmbedProductPage({ params, searchParams }: Props) {
  const theme = embedTheme(searchParams.theme);
  let product: ProductDetail | null;
  try {
    product = await fetchProductBySlug(params.slug);
  } catch {
    return (
      <EmbedFrame>
        <EmbedUnavailable theme={theme} text="Ce produit est momentanément indisponible. Réessayez dans quelques minutes." />
      </EmbedFrame>
    );
  }
  return (
    <EmbedFrame>
      {product ? (
        <EmbedProductCard product={product} storeName={product.store?.name ?? null} theme={theme} />
      ) : (
        <EmbedUnavailable theme={theme} text="Ce produit n'est plus disponible." />
      )}
    </EmbedFrame>
  );
}
