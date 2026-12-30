import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Type de compte connecté ; absent pour une session admin ouverte avant l'arrivée des vendeurs. */
export type AuthRole = 'admin' | 'seller';

interface AuthState {
  accessToken: string | null;
  role: AuthRole | null;
  _hasHydrated: boolean;
  setSession: (accessToken: string, role?: AuthRole) => void;
  clearAuth: () => void;
  setHasHydrated: (state: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      role: null,
      _hasHydrated: false,
      // Sans rôle précisé (renouvellement de session), le rôle en cours est conservé.
      setSession: (accessToken, role) =>
        set((state) => ({ accessToken, role: role ?? state.role ?? 'admin' })),
      clearAuth: () => set({ accessToken: null, role: null }),
      setHasHydrated: (state: boolean) => set({ _hasHydrated: state }),
    }),
    {
      name: 'blackstore-admin-auth',
      // Le jeton de renouvellement n'est jamais gardé ici : il reste dans un cookie que les scripts ne peuvent pas lire.
      partialize: ({ accessToken, role }) => ({ accessToken, role }),
      onRehydrateStorage: () => (state) => {
        state?.setHasHydrated(true);
      },
    }
  )
);

/** Page de connexion correspondant au compte en cours. */
export const loginPathFor = (role: AuthRole | null) =>
  role === 'seller' ? '/vendeur/connexion' : '/login';
