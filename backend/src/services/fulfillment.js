import { findKnownPlan, usdToCents } from '../config/catalog.js';

// Idempotent money movement. Every credit/debit carries a unique
// idempotencyKey, and payment fulfilment runs in one DB transaction, so a
// retried capture, a duplicate webhook, or both racing can never credit
// coins, USD, or extend premium twice.

export function computePremiumUntil(currentPremiumUntil, durationDays, now = new Date()) {
  const base = currentPremiumUntil && new Date(currentPremiumUntil) > now
    ? new Date(currentPremiumUntil)
    : now;
  return new Date(base.getTime() + durationDays * 24 * 60 * 60 * 1000);
}

export async function ensureWallet(tx, userId) {
  return tx.wallet.upsert({
    where: { userId }, update: {},
    create: { userId, balanceCoins: 0, balanceUsdCents: 0, pendingUsdCents: 0 },
  });
}

export const codedError = (code, details) => {
  const e = new Error(code); e.code = code; if (details) e.details = details; return e;
};

export const walletBalances = (wallet) => ({
  balanceCoins: wallet?.balanceCoins ?? 0,
  balanceUsdCents: wallet?.balanceUsdCents ?? 0,
  pendingUsdCents: wallet?.pendingUsdCents ?? 0,
});

// Signed amountCoins and/or amountUsdCents (at least one nonzero; USD-only
// entries pass amountCoins 0). Returns balances + { created } —
// created:false when the idempotencyKey was already applied. Debits are
// conditional on the current balance (atomic UPDATE ... WHERE balance >=
// debit, for each currency debited), so concurrent spends/transfers can
// never both use the same money or drive a balance negative. Only a
// confirmed refund clawback may pass allowNegative (the user may already
// have spent the coins/USD; the negative balance is a debt against future
// credits, never spendable — the conditional debit blocks all spending
// and transfers while the balance cannot cover them).
// pendingUsdDeltaCents moves the pending-deposit total in the same update
// (clamped so it can never go below zero).
export async function applyWalletTransaction(tx, {
  userId, type, amountCoins = 0, amountUsdCents = null, currency, reference,
  counterpartyUserId = null, status = 'COMPLETED',
  description, referenceType, referenceId, idempotencyKey, metadata,
  allowNegative = false, pendingUsdDeltaCents = 0,
}) {
  const usdCents = amountUsdCents === 0 ? null : amountUsdCents;
  if (!Number.isInteger(amountCoins) || Math.abs(amountCoins) > 10_000_000
    || (amountCoins === 0 && !usdCents)) {
    throw codedError('INVALID_COIN_AMOUNT');
  }
  if (usdCents !== null && (!Number.isInteger(usdCents) || Math.abs(usdCents) > 100_000_000)) {
    throw codedError('INVALID_USD_AMOUNT');
  }
  const wallet = await ensureWallet(tx, userId);
  if (idempotencyKey) {
    const existing = await tx.walletTransaction.findUnique({ where: { idempotencyKey } });
    if (existing) {
      if (existing.userId !== userId || existing.amountCoins !== amountCoins
        || (existing.amountUsdCents ?? null) !== usdCents || existing.type !== type) {
        throw codedError('IDEMPOTENCY_KEY_CONFLICT');
      }
      return { ...walletBalances(wallet), created: false, transaction: existing };
    }
  }
  const where = { id: wallet.id };
  if (!allowNegative && amountCoins < 0) where.balanceCoins = { gte: -amountCoins };
  if (!allowNegative && usdCents !== null && usdCents < 0) where.balanceUsdCents = { gte: -usdCents };
  const pendingDelta = pendingUsdDeltaCents < 0
    ? -Math.min(-pendingUsdDeltaCents, wallet.pendingUsdCents ?? 0)
    : pendingUsdDeltaCents;
  let updated;
  try {
    updated = await tx.wallet.update({
      where,
      data: {
        balanceCoins: { increment: amountCoins },
        balanceUsdCents: { increment: usdCents ?? 0 },
        pendingUsdCents: { increment: pendingDelta },
      },
    });
  } catch (error) {
    // Extended-where update matched no row: balance too low for this debit.
    if (error?.code === 'P2025' && !allowNegative && (amountCoins < 0 || (usdCents ?? 0) < 0)) {
      throw codedError((usdCents ?? 0) < 0 ? 'INSUFFICIENT_FUNDS' : 'INSUFFICIENT_COINS');
    }
    throw error;
  }
  const balances = {
    balanceCoins: updated.balanceCoins ?? (wallet.balanceCoins ?? 0) + amountCoins,
    balanceUsdCents: updated.balanceUsdCents ?? (wallet.balanceUsdCents ?? 0) + (usdCents ?? 0),
    pendingUsdCents: updated.pendingUsdCents ?? (wallet.pendingUsdCents ?? 0) + pendingDelta,
  };
  const transaction = await tx.walletTransaction.create({
    data: {
      walletId: wallet.id, userId, type, amountCoins,
      balanceAfter: amountCoins !== 0 ? balances.balanceCoins : null,
      amountUsdCents: usdCents,
      balanceUsdAfterCents: usdCents !== null ? balances.balanceUsdCents : null,
      currency: currency || (usdCents !== null ? 'USD' : 'COIN'),
      reference: reference ?? null,
      counterpartyUserId,
      status,
      description, referenceType, referenceId,
      idempotencyKey, metadata,
    },
  });
  return { ...balances, created: true, transaction };
}

// Move the pending-deposit total without a ledger entry (a deposit order
// was created; it becomes a ledger entry only when captured). Decrements
// are clamped at zero. Display-only money: never spendable.
export async function adjustPendingUsd(tx, userId, deltaCents) {
  const wallet = await ensureWallet(tx, userId);
  const delta = deltaCents < 0
    ? -Math.min(-deltaCents, wallet.pendingUsdCents ?? 0)
    : deltaCents;
  if (delta === 0) return walletBalances(wallet);
  const updated = await tx.wallet.update({
    where: { id: wallet.id },
    data: {
      balanceCoins: { increment: 0 },
      balanceUsdCents: { increment: 0 },
      pendingUsdCents: { increment: delta },
    },
  });
  return walletBalances({
    ...wallet, ...updated,
    pendingUsdCents: updated.pendingUsdCents ?? (wallet.pendingUsdCents ?? 0) + delta,
  });
}

// CREATED -> FAILED exactly once (declined/denied/voided capture or order
// creation failure). A failed deposit also releases its pending amount.
// Returns true when this call performed the transition.
export async function markPaymentFailed(db, paymentId) {
  return db.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.status !== 'CREATED') return false;
    const claimed = await tx.payment.updateMany({
      where: { id: payment.id, status: 'CREATED' }, data: { status: 'FAILED' },
    });
    if (!claimed.count) return false;
    if (payment.kind === 'DEPOSIT') {
      await adjustPendingUsd(tx, payment.userId, -usdToCents(payment.amountUsd));
    }
    return true;
  });
}

async function currentEntitlements(tx, payment) {
  const wallet = await ensureWallet(tx, payment.userId);
  const balances = walletBalances(wallet);
  if (payment.kind === 'PREMIUM') {
    const user = await tx.user.findUnique({ where: { id: payment.userId }, select: { premiumUntil: true } });
    return { ...balances, premiumUntil: user?.premiumUntil || null };
  }
  return balances;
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
      if (payment.kind === 'DEPOSIT') {
        const amountUsdCents = usdToCents(payment.amountUsd);
        const providerLabel = { mpesa: 'M-Pesa', pesapal: 'PesaPal' }[payment.provider] || 'PayPal';
        const credited = await applyWalletTransaction(tx, {
          userId: payment.userId, type: 'DEPOSIT', amountCoins: 0, amountUsdCents,
          currency: 'USD', reference: `deposit:${payment.id}`,
          description: `Wallet deposit via ${providerLabel}`,
          referenceType: 'payment', referenceId: payment.id,
          idempotencyKey: `${payment.provider || 'paypal'}:capture:${capture.captureId}`,
          pendingUsdDeltaCents: -amountUsdCents,
        });
        result = walletBalances(credited);
        await tx.notification.create({
          data: { userId: payment.userId, type: 'payment', title: 'Deposit added', body: `$${(amountUsdCents / 100).toFixed(2)} was added to your wallet.`, data: { paymentId: payment.id } },
        });
      } else if (payment.kind === 'COINS') {
        const credited = await applyWalletTransaction(tx, {
          userId: payment.userId, type: 'PURCHASE', amountCoins: payment.coins,
          currency: 'COIN', reference: `payment:${payment.id}`,
          description: `Purchased ${payment.coins} coins`,
          referenceType: 'payment', referenceId: payment.id,
          idempotencyKey: `${payment.provider || 'paypal'}:capture:${capture.captureId}`,
        });
        result = walletBalances(credited);
        await tx.notification.create({
          data: { userId: payment.userId, type: 'payment', title: 'Coins added', body: `${payment.coins} coins were added to your wallet.`, data: { paymentId: payment.id } },
        });
      } else {
        const plan = findKnownPlan(payment.planId);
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
    let balanceUsdCents;
    if (payment.kind === 'DEPOSIT') {
      // Debit the refunded cents even if already spent/transferred: the
      // balance may go negative (debt). The conditional debit in
      // applyWalletTransaction then blocks spending/transfers until new
      // deposits cover it. This ledger entry is the audit trail.
      const debited = await applyWalletTransaction(tx, {
        userId: payment.userId, type: 'REFUND', amountCoins: 0,
        amountUsdCents: -usdToCents(refundAmount),
        currency: 'USD', reference: `refund:${refundId}`,
        description: 'Refund of wallet deposit',
        referenceType: 'payment', referenceId: payment.id,
        idempotencyKey: `${payment.provider || 'paypal'}:refund:${refundId}`,
        allowNegative: true,
      });
      balanceCoins = debited.balanceCoins;
      balanceUsdCents = debited.balanceUsdCents;
    }
    if (payment.kind === 'COINS' && payment.coins) {
      const coinsToDebit = fullyRefunded
        ? payment.coins - Math.round((payment.coins * already) / total)
        : Math.round((payment.coins * refundAmount) / total);
      if (coinsToDebit > 0) {
        const debited = await applyWalletTransaction(tx, {
          userId: payment.userId, type: 'REFUND', amountCoins: -coinsToDebit,
          currency: 'COIN', reference: `refund:${refundId}`,
          description: 'Refund of coin purchase',
          referenceType: 'payment', referenceId: payment.id,
          idempotencyKey: `${payment.provider || 'paypal'}:refund:${refundId}`,
          allowNegative: true,
        });
        balanceCoins = debited.balanceCoins;
        balanceUsdCents = debited.balanceUsdCents;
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
          const durationDays = findKnownPlan(payment.planId)?.durationDays || 30;
          const pulledBack = new Date(new Date(user.premiumUntil).getTime() - durationDays * 24 * 60 * 60 * 1000);
          await tx.user.update({
            where: { id: payment.userId },
            data: { premiumUntil: pulledBack > new Date() ? pulledBack : new Date() },
          });
        }
      }
    }
    await tx.notification.create({
      data: { userId: payment.userId, type: 'payment', title: 'Refund processed', body: `A refund of $${refundAmount.toFixed(2)} was processed.`, data: { paymentId: payment.id } },
    });
    return { status: updated.status, balanceCoins, balanceUsdCents, alreadyApplied: false };
  });
}
