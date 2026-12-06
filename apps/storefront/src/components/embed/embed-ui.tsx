import { Star, Store } from 'lucide-react';
import { formatFcfa } from '@/lib/format';
import { buyPath, productPath, storePath, WIDGET_SOURCE, type EmbedTheme } from '@/lib/embed';
import type { ProductSummary } from '@/lib/api/products';
import type { StorePublic } from '@/lib/api/stores';

/* Pages affichées dans le cadre d'un autre site : aucun en-tête, fond transparent, liens ouverts dans un nouvel
   onglet (l'achat se fait sur BlackStore, jamais dans le cadre). Images en <img> : adresses signées du stockage. */

const THEMES = {
  sombre: {
    card: 'border-zinc-800 bg-zinc-900 text-zinc-100',
    muted: 'text-zinc-400',
    faint: 'text-zinc-500',
    media: 'bg-zinc-800 text-zinc-600',
    link: 'text-orange-400 hover:text-orange-300',
  },
  clair: {
    card: 'border-zinc-200 bg-white text-zinc-900',
    muted: 'text-zinc-600',
    faint: 'text-zinc-400',
    media: 'bg-zinc-100 text-zinc-400',
    link: 'text-orange-600 hover:text-orange-700',
  },
} as const;

const NEW_TAB = { target: '_blank', rel: 'noopener' } as const;

const discountPercent = (p: Pick<ProductSummary, 'price' | 'originalPrice'>) =>
  p.originalPrice !== null && p.originalPrice > p.price ? Math.round(((p.originalPrice - p.price) / p.originalPrice) * 100) : 0;

const buyLabel = (price: number) => (price === 0 ? 'Télécharger gratuitement' : 'Acheter maintenant');

function Price({ product, theme, large }: { product: Pick<ProductSummary, 'price' | 'originalPrice'>; theme: EmbedTheme; large?: boolean }) {
  const discount = discountPercent(product);
  return (
    <p className="flex flex-wrap items-baseline gap-x-2">
      <span className={`${large ? 'text-xl' : 'text-base'} font-bold text-orange-500`}>
        {product.price === 0 ? 'Gratuit' : formatFcfa(product.price)}
      </span>
      {discount > 0 && <s className={`text-xs ${THEMES[theme].faint}`}>{formatFcfa(product.originalPrice!)}</s>}
    </p>
  );
}

function Cover({ product, theme, href }: { product: ProductSummary; theme: EmbedTheme; href: string }) {
  const discount = discountPercent(product);
  return (
    <a href={href} {...NEW_TAB} className={`relative block aspect-video w-full overflow-hidden ${THEMES[theme].media}`}>
      {product.coverImageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={product.coverImageUrl} alt={product.name} className="h-full w-full object-cover" />
      ) : (
        <span className="flex h-full items-center justify-center text-4xl" aria-hidden="true">
          📦
        </span>
      )}
      {discount > 0 && (
        <span className="absolute right-2 top-2 rounded-full bg-green-600 px-2 py-0.5 text-xs font-semibold text-white">-{discount} %</span>
      )}
    </a>
  );
}

function BuyButton({ product, compact }: { product: ProductSummary; compact?: boolean }) {
  return (
    <a
      href={buyPath(product.slug, WIDGET_SOURCE)}
      {...NEW_TAB}
      className={`flex w-full items-center justify-center rounded-lg bg-orange-500 font-semibold text-white transition-colors hover:bg-orange-600 ${
        compact ? 'px-3 py-2 text-xs' : 'px-4 py-2.5 text-sm'
      }`}
    >
      {compact ? (product.price === 0 ? 'Obtenir' : 'Acheter') : buyLabel(product.price)}
    </a>
  );
}

function Signature({ theme, text }: { theme: EmbedTheme; text: string }) {
  return (
    <p className={`text-center text-[11px] ${THEMES[theme].faint}`}>
      {text} ·{' '}
      <a href="/" {...NEW_TAB} className={`font-medium ${THEMES[theme].link}`}>
        BlackStore
      </a>
    </p>
  );
}

/** Fond et marges de toute page intégrée (repère `data-embed` : fond transparent, voir globals.css). */
export function EmbedFrame({ children }: { children: React.ReactNode }) {
  return (
    <main data-embed="" className="p-1 font-sans antialiased">
      {children}
    </main>
  );
}

/** Carte d'un produit : couverture, vendeur, prix et bouton d'achat. */
export function EmbedProductCard({
  product,
  storeName,
  theme,
}: {
  product: ProductSummary;
  storeName: string | null;
  theme: EmbedTheme;
}) {
  const t = THEMES[theme];
  const href = productPath(product.slug, WIDGET_SOURCE);
  const ratingCount = Number(product.ratingCount ?? 0);
  return (
    <article className={`mx-auto w-full max-w-sm overflow-hidden rounded-2xl border shadow-sm ${t.card}`}>
      <Cover product={product} theme={theme} href={href} />
      <div className="space-y-2 p-4">
        <p className={`text-xs ${t.muted}`}>
          Vendu par <span className="font-medium">{storeName ?? 'BlackStore'}</span>
        </p>
        <h1 className="line-clamp-2 text-base font-semibold leading-snug">
          <a href={href} {...NEW_TAB} className="hover:underline">
            {product.name}
          </a>
        </h1>
        {product.shortDescription && <p className={`line-clamp-2 text-sm ${t.muted}`}>{product.shortDescription}</p>}
        {ratingCount > 0 && (
          <p className={`flex items-center gap-1 text-xs ${t.muted}`}>
            <Star className="h-3 w-3 fill-orange-400 text-orange-400" aria-hidden="true" />
            {Number(product.ratingAvg ?? 0).toFixed(1)} ({ratingCount} avis)
          </p>
        )}
        <Price product={product} theme={theme} large />
        <BuyButton product={product} />
        <Signature theme={theme} text="Livraison immédiate par e-mail" />
      </div>
    </article>
  );
}

/** Vitrine d'une boutique : en-tête et tous ses produits en vente. */
export function EmbedStoreView({ store, theme }: { store: StorePublic; theme: EmbedTheme }) {
  const t = THEMES[theme];
  const storeHref = storePath(store.slug, WIDGET_SOURCE);
  return (
    <section className={`overflow-hidden rounded-2xl border p-4 shadow-sm ${t.card}`}>
      <header className="mb-4 flex items-center gap-3">
        <span className={`flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl ${t.media}`}>
          {store.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={store.logoUrl} alt={`Logo de ${store.name}`} className="h-full w-full object-cover" />
          ) : (
            <Store className="h-6 w-6" aria-hidden="true" />
          )}
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold">{store.name}</h1>
          <a href={storeHref} {...NEW_TAB} className={`text-xs font-medium ${t.link}`}>
            Voir la boutique
          </a>
        </div>
      </header>
      {store.products.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
          {store.products.map((product) => {
            const href = productPath(product.slug, WIDGET_SOURCE);
            return (
              <article key={product.id} className={`flex flex-col overflow-hidden rounded-xl border ${t.card}`}>
                <Cover product={product} theme={theme} href={href} />
                <div className="flex flex-1 flex-col gap-1.5 p-3">
                  <h2 className="line-clamp-2 text-sm font-semibold leading-snug">
                    <a href={href} {...NEW_TAB} className="hover:underline">
                      {product.name}
                    </a>
                  </h2>
                  <div className="mt-auto space-y-2">
                    <Price product={product} theme={theme} />
                    <BuyButton product={product} compact />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <p className={`py-6 text-center text-sm ${t.muted}`}>Cette boutique n'a pas encore de produit en vente.</p>
      )}
      <div className="mt-4">
        <Signature theme={theme} text="Livraison immédiate par e-mail" />
      </div>
    </section>
  );
}

/** Produit ou boutique retiré, ou service momentanément indisponible. */
export function EmbedUnavailable({ theme, text }: { theme: EmbedTheme; text: string }) {
  const t = THEMES[theme];
  return (
    <div className={`mx-auto w-full max-w-sm rounded-2xl border p-6 text-center shadow-sm ${t.card}`}>
      <p className="text-sm">{text}</p>
      <a href="/" {...NEW_TAB} className={`mt-3 inline-block text-sm font-medium ${t.link}`}>
        Voir le catalogue BlackStore
      </a>
    </div>
  );
}
