import express from 'express';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { notifyUser, pushConfigFromEnv } from '../services/push.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { publicProfileSelect, serializePublicUser } from './helpers.js';
import {
  REPORT_CATEGORIES, isBlockedEitherWay, blockUser, unblockUser, createReport,
} from '../services/safety.js';
import { z } from 'zod';
import {
  getPremiumConfig, isPremium, likesReceivedGate, swipeGate, utcDayStart,
} from '../services/premium.js';
import { parseMembersQuery, listMembers } from '../services/community.js';
import { presence } from '../services/chat.js';

export const discoveryRouter = express.Router();
discoveryRouter.use(requireAuth);
const swipeSchema = z.object({ targetUserId: z.string().cuid(), type: z.enum(['LIKE', 'PASS', 'SUPERLIKE']) });
const reportSchema = z.object({
  targetUserId: z.string().cuid(),
  reason: z.enum(REPORT_CATEGORIES),
  details: z.string().trim().max(1000).optional(),
  conversationId: z.string().cuid().optional(),
  alsoBlock: z.boolean().optional(),
}).strict();
const profileSelect = { id: true, premiumUntil: true, verifiedAt: true, profile: { select: publicProfileSelect }, photos: { where: { moderationStatus: 'APPROVED' }, orderBy: { isPrimary: 'desc' } } };
const blockedIdsFor = async (userId) => {
  const [made, received] = await Promise.all([
    prisma.block.findMany({ where: { blockerId: userId }, select: { blockedId: true } }),
    prisma.block.findMany({ where: { blockedId: userId }, select: { blockerId: true } }),
  ]);
  return [...made.map((b) => b.blockedId), ...received.map((b) => b.blockerId)];
};

discoveryRouter.get('/', async (req, res, next) => {
  try {
    const me = await prisma.user.findUnique({ where: { id: req.auth.sub }, include: { preferences: true, sentSwipes: { select: { toId: true } }, blocksMade: { select: { blockedId: true } }, blocksReceived: { select: { blockerId: true } } } });
    const excluded = new Set([req.auth.sub, ...me.sentSwipes.map((x) => x.toId), ...me.blocksMade.map((x) => x.blockedId), ...me.blocksReceived.map((x) => x.blockerId)]);
    const profiles = await prisma.user.findMany({ where: { status: 'ACTIVE', id: { notIn: [...excluded] }, profile: { is: { isDiscoverable: true } } }, select: profileSelect, take: 30 });
    const [config, swipesToday] = await Promise.all([
      getPremiumConfig(prisma),
      prisma.swipe.count({
        where: { fromId: req.auth.sub, createdAt: { gte: utcDayStart() } },
      }),
    ]);
    const premium = isPremium(me.premiumUntil);
    return res.json({
      profiles: profiles.map((profile) => serializePublicUser(profile)),
      premium: {
        isPremium: premium,
        freeDailySwipeLimit: config.freeDailySwipeLimit,
        swipesToday,
        swipesRemainingToday: premium
          ? null : Math.max(0, config.freeDailySwipeLimit - swipesToday),
      },
    });
  } catch (error) { return next(error); }
});

// Searchable member directory: ?q= &country= &interest= &minAge=
// &maxAge= &online=1 &recent=1 &limit= &cursor=. Excludes self,
// non-discoverable and blocked members (either direction); hidden
// presence is respected. See services/community.js.
discoveryRouter.get('/members', async (req, res, next) => {
  try {
    const parsed = parseMembersQuery(req.query);
    if (!parsed.ok) {
      return res.status(parsed.status).json({ error: parsed.error, message: parsed.message });
    }
    res.set('Cache-Control', 'private, no-store');
    const result = await listMembers(prisma, req.auth.sub, parsed, { registry: presence });
    const { ok, ...body } = result;
    return res.json(body);
  } catch (error) { return next(error); }
});

discoveryRouter.post('/swipes', validate(swipeSchema), async (req, res, next) => {
  try {
    const { targetUserId, type } = req.body;
    if (targetUserId === req.auth.sub) return res.status(400).json({ error: 'CANNOT_SWIPE_SELF' });
    const target = await prisma.user.findFirst({ where: { id: targetUserId, status: 'ACTIVE' } });
    if (!target) return res.status(404).json({ error: 'TARGET_NOT_FOUND' });
    if (await isBlockedEitherWay(prisma, req.auth.sub, targetUserId)) {
      return res.status(403).json({ error: 'BLOCKED' });
    }
    // Premium gating + free daily swipe limit, enforced server-side in
    // one transaction with the swipe/match write. The row lock on the
    // swiper serialises concurrent swipes so the daily count cannot be
    // raced past the limit.
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${req.auth.sub} FOR UPDATE`;
      const me = await tx.user.findUnique({
        where: { id: req.auth.sub }, select: { premiumUntil: true },
      });
      const existing = await tx.swipe.findUnique({
        where: { fromId_toId: { fromId: req.auth.sub, toId: targetUserId } },
      });
      const config = await getPremiumConfig(tx);
      const swipesToday = await tx.swipe.count({
        where: { fromId: req.auth.sub, createdAt: { gte: utcDayStart() } },
      });
      const gate = swipeGate({
        premiumUntil: me?.premiumUntil, type, swipesToday,
        isNewSwipe: !existing,
        freeDailySwipeLimit: config.freeDailySwipeLimit,
      });
      if (gate) return { gate };
      const swipe = await tx.swipe.upsert({ where: { fromId_toId: { fromId: req.auth.sub, toId: targetUserId } }, update: { type, createdAt: new Date() }, create: { fromId: req.auth.sub, toId: targetUserId, type } });
      let match = null;
      let matchCreated = false;
      if (type !== 'PASS') {
        const reciprocal = await tx.swipe.findUnique({ where: { fromId_toId: { fromId: targetUserId, toId: req.auth.sub } } });
        if (reciprocal && reciprocal.type !== 'PASS') {
          const [userAId, userBId] = [req.auth.sub, targetUserId].sort();
          const priorMatch = await tx.match.findUnique({
            where: { userAId_userBId: { userAId, userBId } }, select: { status: true },
          });
          matchCreated = !priorMatch || priorMatch.status !== 'ACTIVE';
          match = await tx.match.upsert({ where: { userAId_userBId: { userAId, userBId } }, update: { status: 'ACTIVE' }, create: { userAId, userBId, conversation: { create: { members: { create: [{ userId: userAId }, { userId: userBId }] } } } } });
        }
      }
      const premium = isPremium(me?.premiumUntil);
      return {
        swipe, match, matchCreated,
        // Notify only on a genuinely new like (not a re-swipe/update).
        likeCreated: type !== 'PASS' && (!existing || existing.type === 'PASS'),
        premium: {
          isPremium: premium,
          freeDailySwipeLimit: config.freeDailySwipeLimit,
          swipesToday: existing ? swipesToday : swipesToday + 1,
          swipesRemainingToday: premium
            ? null
            : Math.max(0, config.freeDailySwipeLimit - (existing ? swipesToday : swipesToday + 1)),
        },
      };
    });
    if (result.gate) {
      const { status, ...body } = result.gate;
      return res.status(status).json(body);
    }
    // Match/like notifications + push, after commit. Best-effort: a
    // notification failure never undoes or fails the swipe.
    try {
      const pushOptions = { config: pushConfigFromEnv(env) };
      if (result.match && result.matchCreated) {
        await Promise.all([req.auth.sub, targetUserId].map((userId) => notifyUser(prisma, {
          userId, type: 'match', title: 'New match',
          body: 'You matched with a KindMeet member. Say hello!',
          data: { matchId: result.match.id, url: '/matches.html' },
        }, pushOptions)));
      } else if (result.likeCreated) {
        await notifyUser(prisma, {
          userId: targetUserId, type: type === 'SUPERLIKE' ? 'superlike' : 'like',
          title: type === 'SUPERLIKE' ? 'You received a Super Like' : 'Someone liked you',
          body: 'A KindMeet member liked your profile.',
          data: { url: '/likes.html' },
        }, pushOptions);
      }
    } catch { /* notifications are best-effort */ }
    const { matchCreated, likeCreated, ...response } = result;
    return res.status(201).json(response);
  } catch (error) { return next(error); }
});

discoveryRouter.get('/likes', async (req, res, next) => {
  try {
    // Likes received is a premium feature: free (including expired
    // premium) accounts get an honest 403, never the list.
    const me = await prisma.user.findUnique({
      where: { id: req.auth.sub }, select: { premiumUntil: true },
    });
    const gate = likesReceivedGate(me?.premiumUntil);
    if (gate) {
      const { status, ...body } = gate;
      return res.status(status).json(body);
    }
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
    const blocked = await blockedIdsFor(req.auth.sub);
    const matches = await prisma.match.findMany({ where: { status: 'ACTIVE', OR: [{ userAId: req.auth.sub }, { userBId: req.auth.sub }], NOT: [{ userAId: { in: blocked } }, { userBId: { in: blocked } }] }, include: { userA: { select: profileSelect }, userB: { select: profileSelect }, conversation: true }, orderBy: { createdAt: 'desc' } });
    return res.json({ matches: matches.map((m) => ({ ...m, userA: serializePublicUser(m.userA), userB: serializePublicUser(m.userB) })) });
  } catch (error) { return next(error); }
});

discoveryRouter.get('/blocks', async (req, res, next) => {
  try {
    const blocks = await prisma.block.findMany({
      where: { blockerId: req.auth.sub },
      orderBy: { createdAt: 'desc' },
      include: { blocked: { select: profileSelect } },
    });
    return res.json({
      blocks: blocks.map((b) => ({
        id: b.id, createdAt: b.createdAt, user: serializePublicUser(b.blocked),
      })),
    });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/blocks', validate(z.object({ targetUserId: z.string().cuid() }).strict()), async (req, res, next) => {
  try {
    const result = await blockUser(prisma, {
      blockerId: req.auth.sub, targetUserId: req.body.targetUserId,
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(201).json({ blocked: true, targetUserId: result.targetUserId });
  } catch (error) { return next(error); }
});

discoveryRouter.delete('/blocks/:targetUserId', async (req, res, next) => {
  try {
    const result = await unblockUser(prisma, {
      blockerId: req.auth.sub, targetUserId: req.params.targetUserId,
    });
    return res.json({ blocked: false, targetUserId: result.targetUserId });
  } catch (error) { return next(error); }
});

discoveryRouter.post('/reports', validate(reportSchema), async (req, res, next) => {
  try {
    const result = await createReport(prisma, {
      reporterId: req.auth.sub,
      targetUserId: req.body.targetUserId,
      reason: req.body.reason,
      details: req.body.details,
      conversationId: req.body.conversationId,
      alsoBlock: Boolean(req.body.alsoBlock),
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    return res.status(result.duplicate ? 200 : 201).json({
      report: { id: result.report.id, status: result.report.status, reason: result.report.reason },
      duplicate: result.duplicate,
      blocked: result.blocked,
    });
  } catch (error) { return next(error); }
});
