import type { Metadata } from 'next';
import { fetchStoreBySlug, type StorePublic } from '@/lib/api/stores';
import { embedTheme } from '@/lib/embed';
import { EmbedFrame, EmbedStoreView, EmbedUnavailable } from '@/components/embed/embed-ui';

interface Props {
  params: { slug: string };
  searchParams: { theme?: string | string[] };
}

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const store = await fetchStoreBySlug(params.slug).catch(() => null);
  return { title: store ? `${store.name} — Boutique` : 'Boutique indisponible', robots: { index: false, follow: false } };
}

/** Vitrine d'une boutique à intégrer sur un autre site (widget d'achat). */
export default async function EmbedStorePage({ params, searchParams }: Props) {
  const theme = embedTheme(searchParams.theme);
  let store: StorePublic | null;
  try {
    store = await fetchStoreBySlug(params.slug);
  } catch {
    return (
      <EmbedFrame>
        <EmbedUnavailable theme={theme} text="Cette boutique est momentanément indisponible. Réessayez dans quelques minutes." />
      </EmbedFrame>
    );
  }
  return (
    <EmbedFrame>
      {store ? <EmbedStoreView store={store} theme={theme} /> : <EmbedUnavailable theme={theme} text="Cette boutique n'est plus disponible." />}
    </EmbedFrame>
  );
}
