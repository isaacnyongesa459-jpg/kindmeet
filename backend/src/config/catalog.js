// Server-side catalogue: the ONLY source of prices. The client sends a
// packageId/planId; amounts are never taken from the request body.
// (Deposits are the exception: the user chooses the amount, but it is
// validated server-side against the wallet limits below.)
export const COIN_PACKAGES = [
  { id: 'coins-25', coins: 25, priceUsd: 0.5, priceUsdCents: 50 },
  { id: 'coins-100', coins: 100, priceUsd: 1.99, priceUsdCents: 199 },
  { id: 'coins-550', coins: 550, priceUsd: 9.99, priceUsdCents: 999 },
  { id: 'coins-1200', coins: 1200, priceUsd: 19.99, priceUsdCents: 1999 },
  { id: 'coins-3200', coins: 3200, priceUsd: 49.99, priceUsdCents: 4999 },
];

// Phase B premium catalogue. These are the default prices; an admin can
// override each price (integer USD cents) in the PremiumConfig table
// (services/premium.js), and every purchase path resolves the price
// server-side from that merged catalogue — never from the client.
export const PLANS = [
  { id: 'premium-weekly', name: 'Premium 1 Week', priceUsd: 1.99, priceUsdCents: 199, durationDays: 7, interval: 'week' },
  { id: 'premium-monthly', name: 'Premium 1 Month', priceUsd: 4.99, priceUsdCents: 499, durationDays: 30, interval: 'month', popular: true },
  { id: 'premium-3-months', name: 'Premium 3 Months', priceUsd: 11.99, priceUsdCents: 1199, durationDays: 90, interval: '3 months' },
  { id: 'premium-6-months', name: 'Premium 6 Months', priceUsd: 19.99, priceUsdCents: 1999, durationDays: 180, interval: '6 months' },
  { id: 'premium-yearly', name: 'Premium 12 Months', priceUsd: 34.99, priceUsdCents: 3499, durationDays: 365, interval: 'year' },
];

// Retired plan ids that may still exist on old Payment/Subscription rows.
// They are NOT purchasable (not in PLANS / public config), but fulfilment
// and refund of an already-created payment still need their duration.
export const LEGACY_PLANS = [
  { id: 'premium-quarterly', name: 'Premium Quarterly', priceUsd: 24.99, priceUsdCents: 2499, durationDays: 90 },
];

export const findCoinPackage = (id) => COIN_PACKAGES.find((p) => p.id === id) || null;
// Purchasable plan in the given (possibly admin-priced) catalogue.
export const findPlan = (id, plans = PLANS) => plans.find((p) => p.id === id) || null;
// Any plan ever sold, for duration lookup on existing rows.
export const findKnownPlan = (id) =>
  PLANS.find((p) => p.id === id) || LEGACY_PLANS.find((p) => p.id === id) || null;

// Free-tier entitlement defaults (admin may override the swipe limit in
// PremiumConfig; premium is unlimited).
export const FREE_DAILY_SWIPE_LIMIT = 30;

export const usdToCents = (amountUsd) => Math.round(Number(amountUsd) * 100);
export const centsToUsd = (amountUsdCents) => amountUsdCents / 100;

// Unified USD wallet limits (integer cents). Env overrides are validated
// in config/env.js; these defaults apply when unset.
export const DEFAULT_WALLET_LIMITS = {
  depositMinUsdCents: 100,
  depositMaxUsdCents: 50000,
  transferMinUsdCents: 100,
  transferMaxUsdCents: 50000,
  transferDailyMaxUsdCents: 100000,
  withdrawalMinUsdCents: 500,
  buyCoinsMinUsdCents: 50,
};

// Coin withdrawals are requested in coins; the $5 minimum is valued at
// the smallest package rate ($0.50 for 25 coins = 2 cents per coin), so
// the default minimum is 250 coins. Payouts remain not activated.
export const COIN_WITHDRAWAL_VALUE_USD_CENTS = 2;
export const withdrawalMinCoins = (limits = DEFAULT_WALLET_LIMITS) =>
  Math.ceil((limits.withdrawalMinUsdCents ?? DEFAULT_WALLET_LIMITS.withdrawalMinUsdCents)
    / COIN_WITHDRAWAL_VALUE_USD_CENTS);

export function walletLimitsFromEnv(env = {}) {
  return {
    depositMinUsdCents: env.DEPOSIT_MIN_USD_CENTS ?? DEFAULT_WALLET_LIMITS.depositMinUsdCents,
    depositMaxUsdCents: env.DEPOSIT_MAX_USD_CENTS ?? DEFAULT_WALLET_LIMITS.depositMaxUsdCents,
    transferMinUsdCents: env.TRANSFER_MIN_USD_CENTS ?? DEFAULT_WALLET_LIMITS.transferMinUsdCents,
    transferMaxUsdCents: env.TRANSFER_MAX_USD_CENTS ?? DEFAULT_WALLET_LIMITS.transferMaxUsdCents,
    transferDailyMaxUsdCents:
      env.TRANSFER_DAILY_MAX_USD_CENTS ?? DEFAULT_WALLET_LIMITS.transferDailyMaxUsdCents,
    withdrawalMinUsdCents:
      env.WITHDRAWAL_MIN_USD_CENTS ?? DEFAULT_WALLET_LIMITS.withdrawalMinUsdCents,
    buyCoinsMinUsdCents:
      env.BUY_COINS_MIN_USD_CENTS ?? DEFAULT_WALLET_LIMITS.buyCoinsMinUsdCents,
  };
}

// Resolve a purchase request to catalogue terms, or null if unknown.
export function resolvePurchase({ kind, packageId, planId }, limits = DEFAULT_WALLET_LIMITS, plans = PLANS) {
  if (kind === 'coins') {
    const pkg = findCoinPackage(packageId);
    if (!pkg || pkg.priceUsdCents < (limits.buyCoinsMinUsdCents ?? DEFAULT_WALLET_LIMITS.buyCoinsMinUsdCents)) return null;
    return { kind: 'COINS', packageId: pkg.id, planId: null, coins: pkg.coins, amountUsd: pkg.priceUsd, amountUsdCents: pkg.priceUsdCents, description: `KindMeet ${pkg.coins} coins` };
  }
  if (kind === 'premium') {
    const plan = findPlan(planId, plans);
    if (!plan) return null;
    return { kind: 'PREMIUM', packageId: null, planId: plan.id, coins: null, amountUsd: plan.priceUsd, amountUsdCents: plan.priceUsdCents, durationDays: plan.durationDays, description: `KindMeet ${plan.name}` };
  }
  return null;
}

// A deposit amount is user-chosen, so the server only accepts an integer
// cent amount inside the configured limits; anything else resolves null.
export function resolveDeposit(amountUsdCents, limits = DEFAULT_WALLET_LIMITS) {
  if (!Number.isInteger(amountUsdCents)
    || amountUsdCents < limits.depositMinUsdCents
    || amountUsdCents > limits.depositMaxUsdCents) return null;
  return {
    kind: 'DEPOSIT', packageId: null, planId: null, coins: null,
    amountUsd: centsToUsd(amountUsdCents), amountUsdCents,
    description: 'KindMeet wallet deposit',
  };
}

export function publicConfig({
  paypalConfigured, paypalClientId, paypalMode, photosConfigured, emailConfigured,
  walletLimits = DEFAULT_WALLET_LIMITS,
  plans = PLANS,
  freeDailySwipeLimit = FREE_DAILY_SWIPE_LIMIT,
  mpesaConfigured = false,
  pesapalConfigured = false,
  usdKesRateApprox = null,
  pushConfigured = false,
}) {
  return {
    apiVersion: 'v1',
    features: {
      auth: true,
      profiles: true,
      discovery: true,
      messaging: true,
      payments: Boolean(paypalConfigured || mpesaConfigured || pesapalConfigured),
      mpesa: Boolean(mpesaConfigured),
      pesapal: Boolean(pesapalConfigured),
      // Manual verified-badge review (document checked by an admin).
      verification: true,
      // WebRTC voice/video between matched members (STUN default,
      // TURN when env-configured).
      calls: true,
      push: Boolean(pushConfigured),
      photos: Boolean(photosConfigured),
      email: Boolean(emailConfigured),
    },
    paypal: {
      configured: Boolean(paypalConfigured),
      // Client ID is public by design (browser SDK); the secret never leaves the server.
      clientId: paypalConfigured ? paypalClientId : null,
      mode: paypalMode || 'sandbox',
    },
    coinPackages: COIN_PACKAGES,
    // Admin-priced catalogue (defaults above when unconfigured).
    plans,
    premium: {
      freeDailySwipeLimit,
      likesReceived: 'premium',
      superLikes: 'premium',
    },
    // Deposit providers. `configured` only says the server has the
    // credentials; the browser never receives any secret. KES figures
    // derived from usdKesRateApprox are approximate display values —
    // the wallet itself is USD and the exact KES charged is confirmed
    // by the provider flow / payment record.
    depositProviders: {
      paypal: { configured: Boolean(paypalConfigured), currency: 'USD' },
      mpesa: { configured: Boolean(mpesaConfigured), currency: 'KES' },
      pesapal: { configured: Boolean(pesapalConfigured), currency: 'USD' },
    },
    fx: { usdKesRateApprox, approximate: true },
    wallet: { ...walletLimits, withdrawalMinCoins: withdrawalMinCoins(walletLimits), currency: 'USD' },
  };
}
