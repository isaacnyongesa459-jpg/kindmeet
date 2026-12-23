import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { applyWalletTransaction, ensureWallet } from '../services/fulfillment.js';
import { parseLimit, serializeTransaction, serializeWithdrawal } from './helpers.js';
import { withdrawalSchema } from './schemas.js';

export const walletRouter = express.Router();
walletRouter.use(requireAuth);

walletRouter.get('/', async (req, res, next) => {
  try {
    const wallet = await ensureWallet(prisma, req.auth.sub);
    const transactions = await prisma.walletTransaction.findMany({
      where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' }, take: 50,
    });
    return res.json({ balanceCoins: wallet.balanceCoins, transactions: transactions.map(serializeTransaction) });
  } catch (error) { return next(error); }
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
