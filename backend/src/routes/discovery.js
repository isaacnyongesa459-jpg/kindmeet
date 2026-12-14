import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { z } from 'zod';

export const discoveryRouter = express.Router();
discoveryRouter.use(requireAuth);
const swipeSchema = z.object({ targetUserId: z.string().cuid(), type: z.enum(['LIKE', 'PASS', 'SUPERLIKE']) });
const reportSchema = z.object({ targetUserId: z.string().cuid(), reason: z.string().trim().min(3).max(80), details: z.string().trim().max(1000).optional() });

// Coordinates and date of birth are selected only for server-side filtering and
// removed before the profile response is serialized.
const profileSelect = {
  id: true,
  profile: { select: {
    displayName: true,
    birthDate: true,
    latitude: true,
    longitude: true,
    country: true,
    city: true,
    bio: true,
    intention: true,
    occupation: true,
    education: true,
    interests: true,
  } },
  photos: {
    where: { moderationStatus: 'APPROVED' },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: { id: true, publicUrl: true, mimeType: true, isPrimary: true },
  },
};

function ageAt(birthDate, now = new Date()) {
  if (!birthDate) return null;
  const birth = new Date(birthDate);
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday = now.getUTCMonth() < birth.getUTCMonth()
    || (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

function presentUser(user) {
  if (!user?.profile) return user;
  const { birthDate, latitude, longitude, ...profile } = user.profile;
  return { ...user, profile: { ...profile, age: ageAt(birthDate) } };
}

function subtractYears(date, years) {
  const result = new Date(date);
  result.setUTCFullYear(result.getUTCFullYear() - years);
  return result;
}

function birthDateBounds(minAge, maxAge) {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const oldestExclusive = subtractYears(today, maxAge + 1);
  oldestExclusive.setUTCDate(oldestExclusive.getUTCDate() + 1);
  const youngestExclusive = subtractYears(today, minAge);
  youngestExclusive.setUTCDate(youngestExclusive.getUTCDate() + 1);
  return { gte: oldestExclusive, lt: youngestExclusive };
}

function blockedIdsFor(user) {
  return [...new Set([
    ...user.blocksMade.map((block) => block.blockedId),
    ...user.blocksReceived.map((block) => block.blockerId),
  ])];
}

function overlapCount(first = [], second = []) {
  const other = new Set(second.map((item) => item.toLocaleLowerCase()));
  return first.reduce((total, item) => total + Number(other.has(item.toLocaleLowerCase())), 0);
}

function coordinates(profile) {
  if (profile?.latitude == null || profile?.longitude == null) return null;
  const latitude = Number(profile?.latitude);
  const longitude = Number(profile?.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude) && latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
    ? { latitude, longitude }
    : null;
}

function distanceKm(first, second) {
  if (!first || !second) return null;
  const radians = (degrees) => degrees * Math.PI / 180;
  const dLat = radians(second.latitude - first.latitude);
  const dLon = radians(second.longitude - first.longitude);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(first.latitude)) * Math.cos(radians(second.latitude)) * Math.sin(dLon / 2) ** 2;
  const bounded = Math.min(1, Math.max(0, a));
  return 6371 * 2 * Math.atan2(Math.sqrt(bounded), Math.sqrt(1 - bounded));
}

discoveryRouter.get('/', async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({
      where: { id: req.auth.sub },
      include: { profile: true, preferences: true, sentSwipes: { select: { toId: true } }, blocksMade: { select: { blockedId: true } }, blocksReceived: { select: { blockerId: true } } },
    });
    if (!me || me.status !== 'ACTIVE') return res.status(401).json({ error: 'ACCOUNT_UNAVAILABLE' });

    const excluded = new Set([req.auth.sub, ...me.sentSwipes.map((swipe) => swipe.toId), ...blockedIdsFor(me)]);
    const minAge = Math.max(18, me.preferences?.minAge ?? 18);
    const maxAge = Math.min(99, me.preferences?.maxAge ?? 99);
    const countries = me.preferences?.countries ?? [];
    const maxDistanceKm = me.preferences?.maxDistanceKm ?? null;
    const origin = coordinates(me.profile);
    const distanceApplied = Boolean(maxDistanceKm && origin);
    const where = {
      status: 'ACTIVE',
      id: { notIn: [...excluded] },
      profile: { is: {
        isDiscoverable: true,
        birthDate: birthDateBounds(minAge, Math.max(minAge, maxAge)),
        ...(countries.length ? { country: { in: countries } } : {}),
      } },
    };
    const candidates = await prisma.user.findMany({ where, select: profileSelect, take: 100 });
    const ownInterests = me.profile?.interests ?? [];
    const ownCity = me.profile?.city?.trim().toLocaleLowerCase();
    const ownCountry = me.profile?.country?.trim().toLocaleLowerCase();
    const eligible = candidates
      .map((candidate) => ({
        candidate,
        age: ageAt(candidate.profile?.birthDate),
        distance: distanceKm(origin, coordinates(candidate.profile)),
        score: overlapCount(ownInterests, candidate.profile?.interests)
          + Number(Boolean(ownCity && ownCity === candidate.profile?.city?.trim().toLocaleLowerCase())) * 2
          + Number(Boolean(ownCountry && ownCountry === candidate.profile?.country?.trim().toLocaleLowerCase())),
      }))
      .filter(({ age, distance }) => age !== null && age >= minAge && age <= maxAge
        && (!distanceApplied || (distance !== null && distance <= maxDistanceKm)))
      .sort((a, b) => b.score - a.score)
      .slice(0, 30)
      .map(({ candidate }) => presentUser(candidate));
    return res.json({ profiles: eligible, filters: { distanceApplied } });
  } catch (error) { return next(error); }
});

discoveryRouter.get('/likes', async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({
      where: { id: req.auth.sub },
      select: { id: true, status: true, sentSwipes: { select: { toId: true } }, blocksMade: { select: { blockedId: true } }, blocksReceived: { select: { blockerId: true } } },
    });
    if (!me || me.status !== 'ACTIVE') return res.status(401).json({ error: 'ACCOUNT_UNAVAILABLE' });
    const excluded = [...new Set([...blockedIdsFor(me), ...me.sentSwipes.map((swipe) => swipe.toId)])];
    const received = await prisma.swipe.findMany({
      where: {
        toId: req.auth.sub,
        type: { in: ['LIKE', 'SUPERLIKE'] },
        fromId: { notIn: excluded },
        from: { status: 'ACTIVE' },
      },
      include: { from: { select: profileSelect } },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    const likes = received.map((swipe) => ({ ...presentUser(swipe.from), swipeType: swipe.type, likedAt: swipe.createdAt }));
    return res.json({ likes });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/swipes', validate(swipeSchema), async (req, res, next) => {
  try {
    const { targetUserId, type } = req.body;
    if (targetUserId === req.auth.sub) return res.status(400).json({ error: 'CANNOT_SWIPE_SELF' });
    const target = await prisma.user.findFirst({ where: { id: targetUserId, status: 'ACTIVE' } });
    if (!target) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });
    const existingBlock = await prisma.block.findFirst({ where: { OR: [{ blockerId: req.auth.sub, blockedId: targetUserId }, { blockerId: targetUserId, blockedId: req.auth.sub }] }, select: { id: true } });
    if (existingBlock) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });

    const swipe = await prisma.swipe.upsert({
      where: { fromId_toId: { fromId: req.auth.sub, toId: targetUserId } },
      update: { type, createdAt: new Date() },
      create: { fromId: req.auth.sub, toId: targetUserId, type },
    });
    let match = null;
    if (type !== 'PASS') {
      const reciprocal = await prisma.swipe.findUnique({ where: { fromId_toId: { fromId: targetUserId, toId: req.auth.sub } } });
      if (reciprocal && reciprocal.type !== 'PASS') {
        const [userAId, userBId] = [req.auth.sub, targetUserId].sort();
        match = await prisma.match.upsert({
          where: { userAId_userBId: { userAId, userBId } },
          update: { status: 'ACTIVE' },
          create: { userAId, userBId, conversation: { create: { members: { create: [{ userId: userAId }, { userId: userBId }] } } } },
        });
      }
    }
    return res.status(201).json({ swipe, match });
  } catch (error) { return next(error); }
});

discoveryRouter.get('/matches', async (req, res, next) => {
  try {
    const matches = await prisma.match.findMany({
      where: { status: 'ACTIVE', OR: [{ userAId: req.auth.sub }, { userBId: req.auth.sub }] },
      include: { userA: { select: profileSelect }, userB: { select: profileSelect }, conversation: true },
      orderBy: { createdAt: 'desc' },
    });
    return res.json({ matches: matches.map((match) => ({ ...match, userA: presentUser(match.userA), userB: presentUser(match.userB) })) });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/blocks', validate(z.object({ targetUserId: z.string().cuid() })), async (req, res, next) => {
  try {
    const { targetUserId } = req.body;
    if (targetUserId === req.auth.sub) return res.status(400).json({ error: 'CANNOT_BLOCK_SELF' });
    const target = await prisma.user.findFirst({ where: { id: targetUserId, status: 'ACTIVE' }, select: { id: true } });
    if (!target) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });
    const [userAId, userBId] = [req.auth.sub, targetUserId].sort();
    await prisma.$transaction([
      prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: req.auth.sub, blockedId: targetUserId } }, update: {}, create: { blockerId: req.auth.sub, blockedId: targetUserId } }),
      prisma.match.updateMany({ where: { userAId, userBId, status: 'ACTIVE' }, data: { status: 'UNMATCHED' } }),
    ]);
    const conversation = await prisma.conversation.findFirst({ where: { match: { userAId, userBId } }, select: { id: true } });
    if (conversation) {
      const room = `conversation:${conversation.id}`;
      req.app.get('io')?.in(room).socketsLeave(room);
    }
    return res.status(201).json({ blocked: true });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/reports', validate(reportSchema), async (req, res, next) => {
  try {
    const { targetUserId, reason, details } = req.body;
    if (targetUserId === req.auth.sub) return res.status(400).json({ error: 'CANNOT_REPORT_SELF' });
    const target = await prisma.user.findFirst({ where: { id: targetUserId, status: 'ACTIVE' }, select: { id: true } });
    if (!target) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });
    const report = await prisma.report.create({ data: { reporterId: req.auth.sub, targetId: targetUserId, reason, details } });
    return res.status(201).json({ report: { id: report.id, status: report.status } });
  } catch (error) { return next(error); }
});
