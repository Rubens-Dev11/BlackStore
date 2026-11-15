import type { Metadata } from 'next';
import { Unsubscribe } from './unsubscribe';

export const metadata: Metadata = {
  title: 'Ne plus recevoir nos annonces',
  robots: { index: false, follow: false },
  // L'adresse contient le jeton de désinscription : elle ne doit pas partir vers d'autres sites.
  referrer: 'no-referrer',
};

interface Props {
  searchParams: { jeton?: string };
}

export default function UnsubscribePage({ searchParams }: Props) {
  const jeton = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{32}$/.test(searchParams.jeton ?? '') ? searchParams.jeton! : '';
  return (
    <main className="flex min-h-[60vh] items-center justify-center px-4 py-16">
      <Unsubscribe jeton={jeton} />
    </main>
  );
}
