import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { isPremium } from './helpers.js';

export const subscriptionsRouter = express.Router();
subscriptionsRouter.use(requireAuth);

async function subscriptionState(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { premiumUntil: true } });
  const latest = await prisma.subscription.findFirst({
    where: { userId }, orderBy: { currentPeriodEnd: 'desc' },
  });
  const premiumUntil = user?.premiumUntil || null;
  const premium = isPremium(premiumUntil);
  if (!latest || !premium) {
    return { plan: 'free', status: latest && premiumUntil ? 'expired' : 'free', premiumUntil };
  }
  return {
    plan: latest.planId,
    status: latest.status === 'CANCELLED' ? 'cancelled' : 'active',
    premiumUntil,
    currentPeriodEnd: latest.currentPeriodEnd,
    cancelledAt: latest.cancelledAt,
  };
}

subscriptionsRouter.get('/me', async (req, res, next) => {
  try { return res.json(await subscriptionState(req.auth.sub)); } catch (error) { return next(error); }
});

// Cancelling stops renewal; premium stays until premiumUntil (already paid).
subscriptionsRouter.post('/cancel', async (req, res, next) => {
  try {
    await prisma.subscription.updateMany({
      where: { userId: req.auth.sub, status: 'ACTIVE', currentPeriodEnd: { gt: new Date() } },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    return res.json(await subscriptionState(req.auth.sub));
  } catch (error) { return next(error); }
});
