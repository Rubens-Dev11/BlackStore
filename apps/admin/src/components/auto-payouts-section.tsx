import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatFcfa } from '@/lib/format';
import { notify } from '@/lib/toast';
import { useAuthStore } from '@/stores/use-auth-store';
import { apiErrorMessage, BUTTON_CLASS, INPUT_CLASS } from '@/components/form-field';
import { OPERATOR_LABELS, PAYOUT_STATUS_LABELS, TONE_CLASSES, formatDelay, type PayoutView } from '@/lib/seller-api';
import { PayoutActions } from '@/components/payout-actions';

interface PayoutStatus {
  configured: boolean;
  mode: 'live' | 'sandbox' | 'local' | null;
  settings: {
    autoPayouts: boolean;
    autoPayoutSellerDaily: number;
    autoPayoutDailyTotal: number;
    paused: { at: string; reason: string | null } | null;
  };
  automatic: boolean;
  securityDelayHours: number;
  balance: { available: number | null; pending: number | null; frozen: boolean } | null;
  balanceError: string | null;
  networks: { orange: boolean | null; mtn: boolean | null };
  last24h: { count: number; amount: number };
  withdrawals: { waitingForAdmin: number; scheduled: number };
  recent: Array<PayoutView & { who: string | null }>;
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const parseFcfa = (value: string) => Number(value.replace(/[\s  ]/g, ''));

/**
 * Envoi automatique des retraits par SasPay : interrupteur, plafonds sur 24 heures, pause après une
 * anomalie, solde du compte SasPay et derniers envois (retraits et remboursements).
 */
export function AutoPayoutsSection() {
  const queryClient = useQueryClient();
  const { accessToken } = useAuthStore();
  const { data: status, isLoading, isError } = useQuery({
    queryKey: ['admin-payouts-status'],
    queryFn: () => api.get<PayoutStatus>('/admin/payouts/status', accessToken),
    refetchInterval: 30_000,
  });
  const [limits, setLimits] = useState({ seller: '', total: '' });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (status) setLimits({ seller: String(status.settings.autoPayoutSellerDaily), total: String(status.settings.autoPayoutDailyTotal) });
  }, [status]);

  const save = async (autoPayouts: boolean) => {
    const payload = { autoPayouts, autoPayoutSellerDaily: parseFcfa(limits.seller), autoPayoutDailyTotal: parseFcfa(limits.total) };
    if (!Number.isInteger(payload.autoPayoutSellerDaily) || !Number.isInteger(payload.autoPayoutDailyTotal)) {
      return notify.error('Indiquez les deux plafonds en FCFA, sans virgule');
    }
    setSaving(true);
    try {
      const saved = await api.put<PayoutStatus>('/admin/payouts/settings', payload, accessToken);
      queryClient.setQueryData(['admin-payouts-status'], saved);
      queryClient.invalidateQueries({ queryKey: ['admin-withdrawals'] });
      notify.success(
        autoPayouts
          ? 'Envoi automatique actif : les retraits partent tout seuls par SasPay, dans les limites réglées'
          : 'Envoi automatique arrêté : les retraits attendent votre décision dans « Retraits »',
      );
    } catch (err) {
      notify.error(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) return null;
  if (isError || !status) return <p className="text-sm text-red-600">Impossible de lire l'état des envois SasPay. Rechargez la page.</p>;

  const { settings } = status;
  const networkLabel = (value: boolean | null) => (value === null ? 'inconnu' : value ? 'disponible' : 'indisponible');

  return (
    <section className="space-y-4 rounded-lg border bg-background p-4">
      <div>
        <h2 className="text-lg font-semibold">Envoi automatique des retraits</h2>
        <p className="text-sm text-muted-foreground">
          Quand il est actif, un retrait demandé par un vendeur part tout seul par SasPay vers son Orange Money ou son MTN MoMo, en général en
          quelques minutes. Les frais d'envoi de SasPay sont déduits du montant reçu par le vendeur.
        </p>
      </div>

      {settings.paused && (
        <div className={`space-y-2 rounded-md border p-3 text-sm ${TONE_CLASSES.red}`}>
          <p>
            <strong>En pause depuis le {formatDate(settings.paused.at)}</strong> : {settings.paused.reason}. Aucun retrait ne part tout seul ; ils
            attendent dans « Retraits ».
          </p>
          <p>Corrigez le problème (souvent dans le tableau de bord SasPay), puis réactivez.</p>
          <button type="button" disabled={saving} onClick={() => save(true)} className={BUTTON_CLASS}>
            Réactiver l'envoi automatique
          </button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">État</p>
          <p className="mt-1 font-semibold">{status.automatic ? 'Actif' : settings.paused ? 'En pause' : 'Arrêté'}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {status.withdrawals.scheduled} programmé{status.withdrawals.scheduled > 1 ? 's' : ''}, {status.withdrawals.waitingForAdmin} à décider
          </p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Solde SasPay disponible</p>
          <p className="mt-1 font-semibold">
            {status.balance ? (status.balance.available !== null ? formatFcfa(status.balance.available) : '—') : status.configured ? '—' : 'SasPay non installé'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {status.balanceError ?? (status.balance?.frozen ? 'Solde gelé par SasPay : aucun envoi possible.' : 'L’argent des ventes, d’où partent les envois.')}
          </p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Envois des dernières 24 h</p>
          <p className="mt-1 font-semibold">{formatFcfa(status.last24h.amount)}</p>
          <p className="mt-1 text-xs text-muted-foreground">{status.last24h.count} envoi{status.last24h.count > 1 ? 's' : ''} réussi{status.last24h.count > 1 ? 's' : ''}</p>
        </div>
        <div className="rounded-lg border p-3">
          <p className="text-xs text-muted-foreground">Envois chez SasPay</p>
          <p className="mt-1 text-sm">Orange Money : {networkLabel(status.networks.orange)}</p>
          <p className="text-sm">MTN MoMo : {networkLabel(status.networks.mtn)}</p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="sellerDaily" className="mb-1 block text-sm font-medium">Plafond par vendeur sur 24 heures (FCFA)</label>
          <input id="sellerDaily" inputMode="numeric" value={limits.seller} onChange={(e) => setLimits({ ...limits, seller: e.target.value })} className={INPUT_CLASS} />
          <p className="mt-1 text-xs text-muted-foreground">Au-delà, le retrait attend votre clic « Envoyer par SasPay ».</p>
        </div>
        <div>
          <label htmlFor="dailyTotal" className="mb-1 block text-sm font-medium">Plafond de toute la marketplace sur 24 heures (FCFA)</label>
          <input id="dailyTotal" inputMode="numeric" value={limits.total} onChange={(e) => setLimits({ ...limits, total: e.target.value })} className={INPUT_CLASS} />
          <p className="mt-1 text-xs text-muted-foreground">Protège le compte SasPay si quelque chose tourne mal.</p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {settings.autoPayouts && !settings.paused ? (
          <>
            <button type="button" disabled={saving} onClick={() => save(true)} className={BUTTON_CLASS}>
              {saving ? 'Enregistrement...' : 'Enregistrer les plafonds'}
            </button>
            <button type="button" disabled={saving} onClick={() => save(false)} className="rounded-md border px-4 py-2 text-sm hover:bg-muted disabled:opacity-50">
              Arrêter l'envoi automatique
            </button>
          </>
        ) : (
          !settings.paused && (
            <button type="button" disabled={saving || !status.configured} onClick={() => save(true)} className={BUTTON_CLASS}>
              {saving ? 'Enregistrement...' : 'Activer l’envoi automatique'}
            </button>
          )
        )}
      </div>

      <div className="space-y-1 rounded-md border p-3 text-sm">
        <p className="font-medium">Protections</p>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>Compte vendeur validé, identité vérifiée et code PIN demandés pour chaque retrait.</li>
          <li>Premier retrait vers un nouveau numéro : il part {formatDelay(status.securityDelayHours)} après la demande ; le vendeur est prévenu par e-mail et peut l'annuler.</li>
          <li>Après un changement de mot de passe ou de code PIN : les retraits attendent {formatDelay(status.securityDelayHours)}.</li>
          <li>Titulaire du compte différent du nom de la pièce d'identité, compte suspendu ou plafond dépassé : le retrait attend votre décision.</li>
          <li>Un retrait n'est « payé » qu'après la confirmation de SasPay ; un envoi interrompu est redemandé sans jamais partir deux fois.</li>
          <li>Un réglage refusé par SasPay ou 3 échecs d'affilée mettent l'envoi automatique en pause, et vous êtes prévenu par e-mail.</li>
        </ul>
      </div>

      <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer font-medium">À régler une fois chez SasPay</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
          <li>Faire activer les envois d'argent (« payouts ») sur votre compte marchand.</li>
          <li>Vérifier que la clé installée sur le serveur a le droit d'envoyer (droit PAYOUT ou BOTH).</li>
          <li>Autoriser l'adresse IP du serveur BlackStore dans la liste blanche des envois (rubrique IP du tableau de bord).</li>
        </ol>
      </details>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Derniers envois</h3>
        {status.recent.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun envoi pour l'instant.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Pour</th>
                  <th className="px-3 py-2">Vers</th>
                  <th className="px-3 py-2 text-right">Montant</th>
                  <th className="px-3 py-2">État</th>
                </tr>
              </thead>
              <tbody>
                {status.recent.map((p) => {
                  const label = PAYOUT_STATUS_LABELS[p.status];
                  return (
                    <tr key={p.id} className="border-b last:border-0 align-top">
                      <td className="whitespace-nowrap px-3 py-2">{formatDate(p.createdAt)}</td>
                      <td className="px-3 py-2">
                        {p.kind === 'withdrawal' ? 'Retrait' : 'Remboursement'}
                        {p.who && <span className="block text-xs text-muted-foreground">{p.who}</span>}
                        <span className="block text-xs text-muted-foreground">{p.trigger === 'auto' ? 'automatique' : 'par l’admin'}</span>
                      </td>
                      <td className="px-3 py-2">
                        {OPERATOR_LABELS[p.operator]}
                        <span className="block font-mono text-xs">{p.phone}</span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        {formatFcfa(p.amount)}
                        {p.fee !== null && <span className="block text-xs text-muted-foreground">frais {formatFcfa(p.fee)}</span>}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[label.tone]}`}>{label.label}</span>
                        {p.reference && <span className="block font-mono text-xs">{p.reference}</span>}
                        {p.error && <span className="block text-xs text-muted-foreground">{p.error}</span>}
                        <span className="mt-1 block">
                          <PayoutActions payout={p} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
