-- Community discovery + notifications (additive only):
-- Preference.hideOnlineStatus lets a member hide their online /
-- last-seen presence from other members, and the indexes below back
-- the community stats counts, the member directory search/pagination,
-- notification filtering/pagination and the existing match/message
-- lookups. Nothing is dropped, rewritten or backfilled; existing
-- rows get hideOnlineStatus = false (presence visible, as today).

-- AlterTable
ALTER TABLE "Preference" ADD COLUMN "hideOnlineStatus" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "User_status_lastActiveAt_idx" ON "User"("status", "lastActiveAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "User_verifiedAt_idx" ON "User"("verifiedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Profile_isDiscoverable_country_idx" ON "Profile"("isDiscoverable", "country");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Profile_displayName_idx" ON "Profile"("displayName");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Match_status_createdAt_idx" ON "Match"("status", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Match_userAId_status_idx" ON "Match"("userAId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Notification_userId_createdAt_idx" ON "Notification"("userId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Swipe_fromId_createdAt_idx" ON "Swipe"("fromId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Message_senderId_createdAt_idx" ON "Message"("senderId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ConversationMember_userId_idx" ON "ConversationMember"("userId");
