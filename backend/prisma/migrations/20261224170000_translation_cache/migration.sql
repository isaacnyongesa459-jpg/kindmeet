-- Dynamic translation + language preference (additive only):
-- Preference.preferredLanguage stores the member's UI language
-- (en/sw/fr/ar/ur, null = client default), and TranslationCache
-- caches provider translations keyed by sha256(trimmed text) +
-- target so repeat views cost no provider quota. Originals are
-- never stored or modified. Nothing is dropped or rewritten.

-- AlterTable
ALTER TABLE "Preference" ADD COLUMN "preferredLanguage" TEXT;

-- CreateTable
CREATE TABLE "TranslationCache" (
    "id" TEXT NOT NULL,
    "textHash" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "source" TEXT,
    "translatedText" TEXT NOT NULL,
    "provider" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TranslationCache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TranslationCache_textHash_target_key" ON "TranslationCache"("textHash", "target");

-- CreateIndex
CREATE INDEX "TranslationCache_createdAt_idx" ON "TranslationCache"("createdAt");
