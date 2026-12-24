import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  PLANS, LEGACY_PLANS, findKnownPlan, resolvePurchase, publicConfig,
  DEFAULT_WALLET_LIMITS,
} from '../src/config/catalog.js';
import {
  resolvePlans, resolvePremiumConfig, getPremiumConfig, updatePremiumConfig,
  premiumConfigSchema, isPremium, likesReceivedGate, swipeGate,
  subscriptionState,
} from '../src/services/premium.js';
import { serializePublicUser } from '../src/routes/helpers.js';
import {
  mpesaConfigFromEnv, isMpesaConfigured, normalizeKenyanPhone,
  kesForUsdCents, darajaPassword, createMpesaClient, parseMpesaCallback,
  mpesaCallbackMatchesPayment,
} from '../src/services/mpesa.js';
import {
  pesapalConfigFromEnv, isPesapalConfigured, createPesapalClient,
  pesapalStatusMatchesPayment,
} from '../src/services/pesapal.js';
import {
  initiateMpesaDeposit, handleMpesaCallback, verifyMpesaPayment,
  initiatePesapalDeposit, verifyPesapalPayment, depositReference,
} from '../src/services/deposits.js';
import { buyPremiumWithUsd } from '../src/services/walletUsd.js';
import { creditReferralGameBonus } from '../src/services/game.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-24T12:00:00Z');
const LIMITS = DEFAULT_WALLET_LIMITS;

// In-memory stand-in for the Prisma surface Phase B services use, with
// unique-key (P2002) and conditional-update (P2025) behaviour.
function fakeDb() {
  let seq = 0;
  const state = {
    users: new Map(), payments: [], wallets: new Map(), transactions: [],
    subscriptions: [], notifications: [], premiumConfig: null,
    gameProfiles: new Map(), gameLedger: [], gameConfig: null,
  };
  const matchWhere = (row, where = {}) => Object.entries(where).every(([key, cond]) => {
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond) return cond.in.includes(row[key]);
      if ('gt' in cond) return new Date(row[key]) > cond.gt;
      if ('gte' in cond) return new Date(row[key]) >= cond.gte;
      if ('not' in cond) return row[key] !== cond.not;
      return Object.entries(cond).every(([k, v]) => row[k] === v);
    }
    return row[key] === cond;
  });
  const applyData = (row, data) => {
    for (const [k, v] of Object.entries(data)) {
      row[k] = v && typeof v === 'object' && 'increment' in v
        ? (row[k] || 0) + v.increment : v;
    }
    return row;
  };
  const collection = (rows, uniqueKeys = []) => ({
    findUnique: async ({ where }) => rows.find((r) => matchWhere(r, where)) || null,
    findFirst: async ({ where = {} } = {}) => rows.find((r) => matchWhere(r, where)) || null,
    findMany: async ({ where = {} } = {}) => rows.filter((r) => matchWhere(r, where)),
    count: async ({ where = {} } = {}) => rows.filter((r) => matchWhere(r, where)).length,
    create: async ({ data }) => {
      for (const key of uniqueKeys) {
        if (data[key] != null && rows.some((r) => r[key] === data[key])) {
          const e = new Error('unique'); e.code = 'P2002'; throw e;
        }
      }
      const row = { id: `id${++seq}`, createdAt: NOW, ...data };
      rows.push(row);
      return row;
    },
    update: async ({ where, data }) => {
      const row = rows.find((r) => matchWhere(r, where));
      if (!row) { const e = new Error('not found'); e.code = 'P2025'; throw e; }
      return applyData(row, data);
    },
    updateMany: async ({ where, data }) => {
      const found = rows.filter((r) => matchWhere(r, where));
      found.forEach((row) => applyData(row, data));
      return { count: found.length };
    },
    aggregate: async ({ where = {} } = {}) => ({
      _sum: {
        amount: rows.filter((r) => matchWhere(r, where))
          .reduce((sum, r) => sum + (r.amount || 0), 0),
        amountCoins: rows.filter((r) => matchWhere(r, where))
          .reduce((sum, r) => sum + (r.amountCoins || 0), 0),
      },
    }),
  });
  const walletFor = (userId) => {
    if (!state.wallets.has(userId)) {
      state.wallets.set(userId, {
        id: `w-${userId}`, userId, balanceCoins: 0,
        balanceUsdCents: 0, pendingUsdCents: 0,
      });
    }
    return state.wallets.get(userId);
  };
  const db = {
    state, walletFor,
    $transaction: async (fn) => fn(db),
    user: {
      findUnique: async ({ where }) => [...state.users.values()].find((u) =>
        (where.id && u.id === where.id)
        || (where.email && u.email === where.email)) || null,
      update: async ({ where, data }) => applyData(state.users.get(where.id), data),
    },
    wallet: {
      upsert: async ({ where, create }) => {
        if (!state.wallets.has(where.userId)) {
          state.wallets.set(where.userId, { id: `w-${where.userId}`, ...create });
        }
        return state.wallets.get(where.userId);
      },
      update: async ({ where, data }) => {
        const wallet = [...state.wallets.values()].find((w) => w.id === where.id);
        for (const field of ['balanceCoins', 'balanceUsdCents']) {
          if (where[field]?.gte !== undefined && wallet[field] < where[field].gte) {
            const e = new Error('not found'); e.code = 'P2025'; throw e;
          }
        }
        return applyData(wallet, data);
      },
    },
    walletTransaction: collection(state.transactions, ['idempotencyKey', 'reference']),
    payment: collection(state.payments,
      ['providerReference', 'providerOrderId', 'providerCaptureId']),
    subscription: collection(state.subscriptions, ['paymentId']),
    notification: collection(state.notifications),
    premiumConfig: {
      findUnique: async () => state.premiumConfig,
      upsert: async ({ update, create }) => {
        state.premiumConfig = state.premiumConfig
          ? { ...state.premiumConfig, ...update, updatedAt: NOW }
          : { ...create, updatedAt: NOW };
        return state.premiumConfig;
      },
    },
    gameConfig: { findUnique: async () => state.gameConfig },
    gameProfile: {
      upsert: async ({ where, create }) => {
        if (!state.gameProfiles.has(where.userId)) {
          state.gameProfiles.set(where.userId, {
            id: `gp-${where.userId}`, balance: 0, totalEarned: 0, ...create,
          });
        }
        return state.gameProfiles.get(where.userId);
      },
      findUnique: async ({ where }) => state.gameProfiles.get(where.userId) || null,
      updateMany: async ({ where, data }) => {
        const profile = state.gameProfiles.get(where.userId);
        if (!profile) return { count: 0 };
        applyData(profile, data);
        return { count: 1 };
      },
    },
    gameLedger: collection(state.gameLedger, ['ref']),
  };
  const addUser = (user) => state.users.set(user.id, {
    status: 'ACTIVE', role: 'MEMBER', premiumUntil: null, ...user,
  });
  return { db, state, addUser };
}

const MPESA_ENV = {
  MPESA_CONSUMER_KEY: 'ck', MPESA_CONSUMER_SECRET: 'cs',
  MPESA_SHORTCODE: '174379', MPESA_PASSKEY: 'pk',
  MPESA_CALLBACK_URL: 'https://api.example.com/api/payments/mpesa/callback',
  MPESA_ENV: 'sandbox', USD_KES_RATE: 130,
};
const PESAPAL_ENV = {
  PESAPAL_CONSUMER_KEY: 'ck', PESAPAL_CONSUMER_SECRET: 'cs',
  PESAPAL_IPN_ID: 'ipn-1', PESAPAL_ENV: 'sandbox',
};

test('premium catalogue: Phase B plans, prices, durations; legacy not purchasable', () => {
  assert.deepEqual(PLANS.map((p) => [p.id, p.priceUsdCents, p.durationDays]), [
    ['premium-weekly', 199, 7],
    ['premium-monthly', 499, 30],
    ['premium-3-months', 1199, 90],
    ['premium-6-months', 1999, 180],
    ['premium-yearly', 3499, 365],
  ]);
  assert.ok(PLANS.every((p) => p.priceUsd === p.priceUsdCents / 100));
  // Retired quarterly plan cannot be bought, but its duration is known
  // for fulfilment/refund of already-created payments.
  assert.equal(resolvePurchase({ kind: 'premium', planId: 'premium-quarterly' }), null);
  assert.equal(findKnownPlan('premium-quarterly').durationDays, 90);
  assert.equal(LEGACY_PLANS.length, 1);
});

test('admin-configurable prices: merge, validation, purchase paths use them', async () => {
  const { db } = fakeDb();
  const defaults = await getPremiumConfig(db);
  assert.equal(defaults.plans.find((p) => p.id === 'premium-monthly').priceUsdCents, 499);
  assert.equal(defaults.freeDailySwipeLimit, 30);

  const updated = await updatePremiumConfig(db, {
    planPrices: { 'premium-monthly': 599 }, freeDailySwipeLimit: 20,
  }, { adminId: 'admin1' });
  assert.equal(updated.plans.find((p) => p.id === 'premium-monthly').priceUsd, 5.99);
  assert.equal(updated.plans.find((p) => p.id === 'premium-weekly').priceUsdCents, 199,
    'unrepriced plans keep catalogue defaults');
  assert.equal(updated.freeDailySwipeLimit, 20);
  assert.equal(updated.updatedById, 'admin1');

  // Partial update keeps earlier overrides.
  const again = await updatePremiumConfig(db, { planPrices: { 'premium-weekly': 249 } });
  assert.equal(again.planPrices['premium-monthly'], 599);
  assert.equal(again.planPrices['premium-weekly'], 249);

  // Unknown / retired plan ids and bad prices are rejected.
  assert.equal(premiumConfigSchema.safeParse(
    { planPrices: { 'premium-quarterly': 100 } }).success, false);
  assert.equal(premiumConfigSchema.safeParse(
    { planPrices: { 'premium-monthly': 0 } }).success, false);
  assert.equal(premiumConfigSchema.safeParse(
    { planPrices: { 'premium-monthly': 4.99 } }).success, false, 'cents are integers');
  await assert.rejects(
    updatePremiumConfig(db, { planPrices: { nope: 100 } }),
    (e) => e.code === 'VALIDATION_ERROR');
  // Stored junk is ignored rather than breaking purchases.
  assert.equal(resolvePlans({ 'premium-monthly': 'x', nope: 1 })
    .find((p) => p.id === 'premium-monthly').priceUsdCents, 499);
  assert.equal(resolvePremiumConfig({ freeDailySwipeLimit: -1 }).freeDailySwipeLimit, 30);

  // PayPal order resolution and wallet buy-premium use configured prices.
  const { plans } = await getPremiumConfig(db);
  const purchase = resolvePurchase(
    { kind: 'premium', planId: 'premium-monthly' }, LIMITS, plans);
  assert.equal(purchase.amountUsdCents, 599);
  const { db: db2, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'u1@example.com' });
  db2.walletFor('u1').balanceUsdCents = 1000;
  const bought = await buyPremiumWithUsd(db2, {
    userId: 'u1', planId: 'premium-monthly', idempotencyKey: 'prem-cfg-1', plans,
  });
  assert.equal(bought.priceUsdCents, 599);
  assert.equal(bought.balanceUsdCents, 401);
});

test('public config serves plans, providers and approximate FX', () => {
  const off = publicConfig({ paypalConfigured: false });
  assert.equal(off.depositProviders.mpesa.configured, false);
  assert.equal(off.depositProviders.pesapal.configured, false);
  assert.equal(off.features.payments, false);
  assert.equal(off.plans.length, 5);
  assert.equal(off.premium.freeDailySwipeLimit, 30);
  const on = publicConfig({
    paypalConfigured: false, mpesaConfigured: true, pesapalConfigured: true,
    usdKesRateApprox: 130,
  });
  assert.equal(on.features.mpesa, true);
  assert.equal(on.features.pesapal, true);
  assert.equal(on.features.payments, true, 'any configured provider enables payments');
  assert.deepEqual(on.fx, { usdKesRateApprox: 130, approximate: true });
  assert.ok(!JSON.stringify(on).includes('consumer'), 'no secrets in public config');
});

test('premium gating: likes, super likes, daily swipe limit, expiry', () => {
  const future = new Date(NOW.getTime() + 86400000);
  const past = new Date(NOW.getTime() - 86400000);
  assert.equal(isPremium(future, NOW), true);
  assert.equal(isPremium(past, NOW), false, 'expired premium is free');
  assert.deepEqual(likesReceivedGate(null, NOW),
    { error: 'PREMIUM_REQUIRED', status: 403, feature: 'likes_received' });
  assert.equal(likesReceivedGate(past, NOW).error, 'PREMIUM_REQUIRED');
  assert.equal(likesReceivedGate(future, NOW), null);

  assert.equal(swipeGate({
    premiumUntil: null, type: 'SUPERLIKE', swipesToday: 0, now: NOW,
  }).error, 'PREMIUM_REQUIRED');
  assert.equal(swipeGate({
    premiumUntil: future, type: 'SUPERLIKE', swipesToday: 999, now: NOW,
  }), null, 'premium is unlimited');
  assert.equal(swipeGate({
    premiumUntil: null, type: 'LIKE', swipesToday: 29, now: NOW,
  }), null);
  const limited = swipeGate({
    premiumUntil: null, type: 'PASS', swipesToday: 30, now: NOW,
  });
  assert.equal(limited.error, 'DAILY_SWIPE_LIMIT_REACHED');
  assert.equal(limited.freeDailySwipeLimit, 30);
  assert.equal(swipeGate({
    premiumUntil: null, type: 'LIKE', swipesToday: 30, isNewSwipe: false, now: NOW,
  }), null, 're-swiping an already-seen profile is not a new swipe');
  assert.equal(swipeGate({
    premiumUntil: past, type: 'LIKE', swipesToday: 30, now: NOW,
  }).error, 'DAILY_SWIPE_LIMIT_REACHED', 'expired premium hits the free limit');

  assert.deepEqual(
    subscriptionState({ premiumUntil: null, latest: null, now: NOW }).status, 'free');
  const expired = subscriptionState({
    premiumUntil: past,
    latest: { planId: 'premium-monthly', status: 'ACTIVE', currentPeriodEnd: past },
    now: NOW,
  });
  assert.equal(expired.status, 'expired');
  assert.equal(expired.plan, 'free');
  assert.equal(expired.isPremium, false);
  const active = subscriptionState({
    premiumUntil: future,
    latest: { planId: 'premium-monthly', status: 'CANCELLED', currentPeriodEnd: future, cancelledAt: NOW },
    now: NOW,
  });
  assert.equal(active.status, 'cancelled');
  assert.equal(active.isPremium, true, 'cancelled stays premium until period end');
});

test('premium badge in public serializer; expiry never leaks', () => {
  const future = new Date(NOW.getTime() + 86400000);
  const past = new Date(NOW.getTime() - 86400000);
  const base = {
    id: 'u2',
    profile: { displayName: 'Amina', birthDate: new Date('2000-01-01'), city: 'Nairobi' },
    photos: [],
  };
  const premium = serializePublicUser({ ...base, premiumUntil: future }, NOW);
  assert.equal(premium.isPremium, true);
  assert.equal(premium.premiumBadge, 'premium');
  assert.equal(premium.profile.isPremium, true);
  assert.ok(!('premiumUntil' in premium), 'expiry is not exposed to other members');
  const expired = serializePublicUser({ ...base, premiumUntil: past }, NOW);
  assert.equal(expired.isPremium, false);
  assert.equal(expired.premiumBadge, null);
  const free = serializePublicUser({ ...base }, NOW);
  assert.equal(free.isPremium, false);
});

test('mpesa config, phone, KES conversion, callback parsing/matching', () => {
  assert.equal(isMpesaConfigured(mpesaConfigFromEnv({})), false);
  assert.equal(isMpesaConfigured(mpesaConfigFromEnv(MPESA_ENV)), true);
  assert.equal(isMpesaConfigured(mpesaConfigFromEnv(
    { ...MPESA_ENV, MPESA_PASSKEY: undefined })), false);
  assert.equal(normalizeKenyanPhone('0712 345 678'), '254712345678');
  assert.equal(normalizeKenyanPhone('+254712345678'), '254712345678');
  assert.equal(normalizeKenyanPhone('0112345678'), '254112345678');
  assert.equal(normalizeKenyanPhone('12345'), null);
  assert.equal(normalizeKenyanPhone('+14155552671'), null);
  assert.equal(kesForUsdCents(1000, 130), 1300);
  assert.equal(kesForUsdCents(199, 130), 259, 'rounded up to whole KES');
  assert.equal(kesForUsdCents(1000, 0), null);
  assert.equal(
    darajaPassword('174379', 'pk', '20261224120000'),
    Buffer.from('174379pk20261224120000').toString('base64'));

  const callback = parseMpesaCallback({
    Body: {
      stkCallback: {
        MerchantRequestID: 'm1', CheckoutRequestID: 'ws_CO_1', ResultCode: 0,
        ResultDesc: 'ok',
        CallbackMetadata: {
          Item: [
            { Name: 'Amount', Value: 1300 },
            { Name: 'MpesaReceiptNumber', Value: 'QHX123' },
            { Name: 'PhoneNumber', Value: 254712345678 },
          ],
        },
      },
    },
  });
  assert.equal(callback.receipt, 'QHX123');
  assert.equal(callback.phoneMasked, '254712***678');
  const payment = { providerOrderId: 'ws_CO_1', chargedAmount: 1300 };
  assert.equal(mpesaCallbackMatchesPayment(callback, payment), true);
  assert.equal(mpesaCallbackMatchesPayment(
    { ...callback, amountKes: 1299 }, payment), false, 'amount must match');
  assert.equal(mpesaCallbackMatchesPayment(
    { ...callback, receipt: null }, payment), false, 'receipt required');
  assert.equal(parseMpesaCallback({}), null);
});

test('mpesa client: OAuth, STK push and query request shapes', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('/oauth/')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', expires_in: 3599 }) };
    }
    if (url.includes('stkpushquery')) {
      return {
        ok: false, status: 500,
        text: async () => JSON.stringify({ errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' }),
      };
    }
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({
        MerchantRequestID: 'm1', CheckoutRequestID: 'ws_CO_1', ResponseCode: '0',
      }),
    };
  };
  const client = createMpesaClient(mpesaConfigFromEnv(MPESA_ENV), fetchImpl);
  const push = await client.stkPush({
    amountKes: 1300, phoneNumber: '254712345678',
    accountReference: 'KMABC123', description: 'KindMeet deposit',
  });
  assert.equal(push.checkoutRequestId, 'ws_CO_1');
  assert.match(calls[0].url, /sandbox\.safaricom\.co\.ke\/oauth\/v1\/generate/);
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.BusinessShortCode, '174379');
  assert.equal(body.Amount, 1300);
  assert.equal(body.PartyA, '254712345678');
  assert.equal(body.CallBackURL, MPESA_ENV.MPESA_CALLBACK_URL);
  assert.equal(body.Password,
    Buffer.from(`174379pk${body.Timestamp}`).toString('base64'));
  const query = await client.stkQuery('ws_CO_1');
  assert.equal(query.processing, true, 'still-processing is not success or failure');
});

test('mpesa deposit: pending, callback+query verification, idempotent credit', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'u1@example.com' });
  const config = mpesaConfigFromEnv(MPESA_ENV);
  let pushes = 0;
  let queryResult = { processing: true, resultCode: null };
  const client = {
    stkPush: async () => { pushes += 1; return { merchantRequestId: 'm1', checkoutRequestId: 'ws_CO_1' }; },
    stkQuery: async () => queryResult,
  };
  // Unconfigured: honest 503 code, nothing created.
  await assert.rejects(
    initiateMpesaDeposit(db, {
      userId: 'u1', amountUsdCents: 1000, phoneNumber: '0712345678',
      limits: LIMITS, config: mpesaConfigFromEnv({}), client,
    }),
    (e) => e.code === 'MPESA_NOT_CONFIGURED');
  assert.equal(state.payments.length, 0);
  await assert.rejects(
    initiateMpesaDeposit(db, {
      userId: 'u1', amountUsdCents: 1000, phoneNumber: '123',
      limits: LIMITS, config, client,
    }),
    (e) => e.code === 'INVALID_PHONE_NUMBER');
  await assert.rejects(
    initiateMpesaDeposit(db, {
      userId: 'u1', amountUsdCents: 50, phoneNumber: '0712345678',
      limits: LIMITS, config, client,
    }),
    (e) => e.code === 'DEPOSIT_AMOUNT_OUT_OF_RANGE');

  const initiated = await initiateMpesaDeposit(db, {
    userId: 'u1', amountUsdCents: 1000, phoneNumber: '0712 345 678',
    idempotencyKey: 'mpesa-attempt-1', limits: LIMITS, config, client,
  });
  assert.equal(initiated.status, 'CREATED', 'pending until verified');
  assert.equal(initiated.amountKes, 1300);
  assert.equal(db.walletFor('u1').pendingUsdCents, 1000);
  assert.equal(db.walletFor('u1').balanceUsdCents, 0, 'pending is not spendable');

  const duplicate = await initiateMpesaDeposit(db, {
    userId: 'u1', amountUsdCents: 1000, phoneNumber: '0712345678',
    idempotencyKey: 'mpesa-attempt-1', limits: LIMITS, config, client,
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(pushes, 1, 'retry never sends a second STK prompt');
  assert.equal(state.payments.length, 1);

  const callback = {
    merchantRequestId: 'm1', checkoutRequestId: 'ws_CO_1', resultCode: 0,
    amountKes: 1300, receipt: 'QHX123', phoneMasked: '254712***678',
  };
  // Callback success but Daraja query still processing: no credit yet.
  const pending = await handleMpesaCallback(db, { callback, config, client });
  assert.equal(pending.status, 'PENDING');
  assert.equal(db.walletFor('u1').balanceUsdCents, 0);
  // Query now confirms: credit exactly once.
  queryResult = { processing: false, resultCode: '0' };
  const payment = state.payments[0];
  const verified = await verifyMpesaPayment(db, { payment, config, client });
  assert.equal(verified.status, 'COMPLETED');
  assert.equal(db.walletFor('u1').balanceUsdCents, 1000);
  assert.equal(db.walletFor('u1').pendingUsdCents, 0);
  assert.equal(state.transactions.length, 1);
  assert.equal(state.transactions[0].idempotencyKey, 'mpesa:capture:QHX123');
  assert.match(state.transactions[0].description, /M-Pesa/);
  const replay = await handleMpesaCallback(db, { callback, config, client });
  assert.equal(replay.duplicate, true);
  assert.equal(db.walletFor('u1').balanceUsdCents, 1000, 'duplicate callback never double-credits');
});

test('mpesa deposit: failure callback and mismatch never credit', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'u1@example.com' });
  const config = mpesaConfigFromEnv(MPESA_ENV);
  const client = {
    stkPush: async () => ({ merchantRequestId: 'm1', checkoutRequestId: 'ws_CO_2' }),
    stkQuery: async () => ({ processing: false, resultCode: '1032' }),
  };
  await initiateMpesaDeposit(db, {
    userId: 'u1', amountUsdCents: 500, phoneNumber: '0712345678',
    limits: LIMITS, config, client,
  });
  assert.equal(db.walletFor('u1').pendingUsdCents, 500);
  // Amount mismatch on a claimed success: ignored, still pending.
  const mismatch = await handleMpesaCallback(db, {
    callback: {
      checkoutRequestId: 'ws_CO_2', resultCode: 0, amountKes: 1, receipt: 'BAD1',
    },
    config, client,
  });
  assert.equal(mismatch.ignored, 'callback-mismatch');
  assert.equal(db.walletFor('u1').balanceUsdCents, 0);
  // User cancelled (1032): failed, pending released.
  const failed = await handleMpesaCallback(db, {
    callback: { checkoutRequestId: 'ws_CO_2', resultCode: 1032 },
    config, client,
  });
  assert.equal(failed.failed, true);
  assert.equal(state.payments[0].status, 'FAILED');
  assert.equal(db.walletFor('u1').pendingUsdCents, 0);
  assert.equal(state.transactions.length, 0);
});

test('pesapal client shapes and status matching', async () => {
  assert.equal(isPesapalConfigured(pesapalConfigFromEnv({})), false);
  assert.equal(isPesapalConfigured(pesapalConfigFromEnv(PESAPAL_ENV)), true);
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('RequestToken')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ token: 'tok', expiryDate: new Date(Date.now() + 300000).toISOString() }) };
    }
    if (url.includes('SubmitOrderRequest')) {
      return {
        ok: true, status: 200,
        text: async () => JSON.stringify({
          order_tracking_id: 'track-1', merchant_reference: 'KM-REF',
          redirect_url: 'https://cybqa.pesapal.com/pesapalv3/checkout',
        }),
      };
    }
    return {
      ok: true, status: 200,
      text: async () => JSON.stringify({
        payment_status_description: 'Completed', amount: 10, currency: 'USD',
        merchant_reference: 'KM-REF', confirmation_code: 'CONF1',
      }),
    };
  };
  const client = createPesapalClient(pesapalConfigFromEnv(PESAPAL_ENV), fetchImpl);
  const order = await client.submitOrder({
    merchantReference: 'KM-REF', amountUsd: 10,
    description: 'KindMeet wallet deposit',
    callbackUrl: 'https://kindmeet.love/wallet.html', email: 'u1@example.com',
  });
  assert.equal(order.orderTrackingId, 'track-1');
  const submitBody = JSON.parse(calls[1].options.body);
  assert.equal(submitBody.notification_id, 'ipn-1');
  assert.equal(submitBody.currency, 'USD');
  assert.equal(submitBody.amount, 10);
  const status = await client.getTransactionStatus('track-1');
  assert.equal(status.confirmationCode, 'CONF1');
  const payment = { amountUsd: 10, currency: 'USD', providerReference: 'KM-REF' };
  assert.equal(pesapalStatusMatchesPayment(status, payment), true);
  assert.equal(pesapalStatusMatchesPayment(
    { ...status, amount: 9 }, payment), false, 'amount must match');
  assert.equal(pesapalStatusMatchesPayment(
    { ...status, statusDescription: 'Pending' }, payment), false);
});

test('pesapal deposit: pending, verified credit once, failure releases', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'u1@example.com' });
  const config = pesapalConfigFromEnv(PESAPAL_ENV);
  let status = {
    statusDescription: 'Pending', amount: 10, currency: 'USD',
    merchantReference: null, confirmationCode: null,
  };
  const client = {
    submitOrder: async ({ merchantReference }) => {
      status.merchantReference = merchantReference;
      return {
        orderTrackingId: 'track-1', merchantReference,
        redirectUrl: 'https://cybqa.pesapal.com/pesapalv3/checkout',
      };
    },
    getTransactionStatus: async () => status,
  };
  await assert.rejects(
    initiatePesapalDeposit(db, {
      userId: 'u1', email: 'u1@example.com', amountUsdCents: 1000,
      limits: LIMITS, config: pesapalConfigFromEnv({}), client,
      callbackUrl: 'https://kindmeet.love/wallet.html',
    }),
    (e) => e.code === 'PESAPAL_NOT_CONFIGURED');
  assert.equal(state.payments.length, 0);

  const initiated = await initiatePesapalDeposit(db, {
    userId: 'u1', email: 'u1@example.com', amountUsdCents: 1000,
    idempotencyKey: 'pesapal-attempt-1', limits: LIMITS, config, client,
    callbackUrl: 'https://kindmeet.love/wallet.html',
  });
  assert.equal(initiated.status, 'CREATED');
  assert.match(initiated.redirectUrl, /pesapal\.com/);
  assert.equal(db.walletFor('u1').pendingUsdCents, 1000);
  const duplicate = await initiatePesapalDeposit(db, {
    userId: 'u1', email: 'u1@example.com', amountUsdCents: 1000,
    idempotencyKey: 'pesapal-attempt-1', limits: LIMITS, config, client,
    callbackUrl: 'https://kindmeet.love/wallet.html',
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(state.payments.length, 1);

  const payment = state.payments[0];
  const pending = await verifyPesapalPayment(db, { payment, config, client });
  assert.equal(pending.status, 'PENDING');
  assert.equal(db.walletFor('u1').balanceUsdCents, 0, 'pending never credits');

  status = { ...status, statusDescription: 'Completed', amount: 9, confirmationCode: 'CONF1' };
  const mismatch = await verifyPesapalPayment(db, { payment, config, client });
  assert.equal(mismatch.status, 'PENDING', 'amount mismatch never credits');
  assert.equal(db.walletFor('u1').balanceUsdCents, 0);

  status = { ...status, amount: 10 };
  const verified = await verifyPesapalPayment(db, { payment, config, client });
  assert.equal(verified.status, 'COMPLETED');
  assert.equal(db.walletFor('u1').balanceUsdCents, 1000);
  assert.equal(db.walletFor('u1').pendingUsdCents, 0);
  assert.equal(state.transactions[0].idempotencyKey, 'pesapal:capture:CONF1');
  const replay = await verifyPesapalPayment(db, { payment, config, client });
  assert.equal(replay.alreadyFulfilled, true);
  assert.equal(db.walletFor('u1').balanceUsdCents, 1000);

  // A second deposit that fails at PesaPal releases its pending amount.
  const second = await initiatePesapalDeposit(db, {
    userId: 'u1', email: 'u1@example.com', amountUsdCents: 500,
    limits: LIMITS, config, client,
    callbackUrl: 'https://kindmeet.love/wallet.html',
  });
  assert.equal(db.walletFor('u1').pendingUsdCents, 500);
  status = {
    statusDescription: 'Failed', amount: 5, currency: 'USD',
    merchantReference: second.reference, confirmationCode: null,
  };
  const failedPayment = state.payments.find((p) => p.id === second.paymentId);
  const failed = await verifyPesapalPayment(
    db, { payment: failedPayment, config, client });
  assert.equal(failed.status, 'FAILED');
  assert.equal(db.walletFor('u1').pendingUsdCents, 0);
  assert.equal(db.walletFor('u1').balanceUsdCents, 1000);
});

test('referral game bonus: 100 once, anti-self/duplicate, daily cap, separate', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'referrer', email: 'r@example.com' });
  addUser({ id: 'new1', email: 'n1@example.com' });
  const first = await creditReferralGameBonus(db, {
    referrerId: 'referrer', referredUserId: 'new1', now: NOW,
  });
  assert.equal(first.credited, 100);
  assert.equal(state.gameProfiles.get('referrer').balance, 100);
  assert.equal(state.gameLedger[0].ref, 'referral-game:new1');
  assert.equal(state.transactions.length, 0, 'game coins never touch the wallet');
  assert.equal(db.walletFor('referrer').balanceUsdCents, 0);

  const duplicate = await creditReferralGameBonus(db, {
    referrerId: 'referrer', referredUserId: 'new1', now: NOW,
  });
  assert.equal(duplicate.credited, 0);
  assert.equal(duplicate.duplicate, true);
  assert.equal(state.gameProfiles.get('referrer').balance, 100);

  const self = await creditReferralGameBonus(db, {
    referrerId: 'referrer', referredUserId: 'referrer', now: NOW,
  });
  assert.equal(self.credited, 0);

  // Daily cap: seed 10 referral credits today, the next pays nothing.
  for (let i = 0; i < 9; i += 1) {
    state.gameLedger.push({
      id: `seed${i}`, userId: 'referrer', type: 'REFERRAL', amount: 100,
      ref: `referral-game:seed${i}`, createdAt: NOW,
    });
  }
  const capped = await creditReferralGameBonus(db, {
    referrerId: 'referrer', referredUserId: 'new2', dailyCap: 10, now: NOW,
  });
  assert.equal(capped.credited, 0);
  assert.equal(capped.reason, 'daily-cap');
});

test('deposit references are unique and Daraja-sized', () => {
  const a = depositReference('mpesa', 'u1', 'attempt-123456');
  const b = depositReference('mpesa', 'u1', 'attempt-123456');
  const c = depositReference('mpesa', 'u2', 'attempt-123456');
  assert.equal(a, b, 'same attempt, same reference');
  assert.notEqual(a, c);
  assert.ok(a.length <= 12, 'AccountReference cap');
  assert.notEqual(
    depositReference('pesapal', 'u1'), depositReference('pesapal', 'u1'));
});

test('schema, migration, routes and env agree; migration is additive', async () => {
  const [schema, migration, payments, admin, discovery, auth, envExample] =
    await Promise.all([
      backendFile('prisma/schema.prisma'),
      backendFile('prisma/migrations/20261224050000_phase_b_money_premium_referral/migration.sql'),
      backendFile('src/routes/payments.js'),
      backendFile('src/routes/admin.js'),
      backendFile('src/routes/discovery.js'),
      backendFile('src/routes/auth.js'),
      backendFile('.env.example'),
    ]);
  assert.match(schema, /model PremiumConfig/);
  assert.match(schema, /providerReference String\?\s+@unique/);
  assert.match(migration, /CREATE TABLE "PremiumConfig"/);
  assert.match(migration, /ADD COLUMN "providerReference"/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|ALTER TABLE .* DROP/);
  for (const route of [
    "'/mpesa/deposits'", "'/mpesa/callback'", "'/mpesa/deposits/:paymentId/verify'",
    "'/pesapal/deposits'", "'/pesapal/ipn'", "'/pesapal/verify'",
  ]) assert.ok(payments.includes(route), `payments route ${route}`);
  assert.match(payments, /MPESA_NOT_CONFIGURED/);
  assert.match(payments, /PESAPAL_NOT_CONFIGURED/);
  assert.match(admin, /'\/premium\/config'/);
  assert.match(discovery, /likesReceivedGate/);
  assert.match(discovery, /swipeGate/);
  assert.match(auth, /creditReferralGameBonus/);
  for (const name of [
    'MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_SHORTCODE',
    'MPESA_PASSKEY', 'MPESA_CALLBACK_URL', 'PESAPAL_CONSUMER_KEY',
    'PESAPAL_CONSUMER_SECRET', 'PESAPAL_IPN_ID',
  ]) assert.ok(envExample.includes(name), `.env.example documents ${name}`);
});
