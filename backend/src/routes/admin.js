import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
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

export const adminRouter = express.Router();
adminRouter.use(requireAuth);
// Role is checked against the database, not only the (15-minute) JWT claim.
adminRouter.use(async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.auth.sub }, select: { role: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE' || user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'FORBIDDEN' });
    }
    return next();
  } catch (error) { return next(error); }
});

adminRouter.get('/stats', async (req, res, next) => {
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

adminRouter.get('/users', async (req, res, next) => {
  try {
    const where = {};
    if (['ACTIVE', 'SUSPENDED', 'BANNED', 'DELETED'].includes(req.query.status)) where.status = req.query.status;
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      where.email = { contains: req.query.search.trim().toLowerCase(), mode: 'insensitive' };
    }
    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where, orderBy: { createdAt: 'desc' },
        take: parseLimit(req.query.limit), skip: parseOffset(req.query.offset),
        select: {
          id: true, email: true, role: true, status: true, premiumUntil: true,
          emailVerifiedAt: true, lastActiveAt: true, createdAt: true,
          profile: { select: { displayName: true, country: true, city: true } },
          wallet: { select: { balanceCoins: true } },
        },
      }),
      prisma.user.count({ where }),
    ]);
    return res.json({
      users: users.map((u) => ({ ...u, balanceCoins: u.wallet?.balanceCoins ?? 0, wallet: undefined })),
      total,
    });
  } catch (error) { return next(error); }
});

adminRouter.patch(
  '/users/:id/status',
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

adminRouter.get('/reports', async (req, res, next) => {
  try {
    const where = ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED'].includes(req.query.status)
      ? { status: req.query.status } : {};
    const reports = await prisma.report.findMany({
      where, orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
      include: {
        reporter: { select: { id: true, email: true, profile: { select: { displayName: true } } } },
        target: { select: { id: true, email: true, status: true, profile: { select: { displayName: true } } } },
      },
    });
    return res.json({ reports });
  } catch (error) { return next(error); }
});

adminRouter.patch(
  '/reports/:id',
  validate(z.object({ status: z.enum(['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED']) })),
  async (req, res, next) => {
    try {
      const report = await prisma.report.findUnique({ where: { id: req.params.id }, select: { id: true } });
      if (!report) return res.status(404).json({ error: 'REPORT_NOT_FOUND' });
      const updated = await prisma.report.update({
        where: { id: req.params.id }, data: { status: req.body.status },
      });
      return res.json({ report: updated });
    } catch (error) { return next(error); }
  },
);

adminRouter.get('/transactions', async (req, res, next) => {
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

adminRouter.get('/subscriptions', async (req, res, next) => {
  try {
    const subscriptions = await prisma.subscription.findMany({
      orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
      include: { user: { select: { id: true, email: true } } },
    });
    return res.json({ subscriptions });
  } catch (error) { return next(error); }
});

adminRouter.get('/withdrawals', async (req, res, next) => {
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

adminRouter.get('/withdrawals/:id', async (req, res, next) => {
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
  '/withdrawals/:id',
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
  '/payments/:id/refund',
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
adminRouter.get('/christmas/config', async (req, res, next) => {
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
  '/christmas/config',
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
adminRouter.get('/game/config', async (req, res, next) => {
  try {
    return res.json({ config: await getGameConfig(prisma) });
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.put('/game/config', validate(gameConfigSchema), async (req, res, next) => {
  try {
    return res.json({ config: await updateGameConfig(prisma, req.body) });
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.get('/game/submissions', async (req, res, next) => {
  try {
    const submissions = await listGameSubmissions(prisma, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    });
    return res.json({ submissions });
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.post('/game/submissions/:id/approve', async (req, res, next) => {
  try {
    return res.json(await approveSubmission(prisma, {
      submissionId: req.params.id, adminId: req.auth.sub,
    }));
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.post('/game/submissions/:id/reject', async (req, res, next) => {
  try {
    return res.json(await rejectSubmission(prisma, {
      submissionId: req.params.id, adminId: req.auth.sub,
    }));
  } catch (error) { return gameError(res, error) || next(error); }
});

adminRouter.post(
  '/game/users/:id/suspend', validate(gameSuspendSchema),
  async (req, res, next) => {
    try {
      return res.json(await setGameSuspended(prisma, {
        userId: req.params.id, suspended: req.body.suspended,
      }));
    } catch (error) { return gameError(res, error) || next(error); }
  },
);

adminRouter.get('/game/stats', async (req, res, next) => {
  try {
    return res.json(await getGameStats(prisma));
  } catch (error) { return gameError(res, error) || next(error); }
});
