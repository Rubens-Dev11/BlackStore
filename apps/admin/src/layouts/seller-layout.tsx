import { Navigate, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { BarChart3, Home, LifeBuoy, Mail, Megaphone, Package, PackagePlus, Plug, Settings, Tag, Wallet } from 'lucide-react';
import { AppShell, type ShellAction, type ShellNavItem } from '@/components/app-shell';
import { api } from '@/lib/api';
import { useStorefrontUrl } from '@/lib/legal';
import type { SellerDispute, SellerProfile, SellerStore } from '@/lib/seller-api';
import { getApiUrl } from '@/lib/env';
import { useAuthStore } from '@/stores/use-auth-store';
import { useSellerPageTitle } from './seller-auth-card';

const CREATE_ACTIONS: ShellAction[] = [
  { label: 'Nouveau produit', to: '/vendeur/produits/nouveau', icon: PackagePlus },
  { label: 'Nouveau code promo', to: '/vendeur/codes-promo', icon: Tag },
  { label: 'Nouvelle popup ou bannière', to: '/vendeur/popups-bannieres', icon: Megaphone },
  { label: 'Nouvel e-mail automatique', to: '/vendeur/emails-automatiques', icon: Mail },
];

export function SellerLayout() {
  const navigate = useNavigate();
  const { accessToken, role, clearAuth, _hasHydrated } = useAuthStore();
  useSellerPageTitle('Espace vendeur');
  const storefront = useStorefrontUrl();
  const enabled = _hasHydrated && !!accessToken && role === 'seller';
  const { data: me } = useQuery({
    queryKey: ['seller-me'],
    queryFn: () => api.get<SellerProfile>('/seller/me', accessToken),
    enabled,
  });
  const { data: storeData } = useQuery({
    queryKey: ['seller-store'],
    queryFn: () => api.get<{ store: SellerStore | null }>('/seller/store', accessToken),
    enabled,
  });
  // Pastille du menu : litiges qui attendent la réponse du vendeur.
  const { data: disputes } = useQuery({
    queryKey: ['seller-disputes'],
    queryFn: () => api.get<SellerDispute[]>('/seller/disputes', accessToken),
    enabled,
    refetchInterval: 5 * 60_000,
  });

  if (!_hasHydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-muted-foreground">Chargement...</p>
      </div>
    );
  }

  if (!accessToken || role !== 'seller') return <Navigate to="/vendeur/connexion" replace />;

  const logout = async () => {
    // Efface aussi le cookie de session côté API ; la déconnexion locale suffit s'il est injoignable.
    await fetch(`${getApiUrl()}/seller/auth/logout`, { method: 'POST', credentials: 'include' }).catch(() => undefined);
    clearAuth();
    navigate('/vendeur/connexion', { replace: true });
  };

  const store = storeData?.store ?? null;
  const nav: ShellNavItem[] = [
    { label: 'Accueil', to: '/vendeur', icon: Home, end: true, keywords: 'tableau de bord' },
    { label: 'Produits', to: '/vendeur/produits', icon: Package, keywords: 'mes produits fichiers' },
    { label: 'Revenus', to: '/vendeur/gains', icon: Wallet, keywords: 'gains ventes retraits portefeuille mobile money' },
    { label: 'Analytiques', to: '/vendeur/statistiques', icon: BarChart3, keywords: 'statistiques visites relevé' },
    {
      label: 'Marketing',
      icon: Megaphone,
      children: [
        { label: 'Codes promo', to: '/vendeur/codes-promo', keywords: 'réduction remise' },
        { label: 'Popups et bannières', to: '/vendeur/popups-bannieres', keywords: 'annonce' },
        { label: 'E-mails automatiques', to: '/vendeur/emails-automatiques', keywords: 'automatisations relance' },
      ],
    },
    { label: 'Intégrations', to: '/vendeur/integrations', icon: Plug, keywords: 'zapier make n8n brevo mailchimp webhook api' },
    { label: 'Litiges', to: '/vendeur/litiges', icon: LifeBuoy, badge: disputes?.filter((d) => d.canRespond).length ?? 0, keywords: 'remboursement' },
    {
      label: 'Paramètres',
      icon: Settings,
      children: [
        { label: 'Ma boutique', to: '/vendeur/boutique', keywords: 'logo nom description réseaux pixels widget' },
        { label: "Vérification d'identité", to: '/vendeur/identite', keywords: 'cni passeport' },
        { label: 'Mon compte', to: '/vendeur/compte', keywords: 'mot de passe' },
      ],
    },
  ];

  return (
    <AppShell
      brand={{ name: store?.name ?? me?.store?.name ?? 'Ma boutique', caption: store ? 'Espace vendeur' : 'Boutique à créer', logoUrl: store?.logoUrl }}
      nav={nav}
      homePath="/vendeur"
      createActions={CREATE_ACTIONS}
      storeUrl={store?.publicUrl ?? null}
      storeLabel="Voir ma boutique"
      user={{ name: me ? `${me.firstName} ${me.lastName}` : 'Mon compte', email: me?.email, accountPath: '/vendeur/compte' }}
      helpUrl={`${storefront}/contact`}
      onLogout={logout}
    />
  );
}
