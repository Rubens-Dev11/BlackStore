-- Protection des PDF livrés : filigrane avec l'e-mail de l'acheteur (activé par défaut, aussi pour les produits
-- existants) et mot de passe à l'ouverture (numéro de commande), au choix produit par produit.
ALTER TABLE "products" ADD COLUMN "pdf_watermark" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "pdf_password" BOOLEAN NOT NULL DEFAULT false;
