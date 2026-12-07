import { PromotionsManager } from '@/components/promotions-manager';
import { useSellerPageTitle } from '@/layouts/seller-auth-card';

/** Bannières et popups de la boutique du vendeur. */
export function SellerPromotionsPage() {
  useSellerPageTitle('Popups et bannières');
  return (
    <PromotionsManager
      basePath="/seller/promotions"
      fallbackLink="votre boutique"
      intro={
        <>
          <p>
            Mettez une offre en avant sur la page de votre boutique et sur les fiches de vos produits : un bandeau en haut de la page
            (bannière) ou une fenêtre qui s'ouvre après quelques secondes (popup). Ajoutez un de vos codes promo pour que vos visiteurs le
            copient.
          </p>
          <p>
            Une seule bannière et une seule popup sont affichées à la fois : la plus récente de celles qui sont en cours. BlackStore peut
            retirer une annonce trompeuse ou contraire aux conditions des vendeurs.
          </p>
        </>
      }
    />
  );
}
