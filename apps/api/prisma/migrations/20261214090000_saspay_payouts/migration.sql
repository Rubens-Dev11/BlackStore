-- CreateEnum
CREATE TYPE "PayoutKind" AS ENUM ('withdrawal', 'refund');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('sending', 'pending', 'success', 'failed');

-- AlterEnum
ALTER TYPE "WithdrawalStatus" ADD VALUE 'processing';

-- AlterTable
ALTER TABLE "marketplace_settings" ADD COLUMN     "auto_payout_daily_total" INTEGER NOT NULL DEFAULT 1000000,
ADD COLUMN     "auto_payout_seller_daily" INTEGER NOT NULL DEFAULT 250000,
ADD COLUMN     "auto_payouts" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "auto_payouts_paused_at" TIMESTAMP(3),
ADD COLUMN     "auto_payouts_paused_reason" VARCHAR(300);

-- AlterTable
ALTER TABLE "sellers" ADD COLUMN     "payouts_held_until" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "withdrawals" ADD COLUMN     "fee" INTEGER,
ADD COLUMN     "net_amount" INTEGER,
ADD COLUMN     "paid_via" VARCHAR(10),
ADD COLUMN     "send_after" TIMESTAMP(3),
ADD COLUMN     "wait_reason" VARCHAR(300);

-- CreateTable
CREATE TABLE "payouts" (
    "id" TEXT NOT NULL,
    "kind" "PayoutKind" NOT NULL,
    "withdrawal_id" TEXT,
    "dispute_id" TEXT,
    "amount" INTEGER NOT NULL,
    "operator" "MobileMoneyOperator" NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "fee_mode" VARCHAR(10) NOT NULL,
    "trigger" VARCHAR(10) NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'sending',
    "saspay_id" VARCHAR(64),
    "reference" VARCHAR(100),
    "fee" INTEGER,
    "net_amount" INTEGER,
    "debited_amount" INTEGER,
    "error" VARCHAR(300),
    "send_attempts" INTEGER NOT NULL DEFAULT 0,
    "checks" INTEGER NOT NULL DEFAULT 0,
    "last_checked_at" TIMESTAMP(3),
    "alerted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payouts_saspay_id_key" ON "payouts"("saspay_id");

-- CreateIndex
CREATE INDEX "payouts_status_idx" ON "payouts"("status");

-- CreateIndex
CREATE INDEX "payouts_withdrawal_id_idx" ON "payouts"("withdrawal_id");

-- CreateIndex
CREATE INDEX "payouts_dispute_id_idx" ON "payouts"("dispute_id");

-- CreateIndex
CREATE INDEX "payouts_kind_created_at_idx" ON "payouts"("kind", "created_at");

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_withdrawal_id_fkey" FOREIGN KEY ("withdrawal_id") REFERENCES "withdrawals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_dispute_id_fkey" FOREIGN KEY ("dispute_id") REFERENCES "disputes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Garde-fous écrits à la main (absents du schéma Prisma : si une future migration générée propose
-- de les supprimer, retirer ces lignes « DROP INDEX ») : jamais deux envois en cours ou réussis
-- pour le même retrait, ni pour le même remboursement.
CREATE UNIQUE INDEX "payouts_one_live_per_withdrawal" ON "payouts"("withdrawal_id") WHERE "status" IN ('sending', 'pending', 'success');
CREATE UNIQUE INDEX "payouts_one_live_per_dispute" ON "payouts"("dispute_id") WHERE "status" IN ('sending', 'pending', 'success');
