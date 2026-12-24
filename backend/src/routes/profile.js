import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { clearRefreshCookie, requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { profileSchema } from './schemas.js';
import { isPremium } from '../services/premium.js';
import {
  cloudinaryConfigFromEnv, isCloudinaryConfigured, validatePhotoInput, uploadToCloudinary,
  deleteFromCloudinary, MAX_PHOTOS_PER_USER,
} from '../services/cloudinary.js';
import {
  profilePreferencesSchema, serializeProfilePreferences,
} from '../services/translate.js';

export const profileRouter = express.Router();
profileRouter.use(requireAuth);

profileRouter.get('/me', async (req, res, next) => {
  try {
    const profile = await prisma.profile.findUnique({ where: { userId: req.auth.sub }, include: { user: { select: { id: true, email: true, emailVerifiedAt: true, role: true, status: true, premiumUntil: true, verifiedAt: true } } } });
    if (!profile) return res.status(404).json({ error: 'PROFILE_NOT_FOUND' });
    const premium = isPremium(profile.user?.premiumUntil);
    return res.json({
      profile: {
        ...profile,
        isPremium: premium,
        premiumBadge: premium ? 'premium' : null,
        isVerified: Boolean(profile.user?.verifiedAt),
        verifiedBadge: profile.user?.verifiedAt ? 'verified' : null,
        user: profile.user ? { ...profile.user, isPremium: premium, isVerified: Boolean(profile.user.verifiedAt) } : profile.user,
      },
    });
  } catch (error) { return next(error); }
});

profileRouter.patch('/me', validate(profileSchema), async (req, res, next) => {
  try {
    const profile = await prisma.profile.update({ where: { userId: req.auth.sub }, data: req.body });
    return res.json({ profile });
  } catch (error) { return next(error); }
});

// Member preferences, including preferredLanguage (en/sw/fr/ar/ur,
// null = client default). Both endpoints return
// { preferences: { preferredLanguage, minAge, maxAge, genders,
// countries, maxDistanceKm, hideOnlineStatus } }; a member with no
// Preference row yet
// gets the defaults rather than a 404.
profileRouter.get('/preferences', async (req, res, next) => {
  try {
    const preference = await prisma.preference.findUnique({
      where: { userId: req.auth.sub },
    });
    return res.json({ preferences: serializeProfilePreferences(preference) });
  } catch (error) { return next(error); }
});

profileRouter.put('/preferences', validate(profilePreferencesSchema), async (req, res, next) => {
  try {
    const preference = await prisma.preference.upsert({
      where: { userId: req.auth.sub },
      update: req.body,
      // genders/countries have no database default; a first write
      // that only sets the language still needs them.
      create: { userId: req.auth.sub, genders: [], countries: [], ...req.body },
    });
    return res.json({ preferences: serializeProfilePreferences(preference) });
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
      where: { userId: req.auth.sub },
      orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
    return res.json({
      photos,
      uploadsConfigured: isCloudinaryConfigured(cloudinaryConfigFromEnv(env)),
      maxPhotos: MAX_PHOTOS_PER_USER,
    });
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
    if (count >= MAX_PHOTOS_PER_USER) return res.status(422).json({ error: 'PHOTO_LIMIT_REACHED' });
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
    let photo;
    try {
      photo = await prisma.$transaction(async (tx) => {
        // Recheck inside the transaction: parallel uploads must not
        // push the member past the photo limit.
        const current = await tx.photo.count({ where: { userId: req.auth.sub } });
        if (current >= MAX_PHOTOS_PER_USER) {
          const error = new Error('PHOTO_LIMIT_REACHED');
          error.code = 'PHOTO_LIMIT_REACHED';
          throw error;
        }
        if (isPrimary) {
          await tx.photo.updateMany({ where: { userId: req.auth.sub }, data: { isPrimary: false } });
        }
        return tx.photo.create({
          data: {
            userId: req.auth.sub, storageKey: uploaded.storageKey, publicUrl: uploaded.publicUrl,
            mimeType: uploaded.mimeType, byteSize: uploaded.byteSize,
            isPrimary, sortOrder: current, moderationStatus: 'PENDING',
          },
        });
      });
    } catch (error) {
      // Do not leave an orphaned Cloudinary asset behind a failed row.
      await deleteFromCloudinary(config, uploaded.storageKey).catch(() => {});
      if (error.code === 'PHOTO_LIMIT_REACHED') {
        return res.status(422).json({ error: 'PHOTO_LIMIT_REACHED' });
      }
      throw error;
    }
    return res.status(201).json({ photo });
  } catch (error) { return next(error); }
});

const photoPatchSchema = z.object({
  isPrimary: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(100).optional(),
}).strict().refine((d) => d.isPrimary !== undefined || d.sortOrder !== undefined,
  { message: 'Provide isPrimary or sortOrder.' });

// Make primary / reorder one of my photos.
profileRouter.patch('/photos/:id', validate(photoPatchSchema), async (req, res, next) => {
  try {
    const photo = await prisma.photo.findFirst({
      where: { id: req.params.id, userId: req.auth.sub },
    });
    if (!photo) return res.status(404).json({ error: 'PHOTO_NOT_FOUND' });
    const updated = await prisma.$transaction(async (tx) => {
      if (req.body.isPrimary) {
        await tx.photo.updateMany({
          where: { userId: req.auth.sub, id: { not: photo.id } },
          data: { isPrimary: false },
        });
      }
      return tx.photo.update({
        where: { id: photo.id },
        data: {
          ...(req.body.isPrimary !== undefined ? { isPrimary: req.body.isPrimary } : {}),
          ...(req.body.sortOrder !== undefined ? { sortOrder: req.body.sortOrder } : {}),
        },
      });
    });
    return res.json({ photo: updated });
  } catch (error) { return next(error); }
});

// Reorder all my photos at once: photoIds must be exactly my photo set.
profileRouter.put(
  '/photos/order',
  validate(z.object({ photoIds: z.array(z.string().cuid()).min(1).max(MAX_PHOTOS_PER_USER) }).strict()),
  async (req, res, next) => {
    try {
      const mine = await prisma.photo.findMany({
        where: { userId: req.auth.sub }, select: { id: true },
      });
      const mineIds = new Set(mine.map((ph) => ph.id));
      if (req.body.photoIds.length !== mineIds.size
        || req.body.photoIds.some((id) => !mineIds.has(id))) {
        return res.status(422).json({ error: 'VALIDATION_ERROR' });
      }
      await prisma.$transaction(req.body.photoIds.map((id, index) => prisma.photo.update({
        where: { id }, data: { sortOrder: index },
      })));
      const photos = await prisma.photo.findMany({
        where: { userId: req.auth.sub },
        orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
      return res.json({ photos });
    } catch (error) { return next(error); }
  },
);

// Remove one of my photos. When Cloudinary is configured the asset is
// destroyed first and a failure keeps the row (honest 502, no fake
// removal); without credentials the profile row is removed and the
// response says the cloud asset could not be deleted.
profileRouter.delete('/photos/:id', async (req, res, next) => {
  try {
    const photo = await prisma.photo.findFirst({
      where: { id: req.params.id, userId: req.auth.sub },
    });
    if (!photo) return res.status(404).json({ error: 'PHOTO_NOT_FOUND' });
    const config = cloudinaryConfigFromEnv(env);
    let cloudDeleted = false;
    if (isCloudinaryConfigured(config)) {
      try {
        await deleteFromCloudinary(config, photo.storageKey);
        cloudDeleted = true;
      } catch (error) {
        if (error.code === 'PHOTO_DELETE_FAILED') {
          return res.status(502).json({ error: 'PHOTO_DELETE_FAILED' });
        }
        throw error;
      }
    }
    await prisma.$transaction(async (tx) => {
      await tx.photo.delete({ where: { id: photo.id } });
      if (photo.isPrimary) {
        const nextPhoto = await tx.photo.findFirst({
          where: { userId: req.auth.sub },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        });
        if (nextPhoto) {
          await tx.photo.update({ where: { id: nextPhoto.id }, data: { isPrimary: true } });
        }
      }
    });
    return res.json({ ok: true, deleted: true, cloudDeleted });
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
