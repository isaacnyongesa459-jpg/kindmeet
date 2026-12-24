-- Phase A (additive only): email tokens for password reset / email
-- verification, report review fields, and photo ordering. Nothing is
-- dropped or altered; existing rows keep working (new columns are
-- nullable or defaulted).

-- CreateEnum
CREATE TYPE "EmailTokenPurpose" AS ENUM ('PASSWORD_RESET', 'EMAIL_VERIFICATION');

-- CreateTable
CREATE TABLE "EmailToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" "EmailTokenPurpose" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailToken_tokenHash_key" ON "EmailToken"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailToken_userId_purpose_usedAt_idx" ON "EmailToken"("userId", "purpose", "usedAt");

-- CreateIndex
CREATE INDEX "EmailToken_expiresAt_idx" ON "EmailToken"("expiresAt");

-- AddForeignKey
ALTER TABLE "EmailToken" ADD CONSTRAINT "EmailToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Report review fields (nullable; set by admin review actions).
ALTER TABLE "Report" ADD COLUMN "conversationId" TEXT;
ALTER TABLE "Report" ADD COLUMN "reviewedById" TEXT;
ALTER TABLE "Report" ADD COLUMN "reviewedAt" TIMESTAMP(3);
ALTER TABLE "Report" ADD COLUMN "adminNote" TEXT;

-- Photo ordering for the multi-photo manager (existing photos default 0;
-- ordering falls back to createdAt).
ALTER TABLE "Photo" ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0;
