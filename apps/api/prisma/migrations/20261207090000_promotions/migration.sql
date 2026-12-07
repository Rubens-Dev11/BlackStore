-- Popups et bannières des boutiques et de BlackStore.
-- CreateEnum
CREATE TYPE "PromotionKind" AS ENUM ('banner', 'popup');

-- CreateTable
CREATE TABLE "promotions" (
    "id" TEXT NOT NULL,
    "store_id" TEXT,
    "kind" "PromotionKind" NOT NULL,
    "title" VARCHAR(60),
    "message" VARCHAR(160) NOT NULL,
    "button_label" VARCHAR(30),
    "product_id" TEXT,
    "promo_code_id" TEXT,
    "color" VARCHAR(10) NOT NULL DEFAULT 'orange',
    "delay_seconds" INTEGER NOT NULL DEFAULT 5,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "disabled_by_admin" BOOLEAN NOT NULL DEFAULT false,
    "displays" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "promotions_store_id_kind_idx" ON "promotions"("store_id", "kind");

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_promo_code_id_fkey" FOREIGN KEY ("promo_code_id") REFERENCES "promo_codes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

