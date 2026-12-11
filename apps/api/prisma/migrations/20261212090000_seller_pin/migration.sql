-- Code PIN des vendeurs pour les opérations sensibles (retrait, clé d'API).

-- AlterEnum
ALTER TYPE "SellerTokenType" ADD VALUE 'pin_reset';

-- AlterTable
ALTER TABLE "sellers" ADD COLUMN     "pin_hash" VARCHAR(255),
ADD COLUMN     "pin_set_at" TIMESTAMP(3),
ADD COLUMN     "pin_failed_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pin_locked_until" TIMESTAMP(3);
