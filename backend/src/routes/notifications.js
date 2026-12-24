import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import {
  serializeNotification, parseNotificationsQuery, listNotifications,
  unreadNotificationCount, deleteNotification,
} from '../services/community.js';

export const notificationsRouter = express.Router();
notificationsRouter.use(requireAuth);
// Personal data: never store in shared/browser caches.
notificationsRouter.use((req, res, next) => {
  res.set('Cache-Control', 'private, no-store');
  next();
});

// Back-compatible: no params returns the newest 50 plus unreadCount,
// now with `url` deep links on each notification and pagination
// fields. ?filter=all|unread|read &limit= &cursor= page through.
notificationsRouter.get('/', async (req, res, next) => {
  try {
    const parsed = parseNotificationsQuery(req.query);
    if (!parsed.ok) {
      return res.status(parsed.status).json({ error: parsed.error, message: parsed.message });
    }
    const result = await listNotifications(prisma, req.auth.sub, parsed);
    const { ok, ...body } = result;
    return res.json(body);
  } catch (error) { return next(error); }
});

notificationsRouter.get('/unread-count', async (req, res, next) => {
  try {
    return res.json({ unreadCount: await unreadNotificationCount(prisma, req.auth.sub) });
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
    return res.json({ notification: serializeNotification(notification) });
  } catch (error) { return next(error); }
});

notificationsRouter.delete('/:id', async (req, res, next) => {
  try {
    const result = await deleteNotification(prisma, req.auth.sub, req.params.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    const { ok, ...body } = result;
    return res.json(body);
  } catch (error) { return next(error); }
});
