-- Unified USD wallet (additive): USD balances on Wallet, USD ledger
-- fields on WalletTransaction, DEPOSIT payments and the new ledger types.
-- No table/column/data is dropped. The one replaced object is the
-- amountCoins-nonzero CHECK, widened so USD-only entries (amountCoins 0,
-- amountUsdCents nonzero) are valid while all-zero entries stay invalid.

-- AlterEnum
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'DEPOSIT';
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'TRANSFER_IN';
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'TRANSFER_OUT';
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'COIN_PURCHASE';
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'PREMIUM_PURCHASE';

-- AlterEnum
ALTER TYPE "PaymentKind" ADD VALUE IF NOT EXISTS 'DEPOSIT';

-- AlterTable
ALTER TABLE "Wallet" ADD COLUMN "balanceUsdCents" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "pendingUsdCents" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "WalletTransaction" ADD COLUMN "amountUsdCents" INTEGER,
ADD COLUMN "balanceUsdAfterCents" INTEGER,
ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'COIN',
ADD COLUMN "reference" TEXT,
ADD COLUMN "counterpartyUserId" TEXT,
ADD COLUMN "status" TEXT NOT NULL DEFAULT 'COMPLETED';

ALTER TABLE "WalletTransaction" ALTER COLUMN "amountCoins" SET DEFAULT 0;

-- CreateIndex
CREATE UNIQUE INDEX "WalletTransaction_reference_key" ON "WalletTransaction"("reference");

-- CreateIndex
CREATE INDEX "WalletTransaction_userId_type_createdAt_idx" ON "WalletTransaction"("userId", "type", "createdAt");

-- Widen the nonzero-amount CHECK to cover USD-only ledger entries.
ALTER TABLE "WalletTransaction" DROP CONSTRAINT "WalletTransaction_amount_nonzero";
ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_amount_nonzero"
    CHECK ("amountCoins" <> 0 OR ("amountUsdCents" IS NOT NULL AND "amountUsdCents" <> 0));

ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_pending_usd_nonnegative"
    CHECK ("pendingUsdCents" >= 0);
