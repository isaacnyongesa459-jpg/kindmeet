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
  amountUsdCents: tx.amountUsdCents ?? null,
  balanceUsdAfterCents: tx.balanceUsdAfterCents ?? null,
  currency: tx.currency || (tx.amountUsdCents != null ? 'USD' : 'COIN'),
  reference: tx.reference ?? null,
  counterpartyUserId: tx.counterpartyUserId ?? null,
  status: tx.status || 'COMPLETED',
  description: tx.description,
  referenceType: tx.referenceType,
  referenceId: tx.referenceId,
  createdAt: tx.createdAt,
});

export const serializePayment = (payment) => ({
  id: payment.id,
  kind: payment.kind === 'COINS' ? 'coins' : payment.kind === 'DEPOSIT' ? 'deposit' : 'premium',
  status: payment.status,
  provider: payment.provider,
  providerOrderId: payment.providerOrderId,
  packageId: payment.packageId,
  planId: payment.planId,
  coins: payment.coins,
  amountUsd: Number(payment.amountUsd),
  amountUsdCents: Math.round(Number(payment.amountUsd) * 100),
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

// Premium entitlement is derived server-side from premiumUntil only;
// clients can never set it (register/profile schemas strip/reject it).
export const isPremium = (premiumUntil, now = new Date()) =>
  Boolean(premiumUntil && new Date(premiumUntil) > now);

// Withdrawal review state machine: PAID is only reachable from APPROVED,
// and settled states are terminal.
export const WITHDRAWAL_TRANSITIONS = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: ['PAID', 'REJECTED', 'CANCELLED'],
  REJECTED: [], PAID: [], CANCELLED: [],
};
export const canTransitionWithdrawal = (from, to) =>
  (WITHDRAWAL_TRANSITIONS[from] || []).includes(to);

// Public view of another member: never expose birthDate or precise
// coordinates. Age (whole years) is computed server-side instead.
export const publicProfileSelect = {
  displayName: true, birthDate: true, country: true, city: true,
  bio: true, intention: true, occupation: true, education: true,
  interests: true, isDiscoverable: true,
};
export function serializePublicProfile(profile) {
  if (!profile) return null;
  const { birthDate, latitude, longitude, ...rest } = profile;
  let age = null;
  if (birthDate) {
    const dob = new Date(birthDate); const now = new Date();
    age = now.getFullYear() - dob.getFullYear()
      - (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate()) ? 1 : 0);
  }
  return { ...rest, age };
}
export const serializePublicUser = (user) => (user ? {
  id: user.id,
  profile: serializePublicProfile(user.profile),
  photos: (user.photos || []).map((ph) => ({
    id: ph.id, publicUrl: ph.publicUrl, isPrimary: ph.isPrimary,
  })),
} : null);
