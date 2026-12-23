import express from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { clearRefreshCookie, createRefreshToken, hashToken, persistRefreshToken, requireAuth, setRefreshCookie, signAccessToken, verifyAccessToken } from '../middleware/auth.js';
import { validate, originGuard } from '../middleware/http.js';
import { rotateRefreshToken } from '../services/sessions.js';
import crypto from 'node:crypto';
import { loginSchema, registerSchema } from './schemas.js';
import { generateReferralCode } from './referrals.js';
import { applyWalletTransaction } from '../services/fulfillment.js';

export const authRouter = express.Router();
const cookieOriginGuard = originGuard(env.FRONTEND_ORIGIN.split(','));
// Compared against when the email is unknown (or the stored hash is a
// tombstone), so login timing does not reveal whether an account exists.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 12);
export const REFERRAL_DAILY_CAP = 10;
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
      // Sybil mitigation: cap rewarded referrals per referrer per day
      // (accounts are not email-verified yet, so uncapped instant rewards
      // would be farmable with throwaway registrations).
      const rewardsToday = referrer ? await tx.walletTransaction.count({
        where: {
          userId: referrer.id, type: 'REFERRAL_REWARD',
          createdAt: { gt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
        },
      }) : 0;
      if (referrer && env.REFERRAL_REWARD_COINS > 0 && rewardsToday < REFERRAL_DAILY_CAP) {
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
  } catch (error) {
    // Lost a duplicate-registration race on the unique email index.
    if (error?.code === 'P2002' && String(error?.meta?.target || '').includes('email')) {
      return res.status(409).json({ error: 'EMAIL_IN_USE' });
    }
    return next(error);
  }
});

authRouter.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { email: req.body.email }, include: { profile: true } });
    const hashToCheck = user && /^\$2[aby]\$/.test(user.passwordHash) ? user.passwordHash : DUMMY_HASH;
    const passwordOk = await bcrypt.compare(req.body.password, hashToCheck);
    if (!user || !passwordOk) return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    if (user.status !== 'ACTIVE') return res.status(403).json({ error: 'ACCOUNT_UNAVAILABLE' });
    await prisma.user.update({ where: { id: user.id }, data: { lastActiveAt: new Date() } });
    return res.json(await issueSession(user, req, res));
  } catch (error) { return next(error); }
});

authRouter.post('/refresh', cookieOriginGuard, async (req, res, next) => {
  try {
    const raw = req.cookies.kindmeet_refresh;
    if (!raw) return res.status(401).json({ error: 'REFRESH_REQUIRED' });
    const { user, error } = await rotateRefreshToken(prisma, hashToken(raw));
    if (error) return res.status(401).json({ error });
    return res.json(await issueSession(user, req, res));
  } catch (error) { return next(error); }
});

authRouter.post('/logout', cookieOriginGuard, async (req, res, next) => {
  try {
    const raw = req.cookies.kindmeet_refresh;
    if (raw) await prisma.refreshToken.updateMany({ where: { tokenHash: hashToken(raw), revokedAt: null }, data: { revokedAt: new Date() } });
    // Revoke the presented access token too (by jti), so logout is
    // effective immediately rather than at the 15-minute expiry.
    const header = req.get('authorization');
    if (header?.startsWith('Bearer ')) {
      try {
        const payload = verifyAccessToken(header.slice(7));
        if (payload.jti && payload.sub) {
          await prisma.revokedAccessToken.upsert({
            where: { jti: payload.jti },
            update: {},
            create: {
              jti: payload.jti, userId: payload.sub,
              expiresAt: new Date((payload.exp || Math.floor(Date.now() / 1000) + 900) * 1000),
            },
          });
          await prisma.revokedAccessToken.deleteMany({ where: { expiresAt: { lt: new Date() } } });
        }
      } catch { /* expired/invalid access token: nothing to revoke */ }
    }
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
