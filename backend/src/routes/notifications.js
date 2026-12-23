import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { parseLimit } from './helpers.js';

export const notificationsRouter = express.Router();
notificationsRouter.use(requireAuth);

const serialize = (n) => ({
  id: n.id, type: n.type, title: n.title, body: n.body,
  data: n.data, readAt: n.readAt, createdAt: n.createdAt,
});

notificationsRouter.get('/', async (req, res, next) => {
  try {
    const [notifications, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' },
        take: parseLimit(req.query.limit),
      }),
      prisma.notification.count({ where: { userId: req.auth.sub, readAt: null } }),
    ]);
    return res.json({ notifications: notifications.map(serialize), unreadCount });
  } catch (error) { return next(error); }
});

notificationsRouter.post('/read-all', async (req, res, next) => {
  try {
    const result = await prisma.notification.updateMany({
      where: { userId: req.auth.sub, readAt: null }, data: { readAt: new Date() },
    });
    return res.json({ updated: result.count, unreadCount: 0 });
  } catch (error) { return next(error); }
});

notificationsRouter.post('/:id/read', async (req, res, next) => {
  try {
    const result = await prisma.notification.updateMany({
      where: { id: req.params.id, userId: req.auth.sub, readAt: null },
      data: { readAt: new Date() },
    });
    if (result.count === 0) {
      const exists = await prisma.notification.findFirst({
        where: { id: req.params.id, userId: req.auth.sub }, select: { id: true },
      });
      if (!exists) return res.status(404).json({ error: 'NOTIFICATION_NOT_FOUND' });
    }
    const notification = await prisma.notification.findUnique({ where: { id: req.params.id } });
    return res.json({ notification: serialize(notification) });
  } catch (error) { return next(error); }
});
