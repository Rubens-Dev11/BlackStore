'use client';

import { usePathname } from 'next/navigation';
import { isEmbedPath } from '@/lib/embed';

/** Masque l'en-tête et le pied de page dans les pages intégrées sur un autre site (widget d'achat). */
export function HideOnEmbed({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return isEmbedPath(pathname) ? null : <>{children}</>;
}
