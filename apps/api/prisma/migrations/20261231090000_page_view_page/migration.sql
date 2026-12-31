-- Visites des pages qui ne sont ni un produit ni une boutique (« home » : la page d'accueil).

-- AlterTable
ALTER TABLE "page_views" ADD COLUMN     "page" VARCHAR(20);
