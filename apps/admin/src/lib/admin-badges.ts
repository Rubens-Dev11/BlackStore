import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/use-auth-store';

/** Ce qui attend une décision de l'admin (pastilles du menu et cartes « À traiter » de l'accueil). */
export interface AdminBadges {
  pendingProducts: number;
  openReports: number;
  pendingIdentities: number;
  pendingWithdrawals: number;
  todoDisputes: number;
  openMessages: number;
  /** 1 si la dernière sauvegarde de la base est trop ancienne ou en échec. */
  backupAlert: number;
}

export function useAdminBadges(): AdminBadges {
  const { accessToken, role, _hasHydrated } = useAuthStore();
  const enabled = _hasHydrated && !!accessToken && role !== 'seller';
  const useCount = (key: string[], path: string) =>
    useQuery({ queryKey: key, queryFn: () => api.get<unknown[]>(path, accessToken), enabled, refetchInterval: 60_000 }).data?.length ?? 0;
  const pendingProducts = useCount(['admin-product-review', 'pending'], '/admin/products/review?status=pending');
  const openReports = useCount(['admin-reports', 'open'], '/admin/reports?status=open');
  const pendingIdentities = useCount(['admin-identity-checks', 'pending'], '/admin/identity-checks?status=pending');
  const pendingWithdrawals = useCount(['admin-withdrawals', 'pending'], '/admin/wallet/withdrawals?status=pending');
  const todoDisputes = useCount(['admin-disputes', 'todo'], '/admin/disputes?filter=todo');
  const openMessages = useCount(['admin-messages', 'open'], '/admin/messages?status=open');
  const { data: backupHealth } = useQuery({
    queryKey: ['admin-backups-health'],
    queryFn: () => api.get<{ healthy: boolean }>('/admin/backups/health', accessToken),
    enabled,
    refetchInterval: 5 * 60_000,
  });
  return {
    pendingProducts,
    openReports,
    pendingIdentities,
    pendingWithdrawals,
    todoDisputes,
    openMessages,
    backupAlert: backupHealth && !backupHealth.healthy ? 1 : 0,
  };
}
