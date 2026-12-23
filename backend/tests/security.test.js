import test from 'node:test';
import assert from 'node:assert/strict';

// Dummy env so env-validating modules can be imported; no real secrets,
// no database connection is made by these unit tests.
process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/kindmeet_test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-characters-long';
process.env.FRONTEND_ORIGIN = 'https://isaacnyongesa459-jpg.github.io';

const jwt = (await import('jsonwebtoken')).default;
const { signAccessToken, authenticateAccessToken, JWT_ISSUER, JWT_AUDIENCE } =
  await import('../src/services/tokens.js');
const { originGuard } = await import('../src/middleware/http.js');
const { rotateRefreshToken } = await import('../src/services/sessions.js');
const { registerSchema, profileSchema, withdrawalSchema } = await import('../src/routes/schemas.js');
const {
  applyWalletTransaction, fulfillCapturedPayment, applyRefund,
} = await import('../src/services/fulfillment.js');
const { captureMatchesPayment } = await import('../src/services/paypal.js');
const {
  isPremium, canTransitionWithdrawal, serializePublicProfile,
} = await import('../src/routes/helpers.js');
const { PLANS } = await import('../src/config/catalog.js');

const SECRET = process.env.JWT_ACCESS_SECRET;

/* ---------- auth: password policy / mass assignment ---------- */

test('register requires 12+ char password and strips role/premium injection', () => {
  const base = {
    email: 'a@example.com', displayName: 'Test User', birthDate: '1990-01-01',
    country: 'Kenya', city: 'Nairobi', consentToTerms: true,
  };
  assert.equal(registerSchema.safeParse({ ...base, password: 'short-pass' }).success, false);
  const ok = registerSchema.safeParse({
    ...base, password: 'long-enough-password', role: 'ADMIN', premiumUntil: '2999-01-01',
  });
  assert.equal(ok.success, true);
  assert.equal('role' in ok.data, false);
  assert.equal('premiumUntil' in ok.data, false);
  // Under-18 rejected.
  const young = new Date(Date.now() - 17 * 365.25 * 24 * 3600 * 1000).toISOString();
  assert.equal(registerSchema.safeParse({ ...base, password: 'long-enough-password', birthDate: young }).success, false);
});

test('profile update cannot set role, premium or balance (strict schema)', () => {
  assert.equal(profileSchema.safeParse({ displayName: 'New Name' }).success, true);
  assert.equal(profileSchema.safeParse({ role: 'ADMIN' }).success, false);
  assert.equal(profileSchema.safeParse({ premiumUntil: '2999-01-01' }).success, false);
  assert.equal(profileSchema.safeParse({ balanceCoins: 999999 }).success, false);
});

test('withdrawal details reject credential-like fields', () => {
  assert.equal(withdrawalSchema.safeParse({
    coins: 100, method: 'paypal', details: { destination: 'a@example.com' },
  }).success, true);
  assert.equal(withdrawalSchema.safeParse({
    coins: 100, method: 'paypal', details: { pin: '1234' },
  }).success, false);
  assert.equal(withdrawalSchema.safeParse({ coins: 0, method: 'paypal', details: { destination: 'x' } }).success, false);
  assert.equal(withdrawalSchema.safeParse({ coins: 1.5, method: 'paypal', details: { destination: 'x' } }).success, false);
});

/* ---------- auth: access tokens ---------- */

function authDb({ user, revoked = [] }) {
  return {
    user: { findUnique: async () => user },
    revokedAccessToken: {
      findUnique: async ({ where }) => (revoked.includes(where.jti) ? { jti: where.jti } : null),
    },
  };
}

test('access token: valid, role re-read from DB, suspended/tv/revoked rejected', async () => {
  const token = signAccessToken({ id: 'u1', role: 'MEMBER', tokenVersion: 3 }, SECRET);
  const active = { id: 'u1', role: 'ADMIN', status: 'ACTIVE', tokenVersion: 3 };
  const ok = await authenticateAccessToken(authDb({ user: active }), token, SECRET);
  assert.equal(ok.auth.sub, 'u1');
  assert.equal(ok.auth.role, 'ADMIN'); // DB role wins over token claim

  const suspended = await authenticateAccessToken(
    authDb({ user: { ...active, status: 'SUSPENDED' } }), token, SECRET);
  assert.equal(suspended.error, 'ACCOUNT_UNAVAILABLE');

  const afterPasswordChange = await authenticateAccessToken(
    authDb({ user: { ...active, tokenVersion: 4 } }), token, SECRET);
  assert.equal(afterPasswordChange.error, 'INVALID_ACCESS_TOKEN');

  const afterLogout = await authenticateAccessToken(
    authDb({ user: active, revoked: [ok.auth.jti] }), token, SECRET);
  assert.equal(afterLogout.error, 'INVALID_ACCESS_TOKEN');
});

test('access token: expired, wrong audience and alg confusion rejected', async () => {
  const db = authDb({ user: { id: 'u1', role: 'MEMBER', status: 'ACTIVE', tokenVersion: 0 } });
  const expired = jwt.sign({ sub: 'u1', tv: 0 }, SECRET, {
    algorithm: 'HS256', issuer: JWT_ISSUER, audience: JWT_AUDIENCE, expiresIn: '-1s',
  });
  assert.equal((await authenticateAccessToken(db, expired, SECRET)).error, 'INVALID_ACCESS_TOKEN');
  const wrongAud = jwt.sign({ sub: 'u1', tv: 0 }, SECRET, {
    algorithm: 'HS256', issuer: JWT_ISSUER, audience: 'other-app', expiresIn: '5m',
  });
  assert.equal((await authenticateAccessToken(db, wrongAud, SECRET)).error, 'INVALID_ACCESS_TOKEN');
  const noneAlg = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.`
    + `${Buffer.from(JSON.stringify({ sub: 'u1', tv: 0, iss: JWT_ISSUER, aud: JWT_AUDIENCE, exp: 9999999999 })).toString('base64url')}.`;
  assert.equal((await authenticateAccessToken(db, noneAlg, SECRET)).error, 'INVALID_ACCESS_TOKEN');
});

/* ---------- auth: CSRF origin guard for cookie endpoints ---------- */

test('origin guard blocks foreign Origin, allows listed/absent', () => {
  const guard = originGuard(['https://isaacnyongesa459-jpg.github.io']);
  const run = (origin) => {
    let status = null; let nexted = false;
    guard(
      { get: () => origin },
      { status: (s) => ({ json: () => { status = s; } }) },
      () => { nexted = true; },
    );
    return { status, nexted };
  };
  assert.deepEqual(run('https://evil.example'), { status: 403, nexted: false });
  assert.deepEqual(run('https://isaacnyongesa459-jpg.github.io'), { status: null, nexted: true });
  assert.deepEqual(run(undefined), { status: null, nexted: true });
});

/* ---------- auth: refresh rotation / reuse ---------- */

function refreshDb(rows) {
  return {
    rows,
    refreshToken: {
      findUnique: async ({ where }) => rows.find((r) => r.tokenHash === where.tokenHash) || null,
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const row of rows) {
          const match = (where.id ? row.id === where.id : row.userId === where.userId)
            && row.revokedAt === null
            && (!where.expiresAt || row.expiresAt > where.expiresAt.gt);
          if (match) { row.revokedAt = data.revokedAt; count += 1; }
        }
        return { count };
      },
    },
  };
}
const refreshRow = (over = {}) => ({
  id: 'rt1', userId: 'u1', tokenHash: 'h1', revokedAt: null,
  expiresAt: new Date(Date.now() + 86400000),
  user: { id: 'u1', status: 'ACTIVE', profile: null }, ...over,
});

test('refresh rotation claims atomically; second use of same token fails', async () => {
  const db = refreshDb([refreshRow()]);
  const first = await rotateRefreshToken(db, 'h1');
  assert.equal(first.user.id, 'u1');
  const second = await rotateRefreshToken(db, 'h1');
  assert.equal(second.error, 'INVALID_REFRESH_TOKEN');
});

test('refresh reuse after grace revokes the whole token family', async () => {
  const old = refreshRow({ revokedAt: new Date(Date.now() - 60_000) });
  const current = refreshRow({ id: 'rt2', tokenHash: 'h2' });
  const db = refreshDb([old, current]);
  const result = await rotateRefreshToken(db, 'h1');
  assert.equal(result.reuseDetected, true);
  assert.ok(current.revokedAt, 'current session token must be revoked on reuse');
});

test('refresh: expired and suspended-user tokens rejected without claim', async () => {
  const expired = refreshDb([refreshRow({ expiresAt: new Date(Date.now() - 1000) })]);
  assert.equal((await rotateRefreshToken(expired, 'h1')).error, 'INVALID_REFRESH_TOKEN');
  const suspended = refreshDb([refreshRow({ user: { id: 'u1', status: 'BANNED', profile: null } })]);
  assert.equal((await rotateRefreshToken(suspended, 'h1')).error, 'INVALID_REFRESH_TOKEN');
  assert.equal(suspended.rows[0].revokedAt, null);
});

/* ---------- wallet / payments fakes ---------- */

function fakeDb({ payment, user, balance = 0 }) {
  let seq = 0;
  const state = {
    payment: { refundedAmountUsd: 0, metadata: null, ...payment },
    user: { premiumUntil: null, ...user },
    wallet: { id: 'w1', userId: user.id, balanceCoins: balance },
    transactions: [], subscriptions: [], notifications: [],
  };
  const db = {
    state,
    $transaction: async (fn) => fn(db),
    payment: {
      findUnique: async () => state.payment,
      update: async ({ where, data }) => {
        if (where.status && state.payment.status !== where.status) {
          const e = new Error('not found'); e.code = 'P2025'; throw e;
        }
        if ('refundedAmountUsd' in where
          && Number(state.payment.refundedAmountUsd) !== Number(where.refundedAmountUsd)) {
          const e = new Error('not found'); e.code = 'P2025'; throw e;
        }
        return Object.assign(state.payment, data);
      },
    },
    wallet: {
      upsert: async () => state.wallet,
      update: async ({ where, data }) => {
        if (where.balanceCoins?.gte !== undefined
          && state.wallet.balanceCoins < where.balanceCoins.gte) {
          const e = new Error('not found'); e.code = 'P2025'; throw e;
        }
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

test('wallet debit cannot overdraw; concurrent-style second hold fails', async () => {
  const db = fakeDb({ payment: { id: 'p', userId: 'u1' }, user: { id: 'u1' }, balance: 100 });
  const hold = (key) => applyWalletTransaction(db, {
    userId: 'u1', type: 'WITHDRAWAL_HOLD', amountCoins: -80,
    idempotencyKey: key,
  });
  assert.equal((await hold('hold:1')).balanceCoins, 20);
  await assert.rejects(hold('hold:2'), (e) => e.code === 'INSUFFICIENT_COINS');
  assert.equal(db.state.wallet.balanceCoins, 20);
  await assert.rejects(
    applyWalletTransaction(db, { userId: 'u1', type: 'SPEND', amountCoins: 0 }),
    (e) => e.code === 'INVALID_COIN_AMOUNT');
  await assert.rejects(
    applyWalletTransaction(db, { userId: 'u1', type: 'SPEND', amountCoins: -1.5 }),
    (e) => e.code === 'INVALID_COIN_AMOUNT');
});

test('wallet idempotency key reuse with different amount/user conflicts', async () => {
  const db = fakeDb({ payment: { id: 'p', userId: 'u1' }, user: { id: 'u1' }, balance: 0 });
  await applyWalletTransaction(db, {
    userId: 'u1', type: 'PURCHASE', amountCoins: 100, idempotencyKey: 'k1',
  });
  const dup = await applyWalletTransaction(db, {
    userId: 'u1', type: 'PURCHASE', amountCoins: 100, idempotencyKey: 'k1',
  });
  assert.equal(dup.created, false);
  assert.equal(db.state.wallet.balanceCoins, 100);
  await assert.rejects(
    applyWalletTransaction(db, {
      userId: 'u1', type: 'PURCHASE', amountCoins: 999, idempotencyKey: 'k1',
    }),
    (e) => e.code === 'IDEMPOTENCY_KEY_CONFLICT');
});

/* ---------- PayPal capture binding / webhook idempotency ---------- */

test('capture must bind to payment by custom_id or exact order', () => {
  const payment = { id: 'pay1', amountUsd: '9.99', currency: 'USD', providerOrderId: 'ORD1' };
  const base = { captureId: 'CAP1', status: 'COMPLETED', amountUsd: '9.99', currency: 'USD' };
  assert.equal(captureMatchesPayment({ ...base, customId: 'pay1' }, payment), true);
  assert.equal(captureMatchesPayment({ ...base, customId: null, orderId: 'ORD1' }, payment), true);
  assert.equal(captureMatchesPayment({ ...base, customId: null, orderId: 'ORD2' }, payment), false);
  assert.equal(captureMatchesPayment({ ...base, customId: null }, payment), false);
  assert.equal(captureMatchesPayment({ ...base, customId: 'pay1', orderId: 'ORD2' }, payment), false);
  assert.equal(captureMatchesPayment({ ...base, customId: 'pay1', captureId: null }, payment), false);
});

test('webhook/capture replay after refund cannot re-fulfil', async () => {
  const db = fakeDb({
    payment: { id: 'pay1', userId: 'u1', kind: 'COINS', status: 'CREATED', coins: 550, amountUsd: 9.99 },
    user: { id: 'u1' },
  });
  await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  await applyRefund(db, 'pay1', { refundId: 'REF1', amountUsd: 9.99 });
  assert.equal(db.state.wallet.balanceCoins, 0);
  await assert.rejects(
    fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' }),
    (e) => e.code === 'PAYMENT_NOT_FULFILLABLE');
  assert.equal(db.state.payment.status, 'REFUNDED');
  assert.equal(db.state.wallet.balanceCoins, 0);
  // Duplicate refund webhook remains a no-op.
  const again = await applyRefund(db, 'pay1', { refundId: 'REF1', amountUsd: 9.99 });
  assert.equal(again.alreadyApplied, true);
});

test('refund guards: uncaptured payment, bad amounts, missing refund id', async () => {
  const db = fakeDb({
    payment: { id: 'pay1', userId: 'u1', kind: 'COINS', status: 'CREATED', coins: 100, amountUsd: 1.99 },
    user: { id: 'u1' },
  });
  await assert.rejects(applyRefund(db, 'pay1', { refundId: 'R1', amountUsd: 1.99 }),
    (e) => e.code === 'PAYMENT_NOT_REFUNDABLE');
  await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  await assert.rejects(applyRefund(db, 'pay1', { amountUsd: 1.99 }),
    (e) => e.code === 'REFUND_ID_REQUIRED');
  await assert.rejects(applyRefund(db, 'pay1', { refundId: 'R2', amountUsd: -5 }),
    (e) => e.code === 'INVALID_REFUND_AMOUNT');
  await assert.rejects(applyRefund(db, 'pay1', { refundId: 'R3', amountUsd: 99 }),
    (e) => e.code === 'INVALID_REFUND_AMOUNT');
  assert.equal(db.state.wallet.balanceCoins, 100);
});

/* ---------- premium entitlement ---------- */

test('premium is server-derived from premiumUntil only', () => {
  assert.equal(isPremium(new Date(Date.now() + 86400000)), true);
  assert.equal(isPremium(new Date(Date.now() - 86400000)), false);
  assert.equal(isPremium(null), false);
});

test('premium refund after user cancellation still ends premium', async () => {
  const db = fakeDb({
    payment: {
      id: 'pay2', userId: 'u1', kind: 'PREMIUM', status: 'CREATED',
      planId: PLANS[0].id, amountUsd: PLANS[0].priceUsd,
    },
    user: { id: 'u1' },
  });
  await fulfillCapturedPayment(db, 'pay2', { captureId: 'CAP2' });
  assert.equal(isPremium(db.state.user.premiumUntil), true);
  // User cancels renewal (premium runs to period end), then gets refunded.
  db.state.subscriptions[0].status = 'CANCELLED';
  await applyRefund(db, 'pay2', { refundId: 'REF2', amountUsd: PLANS[0].priceUsd });
  assert.equal(isPremium(db.state.user.premiumUntil), false);
});

/* ---------- admin withdrawal transitions / public profile privacy ---------- */

test('withdrawal transitions: PAID only from APPROVED, settled is terminal', () => {
  assert.equal(canTransitionWithdrawal('PENDING', 'APPROVED'), true);
  assert.equal(canTransitionWithdrawal('PENDING', 'PAID'), false);
  assert.equal(canTransitionWithdrawal('APPROVED', 'PAID'), true);
  assert.equal(canTransitionWithdrawal('PAID', 'REJECTED'), false);
  assert.equal(canTransitionWithdrawal('REJECTED', 'PAID'), false);
});

test('public profile strips birthDate and coordinates, exposes age', () => {
  const out = serializePublicProfile({
    displayName: 'Member', birthDate: '1990-06-15', latitude: '-1.29', longitude: '36.82',
    city: 'Nairobi', country: 'Kenya',
  });
  assert.equal('birthDate' in out, false);
  assert.equal('latitude' in out, false);
  assert.equal('longitude' in out, false);
  assert.ok(out.age >= 35 && out.age <= 37);
  assert.equal(out.city, 'Nairobi');
});

import { readFileSync as readSrc } from 'node:fs';
test('refresh TTL constant is defined (regression: login 500)', () => { const src=readSrc(new URL('../src/middleware/auth.js',import.meta.url),'utf8'); assert.match(src,/export const REFRESH_TTL_MS =/); });
