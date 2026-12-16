-- Page de remerciement personnalisable par produit : message et bouton montrés une fois la commande payée.

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "thank_you_message" VARCHAR(2000),
ADD COLUMN     "thank_you_button_label" VARCHAR(40),
ADD COLUMN     "thank_you_button_url" VARCHAR(500);
