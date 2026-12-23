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

export const PLANS = [
  { id: 'premium-monthly', name: 'Premium Monthly', priceUsd: 9.99, priceUsdCents: 999, durationDays: 30 },
  { id: 'premium-quarterly', name: 'Premium Quarterly', priceUsd: 24.99, priceUsdCents: 2499, durationDays: 90 },
  { id: 'premium-yearly', name: 'Premium Yearly', priceUsd: 79.99, priceUsdCents: 7999, durationDays: 365 },
];

export const findCoinPackage = (id) => COIN_PACKAGES.find((p) => p.id === id) || null;
export const findPlan = (id) => PLANS.find((p) => p.id === id) || null;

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
export function resolvePurchase({ kind, packageId, planId }, limits = DEFAULT_WALLET_LIMITS) {
  if (kind === 'coins') {
    const pkg = findCoinPackage(packageId);
    if (!pkg || pkg.priceUsdCents < (limits.buyCoinsMinUsdCents ?? DEFAULT_WALLET_LIMITS.buyCoinsMinUsdCents)) return null;
    return { kind: 'COINS', packageId: pkg.id, planId: null, coins: pkg.coins, amountUsd: pkg.priceUsd, amountUsdCents: pkg.priceUsdCents, description: `KindMeet ${pkg.coins} coins` };
  }
  if (kind === 'premium') {
    const plan = findPlan(planId);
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
  paypalConfigured, paypalClientId, paypalMode, photosConfigured,
  walletLimits = DEFAULT_WALLET_LIMITS,
}) {
  return {
    apiVersion: 'v1',
    features: {
      auth: true,
      profiles: true,
      discovery: true,
      messaging: true,
      payments: Boolean(paypalConfigured),
      kyc: false,
      calls: false,
      photos: Boolean(photosConfigured),
      admin: true,
    },
    paypal: {
      configured: Boolean(paypalConfigured),
      // Client ID is public by design (browser SDK); the secret never leaves the server.
      clientId: paypalConfigured ? paypalClientId : null,
      mode: paypalMode || 'sandbox',
    },
    coinPackages: COIN_PACKAGES,
    plans: PLANS,
    wallet: { ...walletLimits, withdrawalMinCoins: withdrawalMinCoins(walletLimits), currency: 'USD' },
  };
}
