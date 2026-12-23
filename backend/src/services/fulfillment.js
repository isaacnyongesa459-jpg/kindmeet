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

// Signed amountCoins. Returns { balanceCoins, created } — created:false when
// the idempotencyKey was already applied.
export async function applyWalletTransaction(tx, {
  userId, type, amountCoins, description, referenceType, referenceId, idempotencyKey, metadata,
}) {
  const wallet = await ensureWallet(tx, userId);
  if (idempotencyKey) {
    const existing = await tx.walletTransaction.findUnique({ where: { idempotencyKey } });
    if (existing) return { balanceCoins: wallet.balanceCoins, created: false, transaction: existing };
  }
  const updated = await tx.wallet.update({
    where: { id: wallet.id },
    data: { balanceCoins: { increment: amountCoins } },
  });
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
      if (!payment) { const e = new Error('PAYMENT_NOT_FOUND'); e.code = 'PAYMENT_NOT_FOUND'; throw e; }
      if (payment.status === 'COMPLETED') {
        return { status: 'COMPLETED', alreadyFulfilled: true, ...(await currentEntitlements(tx, payment)) };
      }
      await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'COMPLETED', providerCaptureId: capture.captureId, capturedAt: new Date() },
      });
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
export async function applyRefund(db, paymentId, { refundId, amountUsd }) {
  return db.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) { const e = new Error('PAYMENT_NOT_FOUND'); e.code = 'PAYMENT_NOT_FOUND'; throw e; }
    const seenRefundIds = payment.metadata?.refundIds || [];
    if (refundId && seenRefundIds.includes(refundId)) {
      return { status: payment.status, alreadyApplied: true };
    }
    const total = Number(payment.amountUsd);
    const already = Number(payment.refundedAmountUsd || 0);
    const refundAmount = amountUsd === undefined ? total - already : Number(amountUsd);
    const newRefunded = Math.min(total, already + refundAmount);
    const fullyRefunded = newRefunded >= total - 0.001;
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
        });
        balanceCoins = debited.balanceCoins;
        if (!debited.created) {
          // Same refund already applied; do not double-count refundedAmountUsd.
          return { status: payment.status, balanceCoins, alreadyApplied: true };
        }
      }
    }
    if (payment.kind === 'PREMIUM' && fullyRefunded) {
      const sub = await tx.subscription.findUnique({ where: { paymentId: payment.id } });
      if (sub && sub.status !== 'CANCELLED') {
        await tx.subscription.update({ where: { id: sub.id }, data: { status: 'CANCELLED', cancelledAt: new Date() } });
        const user = await tx.user.findUnique({ where: { id: payment.userId }, select: { premiumUntil: true } });
        // Only pull premiumUntil back if this subscription set the current end.
        if (user?.premiumUntil && new Date(user.premiumUntil).getTime() === new Date(sub.currentPeriodEnd).getTime()) {
          await tx.user.update({ where: { id: payment.userId }, data: { premiumUntil: new Date() } });
        }
      }
    }
    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: fullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
        refundedAmountUsd: newRefunded,
        refundedAt: new Date(),
        metadata: { ...(payment.metadata || {}), refundIds: [...seenRefundIds, refundId].filter(Boolean) },
      },
    });
    await tx.notification.create({
      data: { userId: payment.userId, type: 'payment', title: 'Refund processed', body: `A refund of $${refundAmount.toFixed(2)} was processed via PayPal.`, data: { paymentId: payment.id } },
    });
    return { status: updated.status, balanceCoins, alreadyApplied: false };
  });
}
