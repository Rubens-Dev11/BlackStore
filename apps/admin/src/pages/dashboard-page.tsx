import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  BadgeCheck,
  Banknote,
  DatabaseBackup,
  Flag,
  LifeBuoy,
  Mail,
  Megaphone,
  MessageSquare,
  Package,
  PackageCheck,
  PackagePlus,
  Percent,
  ShoppingBag,
  Tag,
  Users,
  Wallet,
} from 'lucide-react';
import { HomeGreeting, ShortcutCard, StatCard, TodoCard } from '@/components/home-widgets';
import { useAdminBadges } from '@/lib/admin-badges';
import { api } from '@/lib/api';
import { formatFcfa } from '@/lib/format';
import { useAuthStore } from '@/stores/use-auth-store';

interface DashboardStats {
  totalOrders: number;
  totalRevenue: number;
  totalProducts: number;
  paidOrders: number;
  pendingReviews: number;
  conversionRate: number;
  revenueLast30Days: number;
  ordersLast30Days: number;
}

interface SalesDataPoint {
  date: string;
  revenue: number;
  ordersCount: number;
}

const dayLabel = (date: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(date));
const compact = (n: number) => new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

export function DashboardPage() {
  const { accessToken } = useAuthStore();
  const badges = useAdminBadges();

  const { data: stats, isLoading: statsLoading } = useQuery({
    queryKey: ['dashboard-stats'],
    queryFn: () => api.get<DashboardStats>('/dashboard/stats', accessToken),
    enabled: !!accessToken,
  });
  const { data: salesChart, isLoading: chartLoading } = useQuery({
    queryKey: ['sales-chart'],
    queryFn: () => api.get<SalesDataPoint[]>('/dashboard/sales-chart', accessToken),
    enabled: !!accessToken,
  });

  const todos = [
    { label: 'Produits à valider', count: badges.pendingProducts, to: '/produits-a-valider', icon: PackageCheck },
    { label: "Identités à vérifier", count: badges.pendingIdentities, to: '/identites', icon: BadgeCheck },
    { label: 'Retraits à décider', count: badges.pendingWithdrawals, to: '/retraits', icon: Banknote },
    { label: 'Litiges à traiter', count: badges.todoDisputes, to: '/litiges', icon: LifeBuoy },
    { label: 'Signalements ouverts', count: badges.openReports, to: '/signalements', icon: Flag },
    { label: 'Messages sans réponse', count: badges.openMessages, to: '/messages', icon: MessageSquare },
    { label: 'Sauvegarde à vérifier', count: badges.backupAlert, to: '/sauvegardes', icon: DatabaseBackup },
  ].filter((t) => t.count > 0);

  return (
    <div className="space-y-8">
      <HomeGreeting subtitle="Voici l'essentiel de BlackStore aujourd'hui." />

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">À traiter</h2>
        {todos.length > 0 ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {todos.map((t) => (
              <TodoCard key={t.to} {...t} />
            ))}
          </div>
        ) : (
          <p className="rounded-2xl border border-green-200 bg-green-50 px-5 py-4 text-sm text-green-800">
            🎉 Tout est à jour : aucune demande n'attend votre décision.
          </p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Les 30 derniers jours</h2>
        {statsLoading ? (
          <p className="text-sm text-muted-foreground">Chargement...</p>
        ) : !stats ? (
          <p className="text-sm text-red-600">Impossible de charger les chiffres. Rechargez la page.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Chiffre d'affaires" value={formatFcfa(stats.revenueLast30Days)} hint={`${formatFcfa(stats.totalRevenue)} depuis le début`} icon={Wallet} />
            <StatCard label="Commandes passées" value={stats.ordersLast30Days} hint={`${stats.totalOrders} depuis le début, dont ${stats.totalOrders - stats.paidOrders} non payées`} icon={ShoppingBag} />
            <StatCard label="Produits actifs" value={stats.totalProducts} hint={stats.pendingReviews > 0 ? `${stats.pendingReviews} avis à modérer` : 'Aucun avis à modérer'} icon={Package} />
            <StatCard label="Commandes payées" value={`${stats.conversionRate} %`} hint="Depuis le début, part des commandes payées" icon={Percent} />
          </div>
        )}
      </section>

      <section className="rounded-2xl border bg-background p-5">
        <h2 className="font-semibold">Évolution des ventes</h2>
        <p className="text-sm text-muted-foreground">Chiffre d'affaires par jour</p>
        <div className="mt-4 h-[260px]">
          {chartLoading ? (
            <p className="text-sm text-muted-foreground">Chargement...</p>
          ) : salesChart && salesChart.length > 0 ? (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={salesChart} margin={{ left: 0, right: 8, top: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="ventes" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.25} />
                    <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="date" tickFormatter={dayLabel} tickLine={false} axisLine={false} fontSize={12} minTickGap={24} />
                <YAxis tickFormatter={compact} tickLine={false} axisLine={false} fontSize={12} width={48} />
                <Tooltip
                  labelFormatter={(d: string) => dayLabel(d)}
                  formatter={(value: number, _name, item) => [`${formatFcfa(value)} · ${item.payload.ordersCount} commande(s)`, 'Ventes']}
                  contentStyle={{ borderRadius: 12, border: '1px solid hsl(var(--border))' }}
                />
                <Area type="monotone" dataKey="revenue" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#ventes)" />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground">Pas encore de ventes sur la période.</p>
          )}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Raccourcis</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <ShortcutCard title="Ajouter un produit" text="Un produit vendu directement par BlackStore." to="/produits/nouveau" icon={PackagePlus} />
          <ShortcutCard title="Commandes" text="Suivre les paiements et exporter en CSV." to="/commandes" icon={ShoppingBag} />
          <ShortcutCard title="Vendeurs" text="Valider les comptes et voir leurs statistiques." to="/vendeurs" icon={Users} />
          <ShortcutCard title="Codes promo" text="Créer une réduction pour une campagne." to="/codes-promo" icon={Tag} />
          <ShortcutCard title="Popups et bannières" text="Mettre une offre en avant sur le site." to="/popups-bannieres" icon={Megaphone} />
          <ShortcutCard title="E-mails automatiques" text="Écrire aux clients après un achat." to="/emails-automatiques" icon={Mail} />
        </div>
      </section>
    </div>
  );
}
