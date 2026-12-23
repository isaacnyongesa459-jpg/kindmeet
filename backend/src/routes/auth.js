import express from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { clearRefreshCookie, createRefreshToken, hashToken, persistRefreshToken, requireAuth, setRefreshCookie, signAccessToken } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { loginSchema, registerSchema } from './schemas.js';
import { generateReferralCode } from './referrals.js';
import { applyWalletTransaction } from '../services/fulfillment.js';
import jwt from 'jsonwebtoken';

export const authRouter = express.Router();
const publicUser = (user) => ({ id: user.id, email: user.email, role: user.role, status: user.status, emailVerifiedAt: user.emailVerifiedAt, profile: user.profile });

async function issueSession(user, req, res) {
  const refresh = createRefreshToken();
  await persistRefreshToken({ token: refresh, userId: user.id, req });
  setRefreshCookie(res, refresh);
  return { accessToken: signAccessToken(user), user: publicUser(user) };
}

authRouter.post('/register', validate(registerSchema), async (req, res, next) => {
  try {
    const { email, password, displayName, birthDate, country, city, referralCode } = req.body;
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing && existing.status !== 'DELETED') return res.status(409).json({ error: 'EMAIL_IN_USE' });
    let referrer = null;
    if (referralCode) {
      referrer = await prisma.user.findFirst({
        where: { referralCode: referralCode.toUpperCase(), status: 'ACTIVE' },
        select: { id: true },
      });
      if (!referrer) return res.status(422).json({ error: 'INVALID_REFERRAL_CODE' });
    }
    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email,
          passwordHash,
          referralCode: generateReferralCode(),
          referredById: referrer?.id || null,
          profile: { create: { displayName, birthDate, country, city, interests: [] } },
          preferences: { create: { genders: [], countries: [] } },
          wallet: { create: { balanceCoins: 0 } },
        },
        include: { profile: true },
      });
      if (referrer && env.REFERRAL_REWARD_COINS > 0) {
        await applyWalletTransaction(tx, {
          userId: referrer.id, type: 'REFERRAL_REWARD',
          amountCoins: env.REFERRAL_REWARD_COINS,
          description: 'Referral reward',
          referenceType: 'referral', referenceId: created.id,
          idempotencyKey: `referral:${created.id}`,
        });
        await tx.notification.create({
          data: {
            userId: referrer.id, type: 'referral', title: 'Referral reward',
            body: `Someone joined with your code. ${env.REFERRAL_REWARD_COINS} coins were added to your wallet.`,
            data: { referredUserId: created.id },
          },
        });
      }
      return created;
    });
    return res.status(201).json(await issueSession(user, req, res));
  } catch (error) { return next(error); }
});

authRouter.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { email: req.body.email }, include: { profile: true } });
    if (!user || !(await bcrypt.compare(req.body.password, user.passwordHash))) return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    if (user.status !== 'ACTIVE') return res.status(403).json({ error: 'ACCOUNT_UNAVAILABLE' });
    await prisma.user.update({ where: { id: user.id }, data: { lastActiveAt: new Date() } });
    return res.json(await issueSession(user, req, res));
  } catch (error) { return next(error); }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const raw = req.cookies.kindmeet_refresh;
    if (!raw) return res.status(401).json({ error: 'REFRESH_REQUIRED' });
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hashToken(raw) }, include: { user: { include: { profile: true } } } });
    if (!stored || stored.revokedAt || stored.expiresAt <= new Date() || stored.user.status !== 'ACTIVE') return res.status(401).json({ error: 'INVALID_REFRESH_TOKEN' });
    await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
    return res.json(await issueSession(stored.user, req, res));
  } catch (error) { return next(error); }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const raw = req.cookies.kindmeet_refresh;
    if (raw) await prisma.refreshToken.updateMany({ where: { tokenHash: hashToken(raw), revokedAt: null }, data: { revokedAt: new Date() } });
    clearRefreshCookie(res);
    return res.status(204).end();
  } catch (error) { return next(error); }
});

authRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.auth.sub }, include: { profile: true, photos: { orderBy: { createdAt: 'asc' } } } });
    if (!user || user.status !== 'ACTIVE') return res.status(401).json({ error: 'ACCOUNT_UNAVAILABLE' });
    return res.json({ user: publicUser({ ...user, profile: { ...user.profile, photos: user.photos } }) });
  } catch (error) { return next(error); }
});
