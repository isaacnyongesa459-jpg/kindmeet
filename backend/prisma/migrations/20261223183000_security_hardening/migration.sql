-- Security hardening (additive): access-token revocation, withdrawal
-- idempotency, lookup indexes, and money CHECK constraints.

ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "WithdrawalRequest" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "WithdrawalRequest_idempotencyKey_key" ON "WithdrawalRequest"("idempotencyKey");

CREATE TABLE "RevokedAccessToken" (
    "jti" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RevokedAccessToken_pkey" PRIMARY KEY ("jti")
);
CREATE INDEX "RevokedAccessToken_userId_idx" ON "RevokedAccessToken"("userId");
CREATE INDEX "RevokedAccessToken_expiresAt_idx" ON "RevokedAccessToken"("expiresAt");
ALTER TABLE "RevokedAccessToken" ADD CONSTRAINT "RevokedAccessToken_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "RefreshToken_userId_revokedAt_idx" ON "RefreshToken"("userId", "revokedAt");
CREATE INDEX "Match_userBId_status_idx" ON "Match"("userBId", "status");
CREATE INDEX "Block_blockedId_idx" ON "Block"("blockedId");
CREATE INDEX "Report_status_createdAt_idx" ON "Report"("status", "createdAt");
CREATE INDEX "Report_targetId_status_idx" ON "Report"("targetId", "status");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_amount_positive" CHECK ("amountUsd" > 0);
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_refunded_within_amount"
    CHECK ("refundedAmountUsd" >= 0 AND "refundedAmountUsd" <= "amountUsd");
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_coins_positive" CHECK ("coins" IS NULL OR "coins" > 0);
ALTER TABLE "WithdrawalRequest" ADD CONSTRAINT "WithdrawalRequest_coins_positive" CHECK ("coins" > 0);
ALTER TABLE "WalletTransaction" ADD CONSTRAINT "WalletTransaction_amount_nonzero" CHECK ("amountCoins" <> 0);
