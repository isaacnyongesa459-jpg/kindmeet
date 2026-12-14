import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { preferencesSchema, profileSchema } from './schemas.js';

export const profileRouter = express.Router();
profileRouter.use(requireAuth);

profileRouter.get('/me', async (req, res, next) => {
  try {
    const profile = await prisma.profile.findUnique({ where: { userId: req.auth.sub }, include: { user: { select: { id: true, email: true, emailVerifiedAt: true, role: true, status: true } } } });
    if (!profile) return res.status(404).json({ error: 'PROFILE_NOT_FOUND' });
    return res.json({ profile });
  } catch (error) { return next(error); }
});

profileRouter.patch('/me', validate(profileSchema), async (req, res, next) => {
  try {
    const profile = await prisma.profile.update({ where: { userId: req.auth.sub }, data: req.body });
    return res.json({ profile });
  } catch (error) { return next(error); }
});

profileRouter.get('/preferences', async (req, res, next) => {
  try {
    const preferences = await prisma.preference.findUnique({ where: { userId: req.auth.sub } });
    if (!preferences) return res.status(404).json({ error: 'PREFERENCES_NOT_FOUND' });
    return res.json({ preferences });
  } catch (error) { return next(error); }
});

profileRouter.patch('/preferences', validate(preferencesSchema), async (req, res, next) => {
  try {
    const current = await prisma.preference.findUnique({ where: { userId: req.auth.sub } });
    if (!current) return res.status(404).json({ error: 'PREFERENCES_NOT_FOUND' });
    const minAge = req.body.minAge ?? current.minAge;
    const maxAge = req.body.maxAge ?? current.maxAge;
    if (minAge > maxAge) return res.status(422).json({ error: 'INVALID_AGE_RANGE' });
    const preferences = await prisma.preference.update({ where: { userId: req.auth.sub }, data: req.body });
    return res.json({ preferences });
  } catch (error) { return next(error); }
});

profileRouter.delete('/me', async (req, res, next) => {
  try {
    await prisma.$transaction(async (transaction) => {
      await transaction.user.update({ where: { id: req.auth.sub }, data: { status: 'DELETED', deletedAt: new Date(), email: `deleted+${req.auth.sub}@invalid.kindmeet`, passwordHash: 'DELETED' } });
      await transaction.refreshToken.updateMany({ where: { userId: req.auth.sub, revokedAt: null }, data: { revokedAt: new Date() } });
    });
    return res.status(204).end();
  } catch (error) { return next(error); }
});
