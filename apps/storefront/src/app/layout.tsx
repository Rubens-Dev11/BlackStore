import type { Metadata } from 'next';
import { QueryProvider } from '@/providers/query-provider';
import { Header } from '@/components/layout/header';
import { Footer } from '@/components/layout/footer';
import { HideOnEmbed } from '@/components/layout/hide-on-embed';
import { TrackingProvider } from '@/components/tracking/tracking-provider';
import './globals.css';
import { Toaster } from 'sonner';

export const metadata: Metadata = {
  title: {
    default: 'BlackStore — Produits Numériques',
    template: '%s | BlackStore',
  },
  description:
    'Téléchargez les meilleurs APK Android, logiciels Desktop et produits numériques au Cameroun. Paiement sécurisé par Mobile Money ou carte bancaire.',
  keywords: [
    'APK',
    'Android',
    'logiciels',
    'produits numériques',
    'Cameroun',
    'BlackStore',
  ],
  openGraph: {
    siteName: 'BlackStore',
    locale: 'fr_CM',
    type: 'website',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="fr">
      <body className="font-sans bg-zinc-950 text-zinc-100 antialiased">
        <QueryProvider>
          <TrackingProvider>
            <HideOnEmbed>
              <Header />
            </HideOnEmbed>
            <div className="animate-fade-in">
              {children}
            </div>
            <HideOnEmbed>
              <Footer />
            </HideOnEmbed>
            <Toaster position="top-right" richColors duration={3000} />
          </TrackingProvider>
        </QueryProvider>
      </body>
    </html>
  );
}