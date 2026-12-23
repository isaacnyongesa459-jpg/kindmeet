import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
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
                id: true, profile: { select: publicProfileSelect },
                photos: { where: { isPrimary: true, moderationStatus: 'APPROVED' } },
              },
            },
          },
        },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    });
    return res.json({
      conversations: conversations.map((c) => ({
        ...c,
        members: c.members.map((m) => ({ ...m, user: serializePublicUser(m.user) })),
      })),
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
    return res.status(201).json({ message });
  } catch (error) { return next(error); }
});
