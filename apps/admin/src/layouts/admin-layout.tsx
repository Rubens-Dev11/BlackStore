import { useEffect, useState } from 'react';
import { NavLink, Outlet, Navigate, useLocation } from 'react-router-dom';
import { PageErrorBoundary } from '@/components/page-error-boundary';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { getApiUrl } from '@/lib/env';
import { useAuthStore } from '@/stores/use-auth-store';

const navItems = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/produits', label: 'Produits' },
  { to: '/categories', label: 'Catégories' },
  { to: '/commandes', label: 'Commandes' },
  { to: '/codes-promo', label: 'Codes promo' },
  { to: '/popups-bannieres', label: 'Popups et bannières' },
  { to: '/emails-automatiques', label: 'E-mails automatiques' },
  { to: '/integrations', label: 'Intégrations' },
  { to: '/avis', label: 'Avis' },
  { to: '/analytics', label: 'Analytics' },
  { to: '/vendeurs', label: 'Vendeurs' },
  { to: '/produits-a-valider', label: 'Produits à valider' },
  { to: '/signalements', label: 'Signalements' },
  { to: '/messages', label: 'Messages' },
  { to: '/identites', label: 'Identités' },
  { to: '/retraits', label: 'Retraits' },
  { to: '/litiges', label: 'Litiges' },
  { to: '/reglages', label: 'Réglages' },
  { to: '/sauvegardes', label: 'Sauvegardes' },
  { to: '/compte', label: 'Mon compte' },
];

export function AdminLayout() {
  const { accessToken, role, clearAuth, _hasHydrated } = useAuthStore();
  // Téléphone : le menu s'ouvre en panneau par-dessus la page et se referme au changement de page.
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);
  // Nombre de produits de vendeurs en attente, affiché dans le menu.
  const { data: pendingProducts } = useQuery({
    queryKey: ['admin-product-review', 'pending'],
    queryFn: () => api.get<unknown[]>('/admin/products/review?status=pending', accessToken),
    enabled: _hasHydrated && !!accessToken && role !== 'seller',
    refetchInterval: 60_000,
  });
  const { data: openReports } = useQuery({
    queryKey: ['admin-reports', 'open'],
    queryFn: () => api.get<unknown[]>('/admin/reports?status=open', accessToken),
    enabled: _hasHydrated && !!accessToken && role !== 'seller',
    refetchInterval: 60_000,
  });
  const { data: pendingIdentities } = useQuery({
    queryKey: ['admin-identity-checks', 'pending'],
    queryFn: () => api.get<unknown[]>('/admin/identity-checks?status=pending', accessToken),
    enabled: _hasHydrated && !!accessToken && role !== 'seller',
    refetchInterval: 60_000,
  });
  const { data: pendingWithdrawals } = useQuery({
    queryKey: ['admin-withdrawals', 'pending'],
    queryFn: () => api.get<unknown[]>('/admin/wallet/withdrawals?status=pending', accessToken),
    enabled: _hasHydrated && !!accessToken && role !== 'seller',
    refetchInterval: 60_000,
  });
  const { data: todoDisputes } = useQuery({
    queryKey: ['admin-disputes', 'todo'],
    queryFn: () => api.get<unknown[]>('/admin/disputes?filter=todo', accessToken),
    enabled: _hasHydrated && !!accessToken && role !== 'seller',
    refetchInterval: 60_000,
  });
  const { data: openMessages } = useQuery({
    queryKey: ['admin-messages', 'open'],
    queryFn: () => api.get<unknown[]>('/admin/messages?status=open', accessToken),
    enabled: _hasHydrated && !!accessToken && role !== 'seller',
    refetchInterval: 60_000,
  });
  // Sauvegarde de la base trop ancienne ou en échec : pastille d'alerte.
  const { data: backupHealth } = useQuery({
    queryKey: ['admin-backups-health'],
    queryFn: () => api.get<{ healthy: boolean }>('/admin/backups/health', accessToken),
    enabled: _hasHydrated && !!accessToken && role !== 'seller',
    refetchInterval: 5 * 60_000,
  });
  // Pastille du menu : ce qui attend une décision.
  const badges: Record<string, number> = {
    '/produits-a-valider': pendingProducts?.length ?? 0,
    '/signalements': openReports?.length ?? 0,
    '/messages': openMessages?.length ?? 0,
    '/sauvegardes': backupHealth && !backupHealth.healthy ? 1 : 0,
    '/identites': pendingIdentities?.length ?? 0,
    '/retraits': pendingWithdrawals?.length ?? 0,
    '/litiges': todoDisputes?.length ?? 0,
  };

  if (!_hasHydrated) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-sm text-muted-foreground">Chargement...</p>
      </div>
    );
  }

  if (!accessToken) return <Navigate to="/login" replace />;
  if (role === 'seller') return <Navigate to="/vendeur" replace />;

  const totalBadges = Object.values(badges).reduce((sum, n) => sum + n, 0);
  const nav = (
    <nav className="flex flex-col gap-1">
      {navItems.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          className={({ isActive }) =>
            [
              'flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium',
              isActive ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
            ].join(' ')
          }
        >
          {item.label}
          {(badges[item.to] ?? 0) > 0 && (
            <span className="ml-2 rounded-full bg-orange-500 px-1.5 py-0.5 text-xs font-semibold text-white">{badges[item.to]}</span>
          )}
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-screen bg-muted/30">
      <aside className="hidden w-56 shrink-0 flex-col border-r bg-background p-4 md:flex print:hidden">
        <p className="mb-6 text-lg font-bold">BlackStore Admin</p>
        {nav}
        <p className="mt-auto pt-6 text-xs text-muted-foreground">API: {getApiUrl()}</p>
      </aside>

      {menuOpen && (
        <div className="fixed inset-0 z-40 md:hidden print:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Fermer le menu" onClick={() => setMenuOpen(false)} className="absolute inset-0 bg-black/40" />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col overflow-y-auto bg-background p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <p className="text-lg font-bold">BlackStore Admin</p>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="rounded-md px-2 py-1 text-xl leading-none text-muted-foreground hover:bg-muted"
                aria-label="Fermer le menu"
              >
                ×
              </button>
            </div>
            {nav}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between gap-3 border-b bg-background px-4 md:px-6 print:hidden">
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className="relative flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium md:hidden"
            aria-label="Ouvrir le menu"
          >
            <span aria-hidden="true" className="text-base leading-none">☰</span>
            Menu
            {totalBadges > 0 && (
              <span className="rounded-full bg-orange-500 px-1.5 py-0.5 text-xs font-semibold text-white">{totalBadges}</span>
            )}
          </button>
          <p className="hidden text-sm text-muted-foreground md:block">BlackStore Admin Dashboard</p>
          <button
            onClick={() => {
              clearAuth();
              window.location.href = '/login';
            }}
            className="text-sm text-muted-foreground hover:text-foreground"
          >
            Déconnexion
          </button>
        </header>
        <main className="min-w-0 flex-1 p-4 md:p-6">
          <div className="animate-fade-in">
            <PageErrorBoundary>
              <Outlet />
            </PageErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  );
}
