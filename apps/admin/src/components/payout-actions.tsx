import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { notify } from '@/lib/toast';
import { useAuthStore } from '@/stores/use-auth-store';
import { apiErrorMessage } from '@/components/form-field';
import { PAYOUT_STATUS_LABELS, type PayoutView } from '@/lib/seller-api';

const BUTTON = 'rounded-md border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50';

/**
 * Actions sur un envoi SasPay pas encore terminé : revérifier auprès de SasPay et, pour une demande restée
 * sans réponse, l'abandonner (après vérification dans le tableau de bord SasPay).
 */
export function PayoutActions({ payout }: { payout: Pick<PayoutView, 'id' | 'status'> }) {
  const queryClient = useQueryClient();
  const { accessToken } = useAuthStore();
  const [busy, setBusy] = useState(false);
  if (payout.status !== 'pending' && payout.status !== 'sending') return null;

  const refresh = () => {
    for (const key of ['admin-withdrawals', 'admin-wallet-summary', 'admin-disputes', 'admin-payouts-status']) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };
  const run = async (path: 'check' | 'abandon') => {
    setBusy(true);
    try {
      const result = await api.post<PayoutView>(`/admin/payouts/${payout.id}/${path}`, {}, accessToken);
      notify.success(
        path === 'abandon'
          ? 'Envoi abandonné : vous pouvez le refaire ou payer à la main.'
          : `État chez SasPay : ${PAYOUT_STATUS_LABELS[result.status].label.toLowerCase()}`,
      );
    } catch (err) {
      notify.error(apiErrorMessage(err));
    } finally {
      setBusy(false);
      refresh();
    }
  };

  return (
    <span className="inline-flex flex-wrap gap-1">
      <button type="button" disabled={busy} onClick={() => run('check')} className={BUTTON}>
        Revérifier
      </button>
      {payout.status === 'sending' && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                `Abandonner cet envoi resté sans réponse ?\n\nÀ faire seulement après avoir vérifié dans le tableau de bord SasPay qu'aucun envoi n'est parti (clé d'idempotence : ${payout.id}). Sinon l'argent pourrait partir deux fois.`,
              )
            ) {
              void run('abandon');
            }
          }}
          className={`${BUTTON} text-red-700 dark:text-red-400`}
        >
          Abandonner
        </button>
      )}
    </span>
  );
}
