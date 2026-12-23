// Server-side catalogue: the ONLY source of prices. The client sends a
// packageId/planId; amounts are never taken from the request body.
export const COIN_PACKAGES = [
  { id: 'coins-100', coins: 100, priceUsd: 1.99 },
  { id: 'coins-550', coins: 550, priceUsd: 9.99 },
  { id: 'coins-1200', coins: 1200, priceUsd: 19.99 },
  { id: 'coins-3200', coins: 3200, priceUsd: 49.99 },
];

export const PLANS = [
  { id: 'premium-monthly', name: 'Premium Monthly', priceUsd: 9.99, durationDays: 30 },
  { id: 'premium-quarterly', name: 'Premium Quarterly', priceUsd: 24.99, durationDays: 90 },
  { id: 'premium-yearly', name: 'Premium Yearly', priceUsd: 79.99, durationDays: 365 },
];

export const findCoinPackage = (id) => COIN_PACKAGES.find((p) => p.id === id) || null;
export const findPlan = (id) => PLANS.find((p) => p.id === id) || null;

// Resolve a purchase request to catalogue terms, or null if unknown.
export function resolvePurchase({ kind, packageId, planId }) {
  if (kind === 'coins') {
    const pkg = findCoinPackage(packageId);
    if (!pkg) return null;
    return { kind: 'COINS', packageId: pkg.id, planId: null, coins: pkg.coins, amountUsd: pkg.priceUsd, description: `KindMeet ${pkg.coins} coins` };
  }
  if (kind === 'premium') {
    const plan = findPlan(planId);
    if (!plan) return null;
    return { kind: 'PREMIUM', packageId: null, planId: plan.id, coins: null, amountUsd: plan.priceUsd, durationDays: plan.durationDays, description: `KindMeet ${plan.name}` };
  }
  return null;
}

export function publicConfig({ paypalConfigured, paypalClientId, paypalMode, photosConfigured }) {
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
  };
}
