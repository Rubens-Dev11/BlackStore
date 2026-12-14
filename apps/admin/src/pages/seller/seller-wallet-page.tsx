import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatFcfa } from '@/lib/format';
import { notify } from '@/lib/toast';
import {
  OPERATOR_LABELS,
  TONE_CLASSES,
  WITHDRAWAL_STATUS_LABELS,
  estimatePayoutFee,
  formatDelay,
  type MobileMoneyOperator,
  type PayoutInfo,
  type WalletEntry,
  type WalletSummary,
  type Withdrawal,
} from '@/lib/seller-api';
import { useAuthStore } from '@/stores/use-auth-store';
import { apiErrorMessage, BUTTON_CLASS, INPUT_CLASS } from '@/components/form-field';
import { PinField } from '@/components/pin-field';
import { pinLockedUntil } from '@/lib/pin';

const formatDate = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Où en est un retrait en cours, en une phrase. */
function withdrawalProgress(w: Withdrawal): string {
  if (w.status === 'processing') return 'envoi en cours par SasPay : l’argent arrive en général en quelques minutes.';
  if (w.sendAfter === null) return w.waitReason ?? 'l’équipe BlackStore vérifie la demande et vous paie sous 72 heures.';
  if (new Date(w.sendAfter).getTime() > Date.now()) return `envoi automatique par SasPay le ${formatDateTime(w.sendAfter)}.${w.waitReason ? ` ${w.waitReason}` : ''}`;
  return 'envoi automatique par SasPay dans quelques instants.';
}

function Card({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border bg-background p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-bold">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Libellé d'un mouvement du portefeuille. */
function describe(entry: WalletEntry): string {
  switch (entry.type) {
    case 'sale':
      return `Vente : ${entry.productName ?? 'produit'}${entry.orderNumber ? ` (${entry.orderNumber})` : ''}`;
    case 'refund':
      return `Remboursement : ${entry.productName ?? 'produit'}${entry.orderNumber ? ` (${entry.orderNumber})` : ''}`;
    case 'withdrawal':
      return `Retrait vers ${entry.withdrawal ? OPERATOR_LABELS[entry.withdrawal.operator] : 'Mobile Money'}`;
    case 'withdrawal_reversal':
      return entry.withdrawal?.status === 'cancelled' ? 'Retrait annulé : montant restitué' : 'Retrait refusé : montant restitué';
  }
}

export function SellerWalletPage() {
  const queryClient = useQueryClient();
  const { accessToken } = useAuthStore();
  const [page, setPage] = useState(1);
  const { data: wallet, isLoading, isError } = useQuery({
    queryKey: ['seller-wallet'],
    queryFn: () => api.get<WalletSummary>('/seller/wallet', accessToken),
  });
  const { data: history } = useQuery({
    queryKey: ['seller-wallet-entries', page],
    queryFn: () => api.get<{ page: number; totalPages: number; entries: WalletEntry[] }>(`/seller/wallet/entries?page=${page}`, accessToken),
  });
  const { data: withdrawals = [] } = useQuery({
    queryKey: ['seller-withdrawals'],
    queryFn: () => api.get<Withdrawal[]>('/seller/wallet/withdrawals', accessToken),
  });

  const { data: payoutInfo } = useQuery({
    queryKey: ['seller-payout-info'],
    queryFn: () => api.get<PayoutInfo>('/seller/wallet/payout-info', accessToken),
  });
  // Un retrait en cours se met à jour tout seul (envoi automatique, confirmation de SasPay).
  const openWithdrawal = wallet?.pendingWithdrawal ?? null;
  useEffect(() => {
    if (!openWithdrawal || (openWithdrawal.status === 'pending' && openWithdrawal.sendAfter === null)) return;
    const timer = setInterval(() => {
      queryClient.invalidateQueries({ queryKey: ['seller-wallet'] });
      queryClient.invalidateQueries({ queryKey: ['seller-withdrawals'] });
    }, 15_000);
    return () => clearInterval(timer);
  }, [openWithdrawal, queryClient]);

  const [form, setForm] = useState({ amount: '', operator: 'orange' as MobileMoneyOperator, phone: '', accountName: '', pin: '' });
  const [sending, setSending] = useState(false);

  // Formulaire prérempli : tout le solde retirable (multiple de 5), numéro du compte, nom vérifié.
  useEffect(() => {
    if (!wallet) return;
    setForm((prev) => ({
      ...prev,
      amount: prev.amount || String(Math.floor(wallet.balance.withdrawable / 5) * 5 || ''),
      phone: prev.phone || wallet.defaultPhone || '',
      accountName: prev.accountName || wallet.identity.fullName || '',
    }));
  }, [wallet]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['seller-wallet'] });
    queryClient.invalidateQueries({ queryKey: ['seller-wallet-entries'] });
    queryClient.invalidateQueries({ queryKey: ['seller-withdrawals'] });
  };

  const requestWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(form.amount.replace(/\s/g, ''));
    if (!Number.isInteger(amount) || amount <= 0) return notify.error('Indiquez un montant en FCFA');
    if (amount % 5 !== 0) return notify.error('Le montant doit être un multiple de 5 FCFA');
    if (form.pin.length !== 6) return notify.error('Saisissez votre code PIN (6 chiffres)');
    setSending(true);
    try {
      const created = await api.post<Withdrawal>('/seller/wallet/withdrawals', { ...form, amount }, accessToken);
      notify.success(`Demande de retrait envoyée : ${withdrawalProgress(created)}`);
      setForm((prev) => ({ ...prev, amount: '', pin: '' }));
      refresh();
    } catch (err) {
      notify.error(apiErrorMessage(err));
      // Code faux : on l'efface, et le blocage éventuel (5 erreurs) s'affiche.
      setForm((prev) => ({ ...prev, pin: '' }));
      queryClient.invalidateQueries({ queryKey: ['seller-wallet'] });
    } finally {
      setSending(false);
    }
  };

  const cancel = async (id: string) => {
    if (!window.confirm('Annuler cette demande de retrait ? Le montant reviendra dans votre solde.')) return;
    try {
      await api.post<Withdrawal>(`/seller/wallet/withdrawals/${id}/cancel`, {}, accessToken);
      notify.success('Retrait annulé : le montant est revenu dans votre solde');
      // Le montant se remplit à nouveau avec tout le solde retirable.
      setForm((prev) => ({ ...prev, amount: '' }));
      refresh();
    } catch (err) {
      notify.error(apiErrorMessage(err));
    }
  };

  if (isLoading) return <p className="text-sm text-muted-foreground">Chargement...</p>;
  if (isError || !wallet) return <p className="text-sm text-red-600">Impossible de charger vos gains. Rechargez la page.</p>;

  const { balance, stats, settings } = wallet;
  const pinLock = pinLockedUntil(wallet.pin.lockedUntil);

  return (
    <div className="max-w-4xl space-y-6">
      <h1 className="text-2xl font-bold">Mes gains</h1>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card label="Retirable maintenant" value={formatFcfa(balance.withdrawable)} />
        <Card
          label="En attente"
          value={formatFcfa(balance.pending)}
          hint={
            wallet.nextRelease
              ? `Délai de sécurité de ${settings.holdDays} jours ; prochain déblocage le ${formatDate(wallet.nextRelease.date)}`
              : `Chaque vente devient retirable ${settings.holdDays} jours après le paiement.`
          }
        />
        <Card label="Déjà retiré" value={formatFcfa(stats.withdrawn)} />
      </div>
      {balance.blocked > 0 && (
        <p className="rounded-md border border-yellow-300 bg-yellow-50 px-3 py-2 text-sm text-yellow-900 dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-200">
          <strong>{formatFcfa(balance.blocked)}</strong> sont bloqués par {wallet.openDisputes > 1 ? `${wallet.openDisputes} litiges` : 'un litige'} en
          cours, jusqu'à la décision de BlackStore.{' '}
          <Link to="/vendeur/litiges" className="font-medium underline">
            Voir mes litiges
          </Link>
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {stats.salesCount} vente{stats.salesCount > 1 ? 's' : ''} pour {formatFcfa(stats.grossSales)} ; commissions BlackStore :{' '}
        {formatFcfa(stats.commissions)} ; vos gains : <strong className="text-foreground">{formatFcfa(stats.netEarnings)}</strong>. Commission
        actuelle : {settings.commissionRate} % par vente.
      </p>

      <section className="space-y-4 rounded-lg border bg-background p-4">
        <h2 className="text-sm font-semibold">Retirer mes gains</h2>
        {wallet.pendingWithdrawal ? (
          <div className={`flex flex-wrap items-center justify-between gap-3 rounded-md border px-4 py-3 text-sm ${TONE_CLASSES.yellow}`}>
            <span>
              Retrait de <strong>{formatFcfa(wallet.pendingWithdrawal.amount)}</strong> vers {OPERATOR_LABELS[wallet.pendingWithdrawal.operator]}{' '}
              ({wallet.pendingWithdrawal.phone}), demandé le {formatDate(wallet.pendingWithdrawal.createdAt)} : {withdrawalProgress(wallet.pendingWithdrawal)}
            </span>
            {wallet.pendingWithdrawal.status === 'pending' && (
              <button type="button" onClick={() => cancel(wallet.pendingWithdrawal!.id)} className="rounded-md border border-current px-3 py-1 text-xs">
                Annuler
              </button>
            )}
          </div>
        ) : wallet.identity.status !== 'approved' ? (
          <p className="text-sm">
            {wallet.blocker}{' '}
            <Link to="/vendeur/identite" className="font-medium text-primary hover:underline">Vérifier mon identité</Link>
          </p>
        ) : !wallet.canWithdraw ? (
          <p className="text-sm text-muted-foreground">{wallet.blocker} Vous avez {formatFcfa(balance.withdrawable)} retirables.</p>
        ) : !wallet.pin.set ? (
          <p className="text-sm">
            Pour protéger vos gains, chaque retrait se confirme avec un code PIN à 6 chiffres. Créez-le d'abord.{' '}
            <Link to="/vendeur/compte#code-pin" className="font-medium text-primary hover:underline">Créer mon code PIN</Link>
          </p>
        ) : pinLock ? (
          <p className={`rounded-md border px-4 py-3 text-sm ${TONE_CLASSES.yellow}`}>
            Code PIN bloqué jusqu'à {pinLock} après 5 codes faux. Vous l'avez oublié ?{' '}
            <Link to="/vendeur/compte#code-pin" className="font-medium underline">Choisir un nouveau code</Link>
          </p>
        ) : (
          <form onSubmit={requestWithdrawal} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="amount" className="mb-1 block text-sm font-medium">Montant (FCFA)</label>
                <input id="amount" inputMode="numeric" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} className={INPUT_CLASS} />
                <p className="mt-1 text-xs text-muted-foreground">
                  De {formatFcfa(settings.minWithdrawal)} à {formatFcfa(balance.withdrawable)}, multiple de 5.
                </p>
              </div>
              <div>
                <label htmlFor="operator" className="mb-1 block text-sm font-medium">Opérateur</label>
                <select id="operator" value={form.operator} onChange={(e) => setForm({ ...form, operator: e.target.value as MobileMoneyOperator })} className={INPUT_CLASS}>
                  <option value="orange">Orange Money</option>
                  <option value="mtn">MTN Mobile Money</option>
                </select>
              </div>
              <div>
                <label htmlFor="phone" className="mb-1 block text-sm font-medium">Numéro Mobile Money</label>
                <input id="phone" type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={INPUT_CLASS} />
              </div>
              <div>
                <label htmlFor="accountName" className="mb-1 block text-sm font-medium">Nom du titulaire du compte</label>
                <input id="accountName" value={form.accountName} onChange={(e) => setForm({ ...form, accountName: e.target.value })} className={INPUT_CLASS} />
              </div>
            </div>
            {(() => {
              const amount = Number(form.amount.replace(/\s/g, ''));
              const fee = estimatePayoutFee(amount, payoutInfo?.fees[form.operator]);
              return (
                <div className="space-y-1 text-xs text-muted-foreground">
                  <p>
                    Le compte Mobile Money doit être à votre nom, celui de votre pièce d'identité.{' '}
                    {payoutInfo?.automatic
                      ? 'L’argent part automatiquement par SasPay, en général en quelques minutes.'
                      : 'L’équipe BlackStore vérifie la demande et envoie l’argent sous 72 heures.'}
                  </p>
                  {fee !== null && amount > fee && (
                    <p>
                      Frais d'envoi SasPay ({OPERATOR_LABELS[form.operator]}), déduits du montant : environ {formatFcfa(fee)}. Vous recevrez environ{' '}
                      <strong className="text-foreground">{formatFcfa(amount - fee)}</strong>.
                    </p>
                  )}
                  {payoutInfo?.automatic && (
                    <p>
                      Par sécurité, le premier retrait vers un nouveau numéro, et tout retrait qui suit un changement de mot de passe ou de code PIN,
                      part {formatDelay(payoutInfo.delayHours)} après la demande. Vous êtes prévenu par e-mail et pouvez l'annuler d'ici là.
                    </p>
                  )}
                </div>
              );
            })()}
            <PinField
              id="withdrawalPin"
              label="Code PIN"
              value={form.pin}
              onChange={(pin) => setForm({ ...form, pin })}
              hint="Les 6 chiffres choisis dans « Mon compte ». 5 erreurs d’affilée le bloquent 30 minutes."
            />
            <button type="submit" disabled={sending} className={BUTTON_CLASS}>
              {sending ? 'Envoi...' : 'Demander le retrait'}
            </button>
          </form>
        )}
      </section>

      {withdrawals.length > 0 && (
        <section className="space-y-3 rounded-lg border bg-background p-4">
          <h2 className="text-sm font-semibold">Mes retraits</h2>
          <ul className="divide-y text-sm">
            {withdrawals.map((w) => {
              const status = WITHDRAWAL_STATUS_LABELS[w.status];
              return (
                <li key={w.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    {formatDate(w.createdAt)} — <strong>{formatFcfa(w.amount)}</strong> vers {OPERATOR_LABELS[w.operator]} ({w.phone})
                    {w.status === 'rejected' && w.adminNote && <span className="block text-xs text-red-700 dark:text-red-400">Motif : {w.adminNote}</span>}
                    {(w.status === 'pending' || w.status === 'processing') && (
                      <span className="block text-xs text-muted-foreground">{withdrawalProgress(w)}</span>
                    )}
                    {w.status === 'paid' && w.fee !== null && w.netAmount !== null && (
                      <span className="block text-xs text-muted-foreground">
                        Frais SasPay {formatFcfa(w.fee)} : {formatFcfa(w.netAmount)} reçus
                      </span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${TONE_CLASSES[status.tone]}`}>{status.label}</span>
                    {w.status === 'paid' && (
                      <Link to={`/vendeur/gains/recus/${w.id}`} className="text-xs text-primary hover:underline">
                        Reçu
                      </Link>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="space-y-3 rounded-lg border bg-background p-4">
        <h2 className="text-sm font-semibold">Historique des mouvements</h2>
        {!history || history.entries.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun mouvement pour l'instant : vos ventes payées apparaîtront ici.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Mouvement</th>
                  <th className="py-2 pr-3 text-right">Montant</th>
                  <th className="py-2">Disponibilité</th>
                </tr>
              </thead>
              <tbody>
                {history.entries.map((entry) => (
                  <tr key={entry.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{formatDate(entry.createdAt)}</td>
                    <td className="py-2 pr-3">
                      {describe(entry)}
                      {entry.type === 'sale' && entry.grossAmount !== null && (
                        <span className="block text-xs text-muted-foreground">
                          Prix {formatFcfa(entry.grossAmount)} − commission {entry.commissionRate} % ({formatFcfa(entry.commission ?? 0)})
                        </span>
                      )}
                    </td>
                    <td className={`whitespace-nowrap py-2 pr-3 text-right font-medium ${entry.amount < 0 ? 'text-red-700 dark:text-red-400' : 'text-green-700 dark:text-green-400'}`}>
                      {entry.amount > 0 ? '+' : ''}
                      {formatFcfa(entry.amount)}
                    </td>
                    <td className="whitespace-nowrap py-2 text-xs text-muted-foreground">
                      {entry.dispute ? (
                        <Link to="/vendeur/litiges" className="font-medium text-yellow-700 underline dark:text-yellow-300" title={`Litige ${entry.dispute.reference}`}>
                          Bloqué (litige)
                        </Link>
                      ) : entry.available ? (
                        'Disponible'
                      ) : (
                        `Le ${formatDate(entry.availableAt)}`
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {history && history.totalPages > 1 && (
          <div className="flex items-center gap-2 text-sm">
            <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">
              Précédent
            </button>
            <span className="text-muted-foreground">Page {history.page} sur {history.totalPages}</span>
            <button type="button" disabled={page >= history.totalPages} onClick={() => setPage(page + 1)} className="rounded-md border px-3 py-1 disabled:opacity-50">
              Suivant
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
