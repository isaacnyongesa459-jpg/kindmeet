import { findPlan } from '../config/catalog.js';

// Idempotent money movement. Every credit/debit carries a unique
// idempotencyKey, and payment fulfilment runs in one DB transaction, so a
// retried capture, a duplicate webhook, or both racing can never credit
// coins or extend premium twice.

export function computePremiumUntil(currentPremiumUntil, durationDays, now = new Date()) {
  const base = currentPremiumUntil && new Date(currentPremiumUntil) > now
    ? new Date(currentPremiumUntil)
    : now;
  return new Date(base.getTime() + durationDays * 24 * 60 * 60 * 1000);
}

export async function ensureWallet(tx, userId) {
  return tx.wallet.upsert({ where: { userId }, update: {}, create: { userId, balanceCoins: 0 } });
}

const codedError = (code) => { const e = new Error(code); e.code = code; return e; };

// Signed amountCoins. Returns { balanceCoins, created } — created:false when
// the idempotencyKey was already applied. Debits are conditional on the
// current balance (atomic UPDATE ... WHERE balanceCoins >= debit), so two
// concurrent withdrawals can never both hold the same coins or drive the
// balance negative. Only a confirmed refund clawback may pass
// allowNegative (the user may already have spent the coins; the negative
// balance is a debt against future credits, never spendable).
export async function applyWalletTransaction(tx, {
  userId, type, amountCoins, description, referenceType, referenceId, idempotencyKey, metadata,
  allowNegative = false,
}) {
  if (!Number.isInteger(amountCoins) || amountCoins === 0 || Math.abs(amountCoins) > 10_000_000) {
    throw codedError('INVALID_COIN_AMOUNT');
  }
  const wallet = await ensureWallet(tx, userId);
  if (idempotencyKey) {
    const existing = await tx.walletTransaction.findUnique({ where: { idempotencyKey } });
    if (existing) {
      if (existing.userId !== userId || existing.amountCoins !== amountCoins || existing.type !== type) {
        throw codedError('IDEMPOTENCY_KEY_CONFLICT');
      }
      return { balanceCoins: wallet.balanceCoins, created: false, transaction: existing };
    }
  }
  let updated;
  try {
    updated = await tx.wallet.update({
      where: amountCoins < 0 && !allowNegative
        ? { id: wallet.id, balanceCoins: { gte: -amountCoins } }
        : { id: wallet.id },
      data: { balanceCoins: { increment: amountCoins } },
    });
  } catch (error) {
    // Extended-where update matched no row: balance too low for this debit.
    if (error?.code === 'P2025' && amountCoins < 0 && !allowNegative) throw codedError('INSUFFICIENT_COINS');
    throw error;
  }
  const transaction = await tx.walletTransaction.create({
    data: {
      walletId: wallet.id, userId, type, amountCoins,
      balanceAfter: updated.balanceCoins, description, referenceType, referenceId,
      idempotencyKey, metadata,
    },
  });
  return { balanceCoins: updated.balanceCoins, created: true, transaction };
}

async function currentEntitlements(tx, payment) {
  if (payment.kind === 'COINS') {
    const wallet = await ensureWallet(tx, payment.userId);
    return { balanceCoins: wallet.balanceCoins };
  }
  const user = await tx.user.findUnique({ where: { id: payment.userId }, select: { premiumUntil: true } });
  return { premiumUntil: user?.premiumUntil || null };
}

// capture: { captureId } already verified against the payment row.
export async function fulfillCapturedPayment(db, paymentId, capture) {
  try {
    return await db.$transaction(async (tx) => {
      const payment = await tx.payment.findUnique({ where: { id: paymentId } });
      if (!payment) throw codedError('PAYMENT_NOT_FOUND');
      if (payment.providerCaptureId && payment.providerCaptureId !== capture.captureId) {
        throw codedError('CAPTURE_MISMATCH');
      }
      if (payment.status === 'COMPLETED') {
        return { status: 'COMPLETED', alreadyFulfilled: true, ...(await currentEntitlements(tx, payment)) };
      }
      // Only a CREATED payment may be fulfilled. A FAILED/REFUNDED payment
      // must never flip back to COMPLETED via a replayed capture/webhook.
      if (payment.status !== 'CREATED') throw codedError('PAYMENT_NOT_FULFILLABLE');
      if (!capture?.captureId) throw codedError('CAPTURE_ID_REQUIRED');
      try {
        await tx.payment.update({
          where: { id: payment.id, status: 'CREATED' },
          data: { status: 'COMPLETED', providerCaptureId: capture.captureId, capturedAt: new Date() },
        });
      } catch (error) {
        if (error?.code === 'P2025') throw codedError('PAYMENT_NOT_FULFILLABLE');
        throw error;
      }
      let result;
      if (payment.kind === 'COINS') {
        const credited = await applyWalletTransaction(tx, {
          userId: payment.userId, type: 'PURCHASE', amountCoins: payment.coins,
          description: `Purchased ${payment.coins} coins`,
          referenceType: 'payment', referenceId: payment.id,
          idempotencyKey: `paypal:capture:${capture.captureId}`,
        });
        result = { balanceCoins: credited.balanceCoins };
        await tx.notification.create({
          data: { userId: payment.userId, type: 'payment', title: 'Coins added', body: `${payment.coins} coins were added to your wallet.`, data: { paymentId: payment.id } },
        });
      } else {
        const plan = findPlan(payment.planId);
        const existingSub = await tx.subscription.findUnique({ where: { paymentId: payment.id } });
        if (existingSub) {
          result = { premiumUntil: existingSub.currentPeriodEnd };
        } else {
          const user = await tx.user.findUnique({ where: { id: payment.userId }, select: { premiumUntil: true } });
          const premiumUntil = computePremiumUntil(user?.premiumUntil, plan?.durationDays || 30);
          await tx.subscription.create({
            data: { userId: payment.userId, planId: payment.planId, status: 'ACTIVE', currentPeriodEnd: premiumUntil, paymentId: payment.id },
          });
          await tx.user.update({ where: { id: payment.userId }, data: { premiumUntil } });
          result = { premiumUntil };
          await tx.notification.create({
            data: { userId: payment.userId, type: 'subscription', title: 'Premium active', body: `Your Premium is active until ${premiumUntil.toISOString().slice(0, 10)}.`, data: { paymentId: payment.id } },
          });
        }
      }
      return { status: 'COMPLETED', alreadyFulfilled: false, ...result };
    });
  } catch (error) {
    // A racing capture/webhook won a unique constraint: report its result.
    if (error?.code === 'P2002') {
      const payment = await db.payment.findUnique({ where: { id: paymentId } });
      if (payment?.status === 'COMPLETED') {
        return { status: 'COMPLETED', alreadyFulfilled: true, ...(await currentEntitlements(db, payment)) };
      }
    }
    throw error;
  }
}

// Local reversal after PayPal confirms a refund (admin action or webhook).
export async function applyRefund(db, paymentId, { refundId, amountUsd } = {}) {
  if (!refundId) throw codedError('REFUND_ID_REQUIRED');
  return db.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw codedError('PAYMENT_NOT_FOUND');
    const seenRefundIds = payment.metadata?.refundIds || [];
    if (seenRefundIds.includes(refundId)) {
      return { status: payment.status, alreadyApplied: true };
    }
    if (!['COMPLETED', 'PARTIALLY_REFUNDED'].includes(payment.status)) {
      throw codedError('PAYMENT_NOT_REFUNDABLE');
    }
    const total = Number(payment.amountUsd);
    const already = Number(payment.refundedAmountUsd || 0);
    const refundAmount = amountUsd === undefined ? total - already : Number(amountUsd);
    if (!Number.isFinite(refundAmount) || refundAmount <= 0 || refundAmount > total - already + 0.001) {
      throw codedError('INVALID_REFUND_AMOUNT');
    }
    const newRefunded = Math.min(total, already + refundAmount);
    const fullyRefunded = newRefunded >= total - 0.001;
    // Optimistic claim: only one concurrent refund can move refundedAmountUsd
    // from the value it read, so parallel partial refunds cannot over-refund
    // or lose each other's totals. The loser gets REFUND_CONFLICT and the
    // caller (webhook retry / admin) can re-read and retry.
    let updated;
    try {
      updated = await tx.payment.update({
        where: { id: payment.id, refundedAmountUsd: payment.refundedAmountUsd ?? 0 },
        data: {
          status: fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
          refundedAmountUsd: newRefunded,
          refundedAt: new Date(),
          metadata: { ...(payment.metadata || {}), refundIds: [...seenRefundIds, refundId] },
        },
      });
    } catch (error) {
      if (error?.code === 'P2025') throw codedError('REFUND_CONFLICT');
      throw error;
    }
    let balanceCoins;
    if (payment.kind === 'COINS' && payment.coins) {
      const coinsToDebit = fullyRefunded
        ? payment.coins - Math.round((payment.coins * already) / total)
        : Math.round((payment.coins * refundAmount) / total);
      if (coinsToDebit > 0) {
        const debited = await applyWalletTransaction(tx, {
          userId: payment.userId, type: 'REFUND', amountCoins: -coinsToDebit,
          description: 'Refund of coin purchase',
          referenceType: 'payment', referenceId: payment.id,
          idempotencyKey: `paypal:refund:${refundId}`,
          allowNegative: true,
        });
        balanceCoins = debited.balanceCoins;
      }
    }
    if (payment.kind === 'PREMIUM' && fullyRefunded) {
      const sub = await tx.subscription.findUnique({ where: { paymentId: payment.id } });
      if (sub) {
        if (sub.status !== 'CANCELLED') {
          await tx.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
        }
        // Subtract this plan's duration even if the user had already
        // cancelled renewal, or stacked another plan on top: a refunded
        // plan must not leave free premium behind.
        const user = await tx.user.findUnique({ where: { id: payment.userId }, select: { premiumUntil: true } });
        if (user?.premiumUntil && new Date(user.premiumUntil) > new Date()) {
          const durationDays = findPlan(payment.planId)?.durationDays || 30;
          const pulledBack = new Date(new Date(user.premiumUntil).getTime() - durationDays * 24 * 60 * 60 * 1000);
          await tx.user.update({
            where: { id: payment.userId },
            data: { premiumUntil: pulledBack > new Date() ? pulledBack : new Date() },
          });
        }
      }
    }
    await tx.notification.create({
      data: { userId: payment.userId, type: 'payment', title: 'Refund processed', body: `A refund of $${refundAmount.toFixed(2)} was processed via PayPal.`, data: { paymentId: payment.id } },
    });
    return { status: updated.status, balanceCoins, alreadyApplied: false };
  });
}
