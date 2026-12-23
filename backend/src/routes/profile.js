import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { clearRefreshCookie, requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { profileSchema } from './schemas.js';
import {
  cloudinaryConfigFromEnv, isCloudinaryConfigured, validatePhotoInput, uploadToCloudinary,
} from '../services/cloudinary.js';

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

const photoSchema = z.object({
  imageDataUrl: z.string().max(8_000_000).optional(),
  url: z.string().trim().max(2048).optional(),
  isPrimary: z.boolean().optional(),
});

profileRouter.get('/photos', async (req, res, next) => {
  try {
    const photos = await prisma.photo.findMany({
      where: { userId: req.auth.sub }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
    return res.json({ photos });
  } catch (error) { return next(error); }
});

// Cloudinary-backed upload. Without CLOUDINARY_* env vars this is a clear
// 503 PHOTOS_NOT_CONFIGURED — never a fake success. New photos stay
// moderationStatus PENDING until reviewed.
profileRouter.post('/photos', validate(photoSchema), async (req, res, next) => {
  try {
    const check = validatePhotoInput(req.body);
    if (!check.ok) return res.status(422).json({ error: 'VALIDATION_ERROR', message: check.error });
    const config = cloudinaryConfigFromEnv(env);
    if (!isCloudinaryConfigured(config)) return res.status(503).json({ error: 'PHOTOS_NOT_CONFIGURED' });
    const count = await prisma.photo.count({ where: { userId: req.auth.sub } });
    if (count >= 10) return res.status(422).json({ error: 'PHOTO_LIMIT_REACHED' });
    let uploaded;
    try {
      uploaded = await uploadToCloudinary(config, {
        file: req.body.imageDataUrl || req.body.url, userId: req.auth.sub,
      });
    } catch (error) {
      if (error.code === 'PHOTO_UPLOAD_FAILED') return res.status(502).json({ error: 'PHOTO_UPLOAD_FAILED' });
      throw error;
    }
    const isPrimary = Boolean(req.body.isPrimary) || count === 0;
    const photo = await prisma.$transaction(async (tx) => {
      if (isPrimary) {
        await tx.photo.updateMany({ where: { userId: req.auth.sub }, data: { isPrimary: false } });
      }
      return tx.photo.create({
        data: {
          userId: req.auth.sub, storageKey: uploaded.storageKey, publicUrl: uploaded.publicUrl,
          mimeType: uploaded.mimeType, byteSize: uploaded.byteSize,
          isPrimary, moderationStatus: 'PENDING',
        },
      });
    });
    return res.status(201).json({ photo });
  } catch (error) { return next(error); }
});

profileRouter.delete('/me', async (req, res, next) => {
  try {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: req.auth.sub },
        data: {
          status: 'DELETED', deletedAt: new Date(), tokenVersion: { increment: 1 },
          email: `deleted+${req.auth.sub}@invalid.kindmeet`, passwordHash: 'DELETED',
        },
      }),
      prisma.refreshToken.updateMany({
        where: { userId: req.auth.sub, revokedAt: null }, data: { revokedAt: new Date() },
      }),
    ]);
    clearRefreshCookie(res);
    return res.status(204).end();
  } catch (error) { return next(error); }
});
