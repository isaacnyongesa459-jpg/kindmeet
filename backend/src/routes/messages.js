import express from 'express';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { notifyUser, pushConfigFromEnv } from '../services/push.js';
import {
  listConversations, markConversationRead, messageInputSchema,
  requireConversationMember, sendChatMessage, unreadMessageCount,
} from '../services/chat.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';

export const messagesRouter = express.Router();
messagesRouter.use(requireAuth);

// Each conversation carries unreadCount + otherPresence
// { userId, online, lastActiveAt }; the response also carries the
// member's totalUnread across all conversations.
messagesRouter.get('/conversations', async (req, res, next) => {
  try {
    return res.json(await listConversations(prisma, req.auth.sub));
  } catch (error) { return next(error); }
});

messagesRouter.get('/unread-count', async (req, res, next) => {
  try {
    return res.json({ unreadCount: await unreadMessageCount(prisma, req.auth.sub) });
  } catch (error) { return next(error); }
});

messagesRouter.get('/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const member = await requireConversationMember(
      prisma, req.params.conversationId, req.auth.sub);
    if (!member) return res.status(403).json({ error: 'FORBIDDEN' });
    const messages = await prisma.message.findMany({
      where: { conversationId: req.params.conversationId }, orderBy: { createdAt: 'asc' }, take: 100,
    });
    return res.json({ messages });
  } catch (error) { return next(error); }
});

// Text, image (https imageUrl), or image + caption; at least one of
// body/imageUrl is required (services/chat.js). A block in either
// direction stops further messages with 403 BLOCKED, even in an
// existing matched conversation.
messagesRouter.post(
  '/conversations/:conversationId/messages',
  validate(messageInputSchema),
  async (req, res, next) => {
    try {
      const result = await sendChatMessage(prisma, {
        conversationId: req.params.conversationId,
        senderId: req.auth.sub,
        body: req.body.body,
        imageUrl: req.body.imageUrl,
      });
      if (!result.ok) return res.status(result.status).json({ error: result.error });
      const { message, others } = result;
      req.app.get('io')?.to(`conversation:${req.params.conversationId}`).emit('message:new', message);
      // Message notification + push to the other member(s), deduped
      // while an earlier one for this conversation is still unread so a
      // busy chat does not flood the inbox. Message content is never
      // copied into the notification/push.
      try {
        for (const other of others) {
          const unread = await prisma.notification.findFirst({
            where: { userId: other.userId, type: 'message', readAt: null },
            orderBy: { createdAt: 'desc' },
          });
          if (unread?.data?.conversationId === req.params.conversationId) continue;
          await notifyUser(prisma, {
            userId: other.userId, type: 'message', title: 'New message',
            body: 'You have a new message on KindMeet.',
            data: { conversationId: req.params.conversationId },
          }, { config: pushConfigFromEnv(env) });
        }
      } catch { /* notifications are best-effort */ }
      return res.status(201).json({ message });
    } catch (error) { return next(error); }
  },
);

// Read receipt: stamps the member's lastReadAt, readAt on the other
// member's unread messages, clears this chat's message notifications,
// and tells the room via message:read.
messagesRouter.post('/conversations/:conversationId/read', async (req, res, next) => {
  try {
    const result = await markConversationRead(prisma, {
      conversationId: req.params.conversationId, userId: req.auth.sub,
    });
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    req.app.get('io')?.to(`conversation:${req.params.conversationId}`).emit('message:read', {
      conversationId: req.params.conversationId,
      readerId: req.auth.sub,
      readAt: result.readAt,
    });
    return res.json({
      readAt: result.readAt,
      updated: result.updated,
      notificationsUpdated: result.notificationsUpdated,
    });
  } catch (error) { return next(error); }
});
