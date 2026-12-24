import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  COIN_PACKAGES, PLANS, DEFAULT_WALLET_LIMITS, resolveDeposit, resolvePurchase, publicConfig, withdrawalMinCoins, walletLimitsFromEnv,
} from '../src/config/catalog.js';
import {
  fulfillCapturedPayment, applyRefund, markPaymentFailed, adjustPendingUsd,
} from '../src/services/fulfillment.js';
import {
  buyCoinsWithUsd, buyPremiumWithUsd, transferUsd, findRecipient,
} from '../src/services/walletUsd.js';
import { serializeTransaction, serializePayment } from '../src/routes/helpers.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

// In-memory stand-in for the Prisma surface the USD wallet uses, with the
// same conditional-debit (P2025) and unique-key (P2002) behaviour.
function fakeDb({ users = [], payments = [] } = {}) {
  let seq = 0;
  const state = {
    users: new Map(users.map((u) => [u.id, { status: 'ACTIVE', deletedAt: null, premiumUntil: null, ...u }])),
    payments: new Map(payments.map((p) => [p.id, { refundedAmountUsd: 0, metadata: null, ...p }])),
    wallets: new Map(), transactions: [], subscriptions: [], notifications: [],
  };
  const walletFor = (userId) => {
    if (!state.wallets.has(userId)) {
      state.wallets.set(userId, {
        id: `w-${userId}`, userId, balanceCoins: 0, balanceUsdCents: 0, pendingUsdCents: 0,
      });
    }
    return state.wallets.get(userId);
  };
  const db = {
    state, walletFor,
    $transaction: async (fn) => fn(db),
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
        for (const field of ['balanceCoins', 'balanceUsdCents', 'pendingUsdCents']) {
          wallet[field] += data[field]?.increment ?? 0;
        }
        return wallet;
      },
    },
    walletTransaction: {
      findUnique: async ({ where }) => state.transactions.find((t) =>
        (where.idempotencyKey && t.idempotencyKey === where.idempotencyKey)
        || (where.reference && t.reference === where.reference)) || null,
      create: async ({ data }) => {
        if (state.transactions.some((t) =>
          (data.idempotencyKey && t.idempotencyKey === data.idempotencyKey)
          || (data.reference && t.reference === data.reference))) {
          const e = new Error('unique'); e.code = 'P2002'; throw e;
        }
        const tx = { id: `tx${++seq}`, createdAt: new Date(), ...data };
        state.transactions.push(tx);
        return tx;
      },
      aggregate: async ({ where }) => ({
        _sum: {
          amountUsdCents: state.transactions
            .filter((t) => t.userId === where.userId && t.type === where.type
              && t.createdAt >= where.createdAt.gte)
            .reduce((sum, t) => sum + (t.amountUsdCents || 0), 0),
        },
      }),
    },
    user: {
      findUnique: async ({ where }) => [...state.users.values()].find((u) =>
        (where.id && u.id === where.id)
        || (where.email && u.email === where.email)
        || (where.referralCode && u.referralCode === where.referralCode)) || null,
      update: async ({ where, data }) => Object.assign(state.users.get(where.id), data),
    },
    payment: {
      findUnique: async ({ where }) => state.payments.get(where.id) || null,
      update: async ({ where, data }) => {
        const payment = state.payments.get(where.id);
        if (where.status && payment.status !== where.status) {
          const e = new Error('not found'); e.code = 'P2025'; throw e;
        }
        if ('refundedAmountUsd' in where
          && Number(payment.refundedAmountUsd) !== Number(where.refundedAmountUsd)) {
          const e = new Error('not found'); e.code = 'P2025'; throw e;
        }
        return Object.assign(payment, data);
      },
      updateMany: async ({ where, data }) => {
        const payment = state.payments.get(where.id);
        if (!payment || (where.status && payment.status !== where.status)) return { count: 0 };
        Object.assign(payment, data);
        return { count: 1 };
      },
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

const seedUsd = (db, userId, cents) => { db.walletFor(userId).balanceUsdCents = cents; };

test('public config exposes wallet limits; deposit resolution enforces them', () => {
  const config = publicConfig({ paypalConfigured: false, photosConfigured: false });
  assert.deepEqual(config.wallet, { ...DEFAULT_WALLET_LIMITS, withdrawalMinCoins: 250, currency: 'USD' });
  assert.equal(resolveDeposit(99), null);
  assert.equal(resolveDeposit(50001), null);
  assert.equal(resolveDeposit(10.5), null);
  assert.equal(resolveDeposit('1000'), null);
  const ok = resolveDeposit(2500);
  assert.equal(ok.kind, 'DEPOSIT');
  assert.equal(ok.amountUsd, 25);
  assert.equal(ok.amountUsdCents, 2500);
});

test('deposit fulfilment credits USD cents idempotently and clears pending', async () => {
  const db = fakeDb({
    users: [{ id: 'u1' }],
    payments: [{ id: 'pay1', userId: 'u1', kind: 'DEPOSIT', status: 'CREATED', amountUsd: 25 }],
  });
  await adjustPendingUsd(db, 'u1', 2500);
  assert.equal(db.walletFor('u1').pendingUsdCents, 2500);
  const first = await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  assert.equal(first.balanceUsdCents, 2500);
  assert.equal(first.pendingUsdCents, 0);
  const second = await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  assert.equal(second.alreadyFulfilled, true);
  assert.equal(second.balanceUsdCents, 2500);
  assert.equal(db.state.transactions.length, 1);
  const entry = db.state.transactions[0];
  assert.equal(entry.type, 'DEPOSIT');
  assert.equal(entry.amountUsdCents, 2500);
  assert.equal(entry.amountCoins, 0);
  assert.equal(entry.currency, 'USD');
  assert.equal(entry.reference, 'deposit:pay1');
  assert.equal(entry.balanceUsdAfterCents, 2500);
});

test('failed deposit releases pending exactly once', async () => {
  const db = fakeDb({
    users: [{ id: 'u1' }],
    payments: [{ id: 'pay1', userId: 'u1', kind: 'DEPOSIT', status: 'CREATED', amountUsd: 10 }],
  });
  await adjustPendingUsd(db, 'u1', 1000);
  assert.equal(await markPaymentFailed(db, 'pay1'), true);
  assert.equal(db.state.payments.get('pay1').status, 'FAILED');
  assert.equal(db.walletFor('u1').pendingUsdCents, 0);
  assert.equal(await markPaymentFailed(db, 'pay1'), false);
  assert.equal(db.walletFor('u1').pendingUsdCents, 0);
});

test('buy coins: atomic USD debit + coin credit, duplicate and insufficient safe', async () => {
  const db = fakeDb({ users: [{ id: 'u1' }] });
  seedUsd(db, 'u1', 1000);
  const pkg = COIN_PACKAGES.find((p) => p.id === 'coins-550'); // 550 coins, 999 cents
  const result = await buyCoinsWithUsd(db, { userId: 'u1', packageId: pkg.id, idempotencyKey: 'key-0001' });
  assert.equal(result.balanceUsdCents, 1);
  assert.equal(result.balanceCoins, pkg.coins);
  assert.equal(result.duplicate, false);
  const entries = db.state.transactions;
  assert.equal(entries.length, 2);
  assert.ok(entries.every((e) => e.type === 'COIN_PURCHASE'));
  assert.ok(entries.every((e) => e.reference.startsWith(result.reference)));
  assert.deepEqual(entries.map((e) => e.currency).sort(), ['COIN', 'USD']);
  assert.equal(entries.find((e) => e.currency === 'USD').amountUsdCents, -pkg.priceUsdCents);
  assert.equal(entries.find((e) => e.currency === 'COIN').amountCoins, pkg.coins);

  const dup = await buyCoinsWithUsd(db, { userId: 'u1', packageId: pkg.id, idempotencyKey: 'key-0001' });
  assert.equal(dup.duplicate, true);
  assert.equal(dup.balanceUsdCents, 1);
  assert.equal(db.state.transactions.length, 2);
  await assert.rejects(
    buyCoinsWithUsd(db, { userId: 'u1', packageId: COIN_PACKAGES[0].id, idempotencyKey: 'key-0001' }),
    (e) => e.code === 'IDEMPOTENCY_KEY_CONFLICT');

  await assert.rejects(
    buyCoinsWithUsd(db, { userId: 'u1', packageId: pkg.id, idempotencyKey: 'key-0002' }),
    (e) => e.code === 'INSUFFICIENT_FUNDS');
  assert.equal(db.walletFor('u1').balanceCoins, pkg.coins);
  await assert.rejects(
    buyCoinsWithUsd(db, { userId: 'u1', packageId: 'nope', idempotencyKey: 'key-0003' }),
    (e) => e.code === 'UNKNOWN_PACKAGE_OR_PLAN');
});

test('buy premium: debit + stacked subscription, duplicate and insufficient safe', async () => {
  const db = fakeDb({ users: [{ id: 'u1' }] });
  seedUsd(db, 'u1', 2000);
  const plan = PLANS.find((p) => p.id === 'premium-monthly');
  const first = await buyPremiumWithUsd(db, { userId: 'u1', planId: plan.id, idempotencyKey: 'prem-001' });
  assert.equal(first.balanceUsdCents, 2000 - plan.priceUsdCents);
  assert.ok(new Date(first.premiumUntil) > new Date(Date.now() + 29 * 86400000));
  assert.equal(db.state.subscriptions.length, 1);
  assert.equal(db.state.transactions[0].type, 'PREMIUM_PURCHASE');

  const dup = await buyPremiumWithUsd(db, { userId: 'u1', planId: plan.id, idempotencyKey: 'prem-001' });
  assert.equal(dup.duplicate, true);
  assert.equal(new Date(dup.premiumUntil).getTime(), new Date(first.premiumUntil).getTime());
  assert.equal(db.state.subscriptions.length, 1);
  assert.equal(db.walletFor('u1').balanceUsdCents, 2000 - plan.priceUsdCents);

  // Stacking: a second distinct purchase extends from the current end.
  const stacked = await buyPremiumWithUsd(db, { userId: 'u1', planId: plan.id, idempotencyKey: 'prem-002' });
  assert.ok(new Date(stacked.premiumUntil) > new Date(first.premiumUntil));

  await assert.rejects(
    buyPremiumWithUsd(db, { userId: 'u1', planId: PLANS[2].id, idempotencyKey: 'prem-003' }),
    (e) => e.code === 'INSUFFICIENT_FUNDS');
  assert.equal(db.state.subscriptions.length, 2);
});

test('transfer: both ledger sides, notifications, duplicate safe', async () => {
  const db = fakeDb({
    users: [
      { id: 'u1', profile: { displayName: 'Sender', city: 'Nairobi' } },
      { id: 'u2', profile: { displayName: 'Receiver', city: 'Kisumu' } },
    ],
  });
  seedUsd(db, 'u1', 5000);
  const result = await transferUsd(db, {
    senderId: 'u1', recipientId: 'u2', amountUsdCents: 1500,
    idempotencyKey: 'tr-00001', note: 'Thanks!',
  });
  assert.equal(result.balanceUsdCents, 3500);
  assert.equal(result.recipient.displayName, 'Receiver');
  assert.equal(db.walletFor('u2').balanceUsdCents, 1500);
  const [out, inn] = db.state.transactions;
  assert.equal(out.type, 'TRANSFER_OUT');
  assert.equal(inn.type, 'TRANSFER_IN');
  assert.equal(out.reference, `${result.reference}:out`);
  assert.equal(inn.reference, `${result.reference}:in`);
  assert.equal(out.counterpartyUserId, 'u2');
  assert.equal(inn.counterpartyUserId, 'u1');
  assert.equal(out.balanceUsdAfterCents, 3500);
  assert.equal(inn.balanceUsdAfterCents, 1500);
  assert.equal(db.state.notifications.length, 2);

  const dup = await transferUsd(db, {
    senderId: 'u1', recipientId: 'u2', amountUsdCents: 1500, idempotencyKey: 'tr-00001',
  });
  assert.equal(dup.duplicate, true);
  assert.equal(db.walletFor('u1').balanceUsdCents, 3500);
  assert.equal(db.walletFor('u2').balanceUsdCents, 1500);
  assert.equal(db.state.transactions.length, 2);
});

test('transfer guards: self, limits, daily cap, insufficient, unknown recipient', async () => {
  const db = fakeDb({ users: [{ id: 'u1' }, { id: 'u2' }] });
  seedUsd(db, 'u1', 100000);
  const base = { senderId: 'u1', recipientId: 'u2', amountUsdCents: 500 };
  await assert.rejects(
    transferUsd(db, { ...base, recipientId: 'u1', idempotencyKey: 'tr-self1' }),
    (e) => e.code === 'SELF_TRANSFER');
  await assert.rejects(
    transferUsd(db, { ...base, amountUsdCents: 99, idempotencyKey: 'tr-min01' }),
    (e) => e.code === 'TRANSFER_AMOUNT_OUT_OF_RANGE');
  await assert.rejects(
    transferUsd(db, { ...base, amountUsdCents: 50001, idempotencyKey: 'tr-max01' }),
    (e) => e.code === 'TRANSFER_AMOUNT_OUT_OF_RANGE');
  await assert.rejects(
    transferUsd(db, { ...base, recipientId: 'ghost', idempotencyKey: 'tr-ghost' }),
    (e) => e.code === 'RECIPIENT_NOT_FOUND');

  const limits = { ...DEFAULT_WALLET_LIMITS, transferDailyMaxUsdCents: 1200 };
  await transferUsd(db, { ...base, amountUsdCents: 1000, idempotencyKey: 'tr-day01', limits });
  await assert.rejects(
    transferUsd(db, { ...base, amountUsdCents: 300, idempotencyKey: 'tr-day02', limits }),
    (e) => e.code === 'DAILY_TRANSFER_LIMIT_EXCEEDED');
  // A duplicate retry still returns the original, not the cap error.
  const dup = await transferUsd(db, { ...base, amountUsdCents: 1000, idempotencyKey: 'tr-day01', limits });
  assert.equal(dup.duplicate, true);

  seedUsd(db, 'u1', 200);
  await assert.rejects(
    transferUsd(db, { ...base, amountUsdCents: 500, idempotencyKey: 'tr-poor1' }),
    (e) => e.code === 'INSUFFICIENT_FUNDS');
  assert.equal(db.walletFor('u1').balanceUsdCents, 200);
});

test('recipient lookup by id, referral code and email leaks nothing else', async () => {
  const db = fakeDb({
    users: [
      { id: 'u2', email: 'receiver@example.com', referralCode: 'KM-ABCD1234', profile: { displayName: 'Receiver', city: 'Kisumu' } },
      { id: 'u3', email: 'banned@example.com', referralCode: 'KM-BANNED00', status: 'BANNED', profile: { displayName: 'Banned', city: null } },
    ],
  });
  for (const q of ['u2', 'km-abcd1234', 'Receiver@Example.com']) {
    const recipient = await findRecipient(db, q);
    assert.deepEqual(recipient, { id: 'u2', displayName: 'Receiver', city: 'Kisumu' });
  }
  assert.equal(await findRecipient(db, 'nobody@example.com'), null);
  assert.equal(await findRecipient(db, 'u3'), null);
  assert.equal(await findRecipient(db, ''), null);
});

test('deposit refund debits USD into debt and blocks spending/transfers', async () => {
  const db = fakeDb({
    users: [{ id: 'u1' }, { id: 'u2' }],
    payments: [{ id: 'pay1', userId: 'u1', kind: 'DEPOSIT', status: 'CREATED', amountUsd: 10 }],
  });
  await fulfillCapturedPayment(db, 'pay1', { captureId: 'CAP1' });
  await transferUsd(db, {
    senderId: 'u1', recipientId: 'u2', amountUsdCents: 800, idempotencyKey: 'tr-spend',
  });
  assert.equal(db.walletFor('u1').balanceUsdCents, 200);
  const refund = await applyRefund(db, 'pay1', { refundId: 'REF1', amountUsd: 10 });
  assert.equal(refund.status, 'REFUNDED');
  assert.equal(refund.balanceUsdCents, -800);
  const entry = db.state.transactions.find((t) => t.type === 'REFUND');
  assert.equal(entry.amountUsdCents, -1000);
  assert.equal(entry.currency, 'USD');
  assert.equal(entry.reference, 'refund:REF1');
  assert.equal(entry.balanceUsdAfterCents, -800);

  const again = await applyRefund(db, 'pay1', { refundId: 'REF1', amountUsd: 10 });
  assert.equal(again.alreadyApplied, true);
  assert.equal(db.walletFor('u1').balanceUsdCents, -800);

  await assert.rejects(
    buyCoinsWithUsd(db, { userId: 'u1', packageId: COIN_PACKAGES[0].id, idempotencyKey: 'debt-001' }),
    (e) => e.code === 'INSUFFICIENT_FUNDS');
  await assert.rejects(
    transferUsd(db, { senderId: 'u1', recipientId: 'u2', amountUsdCents: 100, idempotencyKey: 'debt-002' }),
    (e) => e.code === 'INSUFFICIENT_FUNDS');
});

test('serializers expose the USD wallet contract fields', () => {
  const tx = serializeTransaction({
    id: 't1', type: 'TRANSFER_OUT', amountCoins: 0, balanceAfter: null,
    amountUsdCents: -500, balanceUsdAfterCents: 1500, currency: 'USD',
    reference: 'TR-x:out', counterpartyUserId: 'u2', status: 'COMPLETED',
    description: 'Transfer sent', createdAt: new Date(),
  });
  assert.equal(tx.amountUsdCents, -500);
  assert.equal(tx.currency, 'USD');
  assert.equal(tx.reference, 'TR-x:out');
  assert.equal(tx.counterpartyUserId, 'u2');
  assert.equal(tx.status, 'COMPLETED');
  const legacy = serializeTransaction({ id: 't0', type: 'PURCHASE', amountCoins: 100, createdAt: new Date() });
  assert.equal(legacy.currency, 'COIN');
  assert.equal(legacy.amountUsdCents, null);
  assert.equal(legacy.status, 'COMPLETED');
  const payment = serializePayment({
    id: 'p1', kind: 'DEPOSIT', status: 'COMPLETED', amountUsd: '25.00', refundedAmountUsd: 0,
  });
  assert.equal(payment.kind, 'deposit');
  assert.equal(payment.amountUsdCents, 2500);
});

test('schema and migration agree; migration is additive', async () => {
  const [schema, migration] = await Promise.all([
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261223184500_unified_usd_wallet/migration.sql'),
  ]);
  for (const field of ['balanceUsdCents', 'pendingUsdCents', 'amountUsdCents',
    'balanceUsdAfterCents', 'currency', 'counterpartyUserId']) {
    assert.match(schema, new RegExp(field));
    assert.match(migration, new RegExp(`ADD COLUMN "${field}"`));
  }
  assert.match(schema, /reference\s+String\?\s+@unique/);
  assert.match(migration, /CREATE UNIQUE INDEX "WalletTransaction_reference_key"/);
  assert.match(schema, /status\s+String\s+@default\("COMPLETED"\)/);
  for (const value of ['DEPOSIT', 'TRANSFER_IN', 'TRANSFER_OUT', 'COIN_PURCHASE', 'PREMIUM_PURCHASE']) {
    assert.match(schema, new RegExp(`\\b${value}\\b`));
    assert.match(migration, new RegExp(`ADD VALUE IF NOT EXISTS '${value}'`));
  }
  assert.doesNotMatch(migration, /DROP (TABLE|COLUMN|TYPE)/);
});

test('wallet routes are registered', async () => {
  const [wallet, payments] = await Promise.all([
    backendFile('src/routes/wallet.js'), backendFile('src/routes/payments.js'),
  ]);
  for (const needle of ["get('/recipient'", "post('/buy-coins'", "post('/buy-premium'",
    "post('/transfers'", 'INSUFFICIENT_FUNDS', 'recipientLimiter']) {
    assert.ok(wallet.includes(needle), `missing ${needle}`);
  }
  for (const needle of ["'deposit'", 'DEPOSIT_AMOUNT_OUT_OF_RANGE', 'PAYMENT.CAPTURE.PENDING',
    'CHECKOUT.ORDER.VOIDED', 'markPaymentFailed']) {
    assert.ok(payments.includes(needle), `missing ${needle}`);
  }
});

test('money limits: deposit $1, withdrawal $5, coins from $0.50', async () => {
  assert.equal(DEFAULT_WALLET_LIMITS.depositMinUsdCents, 100);
  assert.equal(DEFAULT_WALLET_LIMITS.withdrawalMinUsdCents, 500);
  assert.equal(DEFAULT_WALLET_LIMITS.buyCoinsMinUsdCents, 50);
  assert.equal(withdrawalMinCoins(), 250);
  assert.equal(resolveDeposit(99), null);
  assert.ok(resolveDeposit(100));
  const smallest = COIN_PACKAGES[0];
  assert.equal(smallest.id, 'coins-25');
  assert.equal(smallest.priceUsdCents, 50);
  assert.equal(resolvePurchase({ kind: 'coins', packageId: 'coins-25' }).amountUsdCents, 50);
  assert.equal(resolvePurchase({ kind: 'coins', packageId: 'coins-25' },
    { ...DEFAULT_WALLET_LIMITS, buyCoinsMinUsdCents: 51 }), null);
  const cfg = publicConfig({ paypalConfigured: false, walletLimits: walletLimitsFromEnv({}) });
  assert.equal(cfg.wallet.depositMinUsdCents, 100);
  assert.equal(cfg.wallet.withdrawalMinUsdCents, 500);
  assert.equal(cfg.wallet.withdrawalMinCoins, 250);
  assert.equal(cfg.wallet.buyCoinsMinUsdCents, 50);
  const walletRoute = await backendFile('src/routes/wallet.js');
  assert.match(walletRoute, /WITHDRAWAL_BELOW_MINIMUM/);
  assert.match(walletRoute, /withdrawalMinCoins\(limits\)/);
  const envSrc = await backendFile('src/config/env.js');
  assert.match(envSrc, /WITHDRAWAL_MIN_USD_CENTS[\s\S]*?default\(500\)/);
});
