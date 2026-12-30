import type { Metadata } from 'next';
import { HomePageClient } from './home-page-client';

export const metadata: Metadata = {
  title: 'Kit Studio — Produits numériques',
  description:
    'Découvrez notre catalogue de produits numériques : APK Android, logiciels Desktop, et plus encore.',
  openGraph: {
    title: 'Kit Studio — Catalogue',
    description: 'Les meilleurs produits numériques pour le marché africain.',
    type: 'website',
  },
};

export default function HomePage() {
  return <HomePageClient />;
}