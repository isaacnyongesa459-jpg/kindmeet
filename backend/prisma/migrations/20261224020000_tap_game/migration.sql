-- KindMeet Tap Game (additive only): game profiles, the game-coin
-- ledger, task submissions awaiting admin review, and the game config
-- singleton. Game coins are separate from the wallet: no Wallet,
-- WalletTransaction or Payment table/column/data is touched, and nothing
-- is dropped or altered.

-- CreateTable
CREATE TABLE "GameProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "totalEarned" INTEGER NOT NULL DEFAULT 0,
    "perTapLevel" INTEGER NOT NULL DEFAULT 0,
    "autoLevel" INTEGER NOT NULL DEFAULT 0,
    "dailyLimitLevel" INTEGER NOT NULL DEFAULT 0,
    "multiplierLevel" INTEGER NOT NULL DEFAULT 0,
    "streak" INTEGER NOT NULL DEFAULT 0,
    "lastClaimDate" TEXT,
    "dailyDateKey" TEXT,
    "dailyEarned" INTEGER NOT NULL DEFAULT 0,
    "lastAutoAt" TIMESTAMP(3),
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameProfile_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GameProfile_balance_nonnegative" CHECK ("balance" >= 0),
    CONSTRAINT "GameProfile_total_earned_nonnegative" CHECK ("totalEarned" >= 0),
    CONSTRAINT "GameProfile_levels_nonnegative" CHECK (
        "perTapLevel" >= 0 AND "autoLevel" >= 0
        AND "dailyLimitLevel" >= 0 AND "multiplierLevel" >= 0
    ),
    CONSTRAINT "GameProfile_daily_earned_nonnegative" CHECK ("dailyEarned" >= 0)
);

-- CreateTable
CREATE TABLE "GameLedger" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "ref" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameLedger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GameLedger_amount_nonzero" CHECK ("amount" <> 0),
    CONSTRAINT "GameLedger_type_known" CHECK (
        "type" IN ('TAP', 'UPGRADE', 'DAILY', 'TASK', 'AUTO', 'ADMIN')
    )
);

-- CreateTable
CREATE TABLE "GameTaskSubmission" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "dateKey" TEXT NOT NULL,
    "proof" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reward" INTEGER NOT NULL,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameTaskSubmission_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GameTaskSubmission_status_known" CHECK (
        "status" IN ('PENDING', 'APPROVED', 'REJECTED')
    ),
    CONSTRAINT "GameTaskSubmission_reward_nonnegative" CHECK ("reward" >= 0)
);

-- CreateTable
CREATE TABLE "GameConfig" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "basePerTap" INTEGER NOT NULL DEFAULT 2,
    "dailyTapLimit" INTEGER NOT NULL DEFAULT 2000,
    "followTaskReward" INTEGER NOT NULL DEFAULT 500,
    "dailyTaskReward" INTEGER NOT NULL DEFAULT 100,
    "referralBonus" INTEGER NOT NULL DEFAULT 500,
    "leagueThresholds" JSONB,
    "dailyRewards" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GameConfig_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GameConfig_singleton" CHECK ("id" = 1)
);

-- CreateIndex
CREATE UNIQUE INDEX "GameProfile_userId_key" ON "GameProfile"("userId");

-- CreateIndex
CREATE INDEX "GameProfile_balance_idx" ON "GameProfile"("balance");

-- CreateIndex
CREATE INDEX "GameProfile_totalEarned_idx" ON "GameProfile"("totalEarned");

-- CreateIndex
CREATE UNIQUE INDEX "GameLedger_ref_key" ON "GameLedger"("ref");

-- CreateIndex
CREATE INDEX "GameLedger_userId_createdAt_idx" ON "GameLedger"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "GameLedger_type_createdAt_idx" ON "GameLedger"("type", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "GameTaskSubmission_userId_taskId_dateKey_key" ON "GameTaskSubmission"("userId", "taskId", "dateKey");

-- CreateIndex
CREATE INDEX "GameTaskSubmission_status_createdAt_idx" ON "GameTaskSubmission"("status", "createdAt");

-- CreateIndex
CREATE INDEX "GameTaskSubmission_userId_createdAt_idx" ON "GameTaskSubmission"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "GameProfile" ADD CONSTRAINT "GameProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameLedger" ADD CONSTRAINT "GameLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GameTaskSubmission" ADD CONSTRAINT "GameTaskSubmission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
