import type { Metadata } from 'next';
import { QueryProvider } from '@/providers/query-provider';
import { Header } from '@/components/layout/header';
import { Footer } from '@/components/layout/footer';
import { HideOnEmbed } from '@/components/layout/hide-on-embed';
import { TrackingProvider } from '@/components/tracking/tracking-provider';
import localFont from 'next/font/local';
import './globals.css';
import { Toaster } from 'sonner';

/** Police des titres et du logo (Bricolage Grotesque, licence OFL), servie par le site lui-même. */
const display = localFont({
  src: '../fonts/bricolage-grotesque-latin-700-normal.woff2',
  weight: '700',
  variable: '--font-display',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: 'Kit Studio — Produits numériques',
    template: '%s | Kit Studio',
  },
  description:
    'Téléchargez les meilleurs APK Android, logiciels Desktop et produits numériques au Cameroun. Paiement Mobile Money sécurisé.',
  keywords: [
    'APK',
    'Android',
    'logiciels',
    'produits numériques',
    'Cameroun',
    'Kit Studio',
  ],
  openGraph: {
    siteName: 'Kit Studio',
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
    <html lang="fr" className={display.variable}>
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