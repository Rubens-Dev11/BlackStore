import { PromoCodesManager } from '@/components/promo-codes-manager';

/** Codes promo de Kit Studio : ils ne s'appliquent qu'aux produits vendus par Kit Studio. */
export function PromoCodesPage() {
  return (
    <PromoCodesManager
      basePath="/admin/promo-codes"
      intro={
        <p>
          Codes valables sur les produits vendus par Kit Studio (pas sur ceux des vendeurs, qui créent leurs propres codes dans leur
          espace). Un seul code par commande ; le client le saisit au moment de payer.
        </p>
      }
    />
  );
}
