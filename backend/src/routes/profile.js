import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { profileSchema } from './schemas.js';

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

profileRouter.delete('/me', async (req, res, next) => {
  try {
    await prisma.user.update({ where: { id: req.auth.sub }, data: { status: 'DELETED', deletedAt: new Date(), email: `deleted+${req.auth.sub}@invalid.kindmeet`, passwordHash: 'DELETED' } });
    return res.status(204).end();
  } catch (error) { return next(error); }
});
