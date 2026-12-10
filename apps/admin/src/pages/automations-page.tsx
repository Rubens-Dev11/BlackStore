import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AutomationItem, AutomationsManager, type AutomationView } from '@/components/automations-manager';
import { apiErrorMessage } from '@/components/form-field';
import { api } from '@/lib/api';
import { useStorefrontUrl } from '@/lib/legal';
import { notify } from '@/lib/toast';
import { useAuthStore } from '@/stores/use-auth-store';

type SellerAutomation = AutomationView & { store: { name: string; slug: string } | null };

/** E-mails automatiques des vendeurs, que l'admin peut retirer (contenu trompeur ou non conforme). */
function SellerAutomations() {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const storefront = useStorefrontUrl();
  const queryKey = ['automations', 'vendeurs'];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<SellerAutomation[]>('/admin/automations/vendeurs', accessToken),
  });

  const moderate = useMutation({
    mutationFn: (a: SellerAutomation) =>
      api.patch<SellerAutomation>(`/admin/automations/vendeurs/${a.id}`, { disabledByAdmin: !a.disabledByAdmin }, accessToken),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey });
      notify.success(updated.disabledByAdmin ? 'Retiré : il ne part plus et le vendeur ne peut plus le réactiver.' : 'Rétabli.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  return (
    <section className="mx-auto max-w-4xl space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Chez les vendeurs</h2>
        <p className="text-sm text-muted-foreground">
          Les 200 plus récents. Retirez ceux qui sont trompeurs ou contraires aux conditions des vendeurs (paiement en dehors de BlackStore,
          contenu interdit) : ils ne partent plus et le vendeur voit « Retiré par BlackStore ».
        </p>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {isError && <p className="text-sm text-red-600">Impossible de charger les e-mails automatiques des vendeurs.</p>}
      {data && data.length === 0 && (
        <p className="rounded-lg border border-dashed bg-background p-6 text-center text-sm text-muted-foreground">
          Aucun vendeur n'a encore créé d'e-mail automatique.
        </p>
      )}
      <ul className="space-y-3">
        {data?.map((a) => (
          <AutomationItem
            key={a.id}
            automation={a}
            owner={
              a.store && (
                <a href={`${storefront}/boutique/${a.store.slug}`} target="_blank" rel="noreferrer" className="text-primary underline">
                  {a.store.name}
                </a>
              )
            }
            actions={
              <button
                type="button"
                disabled={moderate.isPending}
                onClick={() => {
                  if (a.disabledByAdmin || window.confirm('Retirer cet e-mail automatique ? Il ne partira plus et le vendeur ne pourra plus le réactiver.')) {
                    moderate.mutate(a);
                  }
                }}
                className={
                  a.disabledByAdmin
                    ? 'rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50'
                    : 'rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:hover:bg-red-950'
                }
              >
                {a.disabledByAdmin ? 'Rétablir' : 'Retirer'}
              </button>
            }
          />
        ))}
      </ul>
    </section>
  );
}

/** E-mails automatiques de BlackStore, et contrôle de ceux des vendeurs. */
export function AutomationsPage() {
  return (
    <div className="space-y-10">
      <AutomationsManager
        basePath="/admin/automations"
        intro={
          <p>
            Ceux de BlackStore partent aux clients des produits vendus par BlackStore (les vendeurs ont les leurs) : un message après un achat,
            ou un rappel quand une commande n'a pas été payée. Chaque e-mail contient un lien de désinscription.
          </p>
        }
      />
      <SellerAutomations />
    </div>
  );
}
