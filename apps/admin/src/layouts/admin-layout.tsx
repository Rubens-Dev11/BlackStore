import { Navigate } from 'react-router-dom';
import {
  BarChart3,
  Home,
  LifeBuoy,
  Megaphone,
  Package,
  PackagePlus,
  Plug,
  Settings,
  ShoppingBag,
  Tag,
  Users,
} from 'lucide-react';
import { AppShell, type ShellAction, type ShellNavItem } from '@/components/app-shell';
import { useAdminBadges } from '@/lib/admin-badges';
import { getApiUrl } from '@/lib/env';
import { useStorefrontUrl } from '@/lib/legal';
import { useAuthStore } from '@/stores/use-auth-store';

const CREATE_ACTIONS: ShellAction[] = [
  { label: 'Nouveau produit', to: '/produits/nouveau', icon: PackagePlus },
  { label: 'Nouveau code promo', to: '/codes-promo', icon: Tag },
  { label: 'Nouvelle popup ou bannière', to: '/popups-bannieres', icon: Megaphone },
];

export function AdminLayout() {
  const { accessToken, role, clearAuth, _hasHydrated } = useAuthStore();
  const badges = useAdminBadges();
  const storefront = useStorefrontUrl();

  if (!_hasHydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-muted-foreground">Chargement...</p>
      </div>
    );
  }

  if (!accessToken) return <Navigate to="/login" replace />;
  if (role === 'seller') return <Navigate to="/vendeur" replace />;

  const nav: ShellNavItem[] = [
    { label: 'Accueil', to: '/dashboard', icon: Home, end: true, keywords: 'tableau de bord dashboard' },
    { label: 'Commandes', to: '/commandes', icon: ShoppingBag, keywords: 'ventes export csv' },
    {
      label: 'Produits',
      icon: Package,
      children: [
        { label: 'Catalogue', to: '/produits', keywords: 'produits' },
        { label: 'À valider', to: '/produits-a-valider', badge: badges.pendingProducts, keywords: 'vendeurs validation' },
        { label: 'Catégories', to: '/categories' },
        { label: 'Avis', to: '/avis', keywords: 'commentaires notes' },
      ],
    },
    {
      label: 'Vendeurs',
      icon: Users,
      children: [
        { label: 'Comptes vendeurs', to: '/vendeurs', keywords: 'boutiques statistiques' },
        { label: 'Identités', to: '/identites', badge: badges.pendingIdentities, keywords: 'cni passeport vérification' },
        { label: 'Retraits', to: '/retraits', badge: badges.pendingWithdrawals, keywords: 'mobile money paiement gains' },
      ],
    },
    { label: 'Analytiques', to: '/analytics', icon: BarChart3, keywords: 'statistiques visites' },
    {
      label: 'Marketing',
      icon: Megaphone,
      children: [
        { label: 'Codes promo', to: '/codes-promo', keywords: 'réduction remise' },
        { label: 'Popups et bannières', to: '/popups-bannieres', keywords: 'annonce' },
        { label: 'E-mails automatiques', to: '/emails-automatiques', keywords: 'automatisations relance' },
      ],
    },
    { label: 'Intégrations', to: '/integrations', icon: Plug, keywords: 'zapier make n8n brevo mailchimp webhook api' },
    {
      label: 'Support',
      icon: LifeBuoy,
      children: [
        { label: 'Messages', to: '/messages', badge: badges.openMessages, keywords: 'contact' },
        { label: 'Litiges', to: '/litiges', badge: badges.todoDisputes, keywords: 'remboursement' },
        { label: 'Signalements', to: '/signalements', badge: badges.openReports, keywords: 'abus' },
      ],
    },
    {
      label: 'Paramètres',
      icon: Settings,
      children: [
        { label: 'Réglages', to: '/reglages', keywords: 'commission informations légales' },
        { label: 'Paiement en ligne', to: '/paiement-en-ligne', keywords: 'saspay mobile money orange mtn webhook clé encaissement' },
        { label: 'Sauvegardes', to: '/sauvegardes', badge: badges.backupAlert, keywords: 'base de données' },
        { label: 'Mon compte', to: '/compte', keywords: 'mot de passe' },
      ],
    },
  ];

  return (
    <AppShell
      brand={{ name: 'Kit Studio', caption: 'Administration', logoUrl: '/logo.svg' }}
      nav={nav}
      homePath="/dashboard"
      createActions={CREATE_ACTIONS}
      storeUrl={storefront}
      storeLabel="Voir le site"
      user={{ name: 'Administrateur', accountPath: '/compte' }}
      helpUrl={`${storefront}/contact`}
      onLogout={async () => {
        // Efface aussi le cookie de session côté API ; la déconnexion locale suffit s'il est injoignable.
        await fetch(`${getApiUrl()}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => undefined);
        clearAuth();
        window.location.href = '/login';
      }}
    />
  );
}
