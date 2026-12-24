import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import {
  getPremiumConfig, subscriptionState, utcDayStart,
} from '../services/premium.js';

export const subscriptionsRouter = express.Router();
subscriptionsRouter.use(requireAuth);

async function currentSubscription(userId) {
  const now = new Date();
  // Lazily settle rows whose paid period has ended so admin/reporting
  // views agree with the entitlement rule (expired premium = free).
  await prisma.subscription.updateMany({
    where: { userId, status: 'ACTIVE', currentPeriodEnd: { lte: now } },
    data: { status: 'EXPIRED' },
  });
  const [user, latest, config, swipesToday] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { premiumUntil: true } }),
    prisma.subscription.findFirst({
      where: { userId }, orderBy: { currentPeriodEnd: 'desc' },
    }),
    getPremiumConfig(prisma),
    prisma.swipe.count({
      where: { fromId: userId, createdAt: { gte: utcDayStart(now) } },
    }),
  ]);
  const state = subscriptionState({
    premiumUntil: user?.premiumUntil || null, latest, now,
  });
  return {
    ...state,
    plans: config.plans,
    freeDailySwipeLimit: config.freeDailySwipeLimit,
    swipesToday,
    swipesRemainingToday: state.isPremium
      ? null : Math.max(0, config.freeDailySwipeLimit - swipesToday),
  };
}

subscriptionsRouter.get('/me', async (req, res, next) => {
  try { return res.json(await currentSubscription(req.auth.sub)); } catch (error) { return next(error); }
});

// Cancelling stops renewal; premium stays until premiumUntil (already paid).
subscriptionsRouter.post('/cancel', async (req, res, next) => {
  try {
    await prisma.subscription.updateMany({
      where: { userId: req.auth.sub, status: 'ACTIVE', currentPeriodEnd: { gt: new Date() } },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    return res.json(await currentSubscription(req.auth.sub));
  } catch (error) { return next(error); }
});
