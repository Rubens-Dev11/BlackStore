import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PromotionItem, PromotionsManager, type PromotionView } from '@/components/promotions-manager';
import { apiErrorMessage } from '@/components/form-field';
import { api } from '@/lib/api';
import { useStorefrontUrl } from '@/lib/legal';
import { notify } from '@/lib/toast';
import { useAuthStore } from '@/stores/use-auth-store';

type SellerPromotion = PromotionView & { store: { name: string; slug: string } | null };

/** Bannières et popups des vendeurs, que l'admin peut retirer (contenu trompeur ou non conforme). */
function SellerPromotions() {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const storefront = useStorefrontUrl();
  const queryKey = ['promotions', 'vendeurs'];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<SellerPromotion[]>('/admin/promotions/vendeurs', accessToken),
  });

  const moderate = useMutation({
    mutationFn: (p: SellerPromotion) =>
      api.patch<SellerPromotion>(`/admin/promotions/vendeurs/${p.id}`, { disabledByAdmin: !p.disabledByAdmin }, accessToken),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey });
      notify.success(updated.disabledByAdmin ? 'Retirée : elle n’est plus affichée et le vendeur ne peut plus la réafficher.' : 'Rétablie.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  return (
    <section className="mx-auto max-w-4xl space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Chez les vendeurs</h2>
        <p className="text-sm text-muted-foreground">
          Les 200 plus récentes. Retirez celles qui sont trompeuses ou contraires aux conditions des vendeurs : elles disparaissent du site
          et le vendeur voit « Retirée par BlackStore ».
        </p>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {isError && <p className="text-sm text-red-600">Impossible de charger les annonces des vendeurs.</p>}
      {data && data.length === 0 && (
        <p className="rounded-lg border border-dashed bg-background p-6 text-center text-sm text-muted-foreground">
          Aucun vendeur n'a encore créé de bannière ni de popup.
        </p>
      )}
      <ul className="space-y-3">
        {data?.map((p) => (
          <PromotionItem
            key={p.id}
            promotion={p}
            owner={
              p.store && (
                <a href={`${storefront}/boutique/${p.store.slug}`} target="_blank" rel="noreferrer" className="text-primary underline">
                  {p.store.name}
                </a>
              )
            }
            actions={
              <button
                type="button"
                disabled={moderate.isPending}
                onClick={() => {
                  if (p.disabledByAdmin || window.confirm('Retirer cette annonce du site ? Le vendeur ne pourra plus la réafficher.')) {
                    moderate.mutate(p);
                  }
                }}
                className={
                  p.disabledByAdmin
                    ? 'rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50'
                    : 'rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:hover:bg-red-950'
                }
              >
                {p.disabledByAdmin ? 'Rétablir' : 'Retirer'}
              </button>
            }
          />
        ))}
      </ul>
    </section>
  );
}

/** Bannières et popups de BlackStore, et contrôle de celles des vendeurs. */
export function PromotionsPage() {
  return (
    <div className="space-y-10">
      <PromotionsManager
        basePath="/admin/promotions"
        fallbackLink={null}
        intro={
          <p>
            Celles de BlackStore s'affichent sur l'accueil et sur les fiches des produits vendus par BlackStore (pas sur les pages des
            vendeurs, qui ont les leurs). Une seule bannière et une seule popup à la fois : la plus récente de celles qui sont en cours.
          </p>
        }
      />
      <SellerPromotions />
    </div>
  );
}
