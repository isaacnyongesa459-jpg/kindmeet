import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { notifyUser, pushConfigFromEnv } from '../services/push.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { publicProfileSelect, serializePublicUser } from './helpers.js';

export const messagesRouter = express.Router();
messagesRouter.use(requireAuth);
const messageSchema = z.object({ body: z.string().trim().min(1).max(4000) });

messagesRouter.get('/conversations', async (req, res, next) => {
  try {
    const conversations = await prisma.conversation.findMany({
      where: { members: { some: { userId: req.auth.sub } } },
      include: {
        members: {
          include: {
            user: {
              select: {
                id: true, premiumUntil: true, verifiedAt: true, profile: { select: publicProfileSelect },
                photos: { where: { isPrimary: true, moderationStatus: 'APPROVED' } },
              },
            },
          },
        },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    });
    // Surface (but do not hide) blocked conversations so the UI can
    // show a blocked banner with unblock/report; sending stays 403.
    const [made, received] = await Promise.all([
      prisma.block.findMany({ where: { blockerId: req.auth.sub }, select: { blockedId: true } }),
      prisma.block.findMany({ where: { blockedId: req.auth.sub }, select: { blockerId: true } }),
    ]);
    const blockedByMe = new Set(made.map((b) => b.blockedId));
    const blockedMe = new Set(received.map((b) => b.blockerId));
    return res.json({
      conversations: conversations.map((c) => {
        const otherId = c.members.find((m) => m.user.id !== req.auth.sub)?.user.id;
        return {
          ...c,
          blocked: Boolean(otherId && (blockedByMe.has(otherId) || blockedMe.has(otherId))),
          blockedByMe: Boolean(otherId && blockedByMe.has(otherId)),
          members: c.members.map((m) => ({ ...m, user: serializePublicUser(m.user) })),
        };
      }),
    });
  } catch (error) { return next(error); }
});

async function requireMember(req, res) {
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId: req.params.conversationId, userId: req.auth.sub } },
  });
  if (!member) { res.status(403).json({ error: 'FORBIDDEN' }); return null; }
  return member;
}

messagesRouter.get('/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    if (!(await requireMember(req, res))) return undefined;
    const messages = await prisma.message.findMany({
      where: { conversationId: req.params.conversationId }, orderBy: { createdAt: 'asc' }, take: 100,
    });
    return res.json({ messages });
  } catch (error) { return next(error); }
});

messagesRouter.post('/conversations/:conversationId/messages', validate(messageSchema), async (req, res, next) => {
  try {
    if (!(await requireMember(req, res))) return undefined;
    // A block in either direction stops further messages, even in an
    // existing matched conversation.
    const others = await prisma.conversationMember.findMany({
      where: { conversationId: req.params.conversationId, userId: { not: req.auth.sub } },
      select: { userId: true },
    });
    const blocked = await prisma.block.findFirst({
      where: {
        OR: others.flatMap((o) => [
          { blockerId: req.auth.sub, blockedId: o.userId },
          { blockerId: o.userId, blockedId: req.auth.sub },
        ]),
      },
      select: { blockerId: true },
    });
    if (blocked) return res.status(403).json({ error: 'BLOCKED' });
    const message = await prisma.message.create({
      data: { conversationId: req.params.conversationId, senderId: req.auth.sub, body: req.body.body },
    });
    req.app.get('io').to(`conversation:${req.params.conversationId}`).emit('message:new', message);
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
});
