import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { COIN_PACKAGES, PLANS, resolvePurchase, publicConfig } from '../src/config/catalog.js';
import {
  createPayPalClient, isPayPalConfigured, paypalBaseUrl,
  extractCapture, captureMatchesPayment,
} from '../src/services/paypal.js';
import { validatePhotoInput, signCloudinaryParams, isCloudinaryConfigured } from '../src/services/cloudinary.js';
import { fulfillCapturedPayment, applyRefund, computePremiumUntil } from '../src/services/fulfillment.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

test('public config matches the frontend contract shape', () => {
  const off = publicConfig({ paypalConfigured: false, paypalClientId: 'x', paypalMode: 'sandbox', photosConfigured: false });
  assert.equal(off.apiVersion, 'v1');
  // Phase C: no public 'admin' flag (private panel), calls/verification
  // are real features, push is env-gated.
  assert.deepEqual(Object.keys(off.features).sort(),
    ['auth', 'calls', 'discovery', 'email', 'messaging', 'mpesa', 'payments', 'pesapal', 'photos', 'profiles', 'push', 'verification']);
  assert.equal(off.features.calls, true);
  assert.equal(off.features.verification, true);
  assert.equal(off.features.push, false);
  assert.equal(off.features.payments, false);
  assert.equal(off.features.photos, false);
  assert.equal(off.paypal.clientId, null);
  assert.ok(off.coinPackages.every((p) => p.id && p.coins > 0 && p.priceUsd > 0));
  assert.ok(off.plans.every((p) => p.id && p.name && p.priceUsd > 0 && p.durationDays > 0));
  const on = publicConfig({ paypalConfigured: true, paypalClientId: 'cid', paypalMode: 'live', photosConfigured: true });
  assert.equal(on.paypal.clientId, 'cid');
  assert.equal(on.features.payments, true);
});

test('purchase resolution uses catalogue prices only', () => {
  const coins = resolvePurchase({ kind: 'coins', packageId: COIN_PACKAGES[0].id });
  assert.equal(coins.amountUsd, COIN_PACKAGES[0].priceUsd);
  assert.equal(coins.coins, COIN_PACKAGES[0].coins);
  const premium = resolvePurchase({ kind: 'premium', planId: PLANS[0].id });
  assert.equal(premium.durationDays, PLANS[0].durationDays);
  assert.equal(resolvePurchase({ kind: 'coins', packageId: 'nope' }), null);
  assert.equal(resolvePurchase({ kind: 'premium', planId: COIN_PACKAGES[0].id }), null);
});

function mockFetch(responses, calls) {
  return async (url, options) => {
    calls.push({ url, options });
    const next = responses.shift();
    return { ok: next.status < 400, status: next.status, text: async () => JSON.stringify(next.body) };
  };
}

test('PayPal client: sandbox base, token, order payload carries payment id + catalogue amount', async () => {
  assert.equal(paypalBaseUrl('sandbox'), 'https://api-m.sandbox.paypal.com');
  assert.equal(paypalBaseUrl('live'), 'https://api-m.paypal.com');
  assert.equal(isPayPalConfigured({ clientId: 'a' }), false);
  assert.equal(isPayPalConfigured({ clientId: 'a', clientSecret: 'b' }), true);
  const calls = [];
  const client = createPayPalClient(
    { clientId: 'cid', clientSecret: 'secret', mode: 'sandbox', webhookId: 'wh1' },
    mockFetch([
      { status: 200, body: { access_token: 'tok', expires_in: 3600 } },
      { status: 201, body: { id: 'ORDER1', status: 'CREATED' } },
    ], calls),
  );
  const order = await client.createOrder({ paymentId: 'pay1', amountUsd: 9.99, description: 'coins' });
  assert.equal(order.id, 'ORDER1');
  assert.match(calls[0].url, /api-m\.sandbox\.paypal\.com\/v1\/oauth2\/token$/);
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.intent, 'CAPTURE');
  assert.equal(body.purchase_units[0].custom_id, 'pay1');
  assert.deepEqual(body.purchase_units[0].amount, { currency_code: 'USD', value: '9.99' });
  assert.equal(calls[1].options.headers.Authorization, 'Bearer tok');
});

test('PayPal webhook verification delegates to PayPal API with webhook id', async () => {
  const calls = [];
  const client = createPayPalClient(
    { clientId: 'cid', clientSecret: 'secret', mode: 'live', webhookId: 'wh1' },
    mockFetch([
      { status: 200, body: { access_token: 'tok', expires_in: 3600 } },
      { status: 200, body: { verification_status: 'SUCCESS' } },
    ], calls),
  );
  const ok = await client.verifyWebhook({
    'paypal-auth-algo': 'SHA256withRSA', 'paypal-cert-url': 'https://api.paypal.com/cert',
    'paypal-transmission-id': 't1', 'paypal-transmission-sig': 'sig', 'paypal-transmission-time': 'now',
  }, { event_type: 'PAYMENT.CAPTURE.COMPLETED' });
  assert.equal(ok, true);
  const body = JSON.parse(calls[1].options.body);
  assert.equal(body.webhook_id, 'wh1');
  assert.equal(body.transmission_id, 't1');
  // No webhook id configured -> never verifies.
  const noHook = createPayPalClient({ clientId: 'a', clientSecret: 'b', mode: 'sandbox' }, mockFetch([], []));
  assert.equal(await noHook.verifyWebhook({}, {}), false);
});

test('capture extraction and payment matching reject tampered amounts', () => {
  const order = {
    id: 'ORDER1',
    purchase_units: [{
      custom_id: 'pay1',
      payments: { captures: [{ id: 'CAP1', status: 'COMPLETED', amount: { value: '9.99', currency_code: 'USD' } }] },
    }],
  };
  const capture = extractCapture(order);
  const payment = { id: 'pay1', amountUsd: '9.99', currency: 'USD' };
  assert.equal(captureMatchesPayment(capture, payment), true);
  assert.equal(captureMatchesPayment({ ...capture, amountUsd: '0.01' }, payment), false);
  assert.equal(captureMatchesPayment({ ...capture, status: 'PENDING' }, payment), false);
  assert.equal(captureMatchesPayment({ ...capture, customId: 'other' }, payment), false);
  assert.equal(extractCapture({ purchase_units: [] }), null);
});

test('photo input validation', () => {
  assert.equal(isCloudinaryConfigured({ cloudName: 'c', apiKey: 'k' }), false);
  assert.equal(validatePhotoInput({}).ok, false);
  assert.equal(validatePhotoInput({ imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=', url: 'https://x.example/a.png' }).ok, false);
  assert.equal(validatePhotoInput({ imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=' }).ok, true);
  assert.equal(validatePhotoInput({ imageDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' }).ok, false);
  assert.equal(validatePhotoInput({ url: 'http://example.com/a.png' }).ok, false);
  assert.equal(validatePhotoInput({ url: 'https://127.0.0.1/a.png' }).ok, false);
  assert.equal(validatePhotoInput({ url: 'https://images.example.com/a.png' }).ok, true);
  assert.match(signCloudinaryParams({ timestamp: 1, folder: 'f' }, 's'), /^[a-f0-9]{40}$/);
});

// Minimal in-memory stand-in for the Prisma surface fulfilment uses.
function fakeDb({ payment, user }) {
  let seq = 0;
  const state = {
    payment: { refundedAmountUsd: 0, metadata: null, ...payment },
    user: { premiumUntil: null, ...user },
    wallet: null, transactions: [], subscriptions: [], notifications: [],
  };
  const db = {
    state,
    $transaction: async (fn) => fn(db),
    payment: {
      findUnique: async () => state.payment,
      update: async ({ data }) => Object.assign(state.payment, data),
    },
    wallet: {
      upsert: async ({ create }) => (state.wallet ??= { id: 'w1', ...create }),
      update: async ({ data }) => {
        state.wallet.balanceCoins += data.balanceCoins.increment;
        return state.wallet;
      },
    },
    walletTransaction: {
      findUnique: async ({ where }) =>
        state.transactions.find((t) => t.idempotencyKey === where.idempotencyKey) || null,
      create: async ({ data }) => {
        const tx = { id: `tx${++seq}`, ...data };
        state.transactions.push(tx);
        return tx;
      },
    },
    user: {
      findUnique: async () => state.user,
      update: async ({ data }) => Object.assign(state.user, data),
    },
    subscription: {
      findUnique: async ({ where }) =>
        state.subscriptions.find((s) => s.paymentId === where.paymentId) || null,
      create: async ({ data }) => {
        const sub = { id: `sub${++seq}`, ...data };
        state.subscriptions.push(sub);
        return sub;
      },
      update: async ({ where, data }) =>
        Object.assign(state.subscriptions.find((s) => s.id === where.id), data),
    },
    notification: { create: async ({ data }) => state.notifications.push(data) },
  };
  return db;
}

test('coin fulfilment is idempotent across capture retry + webhook', async () => {
  const db = fakeDb({
    payment: { id: 'pay1', userId: 'u1', kind: 'COINS', status: 'CREATED', coins: 550, amountUsd: 9.99 },
    user: { id: 'u1' },
  });
  const first = await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  assert.equal(first.balanceCoins, 550);
  const second = await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  assert.equal(second.alreadyFulfilled, true);
  assert.equal(second.balanceCoins, 550);
  assert.equal(db.state.transactions.length, 1);
  assert.equal(db.state.transactions[0].idempotencyKey, 'paypal:capture:CAP1');
});

test('premium fulfilment extends from current premiumUntil and is idempotent', async () => {
  const future = new Date(Date.now() + 10 * 24 * 3600 * 1000);
  assert.ok(computePremiumUntil(future, 30) > new Date(future.getTime() + 29 * 24 * 3600 * 1000));
  const db = fakeDb({
    payment: { id: 'pay2', userId: 'u1', kind: 'PREMIUM', status: 'CREATED', planId: 'premium-monthly', amountUsd: PLANS.find((p) => p.id === 'premium-monthly').priceUsd },
    user: { id: 'u1', premiumUntil: future },
  });
  const first = await fulfillCapturedPayment(db, 'pay2', { captureId: 'CAP2' });
  assert.ok(new Date(first.premiumUntil) > new Date(future.getTime() + 29 * 24 * 3600 * 1000));
  const second = await fulfillCapturedPayment(db, 'pay2', { captureId: 'CAP2' });
  assert.equal(second.alreadyFulfilled, true);
  assert.equal(db.state.subscriptions.length, 1);
});

test('refund debits coins once, even if the webhook repeats', async () => {
  const db = fakeDb({
    payment: { id: 'pay1', userId: 'u1', kind: 'COINS', status: 'CREATED', coins: 550, amountUsd: 9.99 },
    user: { id: 'u1' },
  });
  await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  const refund = await applyRefund(db, 'pay1', { refundId: 'REF1', amountUsd: 9.99 });
  assert.equal(refund.status, 'REFUNDED');
  assert.equal(refund.balanceCoins, 0);
  const again = await applyRefund(db, 'pay1', { refundId: 'REF1', amountUsd: 9.99 });
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.state.wallet.balanceCoins, 0);
});

test('schema and hand-written migration agree, migration is additive', async () => {
  const [schema, migration] = await Promise.all([
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261223170000_stage_a_wallet_payments/migration.sql'),
  ]);
  for (const model of ['Wallet', 'WalletTransaction', 'Payment', 'Subscription', 'WithdrawalRequest', 'Notification']) {
    assert.match(schema, new RegExp(`model ${model} \\{`));
    assert.match(migration, new RegExp(`CREATE TABLE "${model}"`));
  }
  for (const field of ['referralCode', 'referredById', 'premiumUntil']) {
    assert.match(schema, new RegExp(field));
    assert.match(migration, new RegExp(`ADD COLUMN "${field}"`));
  }
  assert.match(schema, /idempotencyKey String\?\s+@unique/);
  assert.match(migration, /CREATE UNIQUE INDEX "WalletTransaction_idempotencyKey_key"/);
  assert.doesNotMatch(migration, /DROP (TABLE|COLUMN|TYPE)/);
});

test('all contract routes are registered in the backend source', async () => {
  const files = await Promise.all([
    'src/app.js', 'src/routes/wallet.js', 'src/routes/payments.js', 'src/routes/subscriptions.js',
    'src/routes/referrals.js', 'src/routes/notifications.js', 'src/routes/account.js',
    'src/routes/admin.js', 'src/routes/profile.js', 'src/routes/discovery.js', 'src/routes/auth.js',
  ].map(backendFile));
  const source = files.join('\n');
  const expected = [
    "'/api/config/public'", "'/api/wallet'", "'/api/payments'", "'/api/subscriptions'",
    "'/api/referrals'", "'/api/notifications'", "'/api/account'", "'/api/admin'",
    "get('/transactions'", "post('/paypal/orders'", "post('/paypal/orders/:id/capture'",
    "post('/paypal/webhook'", "get('/history'", "get('/me'", "post('/cancel'",
    "post('/:id/read'", "post('/read-all'", "post('/photos'", "get('/likes'",
    "post('/change-password'", "delete('/'", "post('/withdrawals'", "get('/withdrawals'",
    "get('/stats'", "get('/users'", "patch(\n  '/users/:id/status'", "get('/reports'",
    "patch(\n  '/reports/:id'", "get('/transactions'", "get('/subscriptions'",
    "get('/withdrawals/:id'", "patch(\n  '/withdrawals/:id'", "post(\n  '/payments/:id/refund'",
    'PAYMENTS_NOT_CONFIGURED', 'PHOTOS_NOT_CONFIGURED', 'referralCode',
  ];
  for (const needle of expected) assert.ok(source.includes(needle), `missing ${needle}`);
});
