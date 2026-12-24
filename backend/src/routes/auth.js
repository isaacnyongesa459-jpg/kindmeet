import express from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { clearRefreshCookie, createRefreshToken, hashToken, persistRefreshToken, requireAuth, setRefreshCookie, signAccessToken, verifyAccessToken } from '../middleware/auth.js';
import { validate, originGuard } from '../middleware/http.js';
import { rotateRefreshToken } from '../services/sessions.js';
import crypto from 'node:crypto';
import {
  loginSchema, registerSchema, forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema,
} from './schemas.js';
import {
  createEmailClient, emailConfigFromEnv, frontendBaseUrl, resetPasswordUrl, verifyEmailUrl,
} from '../services/email.js';
import {
  requestPasswordReset, requestEmailVerification, resetPasswordWithToken, verifyEmailWithToken,
} from '../services/accountEmail.js';
import { generateReferralCode } from './referrals.js';
import { applyWalletTransaction } from '../services/fulfillment.js';
import { creditReferralGameBonus } from '../services/game.js';
import { isPremium } from '../services/premium.js';
import { pushForNotification, pushConfigFromEnv } from '../services/push.js';
import { effectiveAdminRole } from '../services/rbac.js';

export const authRouter = express.Router();
const cookieOriginGuard = originGuard(env.FRONTEND_ORIGIN.split(','));
// Compared against when the email is unknown (or the stored hash is a
// tombstone), so login timing does not reveal whether an account exists.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 12);
export const REFERRAL_DAILY_CAP = 10;
const mailer = () => createEmailClient(emailConfigFromEnv(env));
const linkBase = () => frontendBaseUrl(env);
const publicUser = (user) => ({
  id: user.id, email: user.email, role: user.role, status: user.status,
  // Own admin role only (drives the private /admin panel); never
  // exposed for other members.
  adminRole: effectiveAdminRole(user),
  isVerified: Boolean(user.verifiedAt),
  emailVerifiedAt: user.emailVerifiedAt, profile: user.profile,
  premiumUntil: user.premiumUntil || null,
  isPremium: isPremium(user.premiumUntil),
});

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
    let referralNotification = null;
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
      // Game-coin referral bonus (default 100, GameConfig.referralBonus):
      // credited once per qualifying registration via a unique ledger
      // ref, under the same daily cap. Game coins are separate from
      // the wallet reward below and from the USD wallet.
      let gameBonus = null;
      if (referrer) {
        gameBonus = await creditReferralGameBonus(tx, {
          referrerId: referrer.id, referredUserId: created.id,
          dailyCap: REFERRAL_DAILY_CAP,
        });
      }
      if (referrer && gameBonus?.credited > 0) {
        referralNotification = {
          userId: referrer.id, type: 'game_referral_bonus',
          title: 'Referral game bonus',
          body: `Someone joined with your code. ${gameBonus.credited} game coins were added to your Tap Game balance.`,
          data: { referredUserId: created.id },
        };
      }
      if (referrer && env.REFERRAL_REWARD_COINS > 0 && rewardsToday < REFERRAL_DAILY_CAP) {
        await applyWalletTransaction(tx, {
          userId: referrer.id, type: 'REFERRAL_REWARD',
          amountCoins: env.REFERRAL_REWARD_COINS,
          description: 'Referral reward',
          referenceType: 'referral', referenceId: created.id,
          idempotencyKey: `referral:${created.id}`,
        });
        referralNotification = await tx.notification.create({
          data: {
            userId: referrer.id, type: 'referral', title: 'Referral reward',
            body: `Someone joined with your code. ${env.REFERRAL_REWARD_COINS} coins were added to your wallet.`,
            data: { referredUserId: created.id },
          },
        });
      }
      return created;
    });
    // Push after commit (in-app notification already created above);
    // unconfigured push is a silent no-op, never a registration failure.
    if (referralNotification) {
      pushForNotification(prisma, referralNotification, { config: pushConfigFromEnv(env) })
        .catch(() => {});
    }
    // Best-effort verification email: registration never fails because
    // email is unconfigured/down, and the response says plainly which
    // happened ('sent' | 'unavailable' | 'failed') — never a fake sent.
    let emailVerification = 'unavailable';
    try {
      const result = await requestEmailVerification(prisma, {
        userId: user.id, mailer: mailer(),
        verifyUrlForToken: (token) => verifyEmailUrl(linkBase(), token),
      });
      emailVerification = result.sent ? 'sent' : result.error === 'EMAIL_NOT_CONFIGURED' ? 'unavailable' : 'failed';
    } catch { emailVerification = 'failed'; }
    return res.status(201).json({ ...(await issueSession(user, req, res)), emailVerification });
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

// Forgot password: identical generic answer whether or not the account
// exists; 503 EMAIL_NOT_CONFIGURED when no email provider is set up.
authRouter.post('/forgot-password', validate(forgotPasswordSchema), async (req, res, next) => {
  try {
    const result = await requestPasswordReset(prisma, {
      email: req.body.email, mailer: mailer(),
      resetUrlForToken: (token) => resetPasswordUrl(linkBase(), token),
    });
    if (result.error) return res.status(result.status || 503).json({ error: result.error });
    return res.json({ ok: true, message: result.message });
  } catch (error) { return next(error); }
});

authRouter.post('/reset-password', validate(resetPasswordSchema), async (req, res, next) => {
  try {
    const passwordHash = await bcrypt.hash(req.body.password, 12);
    const result = await resetPasswordWithToken(prisma, { token: req.body.token, passwordHash });
    if (result.error) return res.status(400).json({ error: result.error });
    // Security notification (best-effort: never fail the reset).
    try {
      if (result.userId) {
        await prisma.notification.create({
          data: {
            userId: result.userId, type: 'security', title: 'Password reset',
            body: 'Your KindMeet password was reset. If this was not you, reset your password immediately.',
            data: { url: '/security.html' },
          },
        });
      }
    } catch { /* notifications are best-effort */ }
    clearRefreshCookie(res);
    return res.json({ ok: true, message: 'Your password has been reset. Sign in with your new password.' });
  } catch (error) { return next(error); }
});

// Confirm an emailed verification token (single-use, 24h expiry).
authRouter.post('/verify-email', validate(verifyEmailSchema), async (req, res, next) => {
  try {
    const result = await verifyEmailWithToken(prisma, { token: req.body.token });
    if (result.error) return res.status(400).json({ error: result.error });
    return res.json({ ok: true, emailVerifiedAt: result.emailVerifiedAt });
  } catch (error) { return next(error); }
});

// Resend the verification email to the signed-in member.
authRouter.post('/verify-email/request', requireAuth, async (req, res, next) => {
  try {
    const result = await requestEmailVerification(prisma, {
      userId: req.auth.sub, mailer: mailer(),
      verifyUrlForToken: (token) => verifyEmailUrl(linkBase(), token),
    });
    if (result.error) return res.status(result.status || 503).json({ error: result.error });
    return res.json({ ok: true, sent: Boolean(result.sent), alreadyVerified: Boolean(result.alreadyVerified) });
  } catch (error) { return next(error); }
});
