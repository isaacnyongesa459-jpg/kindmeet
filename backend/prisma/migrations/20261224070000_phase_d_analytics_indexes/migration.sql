-- Phase D Super Admin analytics (additive only): indexes that back the
-- dashboard's real-record aggregates (registrations, last-seen/DAU,
-- matches/messages/gifts series, subscription monitoring, geography).
-- User.lastActiveAt already exists and is now refreshed (throttled) on
-- authenticated activity. Nothing is dropped or rewritten.

-- CreateIndex
CREATE INDEX "User_createdAt_idx" ON "User"("createdAt");
CREATE INDEX "User_lastActiveAt_idx" ON "User"("lastActiveAt");
CREATE INDEX "User_status_createdAt_idx" ON "User"("status", "createdAt");
CREATE INDEX "WalletTransaction_type_createdAt_idx" ON "WalletTransaction"("type", "createdAt");
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status", "currentPeriodEnd");
CREATE INDEX "Subscription_createdAt_idx" ON "Subscription"("createdAt");
CREATE INDEX "Profile_country_idx" ON "Profile"("country");
CREATE INDEX "Swipe_createdAt_idx" ON "Swipe"("createdAt");
CREATE INDEX "Match_createdAt_idx" ON "Match"("createdAt");
CREATE INDEX "Message_createdAt_idx" ON "Message"("createdAt");
CREATE INDEX "Block_createdAt_idx" ON "Block"("createdAt");
CREATE INDEX "GiftTransaction_createdAt_idx" ON "GiftTransaction"("createdAt");
