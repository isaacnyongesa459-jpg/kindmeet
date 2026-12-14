import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';

export const messagesRouter = express.Router();
messagesRouter.use(requireAuth);
const messageSchema = z.object({ body: z.string().trim().min(1).max(4000) });
const conversationUserSelect = {
  id: true,
  profile: { select: {
    displayName: true,
    birthDate: true,
    city: true,
    country: true,
    bio: true,
    intention: true,
    interests: true,
  } },
  photos: {
    where: { isPrimary: true, moderationStatus: 'APPROVED' },
    select: { id: true, publicUrl: true, isPrimary: true },
  },
};

function publicConversationUser(user) {
  if (!user?.profile) return user;
  const { birthDate, ...profile } = user.profile;
  if (!birthDate) return { ...user, profile: { ...profile, age: null } };
  const birth = new Date(birthDate);
  const today = new Date();
  let age = today.getUTCFullYear() - birth.getUTCFullYear();
  if (today.getUTCMonth() < birth.getUTCMonth() || (today.getUTCMonth() === birth.getUTCMonth() && today.getUTCDate() < birth.getUTCDate())) age -= 1;
  return { ...user, profile: { ...profile, age } };
}

async function findActiveMember(conversationId, userId) {
  const member = await prisma.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
    include: { conversation: { include: { match: true } } },
  });
  return member?.conversation?.match?.status === 'ACTIVE' ? member : null;
}

messagesRouter.get('/conversations', async (req, res, next) => {
  try {
    const conversations = await prisma.conversation.findMany({
      where: {
        members: { some: { userId: req.auth.sub } },
        match: { status: 'ACTIVE' },
      },
      include: {
        members: { include: { user: { select: conversationUserSelect } } },
        messages: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    });
    const safeConversations = conversations.map((conversation) => ({
      ...conversation,
      members: conversation.members.map((member) => ({ ...member, user: publicConversationUser(member.user) })),
    }));
    return res.json({ conversations: safeConversations });
  } catch (error) { return next(error); }
});

messagesRouter.get('/conversations/:conversationId/messages', async (req, res, next) => {
  try {
    const member = await findActiveMember(req.params.conversationId, req.auth.sub);
    if (!member) return res.status(403).json({ error: 'FORBIDDEN' });
    const messages = await prisma.message.findMany({ where: { conversationId: req.params.conversationId }, orderBy: { createdAt: 'asc' }, take: 100 });
    return res.json({ messages });
  } catch (error) { return next(error); }
});

messagesRouter.post('/conversations/:conversationId/messages', validate(messageSchema), async (req, res, next) => {
  try {
    const member = await findActiveMember(req.params.conversationId, req.auth.sub);
    if (!member) return res.status(403).json({ error: 'FORBIDDEN' });
    const message = await prisma.message.create({ data: { conversationId: req.params.conversationId, senderId: req.auth.sub, body: req.body.body } });
    req.app.get('io').to(`conversation:${req.params.conversationId}`).emit('message:new', message);
    return res.status(201).json({ message });
  } catch (error) { return next(error); }
});
