-- Phase B (additive only): admin-configurable premium prices and
-- M-Pesa / PesaPal deposit fields on Payment. Nothing is dropped or
-- altered; existing rows keep working (new columns are nullable, the
-- config table starts empty and code falls back to catalogue prices).

-- CreateTable
CREATE TABLE "PremiumConfig" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "planPrices" JSONB,
    "freeDailySwipeLimit" INTEGER NOT NULL DEFAULT 30,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PremiumConfig_pkey" PRIMARY KEY ("id")
);

-- Payment provider fields for M-Pesa Daraja / PesaPal deposits:
-- providerReference is our unique merchant reference; chargedAmount /
-- chargedCurrency record what the provider actually charges (KES for
-- M-Pesa) when it differs from the USD wallet credit in amountUsd.
ALTER TABLE "Payment" ADD COLUMN "providerReference" TEXT;
ALTER TABLE "Payment" ADD COLUMN "chargedAmount" DECIMAL(12,2);
ALTER TABLE "Payment" ADD COLUMN "chargedCurrency" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Payment_providerReference_key" ON "Payment"("providerReference");

-- CreateIndex
CREATE INDEX "Payment_provider_status_createdAt_idx" ON "Payment"("provider", "status", "createdAt");
