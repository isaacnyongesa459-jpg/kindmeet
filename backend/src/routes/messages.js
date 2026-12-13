import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';

export const messagesRouter = express.Router();
messagesRouter.use(requireAuth);
const messageSchema = z.object({ body: z.string().trim().min(1).max(4000) });

messagesRouter.get('/conversations', async (req, res, next) => {
  try { const conversations = await prisma.conversation.findMany({ where: { members: { some: { userId: req.auth.sub } } }, include: { members: { include: { user: { select: { id: true, profile: true, photos: { where: { isPrimary: true } } } } } }, messages: { orderBy: { createdAt: 'desc' }, take: 1 } }, orderBy: { createdAt: 'desc' } }); return res.json({ conversations }); } catch (error) { return next(error); }
});

messagesRouter.get('/conversations/:conversationId/messages', async (req, res, next) => {
  try { const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: req.params.conversationId, userId: req.auth.sub } } }); if (!member) return res.status(403).json({ error: 'FORBIDDEN' }); const messages = await prisma.message.findMany({ where: { conversationId: req.params.conversationId }, orderBy: { createdAt: 'asc' }, take: 100 }); return res.json({ messages }); } catch (error) { return next(error); }
});

messagesRouter.post('/conversations/:conversationId/messages', validate(messageSchema), async (req, res, next) => {
  try { const member = await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId: req.params.conversationId, userId: req.auth.sub } } }); if (!member) return res.status(403).json({ error: 'FORBIDDEN' }); const message = await prisma.message.create({ data: { conversationId: req.params.conversationId, senderId: req.auth.sub, body: req.body.body } }); req.app.get('io').to(`conversation:${req.params.conversationId}`).emit('message:new', message); return res.status(201).json({ message }); } catch (error) { return next(error); }
});
