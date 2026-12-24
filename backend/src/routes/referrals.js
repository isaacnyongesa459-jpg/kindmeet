import express from 'express';
import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { getGameConfig } from '../services/game.js';

export const referralsRouter = express.Router();
referralsRouter.use(requireAuth);

export const generateReferralCode = () =>
  `KM-${crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase().padEnd(8, 'X')}`;

// Existing users (created before referrals) get a code lazily on first read.
export async function ensureReferralCode(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
  if (user?.referralCode) return user.referralCode;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const updated = await prisma.user.update({
        where: { id: userId }, data: { referralCode: generateReferralCode() },
        select: { referralCode: true },
      });
      return updated.referralCode;
    } catch (error) {
      if (error?.code !== 'P2002') throw error; // collision: retry with a new code
    }
  }
  throw new Error('Could not allocate a referral code');
}

referralsRouter.get('/me', async (req, res, next) => {
  try {
    const code = await ensureReferralCode(req.auth.sub);
    const origin = env.FRONTEND_ORIGIN.split(',')[0].trim().replace(/\/$/, '');
    const [referrals, earnings, gameEarnings, gameConfig] = await Promise.all([
      prisma.user.findMany({
        where: { referredById: req.auth.sub },
        select: { id: true, status: true, createdAt: true, profile: { select: { displayName: true } } },
        orderBy: { createdAt: 'desc' }, take: 100,
      }),
      prisma.walletTransaction.aggregate({
        where: { userId: req.auth.sub, type: 'REFERRAL_REWARD' },
        _sum: { amountCoins: true },
      }),
      // Game-coin referral bonus (separate from wallet coins / USD).
      prisma.gameLedger.aggregate({
        where: { userId: req.auth.sub, type: 'REFERRAL' },
        _sum: { amount: true },
      }),
      getGameConfig(prisma),
    ]);
    return res.json({
      code,
      link: `${origin}/register.html?ref=${encodeURIComponent(code)}`,
      referrals: referrals.map((r) => ({
        id: r.id, displayName: r.profile?.displayName || null, status: r.status, joinedAt: r.createdAt,
      })),
      invitedCount: referrals.length,
      earningsCoins: earnings._sum.amountCoins || 0,
      rewardCoins: env.REFERRAL_REWARD_COINS,
      gameCoinsEarned: gameEarnings._sum.amount || 0,
      gameReferralBonus: gameConfig.referralBonus,
    });
  } catch (error) { return next(error); }
});
