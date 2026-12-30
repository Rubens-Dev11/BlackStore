import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { IntegrationItem, IntegrationsManager, formatMoment, type ApiKeyView, type IntegrationView } from '@/components/integrations-manager';
import { formatDay } from '@/components/promotions-manager';
import { apiErrorMessage } from '@/components/form-field';
import { api } from '@/lib/api';
import { useStorefrontUrl } from '@/lib/legal';
import { notify } from '@/lib/toast';
import { useAuthStore } from '@/stores/use-auth-store';

type Store = { name: string; slug: string } | null;
interface SellerIntegrations {
  integrations: (IntegrationView & { store: Store })[];
  apiKeys: (ApiKeyView & { store: Store })[];
}

/** Intégrations et clés d'API des vendeurs, que l'admin peut retirer en cas d'abus. */
function SellerIntegrations() {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const storefront = useStorefrontUrl();
  const queryKey = ['integrations', 'vendeurs'];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<SellerIntegrations>('/admin/integrations/vendeurs', accessToken),
  });

  const moderate = useMutation({
    mutationFn: (i: IntegrationView) => api.patch<IntegrationView>(`/admin/integrations/vendeurs/${i.id}`, { disabledByAdmin: !i.disabledByAdmin }, accessToken),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey });
      notify.success(updated.disabledByAdmin ? 'Retirée : plus aucun envoi, et le vendeur ne peut plus la réactiver.' : 'Rétablie : le vendeur peut la réactiver.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const revoke = useMutation({
    mutationFn: (k: ApiKeyView) => api.delete(`/admin/integrations/vendeurs/cles-api/${k.id}`, accessToken),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey });
      notify.success('Clé supprimée.');
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const storeLink = (store: Store) =>
    store && (
      <a href={`${storefront}/boutique/${store.slug}`} target="_blank" rel="noreferrer" className="text-primary underline">
        {store.name}
      </a>
    );

  return (
    <section className="mx-auto max-w-4xl space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Chez les vendeurs</h2>
        <p className="text-sm text-muted-foreground">
          Les 200 plus récentes. Pour un webhook, seul le domaine est affiché. Retirez une intégration ou supprimez une clé en cas d'abus (données
          revendues, envois non désirés) : voir les conditions vendeurs.
        </p>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {isError && <p className="text-sm text-red-600">Impossible de charger les intégrations des vendeurs.</p>}
      {data && data.integrations.length === 0 && data.apiKeys.length === 0 && (
        <p className="rounded-lg border border-dashed bg-background p-6 text-center text-sm text-muted-foreground">
          Aucun vendeur n'a encore relié d'outil.
        </p>
      )}
      <ul className="space-y-3">
        {data?.integrations.map((i) => (
          <IntegrationItem
            key={i.id}
            integration={i}
            owner={storeLink(i.store)}
            actions={
              <button
                type="button"
                disabled={moderate.isPending}
                onClick={() => {
                  if (i.disabledByAdmin || window.confirm('Retirer cette intégration ? Plus aucune vente ne lui sera envoyée et le vendeur ne pourra plus la réactiver.')) {
                    moderate.mutate(i);
                  }
                }}
                className={
                  i.disabledByAdmin
                    ? 'rounded-md border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50'
                    : 'rounded-md border border-red-300 px-3 py-1.5 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:hover:bg-red-950'
                }
              >
                {i.disabledByAdmin ? 'Rétablir' : 'Retirer'}
              </button>
            }
          />
        ))}
      </ul>
      {data && data.apiKeys.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Clés d'API des vendeurs</h3>
          <ul className="divide-y rounded-md border bg-background text-sm">
            {data.apiKeys.map((k) => (
              <li key={k.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                {storeLink(k.store)}
                <span className="font-medium">{k.name}</span>
                <code className="font-mono text-xs text-muted-foreground">{k.hint}</code>
                <span className="text-xs text-muted-foreground">
                  créée le {formatDay(k.createdAt)} · {k.lastUsedAt ? `utilisée le ${formatMoment(k.lastUsedAt)}` : 'jamais utilisée'}
                </span>
                <button
                  type="button"
                  disabled={revoke.isPending}
                  onClick={() => {
                    if (window.confirm(`Supprimer la clé « ${k.name} » de ce vendeur ? Ses outils perdront l’accès.`)) revoke.mutate(k);
                  }}
                  className="ml-auto text-xs text-red-600 underline"
                >
                  Supprimer
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Intégrations de Kit Studio, et contrôle de celles des vendeurs. */
export function IntegrationsPage() {
  return (
    <div className="space-y-10">
      <IntegrationsManager
        basePath="/admin/integrations"
        allowAgentsKey
        intro={
          <p>
            Celles de Kit Studio reçoivent les ventes des produits vendus par Kit Studio (les vendeurs ont les leurs) : tableur, alerte, liste
            Brevo ou Mailchimp des clients qui ont accepté de partager leur contact.
          </p>
        }
      />
      <SellerIntegrations />
    </div>
  );
}
