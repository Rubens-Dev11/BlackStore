-- CreateEnum
CREATE TYPE "AnnouncementStatus" AS ENUM ('sending', 'done');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('pending', 'sent', 'failed', 'skipped');

-- CreateTable
CREATE TABLE "product_announcements" (
    "id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "message" TEXT,
    "status" "AnnouncementStatus" NOT NULL DEFAULT 'sending',
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "product_announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement_deliveries" (
    "id" TEXT NOT NULL,
    "announcement_id" TEXT NOT NULL,
    "email" VARCHAR(150) NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'pending',
    "error" VARCHAR(300),
    "sent_at" TIMESTAMP(3),

    CONSTRAINT "announcement_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "email_unsubscribes" (
    "email" VARCHAR(150) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_unsubscribes_pkey" PRIMARY KEY ("email")
);

-- CreateIndex
CREATE INDEX "product_announcements_product_id_created_at_idx" ON "product_announcements"("product_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_deliveries_announcement_id_email_key" ON "announcement_deliveries"("announcement_id", "email");

-- AddForeignKey
ALTER TABLE "product_announcements" ADD CONSTRAINT "product_announcements_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_deliveries" ADD CONSTRAINT "announcement_deliveries_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "product_announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

