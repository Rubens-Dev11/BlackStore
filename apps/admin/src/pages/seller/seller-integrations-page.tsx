import { IntegrationsManager } from '@/components/integrations-manager';
import { useSellerPageTitle } from '@/layouts/seller-auth-card';

/** Intégrations de la boutique du vendeur : Zapier, Make, n8n, Brevo, Mailchimp et API. */
export function SellerIntegrationsPage() {
  useSellerPageTitle('Intégrations');
  return (
    <IntegrationsManager
      basePath="/seller/integrations"
      intro={
        <p>
          Reliez votre boutique à vos outils : chaque vente peut remplir un tableur Google, vous prévenir sur WhatsApp ou ajouter le client à
          votre liste Brevo ou Mailchimp, sans rien recopier à la main.
        </p>
      }
    />
  );
}
