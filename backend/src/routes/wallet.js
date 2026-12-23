import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { applyWalletTransaction, ensureWallet } from '../services/fulfillment.js';
import { parseLimit, serializeTransaction, serializeWithdrawal } from './helpers.js';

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

const withdrawalSchema = z.object({
  coins: z.number().int().positive().max(10_000_000),
  method: z.enum(['paypal', 'bank', 'mobile_money', 'other']),
  details: z.record(z.union([z.string().max(200), z.number(), z.boolean()])).refine(
    (d) => Object.keys(d).length >= 1 && Object.keys(d).length <= 10,
    { message: 'details must contain 1-10 fields' },
  ),
});

// Payouts are NOT activated: this records a PENDING request and holds the
// coins (debit) so they cannot be spent twice. An admin approving/rejecting
// settles it; rejecting refunds the hold. No money is sent by this endpoint.
walletRouter.post('/withdrawals', validate(withdrawalSchema), async (req, res, next) => {
  try {
    const { coins, method, details } = req.body;
    const result = await prisma.$transaction(async (tx) => {
      const wallet = await ensureWallet(tx, req.auth.sub);
      if (wallet.balanceCoins < coins) return null;
      const withdrawal = await tx.withdrawalRequest.create({
        data: { userId: req.auth.sub, coins, method, details, status: 'PENDING' },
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
