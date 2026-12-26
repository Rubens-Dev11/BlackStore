-- Accès des agents de BlackStore : clés d'API dédiées, brouillons de produits, e-mails d'accompagnement des vendeurs.

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "agent_draft" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "api_keys" ADD COLUMN     "scope" VARCHAR(10) NOT NULL DEFAULT 'store';

-- CreateTable
CREATE TABLE "agent_notices" (
    "id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "kind" VARCHAR(30) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_notices_seller_id_kind_key" ON "agent_notices"("seller_id", "kind");

-- AddForeignKey
ALTER TABLE "agent_notices" ADD CONSTRAINT "agent_notices_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "sellers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
