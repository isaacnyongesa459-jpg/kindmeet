export const parseLimit = (value, fallback = 50, max = 100) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};
export const parseOffset = (value) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

export const serializeTransaction = (tx) => ({
  id: tx.id,
  type: tx.type,
  amountCoins: tx.amountCoins,
  balanceAfter: tx.balanceAfter,
  description: tx.description,
  referenceType: tx.referenceType,
  referenceId: tx.referenceId,
  createdAt: tx.createdAt,
});

export const serializePayment = (payment) => ({
  id: payment.id,
  kind: payment.kind === 'COINS' ? 'coins' : 'premium',
  status: payment.status,
  provider: payment.provider,
  providerOrderId: payment.providerOrderId,
  packageId: payment.packageId,
  planId: payment.planId,
  coins: payment.coins,
  amountUsd: Number(payment.amountUsd),
  refundedAmountUsd: Number(payment.refundedAmountUsd || 0),
  currency: payment.currency,
  capturedAt: payment.capturedAt,
  createdAt: payment.createdAt,
});

export const serializeWithdrawal = (w) => ({
  id: w.id,
  coins: w.coins,
  method: w.method,
  status: w.status,
  adminNote: w.adminNote,
  createdAt: w.createdAt,
  reviewedAt: w.reviewedAt,
});
