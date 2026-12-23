-- Christmas Festival (additive only): gift transactions, wishes wall,
-- daily reward claims, the festival config singleton, and two new
-- wallet ledger types. No table/column/data is dropped or altered.
-- Gift coins are spent by the sender (GIFT_SENT debit); the recipient
-- receives the gift record + notification, not coins, so there is no
-- GIFT_RECEIVED ledger entry.

-- AlterEnum
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'GIFT_SENT';
ALTER TYPE "WalletTransactionType" ADD VALUE IF NOT EXISTS 'DAILY_REWARD';

-- CreateTable
CREATE TABLE "GiftTransaction" (
    "id" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "giftId" TEXT NOT NULL,
    "giftName" TEXT NOT NULL,
    "coins" INTEGER NOT NULL,
    "message" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GiftTransaction_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GiftTransaction_coins_positive" CHECK ("coins" > 0),
    CONSTRAINT "GiftTransaction_not_self" CHECK ("senderId" <> "recipientId")
);

-- CreateTable
CREATE TABLE "ChristmasWish" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChristmasWish_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ChristmasWish_text_length" CHECK (char_length("text") BETWEEN 1 AND 280)
);

-- CreateTable
CREATE TABLE "DailyRewardClaim" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "claimDate" TEXT NOT NULL,
    "coins" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyRewardClaim_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "DailyRewardClaim_coins_positive" CHECK ("coins" > 0)
);

-- CreateTable
CREATE TABLE "FestivalConfig" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "dailyRewardCoins" INTEGER NOT NULL DEFAULT 25,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FestivalConfig_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FestivalConfig_singleton" CHECK ("id" = 1),
    CONSTRAINT "FestivalConfig_daily_reward_positive" CHECK ("dailyRewardCoins" > 0),
    CONSTRAINT "FestivalConfig_window_order" CHECK ("startDate" IS NULL OR "endDate" IS NULL OR "startDate" < "endDate")
);

-- CreateIndex
CREATE UNIQUE INDEX "GiftTransaction_idempotencyKey_key" ON "GiftTransaction"("idempotencyKey");

-- CreateIndex
CREATE INDEX "GiftTransaction_senderId_createdAt_idx" ON "GiftTransaction"("senderId", "createdAt");

-- CreateIndex
CREATE INDEX "GiftTransaction_recipientId_createdAt_idx" ON "GiftTransaction"("recipientId", "createdAt");

-- CreateIndex
CREATE INDEX "ChristmasWish_createdAt_idx" ON "ChristmasWish"("createdAt");

-- CreateIndex
CREATE INDEX "ChristmasWish_userId_createdAt_idx" ON "ChristmasWish"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DailyRewardClaim_userId_claimDate_key" ON "DailyRewardClaim"("userId", "claimDate");

-- CreateIndex
CREATE INDEX "DailyRewardClaim_userId_claimDate_idx" ON "DailyRewardClaim"("userId", "claimDate");

-- AddForeignKey
ALTER TABLE "GiftTransaction" ADD CONSTRAINT "GiftTransaction_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GiftTransaction" ADD CONSTRAINT "GiftTransaction_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChristmasWish" ADD CONSTRAINT "ChristmasWish_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DailyRewardClaim" ADD CONSTRAINT "DailyRewardClaim_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
