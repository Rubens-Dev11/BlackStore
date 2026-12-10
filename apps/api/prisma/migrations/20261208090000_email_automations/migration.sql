-- Automatisations d'e-mails des boutiques et de BlackStore (après un achat, commande non payée).
-- CreateEnum
CREATE TYPE "AutomationTrigger" AS ENUM ('purchase', 'abandoned');

-- CreateEnum
CREATE TYPE "AutomationDeliveryStatus" AS ENUM ('sent', 'failed', 'skipped');

-- CreateTable
CREATE TABLE "email_automations" (
    "id" TEXT NOT NULL,
    "store_id" TEXT,
    "trigger" "AutomationTrigger" NOT NULL,
    "product_id" TEXT,
    "delay_hours" INTEGER NOT NULL,
    "subject" VARCHAR(120) NOT NULL,
    "message" TEXT NOT NULL,
    "button_label" VARCHAR(40),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "disabled_by_admin" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_automations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_automation_deliveries" (
    "id" TEXT NOT NULL,
    "automation_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "email" VARCHAR(150) NOT NULL,
    "status" "AutomationDeliveryStatus" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "email_automation_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "email_automations_store_id_idx" ON "email_automations"("store_id");

-- CreateIndex
CREATE INDEX "email_automation_deliveries_order_id_idx" ON "email_automation_deliveries"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "email_automation_deliveries_automation_id_order_id_key" ON "email_automation_deliveries"("automation_id", "order_id");

-- AddForeignKey
ALTER TABLE "email_automations" ADD CONSTRAINT "email_automations_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_automations" ADD CONSTRAINT "email_automations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_automation_deliveries" ADD CONSTRAINT "email_automation_deliveries_automation_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "email_automations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "email_automation_deliveries" ADD CONSTRAINT "email_automation_deliveries_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

