-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('pending', 'paid', 'failed', 'expired', 'cancelled', 'duplicate');

-- CreateTable
CREATE TABLE "payment_attempts" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "provider" VARCHAR(20) NOT NULL DEFAULT 'saspay',
    "session_id" VARCHAR(64) NOT NULL,
    "checkout_url" TEXT NOT NULL,
    "status" "PaymentAttemptStatus" NOT NULL DEFAULT 'pending',
    "amount" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL DEFAULT 'XAF',
    "transaction_id" VARCHAR(64),
    "transaction_reference" VARCHAR(100),
    "paid_currency" VARCHAR(3),
    "charged_amount" DECIMAL(14,2),
    "net_amount" DECIMAL(14,2),
    "network" VARCHAR(40),
    "checks" INTEGER NOT NULL DEFAULT 0,
    "last_checked_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_session_id_key" ON "payment_attempts"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_attempts_transaction_id_key" ON "payment_attempts"("transaction_id");

-- CreateIndex
CREATE INDEX "payment_attempts_order_id_idx" ON "payment_attempts"("order_id");

-- CreateIndex
CREATE INDEX "payment_attempts_status_created_at_idx" ON "payment_attempts"("status", "created_at");

-- AddForeignKey
ALTER TABLE "payment_attempts" ADD CONSTRAINT "payment_attempts_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

