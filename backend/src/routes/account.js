import express from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { clearRefreshCookie, requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';

export const accountRouter = express.Router();
accountRouter.use(requireAuth);

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: z.string().min(12).max(128),
});

accountRouter.post('/change-password', validate(changePasswordSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth.sub } });
    if (!user || user.status !== 'ACTIVE') return res.status(401).json({ error: 'ACCOUNT_UNAVAILABLE' });
    if (!(await bcrypt.compare(req.body.currentPassword, user.passwordHash))) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    }
    if (req.body.newPassword === req.body.currentPassword) {
      return res.status(422).json({ error: 'PASSWORD_UNCHANGED' });
    }
    const passwordHash = await bcrypt.hash(req.body.newPassword, 12);
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { passwordHash, tokenVersion: { increment: 1 } } }),
      // Force every other session to sign in again with the new password.
      prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() },
      }),
    ]);
    // Security notification (best-effort: never fail the change).
    try {
      await prisma.notification.create({
        data: {
          userId: user.id, type: 'security', title: 'Password changed',
          body: 'Your KindMeet password was changed. If this was not you, reset your password immediately.',
          data: { url: '/security.html' },
        },
      });
    } catch { /* notifications are best-effort */ }
    return res.json({ ok: true });
  } catch (error) { return next(error); }
});

const deleteSchema = z.object({ password: z.string().min(1).max(128).optional() }).default({});

// Soft delete (same semantics as DELETE /api/profile/me): credentials are
// invalidated and the email is released; financial records are retained.
accountRouter.delete('/', validate(deleteSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth.sub } });
    if (!user || user.status === 'DELETED') return res.status(401).json({ error: 'ACCOUNT_UNAVAILABLE' });
    if (req.body?.password && !(await bcrypt.compare(req.body.password, user.passwordHash))) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    }
    await prisma.$transaction([
      prisma.user.update({
        where: { id: user.id },
        data: {
          status: 'DELETED', deletedAt: new Date(), tokenVersion: { increment: 1 },
          email: `deleted+${user.id}@invalid.kindmeet`, passwordHash: 'DELETED',
        },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() },
      }),
    ]);
    clearRefreshCookie(res);
    return res.json({ ok: true, deleted: true });
  } catch (error) { return next(error); }
});
