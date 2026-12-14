import { useQuery } from '@tanstack/react-query';
import { Copy } from 'lucide-react';
import { api } from '@/lib/api';
import { notify } from '@/lib/toast';
import { useAuthStore } from '@/stores/use-auth-store';
import { BUTTON_CLASS } from '@/components/form-field';
import { AutoPayoutsSection } from '@/components/auto-payouts-section';

interface PaymentStatus {
  provider: string;
  configured: boolean;
  keyMissing: boolean;
  mode: 'live' | 'sandbox' | 'local' | null;
  problem: string | null;
  credentials: 'ok' | 'refused' | 'unreachable' | 'not_configured';
  webhookUrl: string;
  webhookEvents: string[];
  webhookSecret: boolean;
  lastWebhook: { at: string; event: string } | null;
  last30Days: { opened: number; paid: number; pending: number; unpaid: number; duplicates: number };
  duplicates: Array<{ orderNumber: string; buyerEmail: string; amount: number; sessionId: string; reference: string | null; at: string }>;
}

const MODE_LABELS: Record<NonNullable<PaymentStatus['mode']>, string> = {
  live: 'Argent réel',
  sandbox: 'Essai (bac à sable)',
  local: 'Faux SasPay (essais locaux)',
};

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const formatFcfa = (n: number) => `${n.toLocaleString('fr-FR')} FCFA`;

function Card({ title, value, hint, warn }: { title: string; value: string; hint: string; warn?: boolean }) {
  return (
    <div className={`rounded-lg border bg-background p-4 ${warn ? 'border-yellow-400' : ''}`}>
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="mt-1 font-semibold">{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

const BOX = {
  ok: 'border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950 dark:text-green-100',
  warn: 'border-yellow-300 bg-yellow-50 text-yellow-900 dark:border-yellow-800 dark:bg-yellow-950 dark:text-yellow-100',
  error: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950 dark:text-red-100',
};

function summary(status: PaymentStatus): { tone: keyof typeof BOX; text: string } {
  if (!status.configured && !status.keyMissing) {
    return { tone: 'error', text: `Paiement en ligne désactivé : ${status.problem ?? 'configuration refusée'}` };
  }
  if (!status.configured) {
    return {
      tone: 'warn',
      text: "Pas encore activé : la clé SasPay n'est pas installée sur le serveur. Les produits gratuits fonctionnent ; pour un produit payant, l'acheteur voit « Le paiement en ligne n'est pas encore disponible ».",
    };
  }
  if (status.credentials === 'refused') return { tone: 'error', text: 'SasPay refuse la clé installée (absente, expirée, révoquée ou sans droit d’encaissement). Générez-en une nouvelle dans le tableau de bord SasPay.' };
  if (status.credentials === 'unreachable') return { tone: 'warn', text: 'SasPay ne répond pas pour le moment. Les paiements reprendront dès son retour ; les commandes en attente seront vérifiées automatiquement.' };
  if (!status.webhookSecret) {
    return { tone: 'warn', text: "Les paiements fonctionnent, mais les notifications de SasPay ne sont pas réglées : chaque paiement est vérifié toutes les 30 secondes au lieu d'être confirmé tout de suite." };
  }
  if (status.mode !== 'live') return { tone: 'warn', text: 'Mode essai : les paiements ne sont pas réels. Ne laissez pas ce mode sur le site public.' };
  return { tone: 'ok', text: 'Tout va bien : les acheteurs paient en argent réel et chaque paiement est confirmé par SasPay avant la livraison.' };
}

/** Paiement en ligne SasPay : état de la clé, notifications à régler chez SasPay, paiements en double. */
export function PaymentsPage() {
  const { accessToken } = useAuthStore();
  const { data: status, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: ['admin-payments-status'],
    queryFn: () => api.get<PaymentStatus>('/admin/payments/status', accessToken),
  });

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      notify.success('Adresse copiée.');
    } catch {
      notify.error('Copie impossible : sélectionnez l’adresse à la main.');
    }
  };

  if (isLoading) return <p className="p-6 text-sm text-muted-foreground">Chargement...</p>;
  if (isError || !status) return <p className="p-6 text-sm text-red-600">Impossible de lire l'état du paiement en ligne. Rechargez la page.</p>;

  const { tone, text } = summary(status);
  const credentialLabel = { ok: 'Acceptée par SasPay', refused: 'Refusée par SasPay', unreachable: 'SasPay injoignable', not_configured: 'Pas installée' }[status.credentials];

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Paiement en ligne</h1>
          <p className="text-sm text-muted-foreground">
            Les acheteurs paient sur la page sécurisée de SasPay (Orange Money, MTN Mobile Money). Une commande n'est livrée qu'après la
            confirmation du paiement par SasPay, jamais sur la seule parole du navigateur.
          </p>
        </div>
        <button type="button" onClick={() => refetch()} disabled={isFetching} className={BUTTON_CLASS}>
          {isFetching ? 'Vérification...' : 'Revérifier'}
        </button>
      </div>

      <p className={`rounded-lg border p-4 text-sm ${BOX[tone]}`}>{text}</p>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card title="Mode" value={status.mode ? MODE_LABELS[status.mode] : 'Désactivé'} hint="Choisi par la clé : sk_live_ pour l'argent réel, sk_test_ pour les essais." warn={status.mode !== 'live'} />
        <Card title="Clé SasPay" value={credentialLabel} hint="Installée sur le serveur, jamais affichée ici." warn={status.credentials !== 'ok'} />
        <Card
          title="Notifications"
          value={status.webhookSecret ? (status.lastWebhook ? `Reçue le ${formatDate(status.lastWebhook.at)}` : 'Réglées, aucune reçue') : 'Pas réglées'}
          hint={status.lastWebhook ? `Dernière : ${status.lastWebhook.event} (depuis le dernier redémarrage)` : 'Sans elles, chaque paiement est vérifié toutes les 30 secondes.'}
          warn={!status.webhookSecret}
        />
        <Card
          title="30 derniers jours"
          value={`${status.last30Days.paid} payé${status.last30Days.paid > 1 ? 's' : ''} sur ${status.last30Days.opened}`}
          hint={`${status.last30Days.pending} en cours, ${status.last30Days.unpaid} abandonné${status.last30Days.unpaid > 1 ? 's' : ''} ou expiré${status.last30Days.unpaid > 1 ? 's' : ''}`}
        />
      </div>

      <section className="space-y-3 rounded-lg border bg-background p-4">
        <h2 className="text-lg font-semibold">Notifications à déclarer chez SasPay</h2>
        <p className="text-sm text-muted-foreground">
          Dans le tableau de bord SasPay, rubrique Développeur puis Webhooks : créez un webhook avec cette adresse et ces événements, puis gardez le
          secret de signature (SasPay ne l'affiche qu'une fois) pour l'installer sur le serveur.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 break-all rounded-md border bg-muted px-3 py-2 text-sm">{status.webhookUrl}</code>
          <button type="button" onClick={() => copy(status.webhookUrl)} className="inline-flex items-center gap-1 rounded-md border px-3 py-2 text-sm hover:bg-muted">
            <Copy className="h-4 w-4" /> Copier
          </button>
        </div>
        <p className="text-sm">
          Événements : {status.webhookEvents.map((e, i) => (
            <span key={e}>
              {i > 0 && ', '}
              <code className="rounded bg-muted px-1">{e}</code>
            </span>
          ))}
        </p>
      </section>

      <section className="space-y-2">
        <h2 className="text-lg font-semibold">Paiements en double à rembourser</h2>
        {status.duplicates.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aucun : chaque commande n'a été payée qu'une fois.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              L'acheteur a payé deux fois la même commande (deux pages de paiement ouvertes). Le produit n'est livré qu'une fois : remboursez le second
              paiement depuis le tableau de bord SasPay avec sa référence.
            </p>
            <div className="overflow-x-auto rounded-lg border bg-background">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">Commande</th>
                    <th className="px-3 py-2">Acheteur</th>
                    <th className="px-3 py-2">Référence SasPay</th>
                    <th className="px-3 py-2 text-right">Montant</th>
                    <th className="px-3 py-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {status.duplicates.map((d) => (
                    <tr key={d.sessionId} className="border-b last:border-0">
                      <td className="px-3 py-2 font-medium">{d.orderNumber}</td>
                      <td className="px-3 py-2">{d.buyerEmail}</td>
                      <td className="px-3 py-2 font-mono text-xs">{d.reference ?? d.sessionId}</td>
                      <td className="px-3 py-2 text-right">{formatFcfa(d.amount)}</td>
                      <td className="px-3 py-2">{formatDate(d.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <AutoPayoutsSection />
    </div>
  );
}
