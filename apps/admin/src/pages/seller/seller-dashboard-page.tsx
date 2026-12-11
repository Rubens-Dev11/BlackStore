import { useQuery } from '@tanstack/react-query';
import { BarChart3, Eye, Mail, Megaphone, Plug, ShoppingBag, Tag, Wallet } from 'lucide-react';
import { Checklist, HomeGreeting, NextStepCard, ShortcutCard, StatCard } from '@/components/home-widgets';
import { api } from '@/lib/api';
import { formatFcfa } from '@/lib/format';
import type { SellerProduct, SellerProfile, SellerStatus, SellerStore, WalletSummary } from '@/lib/seller-api';
import type { SellerStats } from '@/lib/stats';
import { useAuthStore } from '@/stores/use-auth-store';

const STATUS_BANNERS: Partial<Record<SellerStatus, { className: string; text: string }>> = {
  pending: {
    className: 'border-yellow-300 bg-yellow-50 text-yellow-800',
    text: "Votre compte est en attente de validation par l'équipe BlackStore. Vous recevrez un e-mail dès qu'il sera validé ; vous pouvez déjà préparer votre boutique et vos produits.",
  },
  suspended: {
    className: 'border-red-300 bg-red-50 text-red-800',
    text: 'Votre compte vendeur est suspendu : vos produits ne sont plus en vente. Écrivez-nous depuis la page Contact du site pour en savoir plus.',
  },
};

const IDENTITY_STEP: Record<string, string> = {
  none: 'Obligatoire avant votre premier retrait',
  pending: 'Documents en cours de vérification',
  approved: 'Identité vérifiée',
  rejected: 'Refusée : envoyez de nouvelles photos',
};

export function SellerDashboardPage() {
  const { accessToken } = useAuthStore();
  const { data: me, isLoading, isError } = useQuery({
    queryKey: ['seller-me'],
    queryFn: () => api.get<SellerProfile>('/seller/me', accessToken),
  });
  const { data: storeData } = useQuery({
    queryKey: ['seller-store'],
    queryFn: () => api.get<{ store: SellerStore | null }>('/seller/store', accessToken),
  });
  const store = storeData?.store ?? null;
  const { data: products } = useQuery({
    queryKey: ['seller-products'],
    queryFn: () => api.get<SellerProduct[]>('/seller/products', accessToken),
    enabled: !!store,
  });
  const { data: wallet } = useQuery({
    queryKey: ['seller-wallet'],
    queryFn: () => api.get<WalletSummary>('/seller/wallet', accessToken),
    enabled: !!store,
  });
  const { data: stats } = useQuery({
    queryKey: ['seller-home-stats'],
    queryFn: () => api.get<SellerStats>('/seller/stats?period=30j', accessToken),
    enabled: !!store,
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Chargement...</p>;
  if (isError || !me) return <p className="text-sm text-red-600">Impossible de charger votre compte. Rechargez la page.</p>;

  const banner = STATUS_BANNERS[me.status];
  const identity = me.identityChecks?.[0]?.status ?? 'none';
  const hasProduct = (products?.length ?? 0) > 0;
  const hasPublicProduct = products?.some((p) => p.isPublic) ?? false;
  const inReview = products?.some((p) => p.reviewStatus === 'pending') ?? false;
  // Ventes payées (portefeuille, depuis le début) ou ventes des 30 derniers jours (statistiques).
  const hasSale = (wallet?.stats.salesCount ?? 0) > 0 || (stats?.totals?.sales ?? 0) > 0;

  const steps = [
    { label: 'Créer votre boutique', detail: store ? store.name : 'Nom, logo et description', done: !!store, to: '/vendeur/boutique' },
    { label: 'Ajouter votre premier produit', detail: 'Fichier, prix, image et description', done: hasProduct, to: store ? '/vendeur/produits/nouveau' : '/vendeur/boutique' },
    {
      label: 'Faire valider un produit',
      detail: hasPublicProduct ? 'En vente sur BlackStore' : inReview ? "En cours de vérification par l'équipe BlackStore" : 'Envoyez un produit à la validation',
      done: hasPublicProduct,
      to: '/vendeur/produits',
    },
    { label: 'Vérifier votre identité', detail: IDENTITY_STEP[identity], done: identity === 'approved', to: '/vendeur/identite' },
    { label: 'Créer votre code PIN', detail: 'Six chiffres qui protègent vos retraits', done: wallet?.pin?.set ?? false, to: '/vendeur/compte#code-pin' },
    { label: 'Réaliser votre première vente', detail: 'Partagez le lien de votre boutique sur vos réseaux', done: hasSale, to: '/vendeur/boutique' },
  ];

  // Grande carte : la prochaine chose utile à faire.
  let next: { eyebrow: string; title: string; text: string; action: string; to: string } | null = null;
  if (!store) {
    next = {
      eyebrow: 'Bienvenue sur BlackStore',
      title: 'Créez votre boutique 🏪',
      text: "Choisissez un nom, un logo et une description : c'est la vitrine de tous vos produits.",
      action: 'Créer ma boutique',
      to: '/vendeur/boutique',
    };
  } else if (products && !hasProduct) {
    next = {
      eyebrow: 'Votre boutique est prête',
      title: 'Ajoutez votre premier produit 🚀',
      text: 'Formation, e-book, logiciel, modèle… Déposez le fichier et fixez le prix : BlackStore encaisse le paiement et livre le client pour vous.',
      action: 'Continuer',
      to: '/vendeur/produits/nouveau',
    };
  } else if (hasPublicProduct && wallet && stats && !hasSale) {
    next = {
      eyebrow: 'Votre audience vous attend',
      title: 'Partagez votre boutique 📣',
      text: "Publiez le lien de votre boutique sur WhatsApp, Facebook ou TikTok, ou ajoutez un bouton d'achat sur votre propre site.",
      action: 'Voir les outils de partage',
      to: '/vendeur/boutique',
    };
  }

  const totals = stats?.totals;
  const showChecklist = steps.some((s) => !s.done);

  return (
    <div className="space-y-8">
      <HomeGreeting name={me.firstName} subtitle={store ? `Voici où en est ${store.name}.` : 'Votre espace pour vendre vos produits numériques.'} />

      {banner && <div className={`rounded-2xl border px-5 py-4 text-sm ${banner.className}`}>{banner.text}</div>}

      {next && <NextStepCard {...next} />}

      {store && (
        <section className="space-y-3">
          <h2 className="text-lg font-semibold">Les 30 derniers jours</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Ventes" value={totals?.sales ?? '…'} hint={totals && totals.freeItems > 0 ? `+ ${totals.freeItems} téléchargement(s) gratuit(s)` : undefined} icon={ShoppingBag} />
            <StatCard label="Gains nets" value={totals ? formatFcfa(totals.net) : '…'} hint="Après la commission de BlackStore" icon={Wallet} />
            <StatCard label="Visites" value={totals?.views ?? '…'} hint={totals ? `${totals.visitors} visiteur(s), ${totals.conversionRate} % d'achat` : undefined} icon={Eye} />
            <StatCard
              label="Disponible au retrait"
              value={wallet ? formatFcfa(wallet.balance.withdrawable) : '…'}
              hint={wallet && wallet.balance.pending > 0 ? `${formatFcfa(wallet.balance.pending)} en attente` : 'Retrait par Mobile Money'}
              icon={Wallet}
            />
          </div>
        </section>
      )}

      {showChecklist && <Checklist title="Bien démarrer" steps={steps} />}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Faire grandir vos ventes</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <ShortcutCard title="Codes promo" text="Offrez une réduction pour un lancement ou une fête." to="/vendeur/codes-promo" icon={Tag} />
          <ShortcutCard title="Popups et bannières" text="Mettez une offre en avant sur votre boutique." to="/vendeur/popups-bannieres" icon={Megaphone} />
          <ShortcutCard title="E-mails automatiques" text="Remerciez vos clients et relancez les paniers." to="/vendeur/emails-automatiques" icon={Mail} />
          <ShortcutCard title="Intégrations" text="Envoyez vos ventes vers Zapier, Make, Brevo…" to="/vendeur/integrations" icon={Plug} />
          <ShortcutCard title="Analytiques" text="Visites, ventes et provenance des visiteurs." to="/vendeur/statistiques" icon={BarChart3} />
          <ShortcutCard title="Revenus" text="Vos gains et vos retraits Mobile Money." to="/vendeur/gains" icon={Wallet} />
        </div>
      </section>
    </div>
  );
}
