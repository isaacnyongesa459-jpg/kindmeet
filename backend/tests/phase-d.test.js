import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canAdmin } from '../src/services/rbac.js';
import {
  parseDateRange, bucketSeries, csvCell, toCsv, getOverview,
  getRegistrations, getSubscriptions, getFinancial, getEngagement,
  getGeography, getActivity, buildExport, EXPORT_DATASETS,
} from '../src/services/analytics.js';
import { touchLastActive, ACTIVITY_THROTTLE_MS } from '../src/services/activity.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-24T12:00:00.000Z');
const daysAgo = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

// Minimal in-memory Prisma stand-in: evaluates the where clauses the
// analytics service actually builds, so aggregates are really computed
// from the seed rows below (not canned answers).
function matches(row, where = {}) {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return cond.some((w) => matches(row, w));
    if (key === 'AND') return cond.every((w) => matches(row, w));
    const value = row?.[key];
    if (cond === null || typeof cond !== 'object' || cond instanceof Date) return value === cond;
    if ('is' in cond) return value != null && matches(value, cond.is);
    if ('gte' in cond || 'gt' in cond || 'lte' in cond || 'lt' in cond
      || 'not' in cond || 'in' in cond || 'equals' in cond || 'contains' in cond) {
      if ('gte' in cond && !(value >= cond.gte)) return false;
      if ('gt' in cond && !(value > cond.gt)) return false;
      if ('lte' in cond && !(value <= cond.lte)) return false;
      if ('lt' in cond && !(value < cond.lt)) return false;
      if ('not' in cond && (cond.not === null ? value == null : value === cond.not)) return false;
      if ('in' in cond && !cond.in.includes(value)) return false;
      if ('equals' in cond) {
        const eq = cond.mode === 'insensitive'
          ? String(value).toLowerCase() === String(cond.equals).toLowerCase()
          : value === cond.equals;
        if (!eq) return false;
      }
      if ('contains' in cond) {
        const hay = cond.mode === 'insensitive' ? String(value).toLowerCase() : String(value);
        const needle = cond.mode === 'insensitive' ? cond.contains.toLowerCase() : cond.contains;
        if (!hay.includes(needle)) return false;
      }
      return true;
    }
    // Relation filter, e.g. profile: { user: { createdAt: {...} } }.
    return value != null && matches(value, cond);
  });
}

function model(rows) {
  const filtered = (where) => rows.filter((r) => matches(r, where));
  return {
    count: async ({ where } = {}) => filtered(where).length,
    findMany: async ({ where, orderBy, take, skip = 0 } = {}) => {
      let out = filtered(where);
      if (orderBy) {
        const [field, dir] = Object.entries(orderBy)[0];
        out = [...out].sort((a, b) => (a[field] < b[field] ? -1 : 1) * (dir === 'desc' ? -1 : 1));
      }
      return out.slice(skip, take === undefined ? undefined : skip + take);
    },
    aggregate: async ({ where, _sum = {}, _count } = {}) => {
      const out = filtered(where);
      const result = { _sum: {} };
      for (const field of Object.keys(_sum)) {
        result._sum[field] = out.reduce((sum, r) => sum + Number(r[field] || 0), 0);
      }
      if (_count) result._count = { _all: out.length };
      return result;
    },
    groupBy: async ({ by, where, _sum = {}, _count, take } = {}) => {
      const groups = new Map();
      for (const row of filtered(where)) {
        const key = by.map((f) => row[f]).join('|');
        if (!groups.has(key)) {
          const entry = { _count: { _all: 0 }, _sum: {} };
          for (const f of by) entry[f] = row[f];
          for (const f of Object.keys(_sum)) entry._sum[f] = 0;
          groups.set(key, entry);
        }
        const entry = groups.get(key);
        entry._count._all += 1;
        for (const f of Object.keys(_sum)) entry._sum[f] += Number(row[f] || 0);
      }
      const out = [...groups.values()];
      return take === undefined ? out : out.slice(0, take);
    },
  };
}

function seedDb() {
  const users = [
    { id: 'u1', email: 'ama@example.com', status: 'ACTIVE', verifiedAt: daysAgo(1), emailVerifiedAt: daysAgo(1), premiumUntil: daysAgo(-20), referredById: null, lastActiveAt: new Date(NOW - 5 * 60000), createdAt: new Date('2026-12-24T08:00:00Z'), profile: { displayName: 'Ama', country: 'Kenya', city: 'Nairobi' } },
    { id: 'u2', email: 'bola@example.com', status: 'ACTIVE', verifiedAt: null, emailVerifiedAt: daysAgo(3), premiumUntil: null, referredById: 'u1', lastActiveAt: daysAgo(2), createdAt: daysAgo(3), profile: { displayName: 'Bola', country: 'Kenya', city: 'Kisumu' } },
    { id: 'u3', email: 'chidi@example.com', status: 'SUSPENDED', verifiedAt: null, emailVerifiedAt: null, premiumUntil: null, referredById: null, lastActiveAt: daysAgo(40), createdAt: daysAgo(40), profile: { displayName: 'Chidi', country: 'Nigeria', city: 'Lagos' } },
    { id: 'u4', email: 'dara@example.com', status: 'BANNED', verifiedAt: null, emailVerifiedAt: null, premiumUntil: null, referredById: null, lastActiveAt: null, createdAt: daysAgo(10), profile: null },
    { id: 'u5', email: 'esi@example.com', status: 'ACTIVE', verifiedAt: daysAgo(9), emailVerifiedAt: daysAgo(20), premiumUntil: daysAgo(1), referredById: 'u1', lastActiveAt: daysAgo(10), createdAt: daysAgo(20), profile: { displayName: 'Esi', country: 'Ghana', city: 'Accra' } },
  ];
  const byId = Object.fromEntries(users.map((u) => [u.id, u]));
  const profiles = users.filter((u) => u.profile)
    .map((u) => ({ ...u.profile, userId: u.id, user: u }));
  const payments = [
    { id: 'p1', userId: 'u1', user: byId.u1, kind: 'PREMIUM', provider: 'paypal', status: 'COMPLETED', amountUsd: 4.99, refundedAmountUsd: 0, currency: 'USD', chargedAmount: null, chargedCurrency: null, capturedAt: new Date('2026-12-24T09:00:00Z'), createdAt: daysAgo(0) },
    { id: 'p2', userId: 'u2', user: byId.u2, kind: 'COINS', provider: 'paypal', status: 'PARTIALLY_REFUNDED', amountUsd: 10, refundedAmountUsd: 2, currency: 'USD', chargedAmount: null, chargedCurrency: null, capturedAt: daysAgo(2), createdAt: daysAgo(2) },
    { id: 'p3', userId: 'u1', user: byId.u1, kind: 'DEPOSIT', provider: 'mpesa', status: 'COMPLETED', amountUsd: 20, refundedAmountUsd: 0, currency: 'USD', chargedAmount: 2600, chargedCurrency: 'KES', capturedAt: new Date('2026-12-24T10:00:00Z'), createdAt: daysAgo(0) },
    { id: 'p4', userId: 'u5', user: byId.u5, kind: 'DEPOSIT', provider: 'pesapal', status: 'CREATED', amountUsd: 15, refundedAmountUsd: 0, currency: 'USD', chargedAmount: null, chargedCurrency: null, capturedAt: null, createdAt: daysAgo(0) },
    { id: 'p5', userId: 'u5', user: byId.u5, kind: 'PREMIUM', provider: 'paypal', status: 'REFUNDED', amountUsd: 4.99, refundedAmountUsd: 4.99, currency: 'USD', chargedAmount: null, chargedCurrency: null, capturedAt: daysAgo(5), refundedAt: daysAgo(4), createdAt: daysAgo(5) },
    { id: 'p6', userId: 'u2', user: byId.u2, kind: 'DEPOSIT', provider: 'mpesa', status: 'FAILED', amountUsd: 5, refundedAmountUsd: 0, currency: 'USD', chargedAmount: 650, chargedCurrency: 'KES', capturedAt: null, createdAt: daysAgo(1) },
  ];
  return {
    user: model(users),
    profile: model(profiles),
    payment: model(payments),
    subscription: model([
      { id: 's1', userId: 'u1', user: byId.u1, planId: 'premium-1m', status: 'ACTIVE', startsAt: daysAgo(10), currentPeriodEnd: daysAgo(-20), cancelledAt: null, createdAt: daysAgo(10) },
      { id: 's2', userId: 'u5', user: byId.u5, planId: 'premium-1w', status: 'ACTIVE', startsAt: daysAgo(8), currentPeriodEnd: daysAgo(-3), cancelledAt: null, createdAt: daysAgo(8) },
      { id: 's3', userId: 'u2', user: byId.u2, planId: 'premium-1m', status: 'CANCELLED', startsAt: daysAgo(30), currentPeriodEnd: daysAgo(1), cancelledAt: daysAgo(2), createdAt: daysAgo(30) },
    ]),
    wallet: model([
      { userId: 'u1', balanceUsdCents: 1500, pendingUsdCents: 0, balanceCoins: 100 },
      { userId: 'u2', balanceUsdCents: -200, pendingUsdCents: 500, balanceCoins: 20 },
    ]),
    withdrawalRequest: model([
      { id: 'w1', userId: 'u1', user: byId.u1, coins: 250, method: 'paypal', status: 'PENDING', details: { email: 'secret-payout@example.com' }, createdAt: daysAgo(1), updatedAt: daysAgo(1), reviewedAt: null },
      { id: 'w2', userId: 'u2', user: byId.u2, coins: 500, method: 'mpesa', status: 'PAID', details: { phone: '0700000000' }, createdAt: daysAgo(9), updatedAt: daysAgo(8), reviewedAt: daysAgo(8) },
    ]),
    match: model([
      { id: 'm1', status: 'ACTIVE', createdAt: daysAgo(1), userA: byId.u1, userB: byId.u2 },
      { id: 'm2', status: 'UNMATCHED', createdAt: daysAgo(50), userA: byId.u3, userB: byId.u5 },
    ]),
    message: model([
      { id: 'msg1', body: 'private words', createdAt: new Date('2026-12-24T11:00:00Z'), sender: byId.u1 },
      { id: 'msg2', body: 'more private words', createdAt: daysAgo(2), sender: byId.u2 },
    ]),
    swipe: model([
      { id: 'sw1', type: 'LIKE', createdAt: daysAgo(1) },
      { id: 'sw2', type: 'PASS', createdAt: daysAgo(1) },
    ]),
    giftTransaction: model([
      { id: 'g1', giftName: 'Rose', coins: 10, createdAt: daysAgo(1), sender: byId.u1, recipient: byId.u2 },
    ]),
    report: model([
      { id: 'r1', reason: 'scam', status: 'OPEN', createdAt: daysAgo(1), reporter: byId.u2, target: byId.u3 },
      { id: 'r2', reason: 'fake', status: 'RESOLVED', createdAt: daysAgo(9), reporter: byId.u1, target: byId.u4 },
    ]),
    block: model([{ id: 'b1', createdAt: daysAgo(1) }]),
    walletTransaction: model([
      { id: 't1', type: 'REFERRAL_REWARD', amountCoins: 50, amountUsdCents: 0, createdAt: daysAgo(3) },
      { id: 't2', type: 'DEPOSIT', amountCoins: 0, amountUsdCents: 2000, createdAt: daysAgo(0) },
    ]),
    gameProfile: model([
      { userId: 'u1', balance: 300 }, { userId: 'u2', balance: 120 },
    ]),
    gameLedger: model([
      { id: 'gl1', userId: 'u1', type: 'tap', amount: 40, createdAt: daysAgo(1) },
      { id: 'gl2', userId: 'u1', type: 'upgrade', amount: -10, createdAt: daysAgo(1) },
      { id: 'gl3', userId: 'u2', type: 'daily', amount: 20, createdAt: daysAgo(2) },
    ]),
    gameTaskSubmission: model([
      { id: 'gt1', userId: 'u1', user: byId.u1, taskId: 'follow-instagram', status: 'APPROVED', reward: 100, reviewedAt: daysAgo(1), createdAt: daysAgo(2) },
      { id: 'gt2', userId: 'u2', user: byId.u2, taskId: 'daily-x', status: 'PENDING', reward: 20, reviewedAt: null, createdAt: daysAgo(0) },
    ]),
  };
}
const RANGE = parseDateRange({ days: '30' }, NOW);

test('date range parsing: presets, inclusive dates, invalid rejected', () => {
  assert.equal(RANGE.from.toISOString(), '2026-11-25T00:00:00.000Z');
  const explicit = parseDateRange({ from: '2026-12-01', to: '2026-12-24' }, NOW);
  assert.equal(explicit.to.toISOString(), '2026-12-25T00:00:00.000Z', 'to date inclusive');
  for (const bad of [{ from: 'nope' }, { from: '2026-12-24', to: '2026-12-01' },
    { days: '0' }, { days: '9999' }, { from: '2026-02-30' }]) {
    assert.throws(() => parseDateRange(bad, NOW), /INVALID_DATE_RANGE/, JSON.stringify(bad));
  }
});

test('CSV: quoting and spreadsheet formula injection guard', () => {
  assert.equal(csvCell('=2+5'), "'=2+5");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell(null), '');
  assert.match(toCsv(['a', 'b'], [{ a: 1, b: '=x' }]), /a,b\r\n1,'=x\r\n/);
});

test('daily series buckets are zero-filled UTC days', () => {
  const series = bucketSeries(
    [{ at: new Date('2026-12-23T23:00:00Z') }, { at: new Date('2026-12-24T01:00:00Z') }],
    parseDateRange({ from: '2026-12-22', to: '2026-12-24' }, NOW));
  assert.deepEqual(series, [
    { date: '2026-12-22', value: 0 },
    { date: '2026-12-23', value: 1 },
    { date: '2026-12-24', value: 1 },
  ]);
});

test('RBAC: Phase D analytics permissions per role', () => {
  assert.equal(canAdmin('SUPER_ADMIN', 'analyticsFinancial'), true);
  assert.equal(canAdmin('FINANCE', 'analyticsFinancial'), true);
  assert.equal(canAdmin('FINANCE', 'analyticsRegistrations'), false);
  assert.equal(canAdmin('MODERATOR', 'analyticsFinancial'), false);
  assert.equal(canAdmin('MODERATOR', 'analyticsRegistrations'), true);
  assert.equal(canAdmin('SUPPORT', 'analyticsSubscriptions'), false);
  assert.equal(canAdmin('SUPPORT', 'analyticsGeography'), true);
  for (const permission of Object.values(EXPORT_DATASETS)) {
    assert.equal(canAdmin(null, permission), false, permission);
  }
});

test('overview: real counts, honest online, verified-payments revenue', async () => {
  const out = await getOverview(seedDb(), 'SUPER_ADMIN', RANGE, NOW);
  assert.deepEqual(
    (({ total, registeredToday, last7Days, suspended, banned, verified, premium, free, online }) =>
      ({ total, registeredToday, last7Days, suspended, banned, verified, premium, free, online }))(out.users),
    { total: 5, registeredToday: 1, last7Days: 2, suspended: 1, banned: 1, verified: 2, premium: 1, free: 2, online: 1 });
  // Earned = COINS+PREMIUM verified net of refunds; deposit excluded.
  assert.equal(out.finance.earnedRevenue.total.netUsd, 12.99);
  assert.equal(out.finance.earnedRevenue.today.netUsd, 4.99);
  assert.equal(out.finance.receivedAllPayments.netUsd, 32.99);
  assert.equal(out.finance.depositsReceived.netUsd, 20);
  assert.deepEqual(out.finance.pendingPayments, { count: 1, amountUsd: 15 });
  assert.deepEqual(out.finance.withdrawals.pending, { count: 1, coins: 250 });
  assert.equal(out.engagement.dau, 1);
  assert.equal(out.engagement.wau, 2);
  assert.equal(out.engagement.mau, 3);
  assert.equal(out.engagement.matches.total, 2);
  assert.equal(out.engagement.messages.today, 1);
  assert.equal(out.engagement.gifts.coinsInRange, 10);
  assert.equal(out.referrals.referredUsers, 2);
  assert.equal(out.referrals.rewards.coins, 50);
  assert.equal(out.game.participants, 2);
  assert.equal(out.game.activeInRange, 2);
  assert.equal(out.game.rewardsInRange.gameCoins, 60);
  assert.equal(out.safety.reports.open, 1);
});

test('overview payload is section-filtered per role', async () => {
  const finance = await getOverview(seedDb(), 'FINANCE', RANGE, NOW);
  assert.ok(finance.finance && finance.referrals);
  assert.equal(finance.users, undefined);
  assert.equal(finance.engagement, undefined);
  assert.equal(finance.safety, undefined);
  const support = await getOverview(seedDb(), 'SUPPORT', RANGE, NOW);
  assert.ok(support.users && support.engagement && support.safety);
  assert.equal(support.finance, undefined);
  assert.equal(support.game, undefined);
  const moderator = await getOverview(seedDb(), 'MODERATOR', RANGE, NOW);
  assert.ok(moderator.game && moderator.safety);
  assert.equal(moderator.finance, undefined);
});

test('registrations: search, country and status filters + series', async () => {
  const db = seedDb();
  const all = await getRegistrations(db, {}, RANGE, NOW);
  assert.equal(all.total, 4, 'u3 registered before the 30d range');
  assert.equal(all.series.reduce((s, d) => s + d.value, 0), 4);
  const kenya = await getRegistrations(db, { country: 'kenya' }, RANGE, NOW);
  assert.equal(kenya.total, 2);
  const search = await getRegistrations(db, { search: 'esi@' }, RANGE, NOW);
  assert.equal(search.total, 1);
  assert.equal(search.users[0].premium, false, 'expired premium is free');
  const banned = await getRegistrations(db, { status: 'BANNED' }, RANGE, NOW);
  assert.equal(banned.total, 1);
  assert.deepEqual(all.byCountry.map((c) => c.country).sort(), ['Ghana', 'Kenya']);
});

test('subscriptions monitoring: active, expiring, plan mix, share', async () => {
  const out = await getSubscriptions(seedDb(), RANGE, NOW);
  assert.equal(out.active, 2);
  assert.equal(out.expiringWithin7Days, 1);
  assert.equal(out.byStatus.CANCELLED, 1);
  assert.deepEqual(out.activeByPlan.sort((a, b) => a.planId.localeCompare(b.planId)),
    [{ planId: 'premium-1m', active: 1 }, { planId: 'premium-1w', active: 1 }]);
  assert.equal(out.premiumUsers, 1);
  assert.equal(out.premiumShareOfActive, 0.33);
  assert.equal(out.recent[0].email, 'esi@example.com');
});

test('financial: provider received vs pending/refunds, liabilities separate', async () => {
  const out = await getFinancial(seedDb(), RANGE, NOW);
  const paypal = out.byProvider.find((p) => p.provider === 'paypal');
  assert.equal(paypal.receivedGrossUsd, 14.99);
  assert.equal(paypal.receivedNetUsd, 12.99);
  assert.equal(paypal.refundsUsd, 6.99, 'partial + full refunds reported');
  assert.equal(paypal.fullyRefundedCount, 1);
  const mpesa = out.byProvider.find((p) => p.provider === 'mpesa');
  assert.equal(mpesa.receivedNetUsd, 20);
  assert.equal(mpesa.failedCount, 1);
  const pesapal = out.byProvider.find((p) => p.provider === 'pesapal');
  assert.equal(pesapal.pendingUsd, 15);
  assert.equal(pesapal.receivedNetUsd, 0, 'pending is never revenue');
  assert.equal(out.liabilities.walletUsdCentsOutstanding, 1500);
  assert.equal(out.liabilities.walletUsdCentsNetIncludingDebt, 1300);
  assert.equal(out.liabilities.pendingWithdrawalCoins, 250);
  assert.equal(out.liabilities.gameCoinsOutstanding, 420);
  assert.equal(Math.round(out.receivedSeries.reduce((s, d) => s + d.value, 0) * 100) / 100, 32.99);
  assert.equal(Math.round(out.earnedSeries.reduce((s, d) => s + d.value, 0) * 100) / 100, 12.99);
});

test('engagement + geography from real records', async () => {
  const db = seedDb();
  const eng = await getEngagement(db, RANGE, NOW);
  assert.equal(eng.engagement.dau, 1);
  assert.equal(eng.series.messages.reduce((s, d) => s + d.value, 0), 2);
  assert.match(eng.note, /cannot be reconstructed/);
  const geo = await getGeography(db, RANGE, NOW);
  assert.equal(geo.totalUsers, 5);
  assert.equal(geo.unknownCountry, 1);
  const kenya = geo.countries.find((c) => c.country === 'Kenya');
  assert.deepEqual(
    { users: kenya.users, premiumUsers: kenya.premiumUsers, newInRange: kenya.newInRange },
    { users: 2, premiumUsers: 1, newInRange: 2 });
});

test('activity feed is role-filtered and never leaks message bodies', async () => {
  const db = seedDb();
  const support = await getActivity(db, 'SUPPORT', { limit: 50 });
  const supportTypes = new Set(support.events.map((e) => e.type));
  assert.ok(supportTypes.has('registration') && supportTypes.has('report'));
  assert.equal(supportTypes.has('payment'), false);
  assert.ok(!JSON.stringify(support).includes('private words'));
  const finance = await getActivity(db, 'FINANCE', { limit: 50 });
  const financeTypes = new Set(finance.events.map((e) => e.type));
  assert.ok(financeTypes.has('payment') && financeTypes.has('withdrawal'));
  assert.equal(financeTypes.has('registration'), false);
  const sorted = [...finance.events].sort((a, b) => new Date(b.at) - new Date(a.at));
  assert.deepEqual(finance.events.map((e) => e.at), sorted.map((e) => e.at));
});

test('exports: rows from records, payout details excluded', async () => {
  const db = seedDb();
  const regs = await buildExport(db, 'registrations', { country: 'Kenya' }, RANGE, NOW);
  assert.equal(regs.rows.length, 2);
  const withdrawals = await buildExport(db, 'withdrawals', {}, RANGE, NOW);
  assert.ok(!JSON.stringify(withdrawals).includes('secret-payout'));
  assert.ok(!withdrawals.headers.includes('details'));
  const payments = await buildExport(db, 'payments', {}, RANGE, NOW);
  assert.equal(payments.rows.find((r) => r.id === 'p1').amountUsd, '4.99');
  await assert.rejects(buildExport(db, 'nope', {}, RANGE, NOW), /UNKNOWN_EXPORT_DATASET/);
});

test('lastActiveAt touch is throttled in the update itself', async () => {
  let captured;
  const db = { user: { updateMany: async (args) => { captured = args; return { count: 1 }; } } };
  await touchLastActive(db, 'u1', NOW);
  assert.equal(captured.where.id, 'u1');
  assert.equal(captured.where.OR[1].lastActiveAt.lt.getTime(), NOW.getTime() - ACTIVITY_THROTTLE_MS);
  assert.equal(captured.data.lastActiveAt, NOW);
});

test('wiring: endpoints guarded, migration additive, activity hooked', async () => {
  const [admin, migration, auth, app, schema] = await Promise.all([
    backendFile('src/routes/admin.js'),
    backendFile('prisma/migrations/20261224070000_phase_d_analytics_indexes/migration.sql'),
    backendFile('src/middleware/auth.js'),
    backendFile('src/app.js'),
    backendFile('prisma/schema.prisma'),
  ]);
  for (const route of ['/analytics/overview', '/analytics/registrations',
    '/analytics/subscriptions', '/analytics/financial', '/analytics/engagement',
    '/analytics/geography', '/analytics/activity', '/analytics/export/:dataset']) {
    assert.ok(admin.includes(`'${route}'`), route);
  }
  for (const guardUse of ["'analyticsOverview'", "'analyticsRegistrations'",
    "'analyticsSubscriptions'", "'analyticsFinancial'", "'analyticsEngagement'",
    "'analyticsGeography'", "'analyticsActivity'"]) {
    assert.ok(admin.includes(guardUse), guardUse);
  }
  assert.match(admin, /admin\.analytics\.export/, 'exports audit-logged');
  assert.match(admin, /INVALID_DATE_RANGE/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE/i);
  assert.match(migration, /CREATE INDEX "User_lastActiveAt_idx"/);
  assert.match(schema, /lastActiveAt\s+DateTime\?/);
  assert.match(auth, /touchLastActiveSoon\(prisma, auth\.sub\)/);
  assert.match(app, /touchLastActiveSoon\(prisma, socket\.user\.sub\)/);
});

test('overview: deleted excluded from totals, unverified + socket online exact', async () => {
  const db = seedDb();
  // Add a deleted account registered today + a socket-only online user.
  const base = db.user;
  const extra = [
    { id: 'u6', email: 'gone@example.com', status: 'DELETED', verifiedAt: daysAgo(0), emailVerifiedAt: daysAgo(0), premiumUntil: null, lastActiveAt: daysAgo(0), createdAt: new Date('2026-12-24T09:00:00Z'), profile: null },
  ];
  db.user = {
    count: async ({ where } = {}) => (await base.count({ where }))
      + extra.filter((u) => matches(u, where)).length,
  };
  const registry = { onlineUserIds: () => ['u2', 'u1'] }; // u2 stale, u1 already recent
  const out = await getOverview(db, 'SUPER_ADMIN', RANGE, NOW, registry);
  assert.equal(out.users.total, 5, 'deleted not in total');
  assert.equal(out.users.deleted, 1);
  assert.equal(out.users.registeredToday, 1, 'deleted today not counted');
  assert.equal(out.users.registeredThisWeek, out.users.last7Days);
  assert.equal(out.users.registeredThisMonth, out.users.last30Days);
  assert.equal(out.users.verified, 2, 'deleted verified not counted');
  assert.equal(out.users.unverified, 3);
  assert.equal(out.users.online, 2, 'socket union without double-count');
});

test('admin users endpoint: search name/email/ID, photo, reported/blocked', async () => {
  const route = await backendFile('src/routes/admin.js');
  assert.match(route, /profile: \{ is: \{ displayName: \{ contains: term/);
  assert.match(route, /id: \{ contains: term/);
  assert.match(route, /reportsAgainst: \{ some: \{\} \}/);
  assert.match(route, /blocksReceived: \{ some: \{\} \}/);
  assert.match(route, /photoUrl/);
  assert.match(route, /reportsReceived/);
  assert.match(route, /guard\('usersRead'\)/);
  assert.match(route, /guard\('usersStatus'\)/);
});
