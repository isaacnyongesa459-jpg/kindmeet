import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { walletLimitsFromEnv, withdrawalMinCoins } from '../config/catalog.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { applyWalletTransaction, ensureWallet, walletBalances } from '../services/fulfillment.js';
import {
  buyCoinsWithUsd, buyPremiumWithUsd, findRecipient, transferUsd,
} from '../services/walletUsd.js';
import { parseLimit, serializeTransaction, serializeWithdrawal } from './helpers.js';
import { withdrawalSchema } from './schemas.js';
import { getPremiumConfig } from '../services/premium.js';

export const walletRouter = express.Router();
walletRouter.use(requireAuth);

// Recipient lookup is an account-enumeration surface: keep it tight.
// Money-moving endpoints get their own bucket on top of the global limit.
const recipientLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
});
const moneyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
});

const WALLET_ERROR_STATUS = {
  INSUFFICIENT_FUNDS: 422,
  UNKNOWN_PACKAGE_OR_PLAN: 422,
  SELF_TRANSFER: 422,
  TRANSFER_AMOUNT_OUT_OF_RANGE: 422,
  BUY_COINS_BELOW_MINIMUM: 422,
  WITHDRAWAL_BELOW_MINIMUM: 422,
  DAILY_TRANSFER_LIMIT_EXCEEDED: 422,
  RECIPIENT_NOT_FOUND: 404,
  IDEMPOTENCY_KEY_CONFLICT: 409,
};
function walletError(res, error) {
  const status = WALLET_ERROR_STATUS[error?.code];
  if (!status) return null;
  return res.status(status).json({ error: error.code, ...(error.details || {}) });
}

const idempotencyKeySchema = z.string().trim().regex(/^[A-Za-z0-9._-]{8,128}$/);
const buyCoinsSchema = z.object({
  packageId: z.string().trim().min(1).max(60),
  idempotencyKey: idempotencyKeySchema,
});
const buyPremiumSchema = z.object({
  planId: z.string().trim().min(1).max(60),
  idempotencyKey: idempotencyKeySchema,
});
const transferSchema = z.object({
  recipientId: z.string().trim().min(1).max(100),
  amountUsdCents: z.number().int().positive().max(10_000_000),
  idempotencyKey: idempotencyKeySchema,
  note: z.string().trim().max(200).optional(),
});

walletRouter.get('/', async (req, res, next) => {
  try {
    const wallet = await ensureWallet(prisma, req.auth.sub);
    const transactions = await prisma.walletTransaction.findMany({
      where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' }, take: 50,
    });
    return res.json({
      ...walletBalances(wallet),
      transactions: transactions.map(serializeTransaction),
    });
  } catch (error) { return next(error); }
});

// Exact lookup by user id, referral code, or email. Returns only
// { id, displayName, city }; the email/referral code never leak.
walletRouter.get('/recipient', recipientLimiter, async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q || q.length > 254) return res.status(422).json({ error: 'VALIDATION_ERROR' });
    const recipient = await findRecipient(prisma, q);
    if (!recipient) return res.status(404).json({ error: 'RECIPIENT_NOT_FOUND' });
    return res.json({ recipient });
  } catch (error) { return next(error); }
});

walletRouter.post('/buy-coins', moneyLimiter, validate(buyCoinsSchema), async (req, res, next) => {
  try {
    const result = await buyCoinsWithUsd(prisma, { userId: req.auth.sub, ...req.body, limits: walletLimitsFromEnv(env) });
    return res.status(result.duplicate ? 200 : 201).json(result);
  } catch (error) { return walletError(res, error) || next(error); }
});

walletRouter.post('/buy-premium', moneyLimiter, validate(buyPremiumSchema), async (req, res, next) => {
  try {
    // Admin-configured catalogue price, resolved server-side.
    const { plans } = await getPremiumConfig(prisma);
    const result = await buyPremiumWithUsd(prisma, {
      userId: req.auth.sub, ...req.body, plans,
    });
    return res.status(result.duplicate ? 200 : 201).json(result);
  } catch (error) { return walletError(res, error) || next(error); }
});

walletRouter.post('/transfers', moneyLimiter, validate(transferSchema), async (req, res, next) => {
  try {
    const result = await transferUsd(prisma, {
      senderId: req.auth.sub, ...req.body, limits: walletLimitsFromEnv(env),
    });
    return res.status(result.duplicate ? 200 : 201).json(result);
  } catch (error) { return walletError(res, error) || next(error); }
});

walletRouter.get('/transactions', async (req, res, next) => {
  try {
    const transactions = await prisma.walletTransaction.findMany({
      where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' },
      take: parseLimit(req.query.limit),
    });
    return res.json({ transactions: transactions.map(serializeTransaction) });
  } catch (error) { return next(error); }
});

// Payouts are NOT activated: this records a PENDING request and holds the
// coins (debit) so they cannot be spent twice. An admin approving/rejecting
// settles it; rejecting refunds the hold. No money is sent by this endpoint.
walletRouter.post('/withdrawals', validate(withdrawalSchema), async (req, res, next) => {
  try {
    const { coins, method, details } = req.body;
    const limits = walletLimitsFromEnv(env);
    const minCoins = withdrawalMinCoins(limits);
    if (coins < minCoins) {
      return res.status(422).json({
        error: 'WITHDRAWAL_BELOW_MINIMUM',
        message: `The minimum withdrawal is $${(limits.withdrawalMinUsdCents / 100).toFixed(2)} (${minCoins} coins).`,
        withdrawalMinUsdCents: limits.withdrawalMinUsdCents,
        withdrawalMinCoins: minCoins,
      });
    }
    // Optional client idempotency: a retried/double-submitted request with
    // the same Idempotency-Key returns the original hold, never a second.
    const rawKey = req.get('idempotency-key');
    const idempotencyKey = rawKey && /^[A-Za-z0-9._-]{8,128}$/.test(rawKey)
      ? `withdrawal:${req.auth.sub}:${rawKey}` : null;
    if (idempotencyKey) {
      const existing = await prisma.withdrawalRequest.findUnique({ where: { idempotencyKey } });
      if (existing) {
        const wallet = await ensureWallet(prisma, req.auth.sub);
        return res.json({
          withdrawal: serializeWithdrawal(existing),
          balanceCoins: wallet.balanceCoins, payoutsActivated: false, duplicate: true,
        });
      }
    }
    const result = await prisma.$transaction(async (tx) => {
      await ensureWallet(tx, req.auth.sub);
      const withdrawal = await tx.withdrawalRequest.create({
        data: { userId: req.auth.sub, coins, method, details, status: 'PENDING', idempotencyKey },
      });
      const held = await applyWalletTransaction(tx, {
        userId: req.auth.sub, type: 'WITHDRAWAL_HOLD', amountCoins: -coins,
        description: 'Withdrawal request (pending review)',
        referenceType: 'withdrawal', referenceId: withdrawal.id,
        idempotencyKey: `withdrawal-hold:${withdrawal.id}`,
      });
      await tx.notification.create({
        data: {
          userId: req.auth.sub, type: 'withdrawal', title: 'Withdrawal requested',
          body: `Your request for ${coins} coins is pending review. Payouts are not yet activated.`,
          data: { withdrawalId: withdrawal.id },
        },
      });
      return { withdrawal, balanceCoins: held.balanceCoins };
    }).catch(async (error) => {
      // The conditional debit in applyWalletTransaction is the balance
      // check: insufficient coins roll the whole hold back.
      if (error?.code === 'INSUFFICIENT_COINS') return null;
      if (error?.code === 'P2002' && idempotencyKey) {
        const existing = await prisma.withdrawalRequest.findUnique({ where: { idempotencyKey } });
        if (existing) {
          const wallet = await ensureWallet(prisma, req.auth.sub);
          return { withdrawal: existing, balanceCoins: wallet.balanceCoins, duplicate: true };
        }
      }
      throw error;
    });
    if (!result) return res.status(422).json({ error: 'INSUFFICIENT_COINS' });
    return res.status(201).json({
      withdrawal: serializeWithdrawal(result.withdrawal),
      balanceCoins: result.balanceCoins,
      payoutsActivated: false,
    });
  } catch (error) { return next(error); }
});

walletRouter.get('/withdrawals', async (req, res, next) => {
  try {
    const withdrawals = await prisma.withdrawalRequest.findMany({
      where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
    });
    return res.json({ withdrawals: withdrawals.map(serializeWithdrawal) });
  } catch (error) { return next(error); }
});
