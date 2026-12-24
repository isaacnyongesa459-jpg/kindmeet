-- Chat completeness (additive only): image messages. Message.imageUrl
-- holds the https URL of an uploaded image; body stays the caption
-- ('' for image-only messages). The extra index backs the unread
-- counts (conversationId + readAt IS NULL). Read receipts reuse the
-- existing Message.readAt / ConversationMember.lastReadAt columns.
-- Nothing is dropped or rewritten.

-- AlterTable
ALTER TABLE "Message" ADD COLUMN "imageUrl" TEXT;

-- CreateIndex
CREATE INDEX "Message_conversationId_readAt_idx" ON "Message"("conversationId", "readAt");
