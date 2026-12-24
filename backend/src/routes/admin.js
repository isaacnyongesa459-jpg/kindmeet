import express from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import {
  requireAuth, createRefreshToken, persistRefreshToken, setRefreshCookie, signAccessToken,
} from '../middleware/auth.js';
import { loginSchema } from './schemas.js';
import { generateReferralCode } from './referrals.js';
import {
  ADMIN_ROLES, effectiveAdminRole, canAdmin, analyticsSectionsFor,
} from '../services/rbac.js';
import { writeAuditLog } from '../services/audit.js';
import {
  scheduledPostSchema, scheduledPostPatchSchema, serializeScheduledPost,
  socialConfigFromEnv, isSocialConfigured, publishScheduledPost,
} from '../services/social.js';
import { validate } from '../middleware/http.js';
import {
  createPayPalClient, paypalConfigFromEnv, isPayPalConfigured, PayPalError,
} from '../services/paypal.js';
import { applyRefund, applyWalletTransaction } from '../services/fulfillment.js';
import {
  parseLimit, parseOffset, serializePayment, serializeTransaction, serializeWithdrawal,
  canTransitionWithdrawal,
} from './helpers.js';
import {
  festivalConfigSchema, getFestivalConfig, updateFestivalConfig,
} from '../services/christmas.js';
import {
  gameConfigSchema, gameSuspendSchema, getGameConfig, updateGameConfig,
  listGameSubmissions, approveSubmission, rejectSubmission,
  setGameSuspended, getGameStats,
} from '../services/game.js';
import { gameError } from './game.js';
import { REPORT_CATEGORIES, REPORT_REVIEW_ACTIONS, reviewReport } from '../services/safety.js';
import { getReportConversation, presence } from '../services/chat.js';
import {
  premiumConfigSchema, getPremiumConfig, updatePremiumConfig,
} from '../services/premium.js';
import {
  parseDateRange, getOverview, getRegistrations, getSubscriptions,
  getFinancial, getEngagement, getGeography, getActivity,
  buildExport, toCsv, EXPORT_DATASETS,
} from '../services/analytics.js';

export const adminRouter = express.Router();

// Separate admin login (the /admin page has its own sign-in form and
// never links from the member UI). Only accounts with an admin role
// can sign in here; every attempt, success or failure, is audited.
// Ordinary members get the same generic 401 as a wrong password, so
// the endpoint does not reveal which emails are admins.
const ADMIN_DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 12);
adminRouter.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { email: req.body.email }, include: { profile: true },
    });
    const hashToCheck = user && /^\$2[aby]\$/.test(user.passwordHash)
      ? user.passwordHash : ADMIN_DUMMY_HASH;
    const passwordOk = await bcrypt.compare(req.body.password, hashToCheck);
    const adminRole = user ? effectiveAdminRole(user) : null;
    if (!user || !passwordOk || !adminRole || user.status !== 'ACTIVE') {
      await writeAuditLog(prisma, {
        actorId: user?.id || null, actorEmail: req.body.email, adminRole,
        action: 'admin.login.failed', req,
      });
      return res.status(401).json({ error: 'INVALID_CREDENTIALS' });
    }
    await prisma.user.update({ where: { id: user.id }, data: { lastActiveAt: new Date() } });
    const refresh = createRefreshToken();
    await persistRefreshToken({ token: refresh, userId: user.id, req });
    setRefreshCookie(res, refresh);
    await writeAuditLog(prisma, {
      actorId: user.id, actorEmail: user.email, adminRole,
      action: 'admin.login', req,
    });
    return res.json({
      accessToken: signAccessToken(user),
      user: {
        id: user.id, email: user.email, role: user.role, adminRole,
        profile: user.profile,
      },
    });
  } catch (error) { return next(error); }
});

adminRouter.use(requireAuth);
// Admin role is checked against the database on every request, not
// only the (15-minute) JWT claim, so a role removal applies at once.
// Legacy role=ADMIN maps to SUPER_ADMIN (see services/rbac.js).
adminRouter.use(async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.auth.sub },
      select: { id: true, email: true, role: true, adminRole: true, status: true },
    });
    const adminRole = user && user.status === 'ACTIVE' ? effectiveAdminRole(user) : null;
    if (!adminRole) return res.status(403).json({ error: 'FORBIDDEN' });
    req.adminRole = adminRole;
    req.adminUser = user;
    return next();
  } catch (error) { return next(error); }
});

// Audit every mutating admin action (login is audited above).
adminRouter.use((req, res, next) => {
  if (req.method !== 'GET') {
    res.on('finish', () => {
      writeAuditLog(prisma, {
        actorId: req.auth?.sub, actorEmail: req.adminUser?.email,
        adminRole: req.adminRole,
        action: `admin.${req.method.toLowerCase()} ${req.path}`,
        targetType: req.path.split('/').filter(Boolean)[0] || null,
        targetId: req.params?.id || null,
        metadata: { status: res.statusCode },
        req,
      }).catch(() => {});
    });
  }
  return next();
});

// Per-endpoint RBAC: guard('finance') etc. (services/rbac.js).
const guard = (permission) => (req, res, next) => (canAdmin(req.adminRole, permission)
  ? next() : res.status(403).json({ error: 'FORBIDDEN' }));

adminRouter.get('/me', (req, res) => res.json({
  user: { id: req.adminUser.id, email: req.adminUser.email, adminRole: req.adminRole },
  sections: analyticsSectionsFor(req.adminRole),
}));

adminRouter.get('/stats', guard('stats'), async (req, res, next) => {
  try {
    const now = new Date();
    const [users, activeUsers, premiumUsers, openReports, pendingWithdrawals,
      completedPayments, coinSupply, activeSubscriptions] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { status: 'ACTIVE' } }),
      prisma.user.count({ where: { premiumUntil: { gt: now } } }),
      prisma.report.count({ where: { status: { in: ['OPEN', 'UNDER_REVIEW'] } } }),
      prisma.withdrawalRequest.count({ where: { status: 'PENDING' } }),
      prisma.payment.aggregate({
        where: { status: { in: ['COMPLETED', 'PARTIALLY_REFUNDED'] } },
        _count: { _all: true }, _sum: { amountUsd: true, refundedAmountUsd: true },
      }),
      prisma.wallet.aggregate({ _sum: { balanceCoins: true } }),
      prisma.subscription.count({ where: { currentPeriodEnd: { gt: now } } }),
    ]);
    return res.json({
      users, activeUsers, premiumUsers, openReports, pendingWithdrawals,
      payments: {
        completed: completedPayments._count._all,
        grossUsd: Number(completedPayments._sum.amountUsd || 0),
        refundedUsd: Number(completedPayments._sum.refundedAmountUsd || 0),
      },
      coinsOutstanding: coinSupply._sum.balanceCoins || 0,
      activeSubscriptions,
    });
  } catch (error) { return next(error); }
});

adminRouter.get('/users', guard('usersRead'), async (req, res, next) => {
  try {
    const conditions = [];
    if (['ACTIVE', 'SUSPENDED', 'BANNED', 'DELETED'].includes(req.query.status)) {
      conditions.push({ status: req.query.status });
    }
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      const term = req.query.search.trim().slice(0, 100);
      conditions.push({
        OR: [
          { id: { contains: term, mode: 'insensitive' } },
          { email: { contains: term.toLowerCase(), mode: 'insensitive' } },
          { profile: { is: { displayName: { contains: term, mode: 'insensitive' } } } },
        ],
      });
    }
    // Reported / blocked views: accounts with at least one report
    // against them, or blocked by at least one member.
    if (req.query.reported === '1') conditions.push({ reportsAgainst: { some: {} } });
    if (req.query.blocked === '1') conditions.push({ blocksReceived: { some: {} } });
    const where = conditions.length ? { AND: conditions } : {};
    const now = new Date();
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where, orderBy: { createdAt: 'desc' },
        take: parseLimit(req.query.limit), skip: parseOffset(req.query.offset),
        select: {
          id: true, email: true, role: true, adminRole: true, verifiedAt: true, status: true, premiumUntil: true,
          emailVerifiedAt: true, lastActiveAt: true, createdAt: true,
          profile: { select: { displayName: true, country: true, city: true } },
          wallet: { select: { balanceCoins: true } },
          photos: {
            where: { moderationStatus: 'APPROVED' },
            orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
            take: 1, select: { publicUrl: true },
          },
          _count: { select: { reportsAgainst: true, blocksReceived: true, blocksMade: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);
    return res.json({
      users: users.map((u) => ({
        ...u,
        balanceCoins: u.wallet?.balanceCoins ?? 0, wallet: undefined,
        photoUrl: u.photos?.[0]?.publicUrl ?? null, photos: undefined,
        isPremium: Boolean(u.premiumUntil && new Date(u.premiumUntil) > now),
        reportsReceived: u._count?.reportsAgainst ?? 0,
        blockedByCount: u._count?.blocksReceived ?? 0,
        blocksMadeCount: u._count?.blocksMade ?? 0,
        _count: undefined,
      })),
      total,
    });
  } catch (error) { return next(error); }
});

adminRouter.patch(
  '/users/:id/status', guard('usersStatus'),
  validate(z.object({ status: z.enum(['ACTIVE', 'SUSPENDED', 'BANNED']) })),
  async (req, res, next) => {
    try {
      if (req.params.id === req.auth.sub) return res.status(422).json({ error: 'CANNOT_CHANGE_OWN_STATUS' });
      const user = await prisma.user.findUnique({ where: { id: req.params.id }, select: { id: true } });
      if (!user) return res.status(404).json({ error: 'USER_NOT_FOUND' });
      const updated = await prisma.user.update({
        where: { id: req.params.id },
        data: {
          status: req.body.status,
          ...(req.body.status !== 'ACTIVE' ? { tokenVersion: { increment: 1 } } : {}),
        },
        select: { id: true, email: true, role: true, status: true },
      });
      if (req.body.status !== 'ACTIVE') {
        await prisma.refreshToken.updateMany({
          where: { userId: req.params.id, revokedAt: null }, data: { revokedAt: new Date() },
        });
      }
      return res.json({ user: updated });
    } catch (error) { return next(error); }
  },
);

adminRouter.get('/reports', guard('reportsRead'), async (req, res, next) => {
  try {
    const where = {};
    if (['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED'].includes(req.query.status)) {
      where.status = req.query.status;
    }
    if (REPORT_CATEGORIES.includes(req.query.category)) where.reason = req.query.category;
    const [reports, total] = await Promise.all([
      prisma.report.findMany({
        where, orderBy: { createdAt: 'desc' },
        take: parseLimit(req.query.limit), skip: parseOffset(req.query.offset),
        include: {
          reporter: { select: { id: true, email: true, profile: { select: { displayName: true } } } },
          target: { select: { id: true, email: true, status: true, role: true, profile: { select: { displayName: true } } } },
        },
      }),
      prisma.report.count({ where }),
    ]);
    return res.json({ reports, total });
  } catch (error) { return next(error); }
});

adminRouter.patch(
  '/reports/:id', guard('reportsReview'),
  validate(z.object({
    status: z.enum(['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED']),
    adminNote: z.string().trim().max(1000).optional(),
  }).strict()),
  async (req, res, next) => {
    try {
      const report = await prisma.report.findUnique({ where: { id: req.params.id }, select: { id: true } });
      if (!report) return res.status(404).json({ error: 'REPORT_NOT_FOUND' });
      const updated = await prisma.report.update({
        where: { id: req.params.id },
        data: {
          status: req.body.status,
          reviewedById: req.auth.sub,
          reviewedAt: new Date(),
          ...(req.body.adminNote !== undefined ? { adminNote: req.body.adminNote || null } : {}),
        },
      });
      return res.json({ report: updated });
    } catch (error) { return next(error); }
  },
);

// One-step review: under_review | resolve | dismiss | suspend | ban.
// Suspend/ban also revokes the target's sessions (see safety.js).
adminRouter.post(
  '/reports/:id/review', guard('reportsReview'),
  validate(z.object({
    action: z.enum(REPORT_REVIEW_ACTIONS),
    adminNote: z.string().trim().max(1000).optional(),
  }).strict()),
  async (req, res, next) => {
    try {
      const result = await reviewReport(prisma, {
        reportId: req.params.id, adminId: req.auth.sub,
        action: req.body.action, adminNote: req.body.adminNote,
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      return res.json({ report: result.report, target: result.target });
    } catch (error) { return next(error); }
  },
);

// Report-context chat review: the ONLY admin path to message
// content, and only for the conversation attached to this report
// (404 REPORT_HAS_NO_CONVERSATION otherwise — no browsing arbitrary
// conversations). reportsReview roles only (Super Admin / Moderator;
// Support's reportsRead does not include message content), and every
// view is audit-logged.
adminRouter.get('/reports/:id/conversation', guard('reportsReview'), async (req, res, next) => {
  try {
    const result = await getReportConversation(prisma, req.params.id);
    if (!result.ok) return res.status(result.status).json({ error: result.error });
    await writeAuditLog(prisma, {
      actorId: req.auth.sub, actorEmail: req.adminUser?.email,
      adminRole: req.adminRole, action: 'admin.report.conversation.view',
      targetType: 'report', targetId: result.report.id,
      metadata: {
        conversationId: result.report.conversationId,
        messageCount: result.messages.length,
      },
      req,
    });
    return res.json({ report: result.report, messages: result.messages });
  } catch (error) { return next(error); }
});

// Photo moderation queue: uploads stay PENDING (invisible to other
// members) until an admin approves them here.
adminRouter.get('/photos', guard('photos'), async (req, res, next) => {
  try {
    const where = ['PENDING', 'APPROVED', 'REJECTED'].includes(req.query.status)
      ? { moderationStatus: req.query.status } : {};
    const [photos, total] = await Promise.all([
      prisma.photo.findMany({
        where, orderBy: { createdAt: 'desc' },
        take: parseLimit(req.query.limit), skip: parseOffset(req.query.offset),
        include: {
          user: {
            select: {
              id: true, email: true, status: true,
              profile: { select: { displayName: true } },
            },
          },
        },
      }),
      prisma.photo.count({ where }),
    ]);
    return res.json({ photos, total });
  } catch (error) { return next(error); }
});

adminRouter.patch(
  '/photos/:id', guard('photos'),
  validate(z.object({ moderationStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']) }).strict()),
  async (req, res, next) => {
    try {
      const photo = await prisma.photo.findUnique({ where: { id: req.params.id }, select: { id: true } });
      if (!photo) return res.status(404).json({ error: 'PHOTO_NOT_FOUND' });
      const updated = await prisma.photo.update({
        where: { id: req.params.id },
        data: { moderationStatus: req.body.moderationStatus },
      });
      return res.json({ photo: updated });
    } catch (error) { return next(error); }
  },
);

adminRouter.get('/transactions', guard('finance'), async (req, res, next) => {
  try {
    const transactions = await prisma.walletTransaction.findMany({
      orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
      include: { user: { select: { id: true, email: true } } },
    });
    return res.json({
      transactions: transactions.map((tx) => ({ ...serializeTransaction(tx), user: tx.user })),
    });
  } catch (error) { return next(error); }
});

adminRouter.get('/subscriptions', guard('finance'), async (req, res, next) => {
  try {
    const subscriptions = await prisma.subscription.findMany({
      orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
      include: { user: { select: { id: true, email: true } } },
    });
    return res.json({ subscriptions });
  } catch (error) { return next(error); }
});

adminRouter.get('/withdrawals', guard('finance'), async (req, res, next) => {
  try {
    const where = ['PENDING', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED'].includes(req.query.status)
      ? { status: req.query.status } : {};
    const withdrawals = await prisma.withdrawalRequest.findMany({
      where, orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
      include: { user: { select: { id: true, email: true } } },
    });
    return res.json({
      withdrawals: withdrawals.map((w) => ({ ...serializeWithdrawal(w), details: w.details, user: w.user })),
    });
  } catch (error) { return next(error); }
});

adminRouter.get('/withdrawals/:id', guard('finance'), async (req, res, next) => {
  try {
    const withdrawal = await prisma.withdrawalRequest.findUnique({
      where: { id: req.params.id },
      include: { user: { select: { id: true, email: true } } },
    });
    if (!withdrawal) return res.status(404).json({ error: 'WITHDRAWAL_NOT_FOUND' });
    return res.json({ withdrawal: { ...serializeWithdrawal(withdrawal), details: withdrawal.details, user: withdrawal.user } });
  } catch (error) { return next(error); }
});

// Rejecting refunds the coin hold (idempotently). APPROVED/PAID only record
// the decision — payouts are not activated, so no money moves here.
adminRouter.patch(
  '/withdrawals/:id', guard('finance'),
  validate(z.object({
    status: z.enum(['APPROVED', 'REJECTED', 'PAID', 'CANCELLED']),
    adminNote: z.string().trim().max(500).optional(),
  })),
  async (req, res, next) => {
    try {
      const result = await prisma.$transaction(async (tx) => {
        const withdrawal = await tx.withdrawalRequest.findUnique({ where: { id: req.params.id } });
        if (!withdrawal) return { error: 'WITHDRAWAL_NOT_FOUND', status: 404 };
        if (!canTransitionWithdrawal(withdrawal.status, req.body.status)) {
          return { error: 'WITHDRAWAL_ALREADY_SETTLED', status: 409 };
        }
        // Conditional claim on the status we read: two admins racing
        // PAID vs REJECTED cannot both settle (which could refund the
        // hold and still pay out).
        let updated;
        try {
          updated = await tx.withdrawalRequest.update({
            where: { id: withdrawal.id, status: withdrawal.status },
          data: {
              status: req.body.status, adminNote: req.body.adminNote,
              reviewedById: req.auth.sub, reviewedAt: new Date(),
            },
          });
        } catch (error) {
          if (error?.code === 'P2025') return { error: 'WITHDRAWAL_ALREADY_SETTLED', status: 409 };
          throw error;
        }
        if (req.body.status === 'REJECTED' || req.body.status === 'CANCELLED') {
          await applyWalletTransaction(tx, {
            userId: withdrawal.userId, type: 'WITHDRAWAL_REFUND', amountCoins: withdrawal.coins,
            description: 'Withdrawal request declined — coins returned',
            referenceType: 'withdrawal', referenceId: withdrawal.id,
            idempotencyKey: `withdrawal-refund:${withdrawal.id}`,
          });
        }
        await tx.notification.create({
          data: {
            userId: withdrawal.userId, type: 'withdrawal',
            title: 'Withdrawal update',
            body: `Your withdrawal request is now ${req.body.status.toLowerCase()}.`,
            data: { withdrawalId: withdrawal.id },
          },
        });
        return { withdrawal: updated };
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      return res.json({ withdrawal: serializeWithdrawal(result.withdrawal) });
    } catch (error) { return next(error); }
  },
);

adminRouter.post(
  '/payments/:id/refund', guard('finance'),
  validate(z.object({ amountUsd: z.number().positive().max(100000).optional() })),
  async (req, res, next) => {
    try {
      const payment = await prisma.payment.findUnique({ where: { id: req.params.id } });
      if (!payment) return res.status(404).json({ error: 'PAYMENT_NOT_FOUND' });
      if (!payment.providerCaptureId || !['COMPLETED', 'PARTIALLY_REFUNDED'].includes(payment.status)) {
        return res.status(409).json({ error: 'PAYMENT_NOT_REFUNDABLE' });
      }
      const remaining = Number(payment.amountUsd) - Number(payment.refundedAmountUsd || 0);
      const amountUsd = req.body.amountUsd ?? remaining;
      if (amountUsd > remaining + 0.001) return res.status(422).json({ error: 'REFUND_EXCEEDS_PAYMENT' });
      const config = paypalConfigFromEnv(env);
      if (!isPayPalConfigured(config)) return res.status(503).json({ error: 'PAYMENTS_NOT_CONFIGURED' });
      let refund;
      try {
        const rawKey = req.get('idempotency-key');
        refund = await createPayPalClient(config).refundCapture(payment.providerCaptureId, {
          amountUsd,
          paymentId: payment.id,
          requestId: rawKey && /^[A-Za-z0-9._-]{8,128}$/.test(rawKey)
            ? `kindmeet-refund-${payment.id}-${rawKey}` : undefined,
        });
      } catch (error) {
        if (error instanceof PayPalError) return res.status(502).json({ error: 'PAYPAL_ERROR' });
        throw error;
      }
      const result = await applyRefund(prisma, payment.id, { refundId: refund.id, amountUsd });
      const updated = await prisma.payment.findUnique({ where: { id: payment.id } });
      return res.json({ payment: serializePayment(updated), refundId: refund.id, ...result });
    } catch (error) { return next(error); }
  },
);

// Christmas Festival config (singleton). The router-level guard above
// already restricts every /api/admin route to ACTIVE ADMIN users,
// checked against the database role.
adminRouter.get('/christmas/config', guard('festivalConfig'), async (req, res, next) => {
  try {
    const [row, effective] = await Promise.all([
      prisma.festivalConfig.findUnique({ where: { id: 1 } }),
      getFestivalConfig(prisma),
    ]);
    return res.json({
      config: {
        id: 1,
        enabled: row?.enabled ?? true,
        startDate: row?.startDate ?? null,
        endDate: row?.endDate ?? null,
        dailyRewardCoins: row?.dailyRewardCoins ?? effective.dailyRewardCoins,
        updatedAt: row?.updatedAt ?? null,
      },
      effective,
    });
  } catch (error) { return next(error); }
});

adminRouter.put(
  '/christmas/config', guard('festivalConfig'),
  validate(festivalConfigSchema),
  async (req, res, next) => {
    try {
      // Partial updates merge, but the merged window must stay ordered
      // (the schema only sees the fields in this request).
      const row = await prisma.festivalConfig.findUnique({ where: { id: 1 } });
      const startDate = req.body.startDate !== undefined ? req.body.startDate : row?.startDate ?? null;
      const endDate = req.body.endDate !== undefined ? req.body.endDate : row?.endDate ?? null;
      if (startDate && endDate && !(new Date(startDate) < new Date(endDate))) {
        return res.status(422).json({ error: 'VALIDATION_ERROR' });
      }
      const config = await updateFestivalConfig(prisma, req.body);
      return res.json({ config });
    } catch (error) { return next(error); }
  },
);

// Tap Game admin (game coins are separate from the wallet; approvals
// credit GameProfile/GameLedger only). Behind the router-level ADMIN guard.
adminRouter.get('/game/config', guard('game'), async (req, res, next) => {
  try {
    return res.json({ config: await getGameConfig(prisma) });
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.put('/game/config', guard('game'), validate(gameConfigSchema), async (req, res, next) => {
  try {
    return res.json({ config: await updateGameConfig(prisma, req.body) });
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.get('/game/submissions', guard('game'), async (req, res, next) => {
  try {
    const submissions = await listGameSubmissions(prisma, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    });
    return res.json({ submissions });
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.post('/game/submissions/:id/approve', guard('game'), async (req, res, next) => {
  try {
    return res.json(await approveSubmission(prisma, {
      submissionId: req.params.id, adminId: req.auth.sub,
    }));
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.post('/game/submissions/:id/reject', guard('game'), async (req, res, next) => {
  try {
    return res.json(await rejectSubmission(prisma, {
      submissionId: req.params.id, adminId: req.auth.sub,
    }));
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.post(
  '/game/users/:id/suspend', guard('game'), validate(gameSuspendSchema),
  async (req, res, next) => {
    try {
      return res.json(await setGameSuspended(prisma, {
        userId: req.params.id, suspended: req.body.suspended,
      }));
    } catch (error) { return gameError(res, error) || next(error); }
  },
);

adminRouter.get('/game/stats', guard('game'), async (req, res, next) => {
  try {
    return res.json(await getGameStats(prisma));
  } catch (error) { return gameError(res, error) || next(error); }
});

// Premium plan pricing (Phase B). Behind the router-level ADMIN guard
// above (database role check). Prices are integer USD cents per plan
// id; durations stay in the catalogue. Public config and every
// purchase path (PayPal order, wallet buy-premium) resolve prices
// from this config server-side.
adminRouter.get('/premium/config', guard('premiumConfig'), async (req, res, next) => {
  try {
    return res.json({ config: await getPremiumConfig(prisma) });
  } catch (error) { return next(error); }
});

adminRouter.put(
  '/premium/config', guard('premiumConfig'),
  validate(premiumConfigSchema),
  async (req, res, next) => {
    try {
      const config = await updatePremiumConfig(prisma, req.body, {
        adminId: req.auth.sub,
      });
      return res.json({ config });
    } catch (error) {
      if (error?.code === 'VALIDATION_ERROR') {
        return res.status(422).json({ error: 'VALIDATION_ERROR' });
      }
      return next(error);
    }
  },
);

// ---- Analytics dashboard (role-filtered sections) -------------------
// Sections the caller's role may not see are omitted entirely.
adminRouter.get('/analytics', async (req, res, next) => {
  try {
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const sections = analyticsSectionsFor(req.adminRole);
    const out = { sections, adminRole: req.adminRole };
    const jobs = [];
    if (sections.includes('users')) {
      jobs.push((async () => {
        const [total, active, newLast7Days, verified] = await Promise.all([
          prisma.user.count(),
          prisma.user.count({ where: { status: 'ACTIVE' } }),
          prisma.user.count({ where: { createdAt: { gte: weekAgo } } }),
          prisma.user.count({ where: { verifiedAt: { not: null } } }),
        ]);
        out.users = { total, active, newLast7Days, verified };
      })());
    }
    if (sections.includes('reports')) {
      jobs.push((async () => {
        const [open, underReview, resolved, dismissed] = await Promise.all([
          prisma.report.count({ where: { status: 'OPEN' } }),
          prisma.report.count({ where: { status: 'UNDER_REVIEW' } }),
          prisma.report.count({ where: { status: 'RESOLVED' } }),
          prisma.report.count({ where: { status: 'DISMISSED' } }),
        ]);
        out.reports = { open, underReview, resolved, dismissed };
      })());
    }
    if (sections.includes('finance')) {
      jobs.push((async () => {
        const [payments, coinSupply, usdSupply] = await Promise.all([
          prisma.payment.aggregate({
            where: { status: { in: ['COMPLETED', 'PARTIALLY_REFUNDED'] } },
            _count: { _all: true }, _sum: { amountUsd: true, refundedAmountUsd: true },
          }),
          prisma.wallet.aggregate({ _sum: { balanceCoins: true } }),
          prisma.wallet.aggregate({ _sum: { balanceUsdCents: true } }),
        ]);
        out.finance = {
          completedPayments: payments._count._all,
          grossUsd: Number(payments._sum.amountUsd || 0),
          refundedUsd: Number(payments._sum.refundedAmountUsd || 0),
          coinsOutstanding: coinSupply._sum.balanceCoins || 0,
          walletUsdCentsOutstanding: usdSupply._sum.balanceUsdCents || 0,
        };
      })());
    }
    if (sections.includes('gameTasks')) {
      jobs.push((async () => {
        const [pending, approved, rejected, players] = await Promise.all([
          prisma.gameTaskSubmission.count({ where: { status: 'PENDING' } }),
          prisma.gameTaskSubmission.count({ where: { status: 'APPROVED' } }),
          prisma.gameTaskSubmission.count({ where: { status: 'REJECTED' } }),
          prisma.gameProfile.count(),
        ]);
        out.gameTasks = { pending, approved, rejected, players };
      })());
    }
    if (sections.includes('withdrawals')) {
      jobs.push((async () => {
        const counts = {};
        await Promise.all(['PENDING', 'APPROVED', 'REJECTED', 'PAID', 'CANCELLED']
          .map(async (status) => {
            counts[status.toLowerCase()] = await prisma.withdrawalRequest.count({ where: { status } });
          }));
        out.withdrawals = counts;
      })());
    }
    if (sections.includes('referrals')) {
      jobs.push((async () => {
        const [referredUsers, rewards] = await Promise.all([
          prisma.user.count({ where: { referredById: { not: null } } }),
          prisma.walletTransaction.aggregate({
            where: { type: 'REFERRAL_REWARD' },
            _count: { _all: true }, _sum: { amountCoins: true },
          }),
        ]);
        out.referrals = {
          referredUsers,
          rewardsPaid: rewards._count._all,
          rewardCoins: rewards._sum.amountCoins || 0,
        };
      })());
    }
    if (sections.includes('premium')) {
      jobs.push((async () => {
        const in7Days = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        const [premiumUsers, activeSubscriptions, expiringWithin7Days] = await Promise.all([
          prisma.user.count({ where: { premiumUntil: { gt: now } } }),
          prisma.subscription.count({ where: { currentPeriodEnd: { gt: now } } }),
          prisma.user.count({ where: { premiumUntil: { gt: now, lte: in7Days } } }),
        ]);
        out.premium = { premiumUsers, activeSubscriptions, expiringWithin7Days };
      })());
    }
    await Promise.all(jobs);
    return res.json(out);
  } catch (error) { return next(error); }
});


// ---- Phase D analytics (real records only, role-filtered) -----------
// Date filters: ?from=YYYY-MM-DD&to=YYYY-MM-DD (inclusive) or ?days=N.
const analyticsRange = (req, res) => {
  try {
    return parseDateRange(req.query);
  } catch {
    res.status(422).json({ error: 'INVALID_DATE_RANGE' });
    return null;
  }
};
const analyticsRoute = (permission, handler) => [
  guard(permission),
  async (req, res, next) => {
    try {
      const range = analyticsRange(req, res);
      if (!range) return undefined;
      return res.json(await handler(range, req));
    } catch (error) { return next(error); }
  },
];

adminRouter.get('/analytics/overview', ...analyticsRoute('analyticsOverview',
  (range, req) => getOverview(prisma, req.adminRole, range, new Date(), presence)));
adminRouter.get('/analytics/registrations', ...analyticsRoute('analyticsRegistrations',
  (range, req) => getRegistrations(prisma, req.query, range)));
adminRouter.get('/analytics/subscriptions', ...analyticsRoute('analyticsSubscriptions',
  (range) => getSubscriptions(prisma, range)));
adminRouter.get('/analytics/financial', ...analyticsRoute('analyticsFinancial',
  (range) => getFinancial(prisma, range)));
adminRouter.get('/analytics/engagement', ...analyticsRoute('analyticsEngagement',
  (range, req) => getEngagement(prisma, range, new Date(), req.adminRole)));
adminRouter.get('/analytics/geography', ...analyticsRoute('analyticsGeography',
  (range) => getGeography(prisma, range)));
adminRouter.get('/analytics/activity', guard('analyticsActivity'), async (req, res, next) => {
  try {
    let since = null;
    if (req.query.since !== undefined) {
      since = new Date(req.query.since);
      if (Number.isNaN(since.getTime())) {
        return res.status(422).json({ error: 'INVALID_SINCE' });
      }
    }
    return res.json(await getActivity(prisma, req.adminRole, {
      limit: req.query.limit, since,
    }));
  } catch (error) { return next(error); }
});

// CSV exports. Dataset permission is the same RBAC as viewing it;
// every export is audit-logged (exports carry member emails).
adminRouter.get('/analytics/export/:dataset', async (req, res, next) => {
  try {
    const permission = EXPORT_DATASETS[req.params.dataset];
    if (!permission) return res.status(404).json({ error: 'UNKNOWN_EXPORT_DATASET' });
    if (!canAdmin(req.adminRole, permission)) {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }
    const range = analyticsRange(req, res);
    if (!range) return undefined;
    const { headers, rows } = await buildExport(prisma, req.params.dataset, req.query, range);
    await writeAuditLog(prisma, {
      actorId: req.auth.sub, actorEmail: req.adminUser?.email,
      adminRole: req.adminRole, action: 'admin.analytics.export',
      targetType: 'analytics', targetId: req.params.dataset,
      metadata: { rows: rows.length, from: range.from.toISOString(), to: range.to.toISOString() },
      req,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition',
      `attachment; filename="kindmeet-${req.params.dataset}-${stamp}.csv"`);
    return res.send(toCsv(headers, rows));
  } catch (error) { return next(error); }
});

// ---- Admin accounts (SUPER_ADMIN only) ------------------------------
const serializeAdmin = (user) => ({
  id: user.id, email: user.email, role: user.role,
  adminRole: effectiveAdminRole(user), status: user.status,
  displayName: user.profile?.displayName || null, createdAt: user.createdAt,
});

adminRouter.get('/admins', guard('adminsManage'), async (req, res, next) => {
  try {
    const admins = await prisma.user.findMany({
      where: { OR: [{ adminRole: { not: null } }, { role: { in: ['ADMIN', 'MODERATOR'] } }] },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true, email: true, role: true, adminRole: true, status: true,
        createdAt: true, profile: { select: { displayName: true } },
      },
    });
    return res.json({ admins: admins.map(serializeAdmin), roles: ADMIN_ROLES });
  } catch (error) { return next(error); }
});

adminRouter.post(
  '/admins', guard('adminsManage'),
  validate(z.object({
    email: z.string().trim().email().transform((v) => v.toLowerCase()),
    password: z.string().min(12).max(128),
    displayName: z.string().trim().min(2).max(80),
    adminRole: z.enum(ADMIN_ROLES),
  }).strict()),
  async (req, res, next) => {
    try {
      const existing = await prisma.user.findUnique({ where: { email: req.body.email } });
      if (existing && existing.status !== 'DELETED') {
        return res.status(409).json({ error: 'EMAIL_IN_USE' });
      }
      const passwordHash = await bcrypt.hash(req.body.password, 12);
      const user = await prisma.user.create({
        data: {
          email: req.body.email, passwordHash,
          role: 'ADMIN', adminRole: req.body.adminRole,
          referralCode: generateReferralCode(),
          profile: {
            create: {
              displayName: req.body.displayName, interests: [], isDiscoverable: false,
            },
          },
          preferences: { create: { genders: [], countries: [] } },
          wallet: { create: { balanceCoins: 0 } },
        },
        include: { profile: { select: { displayName: true } } },
      });
      return res.status(201).json({ admin: serializeAdmin(user) });
    } catch (error) { return next(error); }
  },
);

// Assign/change/remove an admin role. SUPER_ADMIN only; you cannot
// change your own role (prevents accidental lockout / self-escalation
// games), and the last SUPER_ADMIN cannot be demoted by anyone.
adminRouter.patch(
  '/admins/:id', guard('adminsManage'),
  validate(z.object({ adminRole: z.enum(ADMIN_ROLES).nullable() }).strict()),
  async (req, res, next) => {
    try {
      if (req.params.id === req.auth.sub) {
        return res.status(422).json({ error: 'CANNOT_CHANGE_OWN_ROLE' });
      }
      const target = await prisma.user.findUnique({
        where: { id: req.params.id },
        include: { profile: { select: { displayName: true } } },
      });
      if (!target) return res.status(404).json({ error: 'USER_NOT_FOUND' });
      if (effectiveAdminRole(target) === 'SUPER_ADMIN' && req.body.adminRole !== 'SUPER_ADMIN') {
        const supers = await prisma.user.count({
          where: { OR: [{ adminRole: 'SUPER_ADMIN' }, { role: 'ADMIN', adminRole: null }] },
        });
        if (supers <= 1) return res.status(422).json({ error: 'LAST_SUPER_ADMIN' });
      }
      const updated = await prisma.user.update({
        where: { id: target.id },
        data: {
          adminRole: req.body.adminRole,
          // Keep the legacy role in step: staff accounts are ADMIN,
          // a removed admin returns to MEMBER.
          role: req.body.adminRole ? 'ADMIN' : 'MEMBER',
          tokenVersion: { increment: 1 },
        },
        include: { profile: { select: { displayName: true } } },
      });
      await prisma.refreshToken.updateMany({
        where: { userId: target.id, revokedAt: null }, data: { revokedAt: new Date() },
      });
      return res.json({ admin: serializeAdmin(updated) });
    } catch (error) { return next(error); }
  },
);

// ---- Audit log (SUPER_ADMIN only) -----------------------------------
adminRouter.get('/audit-log', guard('auditRead'), async (req, res, next) => {
  try {
    const [logs, total] = await Promise.all([
      prisma.adminAuditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: parseLimit(req.query.limit), skip: parseOffset(req.query.offset),
      }),
      prisma.adminAuditLog.count(),
    ]);
    return res.json({ logs, total });
  } catch (error) { return next(error); }
});

// ---- Verified-badge review ------------------------------------------
// Document URL/note are visible here (reviewing admins) and nowhere
// public; approving sets User.verifiedAt, which is all serializers show.
adminRouter.get('/verification-requests', guard('verification'), async (req, res, next) => {
  try {
    const where = ['PENDING', 'APPROVED', 'REJECTED'].includes(req.query.status)
      ? { status: req.query.status } : {};
    const [requests, total] = await Promise.all([
      prisma.verificationRequest.findMany({
        where, orderBy: { createdAt: 'desc' },
        take: parseLimit(req.query.limit), skip: parseOffset(req.query.offset),
        include: {
          user: {
            select: {
              id: true, email: true, status: true, verifiedAt: true,
              profile: { select: { displayName: true, country: true, city: true } },
            },
          },
        },
      }),
      prisma.verificationRequest.count({ where }),
    ]);
    return res.json({ requests, total });
  } catch (error) { return next(error); }
});

adminRouter.patch(
  '/verification-requests/:id', guard('verification'),
  validate(z.object({
    status: z.enum(['APPROVED', 'REJECTED']),
    adminNote: z.string().trim().max(1000).optional(),
  }).strict()),
  async (req, res, next) => {
    try {
      const result = await prisma.$transaction(async (tx) => {
        const request = await tx.verificationRequest.findUnique({
          where: { id: req.params.id },
        });
        if (!request) return { error: 'VERIFICATION_NOT_FOUND', status: 404 };
        if (request.status !== 'PENDING') {
          return { error: 'VERIFICATION_ALREADY_REVIEWED', status: 409 };
        }
        const updated = await tx.verificationRequest.update({
          where: { id: request.id },
          data: {
            status: req.body.status,
            adminNote: req.body.adminNote || null,
            reviewedById: req.auth.sub, reviewedAt: new Date(),
          },
        });
        if (req.body.status === 'APPROVED') {
          await tx.user.update({
            where: { id: request.userId }, data: { verifiedAt: new Date() },
          });
        }
        await tx.notification.create({
          data: {
            userId: request.userId, type: 'verification',
            title: req.body.status === 'APPROVED' ? 'You are verified' : 'Verification update',
            body: req.body.status === 'APPROVED'
              ? 'Your profile now shows the KindMeet verified badge.'
              : 'Your verification request was not approved. You can submit a new request.',
            data: { verificationRequestId: request.id, url: '/verification.html' },
          },
        });
        return { request: updated };
      });
      if (result.error) return res.status(result.status).json({ error: result.error });
      // Never echo the document back in the review response.
      const { documentUrl, note, ...safe } = result.request;
      return res.json({ request: safe });
    } catch (error) { return next(error); }
  },
);

// ---- Social scheduling ----------------------------------------------
// CRUD + publish. Publishing is env-gated: without SOCIAL_WEBHOOK_URL
// a publish attempt returns 503 and the post stays QUEUED.
adminRouter.get('/social-posts', guard('social'), async (req, res, next) => {
  try {
    const where = {};
    if (['DRAFT', 'QUEUED', 'PUBLISHED', 'FAILED', 'CANCELLED'].includes(req.query.status)) {
      where.status = req.query.status;
    }
    if (typeof req.query.platform === 'string') where.platform = req.query.platform;
    const [posts, total] = await Promise.all([
      prisma.scheduledPost.findMany({
        where, orderBy: { scheduledFor: 'asc' },
        take: parseLimit(req.query.limit, 100), skip: parseOffset(req.query.offset),
      }),
      prisma.scheduledPost.count({ where }),
    ]);
    return res.json({
      posts: posts.map(serializeScheduledPost), total,
      publishingConfigured: isSocialConfigured(socialConfigFromEnv(env)),
    });
  } catch (error) { return next(error); }
});

adminRouter.post(
  '/social-posts', guard('social'), validate(scheduledPostSchema),
  async (req, res, next) => {
    try {
      const post = await prisma.scheduledPost.create({
        data: {
          platform: req.body.platform, content: req.body.content,
          mediaUrl: req.body.mediaUrl || null,
          scheduledFor: new Date(req.body.scheduledFor),
          status: req.body.status || 'DRAFT', createdById: req.auth.sub,
        },
      });
      return res.status(201).json({ post: serializeScheduledPost(post) });
    } catch (error) { return next(error); }
  },
);

adminRouter.patch(
  '/social-posts/:id', guard('social'), validate(scheduledPostPatchSchema),
  async (req, res, next) => {
    try {
      const post = await prisma.scheduledPost.findUnique({ where: { id: req.params.id } });
      if (!post) return res.status(404).json({ error: 'POST_NOT_FOUND' });
      if (post.status === 'PUBLISHED') {
        return res.status(409).json({ error: 'POST_ALREADY_PUBLISHED' });
      }
      const updated = await prisma.scheduledPost.update({
        where: { id: post.id },
        data: {
          ...req.body,
          ...(req.body.scheduledFor ? { scheduledFor: new Date(req.body.scheduledFor) } : {}),
          ...(req.body.status === 'QUEUED' ? { error: null } : {}),
        },
      });
      return res.json({ post: serializeScheduledPost(updated) });
    } catch (error) { return next(error); }
  },
);

adminRouter.delete('/social-posts/:id', guard('social'), async (req, res, next) => {
  try {
    const post = await prisma.scheduledPost.findUnique({ where: { id: req.params.id } });
    if (!post) return res.status(404).json({ error: 'POST_NOT_FOUND' });
    if (post.status === 'PUBLISHED') {
      return res.status(409).json({ error: 'POST_ALREADY_PUBLISHED' });
    }
    await prisma.scheduledPost.delete({ where: { id: post.id } });
    return res.json({ deleted: true });
  } catch (error) { return next(error); }
});

adminRouter.post('/social-posts/:id/publish', guard('social'), async (req, res, next) => {
  try {
    const post = await prisma.scheduledPost.findUnique({ where: { id: req.params.id } });
    if (!post) return res.status(404).json({ error: 'POST_NOT_FOUND' });
    const result = await publishScheduledPost(prisma, post, {
      config: socialConfigFromEnv(env),
    });
    if (!result.ok) {
      return res.status(result.error === 'SOCIAL_NOT_CONFIGURED' ? 503 : 502)
        .json({ error: result.error, post: serializeScheduledPost(result.post) });
    }
    return res.json({ post: serializeScheduledPost(result.post) });
  } catch (error) { return next(error); }
});
