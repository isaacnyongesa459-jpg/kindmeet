import { z } from 'zod';
import { PLANS, FREE_DAILY_SWIPE_LIMIT, centsToUsd } from '../config/catalog.js';
import { codedError } from './fulfillment.js';

// Phase B premium: admin-configurable plan prices (PremiumConfig
// singleton, planPrices JSON of planId -> priceUsdCents), entitlement
// checks, and subscription state. Premium entitlement is derived
// server-side from User.premiumUntil only — an expired premiumUntil is
// a free account everywhere, whatever an old Subscription row says.

export const isPremium = (premiumUntil, now = new Date()) =>
  Boolean(premiumUntil && new Date(premiumUntil) > now);

const planIds = new Set(PLANS.map((p) => p.id));

// Merge stored price overrides over the catalogue defaults. Unknown plan
// ids and non-positive / non-integer prices in the stored JSON are
// ignored (the default price stands) rather than breaking purchases.
export function resolvePlans(planPrices) {
  const overrides = planPrices && typeof planPrices === 'object' ? planPrices : {};
  return PLANS.map((plan) => {
    const cents = overrides[plan.id];
    if (!Number.isInteger(cents) || cents < 1 || cents > 1_000_000) return { ...plan };
    return { ...plan, priceUsdCents: cents, priceUsd: centsToUsd(cents) };
  });
}

export function resolvePremiumConfig(row) {
  const limit = row?.freeDailySwipeLimit;
  return {
    id: 1,
    plans: resolvePlans(row?.planPrices),
    planPrices: Object.fromEntries(
      resolvePlans(row?.planPrices).map((p) => [p.id, p.priceUsdCents]),
    ),
    freeDailySwipeLimit: Number.isInteger(limit) && limit >= 0 && limit <= 100_000
      ? limit
      : FREE_DAILY_SWIPE_LIMIT,
    updatedAt: row?.updatedAt ?? null,
    updatedById: row?.updatedById ?? null,
  };
}

// Works with a Prisma client/transaction; a db without the model (old
// test doubles) simply gets catalogue defaults.
export async function getPremiumConfig(db) {
  if (!db?.premiumConfig?.findUnique) return resolvePremiumConfig(null);
  return resolvePremiumConfig(await db.premiumConfig.findUnique({ where: { id: 1 } }));
}

export const premiumConfigSchema = z.object({
  // Partial price map: only the plans being repriced need to be sent.
  planPrices: z.record(
    z.string().trim().min(1).max(60),
    z.number().int().min(1).max(1_000_000),
  ).refine(
    (prices) => Object.keys(prices).every((id) => planIds.has(id)),
    { message: 'planPrices keys must be current premium plan ids' },
  ).optional(),
  freeDailySwipeLimit: z.number().int().min(0).max(100_000).optional(),
}).strict().refine(
  (data) => data.planPrices !== undefined || data.freeDailySwipeLimit !== undefined,
  { message: 'Provide planPrices and/or freeDailySwipeLimit' },
);

export async function updatePremiumConfig(db, patch, { adminId = null } = {}) {
  const parsed = premiumConfigSchema.safeParse(patch);
  if (!parsed.success) throw codedError('VALIDATION_ERROR');
  const current = await db.premiumConfig.findUnique({ where: { id: 1 } });
  const mergedPrices = {
    ...(current?.planPrices && typeof current.planPrices === 'object'
      ? current.planPrices : {}),
    ...(parsed.data.planPrices || {}),
  };
  // Drop anything that is not a current plan at a sane price before it
  // is persisted, so the stored JSON can never resurrect a retired plan.
  for (const [id, cents] of Object.entries(mergedPrices)) {
    if (!planIds.has(id) || !Number.isInteger(cents) || cents < 1) {
      delete mergedPrices[id];
    }
  }
  const data = {
    planPrices: mergedPrices,
    ...(parsed.data.freeDailySwipeLimit !== undefined
      ? { freeDailySwipeLimit: parsed.data.freeDailySwipeLimit } : {}),
    updatedById: adminId,
  };
  const row = await db.premiumConfig.upsert({
    where: { id: 1 }, update: data, create: { id: 1, ...data },
  });
  return resolvePremiumConfig(row);
}

// ---- Entitlement gates ---------------------------------------------------
// Pure decisions so routes and tests share exactly one rule set.

export function likesReceivedGate(premiumUntil, now = new Date()) {
  return isPremium(premiumUntil, now)
    ? null
    : { error: 'PREMIUM_REQUIRED', status: 403, feature: 'likes_received' };
}

// swipesToday counts today's NEW swipes (any type, UTC day); re-swiping
// a profile already swiped is not a new swipe and is never blocked by
// the daily limit (but upgrading to a SUPERLIKE is premium-only).
export function swipeGate({
  premiumUntil, type, swipesToday = 0, isNewSwipe = true,
  freeDailySwipeLimit = FREE_DAILY_SWIPE_LIMIT, now = new Date(),
}) {
  if (isPremium(premiumUntil, now)) return null;
  if (type === 'SUPERLIKE') {
    return { error: 'PREMIUM_REQUIRED', status: 403, feature: 'super_likes' };
  }
  if (isNewSwipe && swipesToday >= freeDailySwipeLimit) {
    return {
      error: 'DAILY_SWIPE_LIMIT_REACHED', status: 403,
      feature: 'daily_swipes', freeDailySwipeLimit, swipesToday,
    };
  }
  return null;
}

export const utcDayStart = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

// ---- Subscription state --------------------------------------------------
// Expired premium is free: status 'expired' (there was a paid period) or
// 'free' (never paid), isPremium false, plan 'free' — the frontend must
// not show a cancel button or current-plan state for either.
export function subscriptionState({ premiumUntil, latest, now = new Date() }) {
  const premium = isPremium(premiumUntil, now);
  if (!premium) {
    const hadPaidPeriod = Boolean(latest || premiumUntil);
    return {
      plan: 'free',
      planId: null,
      status: hadPaidPeriod ? 'expired' : 'free',
      isPremium: false,
      premiumUntil: premiumUntil || null,
      currentPeriodEnd: latest?.currentPeriodEnd || premiumUntil || null,
      cancelledAt: latest?.cancelledAt || null,
    };
  }
  return {
    plan: latest?.planId || 'premium',
    planId: latest?.planId || null,
    status: latest?.status === 'CANCELLED' ? 'cancelled' : 'active',
    isPremium: true,
    premiumUntil,
    currentPeriodEnd: latest?.currentPeriodEnd || premiumUntil,
    cancelledAt: latest?.cancelledAt || null,
  };
}
