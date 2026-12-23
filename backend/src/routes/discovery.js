import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { publicProfileSelect, serializePublicUser } from './helpers.js';
import { z } from 'zod';

export const discoveryRouter = express.Router();
discoveryRouter.use(requireAuth);
const swipeSchema = z.object({ targetUserId: z.string().cuid(), type: z.enum(['LIKE', 'PASS', 'SUPERLIKE']) });
const reportSchema = z.object({ targetUserId: z.string().cuid(), reason: z.string().trim().min(3).max(80), details: z.string().trim().max(1000).optional() });
const profileSelect = { id: true, profile: { select: publicProfileSelect }, photos: { where: { moderationStatus: 'APPROVED' }, orderBy: { isPrimary: 'desc' } } };
const isBlockedEitherWay = async (a, b) => Boolean(await prisma.block.findFirst({
  where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] },
  select: { blockerId: true },
}));

discoveryRouter.get('/', async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.auth.sub }, include: { preferences: true, sentSwipes: { select: { toId: true } }, blocksMade: { select: { blockedId: true } }, blocksReceived: { select: { blockerId: true } } } });
    const excluded = new Set([req.auth.sub, ...me.sentSwipes.map((x) => x.toId), ...me.blocksMade.map((x) => x.blockedId), ...me.blocksReceived.map((x) => x.blockerId)]);
    const profiles = await prisma.user.findMany({ where: { status: 'ACTIVE', id: { notIn: [...excluded] }, profile: { is: { isDiscoverable: true } } }, select: profileSelect, take: 30 });
    return res.json({ profiles: profiles.map(serializePublicUser) });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/swipes', validate(swipeSchema), async (req, res, next) => {
  try {
    const { targetUserId, type } = req.body;
    if (targetUserId === req.auth.sub) return res.status(400).json({ error: 'CANNOT_SWIPE_SELF' });
    const target = await prisma.user.findFirst({ where: { id: targetUserId, status: 'ACTIVE' } });
    if (!target) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });
    if (await isBlockedEitherWay(req.auth.sub, targetUserId)) {
      return res.status(403).json({ error: 'BLOCKED' });
    }
    const swipe = await prisma.swipe.upsert({ where: { fromId_toId: { fromId: req.auth.sub, toId: targetUserId } }, update: { type, createdAt: new Date() }, create: { fromId: req.auth.sub, toId: targetUserId, type } });
    let match = null;
    if (type !== 'PASS') {
      const reciprocal = await prisma.swipe.findUnique({ where: { fromId_toId: { fromId: targetUserId, toId: req.auth.sub } } });
      if (reciprocal && reciprocal.type !== 'PASS') {
        const [userAId, userBId] = [req.auth.sub, targetUserId].sort();
        match = await prisma.match.upsert({ where: { userAId_userBId: { userAId, userBId } }, update: { status: 'ACTIVE' }, create: { userAId, userBId, conversation: { create: { members: { create: [{ userId: userAId }, { userId: userBId }] } } } } });
      }
    }
    return res.status(201).json({ swipe, match });
  } catch (error) { return next(error); }
});

discoveryRouter.get('/likes', async (req, res, next) => {
  try {
    const [blocksMade, blocksReceived] = await Promise.all([
      prisma.block.findMany({ where: { blockerId: req.auth.sub }, select: { blockedId: true } }),
      prisma.block.findMany({ where: { blockedId: req.auth.sub }, select: { blockerId: true } }),
    ]);
    const blocked = [...blocksMade.map((b) => b.blockedId), ...blocksReceived.map((b) => b.blockerId)];
    const swipes = await prisma.swipe.findMany({
      where: {
        toId: req.auth.sub, type: { in: ['LIKE', 'SUPERLIKE'] },
        fromId: { notIn: blocked }, from: { status: 'ACTIVE' },
      },
      include: { from: { select: profileSelect } },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
    return res.json({
      likes: swipes.map((s) => ({ id: s.id, type: s.type, createdAt: s.createdAt, user: serializePublicUser(s.from) })),
    });
  } catch (error) { return next(error); }
});

discoveryRouter.get('/matches', async (req, res, next) => {
  try {
    const matches = await prisma.match.findMany({ where: { status: 'ACTIVE', OR: [{ userAId: req.auth.sub }, { userBId: req.auth.sub }] }, include: { userA: { select: profileSelect }, userB: { select: profileSelect }, conversation: true }, orderBy: { createdAt: 'desc' } });
    return res.json({ matches: matches.map((m) => ({ ...m, userA: serializePublicUser(m.userA), userB: serializePublicUser(m.userB) })) });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/blocks', validate(z.object({ targetUserId: z.string().cuid() })), async (req, res, next) => {
  try {
    if (req.body.targetUserId === req.auth.sub) return res.status(400).json({ error: 'CANNOT_BLOCK_SELF' });
    const target = await prisma.user.findUnique({ where: { id: req.body.targetUserId }, select: { id: true } });
    if (!target) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });
    await prisma.block.upsert({ where: { blockerId_blockedId: { blockerId: req.auth.sub, blockedId: req.body.targetUserId } }, update: {}, create: { blockerId: req.auth.sub, blockedId: req.body.targetUserId } });
    return res.status(201).json({ blocked: true });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/reports', validate(reportSchema), async (req, res, next) => {
  try {
    if (req.body.targetUserId === req.auth.sub) return res.status(400).json({ error: 'CANNOT_REPORT_SELF' });
    const target = await prisma.user.findUnique({ where: { id: req.body.targetUserId }, select: { id: true } });
    if (!target) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });
    const report = await prisma.report.create({ data: { reporterId: req.auth.sub, targetId: req.body.targetUserId, reason: req.body.reason, details: req.body.details } });
    return res.status(201).json({ report: { id: report.id, status: report.status } });
  } catch (error) { return next(error); }
});
