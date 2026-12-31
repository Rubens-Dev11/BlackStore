'use client';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Loader2, RotateCw, WifiOff } from 'lucide-react';
import { ProductCard } from '@/components/products/product-card';
import { fetchProducts, trackPageView, type ProductSummary } from '@/lib/api/products';
import { fetchCategories } from '@/lib/api/categories';
import { PromotionSlot } from '@/components/promotions/promotion-slot';

export function HomePageClient() {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');

  // Visite de l'accueil, pour les statistiques (silencieux)
  useEffect(() => {
    void trackPageView({ page: 'home' });
  }, []);

  // Debounce recherche 400ms
  const handleSearchChange = (value: string) => {
    setSearch(value);
    clearTimeout((handleSearchChange as any)._timeout);
    (handleSearchChange as any)._timeout = setTimeout(() => {
      setDebouncedSearch(value);
    }, 400);
  };

  const {
    data: productsData,
    isLoading: productsLoading,
    isError: productsFailed,
    refetch: retryProducts,
    isFetching: productsFetching,
  } = useQuery({
    queryKey: ['products', selectedCategoryId, debouncedSearch],
    queryFn: () => fetchProducts({ categoryId: selectedCategoryId || undefined, search: debouncedSearch }),
  });

  const { data: categories = [], isLoading: categoriesLoading } = useQuery({
    queryKey: ['categories'],
    queryFn: fetchCategories,
  });

  const isLoading = productsLoading || categoriesLoading;
  const products = productsData?.data ?? [];

  return (
    <>
      <PromotionSlot />
      <div className="mx-auto max-w-7xl px-4 py-8">
        {/* Hero */}
        <section className="mb-10 text-center animate-fade-in">
          <h1 className="mb-3 text-4xl font-bold text-white">
            Applications & Logiciels
            <span className="text-brand-400"> Premium</span>
          </h1>
          <p className="text-zinc-400">
            La meilleure sélection d'outils numériques au Cameroun.
          </p>
        </section>

        {/* Barre de recherche */}
        <div className="relative mb-6 animate-fade-in" style={{ animationDelay: '0.1s' }}>
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            placeholder="Rechercher une application, un logiciel..."
            className="w-full rounded-xl border border-zinc-800 bg-zinc-900 py-3 pl-10 pr-4 text-white placeholder-zinc-500 outline-none focus:border-brand-500 transition-colors"
          />
        </div>

        {/* Filtres catégories */}
        {categories.length > 0 && (
          <div className="mb-8 flex flex-wrap gap-2 animate-fade-in" style={{ animationDelay: '0.15s' }}>
            <button
              onClick={() => setSelectedCategoryId(null)}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                selectedCategoryId === null
                  ? 'bg-brand-500 text-white'
                  : 'border border-zinc-700 text-zinc-400 hover:border-brand-500 hover:text-white'}`}
            >
              Tous
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => setSelectedCategoryId(cat.id)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  selectedCategoryId === cat.id
                    ? 'bg-brand-500 text-white'
                    : 'border border-zinc-700 text-zinc-400 hover:border-brand-500 hover:text-white'}`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        )}

        {/* Grille produits */}
        {isLoading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="h-8 w-8 animate-spin text-brand-400" />
          </div>
        ) : productsFailed && !productsData ? (
          // Catalogue injoignable : ne pas laisser croire qu'il est vide.
          <div className="mx-auto max-w-md py-20 text-center" role="alert">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-400 ring-1 ring-amber-500/25">
              <WifiOff className="h-7 w-7" aria-hidden="true" />
            </div>
            <p className="mt-5 text-lg font-semibold text-white">Le catalogue n&apos;a pas pu se charger</p>
            <p className="mt-2 text-sm text-zinc-400">
              Vérifiez votre connexion internet. Si elle fonctionne, Kit Studio est peut-être en cours de mise à jour : réessayez dans un instant.
            </p>
            <button
              type="button"
              onClick={() => retryProducts()}
              disabled={productsFetching}
              className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-brand-500 px-6 text-sm font-semibold text-white transition-colors hover:bg-brand-600 disabled:opacity-60"
            >
              <RotateCw className={`h-4 w-4 ${productsFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
              {productsFetching ? 'Nouvel essai…' : 'Réessayer'}
            </button>
          </div>
        ) : products.length === 0 ? (
          <div className="py-24 text-center text-zinc-500">
            <p className="text-lg">Aucun produit trouvé</p>
            {(selectedCategoryId || debouncedSearch) && (
              <button
                onClick={() => {
                  setSelectedCategoryId(null);
                  setSearch('');
                  setDebouncedSearch('');
                }}
                className="mt-3 text-sm text-brand-400 hover:underline"
              >
                Effacer les filtres
              </button>
            )}
          </div>
        ) : (
          <div className="animate-fade-in" style={{ animationDelay: '0.2s' }}>
            <p className="mb-4 text-sm text-zinc-500 animate-slide-in-left">
              {productsData?.total ?? products.length} produit
              {(productsData?.total ?? products.length) > 1 ? 's' : ''}
            </p>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {products.map((product) => (
                <ProductCard key={product.id} product={product} />
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
