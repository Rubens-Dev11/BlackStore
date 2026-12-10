import { AutomationsManager } from '@/components/automations-manager';
import { useSellerPageTitle } from '@/layouts/seller-auth-card';

/** E-mails automatiques de la boutique du vendeur. */
export function SellerAutomationsPage() {
  useSellerPageTitle('E-mails automatiques');
  return (
    <AutomationsManager
      basePath="/seller/automations"
      intro={
        <>
          <p>
            Écrivez automatiquement à vos clients : un message un temps après leur achat (remerciements, conseils, une offre), ou un rappel
            quand une commande de vos produits n'a pas été payée. BlackStore envoie l'e-mail à votre place, au nom de votre boutique.
          </p>
          <p>
            Chaque e-mail contient un lien de désinscription. Pas de promesse trompeuse ni de demande de paiement en dehors de BlackStore :
            BlackStore peut retirer un e-mail contraire aux conditions des vendeurs.
          </p>
        </>
      }
    />
  );
}
