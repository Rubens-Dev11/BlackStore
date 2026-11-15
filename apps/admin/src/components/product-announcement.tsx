import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { notify } from '@/lib/toast';
import { apiErrorMessage } from '@/components/form-field';
import { useAuthStore } from '@/stores/use-auth-store';

interface Announcement {
  id: string;
  message: string | null;
  status: 'sending' | 'done';
  recipients: number;
  sent: number;
  failed: number;
  createdAt: string;
  finishedAt: string | null;
}

interface AnnouncementOverview {
  product: { id: string; name: string; slug: string; isActive: boolean; hasFile: boolean };
  recipients: number;
  buyers: number;
  unsubscribed: number;
  history: Announcement[];
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Douala' });

/**
 * Après la publication d'un nouveau fichier : prévenir tous les clients par e-mail. Ceux qui ont déjà le
 * produit reçoivent un nouveau lien de téléchargement, les autres un lien vers la fiche.
 */
export function ProductAnnouncement({ productId }: { productId: string }) {
  const { accessToken } = useAuthStore();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const queryKey = ['product-announcements', productId];

  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => api.get<AnnouncementOverview>(`/admin/announcements/products/${productId}`, accessToken),
    enabled: !!accessToken,
    // Pendant un envoi, le suivi se met à jour tout seul.
    refetchInterval: (query) => (query.state.data?.history.some((a) => a.status === 'sending') ? 4000 : false),
  });

  const announce = useMutation({
    mutationFn: () => api.post<Announcement>(`/admin/announcements/products/${productId}`, { message: message.trim() || undefined }, accessToken),
    onSuccess: (created) => {
      setMessage('');
      queryClient.invalidateQueries({ queryKey });
      notify.success(`Annonce en cours d'envoi à ${created.recipients} client${created.recipients > 1 ? 's' : ''} (un e-mail par seconde).`);
    },
    onError: (err) => notify.error(apiErrorMessage(err)),
  });

  const send = () => {
    if (!data) return;
    const ok = window.confirm(
      `Envoyer l'annonce de la mise à jour de « ${data.product.name} » à ${data.recipients} client${data.recipients > 1 ? 's' : ''} ?`,
    );
    if (ok) announce.mutate();
  };

  const sending = data?.history.some((a) => a.status === 'sending') ?? false;

  return (
    <section className="mt-8 space-y-4 rounded-lg border p-4">
      <div>
        <h2 className="text-sm font-semibold">Annoncer la mise à jour</h2>
        <p className="text-sm text-muted-foreground">
          Après avoir publié le nouveau fichier, prévenez vos clients par e-mail. Ceux qui ont déjà ce produit reçoivent un nouveau lien de
          téléchargement ; les autres, un lien vers la fiche. Chaque e-mail contient un lien pour ne plus recevoir ces annonces.
        </p>
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Chargement...</p>}
      {isError && <p className="text-sm text-red-600">Impossible de charger les annonces. Rechargez la page.</p>}

      {data && (
        <>
          <p className="text-sm">
            <strong>{data.recipients}</strong> client{data.recipients > 1 ? 's' : ''} à prévenir
            <span className="text-muted-foreground">
              {' '}
              · {data.buyers} {data.buyers > 1 ? 'ont' : 'a'} déjà ce produit
              {data.unsubscribed > 0 && <> · {data.unsubscribed} désinscrit{data.unsubscribed > 1 ? 's' : ''}</>}
            </span>
          </p>

          {!data.product.isActive && (
            <p className="rounded-md bg-yellow-50 px-3 py-2 text-sm text-yellow-800 dark:bg-yellow-950 dark:text-yellow-200">
              Le produit est hors ligne : activez-le avant d'annoncer sa mise à jour.
            </p>
          )}

          <div>
            <label htmlFor="announcement-message" className="mb-1 block text-sm font-medium">
              Nouveautés de cette version (facultatif)
            </label>
            <textarea
              id="announcement-message"
              rows={4}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Ex. : nouveaux films ajoutés, lecture plus rapide, correction de bugs…"
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary"
            />
            <p className="mt-1 text-xs text-muted-foreground">Affiché tel quel dans l'e-mail. {message.length}/2000</p>
          </div>

          <button
            type="button"
            onClick={send}
            disabled={announce.isPending || sending || !data.product.isActive || data.recipients === 0}
            className="rounded-md bg-orange-600 px-5 py-2 text-sm font-medium text-white hover:bg-orange-700 disabled:opacity-50"
          >
            {announce.isPending
              ? 'Préparation...'
              : sending
                ? 'Envoi en cours...'
                : `Annoncer la mise à jour à ${data.recipients} client${data.recipients > 1 ? 's' : ''}`}
          </button>

          {data.history.length > 0 && (
            <div>
              <h3 className="mb-2 text-xs font-semibold uppercase text-muted-foreground">Annonces envoyées</h3>
              <ul className="space-y-2">
                {data.history.map((a) => (
                  <li key={a.id} className="rounded-md bg-muted/40 px-3 py-2 text-sm">
                    <p>
                      {formatDate(a.createdAt)} ·{' '}
                      {a.status === 'sending' ? (
                        <span className="font-medium text-yellow-700 dark:text-yellow-300">envoi en cours ({a.recipients} destinataires)</span>
                      ) : (
                        <span>
                          {a.sent} envoyé{a.sent > 1 ? 's' : ''} sur {a.recipients}
                          {a.failed > 0 && <span className="text-red-600"> · {a.failed} échec{a.failed > 1 ? 's' : ''}</span>}
                        </span>
                      )}
                    </p>
                    {a.message && <p className="mt-1 line-clamp-2 whitespace-pre-line text-muted-foreground">{a.message}</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
