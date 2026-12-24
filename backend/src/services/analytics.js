// Phase D Super Admin analytics. Every number is computed from real
// database records at request time — no hardcoded or sample stats.
// Definitions (also returned to the UI so labels stay honest):
//  - "online"    = lastActiveAt within the last 15 minutes (last-seen
//                  based; there is no socket-presence claim).
//  - DAU/WAU/MAU = distinct accounts with lastActiveAt in the last
//                  1 / 7 / 30 days. Historical daily actives cannot be
//                  reconstructed from lastActiveAt alone, so the daily
//                  series uses real events (messages/matches/swipes).
//  - "received"  = verified payments only (status COMPLETED or
//                  PARTIALLY_REFUNDED), net of refunds. CREATED is
//                  pending, never revenue. DEPOSIT payments are wallet
//                  top-ups: received cash that creates a member-balance
//                  liability, so "earned revenue" excludes deposits and
//                  counts COINS + PREMIUM purchases only.
//  - liabilities = member wallet USD/coin balances + pending
//                  withdrawals. Game coins are separate, never USD.
import { canAdmin } from './rbac.js';

export const ONLINE_WINDOW_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SERIES_CAP = 20000; // minimal-field rows fetched for daily series
export const EXPORT_CAP = 5000;

export const ANALYTICS_DEFINITIONS = {
  online: 'Accounts with a live connection or seen in the last 15 minutes (lastActiveAt). Deleted accounts are excluded from registration totals.',
  dau: 'Distinct accounts active in the last 24 hours (lastActiveAt).',
  wau: 'Distinct accounts active in the last 7 days (lastActiveAt).',
  mau: 'Distinct accounts active in the last 30 days (lastActiveAt).',
  received: 'Verified payments only (COMPLETED / PARTIALLY_REFUNDED), net of refunds. Pending (CREATED) payments are never counted as received.',
  earnedRevenue: 'Verified COINS + PREMIUM purchases net of refunds. Deposits are excluded: they are member wallet liabilities, not earnings.',
  liabilities: 'Member wallet balances and pending withdrawals owed to members — not revenue.',
  timezone: 'All day boundaries are UTC.',
};

const num = (v) => Number(v || 0);
const round2 = (v) => Math.round(num(v) * 100) / 100;
export const startOfUtcDay = (d) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
export const dayKey = (d) => new Date(d).toISOString().slice(0, 10);

// ---- Date range ------------------------------------------------------
// Accepts ?from=YYYY-MM-DD&to=YYYY-MM-DD (to is inclusive) or full ISO
// datetimes (to exclusive), or ?days=7|30|90. Default: last 30 days.
// Throws { code: 'INVALID_DATE_RANGE' } on anything unparseable,
// inverted, or longer than 366 days.
export function parseDateRange(query = {}, now = new Date()) {
  const fail = () => { const e = new Error('INVALID_DATE_RANGE'); e.code = 'INVALID_DATE_RANGE'; throw e; };
  let from; let to;
  const parseBound = (value, isTo) => {
    if (typeof value !== 'string' || !value.trim()) fail();
    const v = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
      const d = new Date(`${v}T00:00:00.000Z`);
      if (Number.isNaN(d.getTime()) || dayKey(d) !== v) fail();
      return isTo ? new Date(d.getTime() + DAY_MS) : d;
    }
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) fail();
    return d;
  };
  if (query.from !== undefined || query.to !== undefined) {
    to = query.to !== undefined ? parseBound(query.to, true) : new Date(now.getTime() + 1);
    from = query.from !== undefined ? parseBound(query.from, false) : new Date(to.getTime() - 30 * DAY_MS);
  } else if (query.days !== undefined) {
    const days = Number(query.days);
    if (!Number.isInteger(days) || days < 1 || days > 366) fail();
    to = new Date(now.getTime() + 1);
    from = new Date(startOfUtcDay(now).getTime() - (days - 1) * DAY_MS);
  } else {
    to = new Date(now.getTime() + 1);
    from = new Date(startOfUtcDay(now).getTime() - 29 * DAY_MS);
  }
  if (!(from < to) || to.getTime() - from.getTime() > 367 * DAY_MS) fail();
  return { from, to };
}

export const rangeWhere = (range, field = 'createdAt') => ({ [field]: { gte: range.from, lt: range.to } });

// Daily buckets (UTC) covering the range, zero-filled. Ranges longer
// than 92 days bucket by week so payloads stay small.
export function bucketSeries(rows, range, valueOf = () => 1) {
  const days = Math.ceil((range.to - range.from) / DAY_MS);
  const weekly = days > 92;
  const buckets = new Map();
  const keyOf = (d) => {
    const day = startOfUtcDay(new Date(d));
    if (!weekly) return dayKey(day);
    const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS);
    return dayKey(monday);
  };
  for (let t = startOfUtcDay(range.from).getTime(); t < range.to.getTime(); t += DAY_MS) {
    buckets.set(keyOf(new Date(t)), 0);
  }
  for (const row of rows) {
    const key = keyOf(row.at);
    if (buckets.has(key)) buckets.set(key, round2(buckets.get(key) + valueOf(row)));
  }
  return [...buckets.entries()].map(([date, value]) => ({ date, value }));
}

// ---- CSV -------------------------------------------------------------
// Formula-injection safe: cells starting with = + - @ (or tab/CR) are
// prefixed with a single quote so spreadsheets treat them as text.
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
export const toCsv = (headers, rows) =>
  [headers.join(','), ...rows.map((row) => headers.map((h) => csvCell(row[h])).join(','))].join('\r\n') + '\r\n';

// ---- Shared aggregates ----------------------------------------------
const RECEIVED_STATUSES = ['COMPLETED', 'PARTIALLY_REFUNDED'];
async function paymentTotals(db, where = {}) {
  const agg = await db.payment.aggregate({
    where: { ...where, status: { in: RECEIVED_STATUSES } },
    _count: { _all: true },
    _sum: { amountUsd: true, refundedAmountUsd: true },
  });
  const grossUsd = round2(agg._sum.amountUsd);
  const refundedUsd = round2(agg._sum.refundedAmountUsd);
  return {
    count: agg._count._all, grossUsd, refundedUsd,
    netUsd: round2(grossUsd - refundedUsd),
  };
}
const capturedIn = (range) => ({
  OR: [
    { capturedAt: { gte: range.from, lt: range.to } },
    { capturedAt: null, createdAt: { gte: range.from, lt: range.to } },
  ],
});
const sinceWhere = (date) => ({
  OR: [
    { capturedAt: { gte: date } },
    { capturedAt: null, createdAt: { gte: date } },
  ],
});

// ---- Overview ---------------------------------------------------------
export async function getOverview(db, adminRole, range, now = new Date(), registry = null) {
  const today = startOfUtcDay(now);
  const out = {
    generatedAt: now.toISOString(),
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    definitions: ANALYTICS_DEFINITIONS,
    adminRole,
  };
  const jobs = [];

  if (canAdmin(adminRole, 'analyticsUsers')) {
    jobs.push((async () => {
      // Deleted accounts never inflate registration totals (they are
      // reported separately as `deleted`); every other figure is a
      // distinct-account count, so nobody is double-counted.
      const notDeleted = { status: { not: 'DELETED' } };
      const onlineCutoff = new Date(now - ONLINE_WINDOW_MS);
      const socketIds = registry?.onlineUserIds ? registry.onlineUserIds() : [];
      const [total, registeredToday, last7Days, last30Days, inRange, active,
        suspended, banned, deleted, verified, unverified, emailVerified,
        premium, recentlyActive, socketOnlyOnline] = await Promise.all([
        db.user.count({ where: notDeleted }),
        db.user.count({ where: { ...notDeleted, createdAt: { gte: today } } }),
        db.user.count({ where: { ...notDeleted, createdAt: { gte: new Date(now - 7 * DAY_MS) } } }),
        db.user.count({ where: { ...notDeleted, createdAt: { gte: new Date(now - 30 * DAY_MS) } } }),
        db.user.count({ where: { ...notDeleted, ...rangeWhere(range) } }),
        db.user.count({ where: { status: 'ACTIVE' } }),
        db.user.count({ where: { status: 'SUSPENDED' } }),
        db.user.count({ where: { status: 'BANNED' } }),
        db.user.count({ where: { status: 'DELETED' } }),
        db.user.count({ where: { ...notDeleted, verifiedAt: { not: null } } }),
        db.user.count({ where: { ...notDeleted, verifiedAt: null } }),
        db.user.count({ where: { ...notDeleted, emailVerifiedAt: { not: null } } }),
        db.user.count({ where: { status: 'ACTIVE', premiumUntil: { gt: now } } }),
        db.user.count({ where: { status: 'ACTIVE', lastActiveAt: { gte: onlineCutoff } } }),
        // Live-socket members with stale lastActiveAt: exact union,
        // no double-counting (same approach as community stats).
        socketIds.length
          ? db.user.count({
            where: {
              id: { in: socketIds }, status: 'ACTIVE',
              OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: onlineCutoff } }],
            },
          })
          : 0,
      ]);
      out.users = {
        total, registeredToday, last7Days, last30Days,
        registeredThisWeek: last7Days, registeredThisMonth: last30Days,
        inRange, active, suspended, banned, deleted, verified, unverified,
        emailVerified, premium, free: Math.max(active - premium, 0),
        online: recentlyActive + socketOnlyOnline,
      };
    })());
  }

  if (canAdmin(adminRole, 'analyticsEngagement')) {
    jobs.push((async () => {
      const [dau, wau, mau, activeToday, matchesTotal, matchesActive, matchesInRange,
        messagesTotal, messagesInRange, messagesToday, swipesInRange, likesInRange,
        giftsTotal, giftsInRange, giftCoinsInRange] = await Promise.all([
        db.user.count({ where: { lastActiveAt: { gte: new Date(now - DAY_MS) } } }),
        db.user.count({ where: { lastActiveAt: { gte: new Date(now - 7 * DAY_MS) } } }),
        db.user.count({ where: { lastActiveAt: { gte: new Date(now - 30 * DAY_MS) } } }),
        db.user.count({ where: { lastActiveAt: { gte: today } } }),
        db.match.count(),
        db.match.count({ where: { status: 'ACTIVE' } }),
        db.match.count({ where: rangeWhere(range) }),
        db.message.count(),
        db.message.count({ where: rangeWhere(range) }),
        db.message.count({ where: { createdAt: { gte: today } } }),
        db.swipe.count({ where: rangeWhere(range) }),
        db.swipe.count({ where: { ...rangeWhere(range), type: { in: ['LIKE', 'SUPERLIKE'] } } }),
        db.giftTransaction.count(),
        db.giftTransaction.count({ where: rangeWhere(range) }),
        db.giftTransaction.aggregate({ where: rangeWhere(range), _sum: { coins: true } }),
      ]);
      out.engagement = {
        dau, wau, mau, activeToday,
        dauMauRatio: mau > 0 ? round2(dau / mau) : null,
        matches: { total: matchesTotal, active: matchesActive, inRange: matchesInRange },
        messages: { total: messagesTotal, inRange: messagesInRange, today: messagesToday },
        swipes: { inRange: swipesInRange, likesInRange },
        gifts: { total: giftsTotal, inRange: giftsInRange, coinsInRange: giftCoinsInRange._sum.coins || 0 },
      };
    })());
  }

  if (canAdmin(adminRole, 'analyticsReports')) {
    jobs.push((async () => {
      const [open, underReview, resolved, dismissed, inRange, blocksInRange] = await Promise.all([
        db.report.count({ where: { status: 'OPEN' } }),
        db.report.count({ where: { status: 'UNDER_REVIEW' } }),
        db.report.count({ where: { status: 'RESOLVED' } }),
        db.report.count({ where: { status: 'DISMISSED' } }),
        db.report.count({ where: rangeWhere(range) }),
        db.block.count({ where: rangeWhere(range) }),
      ]);
      out.safety = { reports: { open, underReview, resolved, dismissed, inRange }, blocksInRange };
    })());
  }

  if (canAdmin(adminRole, 'analyticsFinance')) {
    jobs.push((async () => {
      const earned = { kind: { in: ['COINS', 'PREMIUM'] } };
      const [total, todayT, weekT, monthT, rangeT, receivedTotal, deposits,
        pendingPayments, pendingWithdrawals, paidWithdrawals] = await Promise.all([
        paymentTotals(db, earned),
        paymentTotals(db, { ...earned, ...sinceWhere(today) }),
        paymentTotals(db, { ...earned, ...sinceWhere(new Date(now - 7 * DAY_MS)) }),
        paymentTotals(db, { ...earned, ...sinceWhere(new Date(now - 30 * DAY_MS)) }),
        paymentTotals(db, { ...earned, ...capturedIn(range) }),
        paymentTotals(db),
        paymentTotals(db, { kind: 'DEPOSIT' }),
        db.payment.aggregate({
          where: { status: 'CREATED' },
          _count: { _all: true }, _sum: { amountUsd: true },
        }),
        db.withdrawalRequest.aggregate({
          where: { status: 'PENDING' },
          _count: { _all: true }, _sum: { coins: true },
        }),
        db.withdrawalRequest.aggregate({
          where: { status: 'PAID' },
          _count: { _all: true }, _sum: { coins: true },
        }),
      ]);
      out.finance = {
        earnedRevenue: { total, today: todayT, last7Days: weekT, last30Days: monthT, inRange: rangeT },
        receivedAllPayments: receivedTotal,
        depositsReceived: deposits,
        pendingPayments: { count: pendingPayments._count._all, amountUsd: round2(pendingPayments._sum.amountUsd) },
        withdrawals: {
          pending: { count: pendingWithdrawals._count._all, coins: pendingWithdrawals._sum.coins || 0 },
          paid: { count: paidWithdrawals._count._all, coins: paidWithdrawals._sum.coins || 0 },
        },
      };
    })());
  }

  if (canAdmin(adminRole, 'analyticsReferrals')) {
    jobs.push((async () => {
      const [referredUsers, referredInRange, rewards, rewardsInRange] = await Promise.all([
        db.user.count({ where: { referredById: { not: null } } }),
        db.user.count({ where: { referredById: { not: null }, ...rangeWhere(range) } }),
        db.walletTransaction.aggregate({
          where: { type: 'REFERRAL_REWARD' },
          _count: { _all: true }, _sum: { amountCoins: true, amountUsdCents: true },
        }),
        db.walletTransaction.aggregate({
          where: { type: 'REFERRAL_REWARD', ...rangeWhere(range) },
          _count: { _all: true }, _sum: { amountCoins: true, amountUsdCents: true },
        }),
      ]);
      const shape = (a) => ({
        count: a._count._all, coins: a._sum.amountCoins || 0,
        usdCents: a._sum.amountUsdCents || 0,
      });
      out.referrals = { referredUsers, referredInRange, rewards: shape(rewards), rewardsInRange: shape(rewardsInRange) };
    })());
  }

  if (canAdmin(adminRole, 'analyticsGame')) {
    jobs.push((async () => {
      const [participants, activeInRange, rewardsInRange, taskRewardsInRange, pendingTasks] = await Promise.all([
        db.gameProfile.count(),
        db.gameLedger.groupBy({ by: ['userId'], where: rangeWhere(range) }),
        db.gameLedger.aggregate({
          where: { ...rangeWhere(range), amount: { gt: 0 } },
          _count: { _all: true }, _sum: { amount: true },
        }),
        db.gameTaskSubmission.aggregate({
          where: { status: 'APPROVED', reviewedAt: { gte: range.from, lt: range.to } },
          _count: { _all: true }, _sum: { reward: true },
        }),
        db.gameTaskSubmission.count({ where: { status: 'PENDING' } }),
      ]);
      out.game = {
        participants,
        activeInRange: activeInRange.length,
        rewardsInRange: { entries: rewardsInRange._count._all, gameCoins: rewardsInRange._sum.amount || 0 },
        taskRewardsInRange: { approved: taskRewardsInRange._count._all, gameCoins: taskRewardsInRange._sum.reward || 0 },
        pendingTaskSubmissions: pendingTasks,
      };
    })());
  }

  await Promise.all(jobs);
  return out;
}

// ---- Registrations ----------------------------------------------------
export function registrationWhere(query, range) {
  const where = { ...rangeWhere(range) };
  if (['ACTIVE', 'SUSPENDED', 'BANNED', 'DELETED'].includes(query.status)) where.status = query.status;
  if (typeof query.country === 'string' && query.country.trim()) {
    where.profile = { is: { country: { equals: query.country.trim(), mode: 'insensitive' } } };
  }
  if (query.verified === 'true') where.verifiedAt = { not: null };
  if (query.verified === 'false') where.verifiedAt = null;
  if (query.premium === 'true') where.premiumUntil = { gt: new Date() };
  if (query.premium === 'false') where.OR = [{ premiumUntil: null }, { premiumUntil: { lte: new Date() } }];
  if (typeof query.search === 'string' && query.search.trim()) {
    const term = query.search.trim();
    where.AND = [{
      OR: [
        { email: { contains: term, mode: 'insensitive' } },
        { profile: { is: { displayName: { contains: term, mode: 'insensitive' } } } },
      ],
    }];
  }
  return where;
}

const serializeRegistration = (u, now) => ({
  id: u.id, email: u.email,
  displayName: u.profile?.displayName || null,
  country: u.profile?.country || null,
  city: u.profile?.city || null,
  status: u.status,
  verified: Boolean(u.verifiedAt),
  emailVerified: Boolean(u.emailVerifiedAt),
  premium: Boolean(u.premiumUntil && u.premiumUntil > now),
  premiumUntil: u.premiumUntil,
  referred: Boolean(u.referredById),
  lastActiveAt: u.lastActiveAt,
  createdAt: u.createdAt,
});

export async function getRegistrations(db, query, range, now = new Date()) {
  const where = registrationWhere(query, range);
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const [users, total, seriesRows, byCountry] = await Promise.all([
    db.user.findMany({
      where, orderBy: { createdAt: 'desc' }, take: limit, skip: offset,
      select: {
        id: true, email: true, status: true, verifiedAt: true, emailVerifiedAt: true,
        premiumUntil: true, referredById: true, lastActiveAt: true, createdAt: true,
        profile: { select: { displayName: true, country: true, city: true } },
      },
    }),
    db.user.count({ where }),
    db.user.findMany({
      where, orderBy: { createdAt: 'asc' }, take: SERIES_CAP,
      select: { createdAt: true },
    }),
    db.profile.groupBy({
      by: ['country'],
      where: { user: where },
      _count: { _all: true },
      orderBy: { _count: { country: 'desc' } },
      take: 50,
    }),
  ]);
  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    total, limit, offset,
    users: users.map((u) => serializeRegistration(u, now)),
    series: bucketSeries(seriesRows.map((r) => ({ at: r.createdAt })), range),
    seriesTruncated: seriesRows.length >= SERIES_CAP,
    byCountry: byCountry.map((r) => ({ country: r.country || 'Unknown', count: r._count._all })),
  };
}

// ---- Subscriptions ------------------------------------------------------
export async function getSubscriptions(db, range, now = new Date()) {
  const in7 = new Date(now.getTime() + 7 * DAY_MS);
  const in30 = new Date(now.getTime() + 30 * DAY_MS);
  const [byStatus, byPlan, active, expiring7, expiring30, newInRange,
    premiumUsers, activeUsers, recent] = await Promise.all([
    db.subscription.groupBy({ by: ['status'], _count: { _all: true } }),
    db.subscription.groupBy({
      by: ['planId'],
      where: { status: 'ACTIVE', currentPeriodEnd: { gt: now } },
      _count: { _all: true },
    }),
    db.subscription.count({ where: { status: 'ACTIVE', currentPeriodEnd: { gt: now } } }),
    db.subscription.count({ where: { status: 'ACTIVE', currentPeriodEnd: { gt: now, lte: in7 } } }),
    db.subscription.count({ where: { status: 'ACTIVE', currentPeriodEnd: { gt: now, lte: in30 } } }),
    db.subscription.count({ where: rangeWhere(range) }),
    db.user.count({ where: { status: 'ACTIVE', premiumUntil: { gt: now } } }),
    db.user.count({ where: { status: 'ACTIVE' } }),
    db.subscription.findMany({
      orderBy: { createdAt: 'desc' }, take: 50,
      select: {
        id: true, planId: true, status: true, startsAt: true,
        currentPeriodEnd: true, cancelledAt: true, createdAt: true,
        user: { select: { email: true, profile: { select: { displayName: true, country: true } } } },
      },
    }),
  ]);
  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
    activeByPlan: byPlan.map((r) => ({ planId: r.planId, active: r._count._all })),
    active, expiringWithin7Days: expiring7, expiringWithin30Days: expiring30,
    newInRange, premiumUsers, activeUsers,
    premiumShareOfActive: activeUsers > 0 ? round2(premiumUsers / activeUsers) : null,
    recent: recent.map((s) => ({
      id: s.id, planId: s.planId, status: s.status, startsAt: s.startsAt,
      currentPeriodEnd: s.currentPeriodEnd, cancelledAt: s.cancelledAt,
      createdAt: s.createdAt, email: s.user?.email || null,
      displayName: s.user?.profile?.displayName || null,
      country: s.user?.profile?.country || null,
    })),
  };
}

// ---- Financial -----------------------------------------------------------
export async function getFinancial(db, range, now = new Date()) {
  const [byProviderStatus, byKindStatus, wallets, positiveWallets, gameCoins,
    withdrawalsByStatus, seriesRows] = await Promise.all([
    db.payment.groupBy({
      by: ['provider', 'status'],
      _count: { _all: true },
      _sum: { amountUsd: true, refundedAmountUsd: true },
    }),
    db.payment.groupBy({
      by: ['kind', 'status'],
      _count: { _all: true },
      _sum: { amountUsd: true, refundedAmountUsd: true },
    }),
    db.wallet.aggregate({
      _sum: { balanceUsdCents: true, pendingUsdCents: true, balanceCoins: true },
      _count: { _all: true },
    }),
    db.wallet.aggregate({
      where: { balanceUsdCents: { gt: 0 } },
      _sum: { balanceUsdCents: true },
    }),
    db.gameProfile.aggregate({ _sum: { balance: true } }),
    db.withdrawalRequest.groupBy({
      by: ['status'], _count: { _all: true }, _sum: { coins: true },
    }),
    db.payment.findMany({
      where: { status: { in: RECEIVED_STATUSES }, ...capturedIn(range) },
      orderBy: { createdAt: 'asc' }, take: SERIES_CAP,
      select: { kind: true, amountUsd: true, refundedAmountUsd: true, capturedAt: true, createdAt: true },
    }),
  ]);

  const fold = (rows, key) => {
    const map = new Map();
    for (const row of rows) {
      const name = row[key];
      if (!map.has(name)) {
        map.set(name, {
          [key]: name, receivedCount: 0, receivedGrossUsd: 0, refundsUsd: 0,
          receivedNetUsd: 0, pendingCount: 0, pendingUsd: 0,
          failedCount: 0, fullyRefundedCount: 0, _receivedRefunds: 0,
        });
      }
      const entry = map.get(name);
      const amount = num(row._sum.amountUsd);
      const refunded = num(row._sum.refundedAmountUsd);
      if (RECEIVED_STATUSES.includes(row.status)) {
        entry.receivedCount += row._count._all;
        entry.receivedGrossUsd = round2(entry.receivedGrossUsd + amount);
        entry.refundsUsd = round2(entry.refundsUsd + refunded);
        entry._receivedRefunds = round2(entry._receivedRefunds + refunded);
      } else if (row.status === 'CREATED') {
        entry.pendingCount += row._count._all;
        entry.pendingUsd = round2(entry.pendingUsd + amount);
      } else if (row.status === 'FAILED') {
        entry.failedCount += row._count._all;
      } else if (row.status === 'REFUNDED') {
        entry.fullyRefundedCount += row._count._all;
        entry.refundsUsd = round2(entry.refundsUsd + refunded);
      }
    }
    // Net received excludes fully-refunded rows entirely (their cash
    // came back); refundsUsd reports every refunded dollar.
    return [...map.values()]
      .map(({ _receivedRefunds, ...entry }) => ({
        ...entry,
        receivedNetUsd: round2(entry.receivedGrossUsd - _receivedRefunds),
      }))
      .sort((a, b) => b.receivedNetUsd - a.receivedNetUsd);
  };

  const pendingWithdrawals = withdrawalsByStatus.find((r) => r.status === 'PENDING');
  return {
    generatedAt: now.toISOString(),
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    definitions: ANALYTICS_DEFINITIONS,
    byProvider: fold(byProviderStatus, 'provider'),
    byKind: fold(byKindStatus, 'kind'),
    liabilities: {
      walletUsdCentsOutstanding: positiveWallets._sum.balanceUsdCents || 0,
      walletUsdCentsNetIncludingDebt: wallets._sum.balanceUsdCents || 0,
      pendingDepositUsdCents: wallets._sum.pendingUsdCents || 0,
      coinsOutstanding: wallets._sum.balanceCoins || 0,
      wallets: wallets._count._all,
      pendingWithdrawalCoins: pendingWithdrawals?._sum.coins || 0,
      pendingWithdrawals: pendingWithdrawals?._count._all || 0,
      gameCoinsOutstanding: gameCoins._sum.balance || 0,
    },
    withdrawalsByStatus: withdrawalsByStatus.map((r) => ({
      status: r.status, count: r._count._all, coins: r._sum.coins || 0,
    })),
    receivedSeries: bucketSeries(
      seriesRows.map((r) => ({ at: r.capturedAt || r.createdAt, net: num(r.amountUsd) - num(r.refundedAmountUsd) })),
      range, (r) => r.net),
    earnedSeries: bucketSeries(
      seriesRows.filter((r) => r.kind !== 'DEPOSIT')
        .map((r) => ({ at: r.capturedAt || r.createdAt, net: num(r.amountUsd) - num(r.refundedAmountUsd) })),
      range, (r) => r.net),
    seriesTruncated: seriesRows.length >= SERIES_CAP,
  };
}

// ---- Engagement series ---------------------------------------------------
export async function getEngagement(db, range, now = new Date(), adminRole = 'SUPER_ADMIN') {
  const minimal = (model, where = {}) => model.findMany({
    where: { ...rangeWhere(range), ...where },
    orderBy: { createdAt: 'asc' }, take: SERIES_CAP, select: { createdAt: true },
  });
  const [overview, messages, matches, swipes, registrations] = await Promise.all([
    getOverview(db, adminRole, range, now),
    minimal(db.message), minimal(db.match), minimal(db.swipe), minimal(db.user),
  ]);
  const toSeries = (rows) => bucketSeries(rows.map((r) => ({ at: r.createdAt })), range);
  return {
    generatedAt: now.toISOString(),
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    definitions: ANALYTICS_DEFINITIONS,
    engagement: overview.engagement,
    users: overview.users,
    series: {
      registrations: toSeries(registrations),
      messages: toSeries(messages),
      matches: toSeries(matches),
      swipes: toSeries(swipes),
    },
    seriesTruncated: [messages, matches, swipes, registrations]
      .some((rows) => rows.length >= SERIES_CAP),
    note: 'DAU/WAU/MAU are lastActiveAt-based. Daily series show real events; past daily actives cannot be reconstructed from lastActiveAt alone.',
  };
}

// ---- Geography -------------------------------------------------------------
export async function getGeography(db, range, now = new Date()) {
  const [totalUsers, byCountry, premiumByCountry, newByCountry, withCountry] = await Promise.all([
    db.user.count(),
    db.profile.groupBy({
      by: ['country'], where: { country: { not: null } },
      _count: { _all: true }, orderBy: { _count: { country: 'desc' } }, take: 100,
    }),
    db.profile.groupBy({
      by: ['country'],
      where: { country: { not: null }, user: { status: 'ACTIVE', premiumUntil: { gt: now } } },
      _count: { _all: true },
    }),
    db.profile.groupBy({
      by: ['country'],
      where: { country: { not: null }, user: rangeWhere(range) },
      _count: { _all: true },
    }),
    db.profile.count({ where: { country: { not: null } } }),
  ]);
  const lookup = (rows) => new Map(rows.map((r) => [r.country, r._count._all]));
  const premium = lookup(premiumByCountry);
  const fresh = lookup(newByCountry);
  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    totalUsers,
    unknownCountry: Math.max(totalUsers - withCountry, 0),
    countries: byCountry.map((r) => ({
      country: r.country,
      users: r._count._all,
      share: totalUsers > 0 ? round2(r._count._all / totalUsers) : null,
      premiumUsers: premium.get(r.country) || 0,
      newInRange: fresh.get(r.country) || 0,
    })),
  };
}

// ---- Live activity feed ------------------------------------------------------
// Recent real events, role-filtered. Message bodies and payout details
// are never included.
export async function getActivity(db, adminRole, { limit = 50, since = null } = {}) {
  const take = Math.min(Math.max(Number(limit) || 50, 1), 100);
  const sinceWhere2 = since ? { createdAt: { gt: since } } : {};
  const jobs = [];
  const push = (promise) => jobs.push(promise);
  const person = { select: { email: true, profile: { select: { displayName: true, country: true } } } };
  const who = (u) => u?.profile?.displayName || u?.email || 'member';

  if (canAdmin(adminRole, 'analyticsUsers')) {
    push(db.user.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, email: true, createdAt: true, profile: { select: { displayName: true, country: true } } },
    }).then((rows) => rows.map((u) => ({
      type: 'registration', at: u.createdAt,
      title: `New registration: ${who(u)}`,
      detail: [u.email, u.profile?.country].filter(Boolean).join(' · '),
    }))));
    push(db.match.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, createdAt: true, userA: person, userB: person },
    }).then((rows) => rows.map((m) => ({
      type: 'match', at: m.createdAt,
      title: `New match: ${who(m.userA)} + ${who(m.userB)}`, detail: '',
    }))));
    push(db.message.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, createdAt: true, sender: person },
    }).then((rows) => rows.map((m) => ({
      type: 'message', at: m.createdAt,
      title: `Message sent by ${who(m.sender)}`, detail: 'Message content is not shown in analytics.',
    }))));
    push(db.giftTransaction.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, createdAt: true, giftName: true, coins: true, sender: person, recipient: person },
    }).then((rows) => rows.map((g) => ({
      type: 'gift', at: g.createdAt,
      title: `Gift: ${g.giftName} (${g.coins} coins)`,
      detail: `${who(g.sender)} → ${who(g.recipient)}`,
    }))));
  }
  if (canAdmin(adminRole, 'analyticsReports')) {
    push(db.report.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, createdAt: true, reason: true, status: true, reporter: person, target: person },
    }).then((rows) => rows.map((r) => ({
      type: 'report', at: r.createdAt,
      title: `Report (${r.reason}) — ${r.status}`,
      detail: `${who(r.reporter)} reported ${who(r.target)}`,
    }))));
  }
  if (canAdmin(adminRole, 'analyticsFinance')) {
    push(db.payment.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: {
        id: true, createdAt: true, capturedAt: true, kind: true, provider: true,
        status: true, amountUsd: true, user: person,
      },
    }).then((rows) => rows.map((p) => ({
      type: 'payment', at: p.capturedAt || p.createdAt,
      title: `Payment ${p.status}: ${p.kind} via ${p.provider} — USD ${num(p.amountUsd).toFixed(2)}`,
      detail: who(p.user),
    }))));
    push(db.withdrawalRequest.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, createdAt: true, coins: true, method: true, status: true, user: person },
    }).then((rows) => rows.map((w) => ({
      type: 'withdrawal', at: w.createdAt,
      title: `Withdrawal ${w.status}: ${w.coins} coins via ${w.method}`,
      detail: who(w.user),
    }))));
    push(db.subscription.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, createdAt: true, planId: true, status: true, user: person },
    }).then((rows) => rows.map((s) => ({
      type: 'subscription', at: s.createdAt,
      title: `Subscription ${s.status}: ${s.planId}`, detail: who(s.user),
    }))));
  }
  if (canAdmin(adminRole, 'analyticsGame')) {
    push(db.gameTaskSubmission.findMany({
      where: sinceWhere2, orderBy: { createdAt: 'desc' }, take,
      select: { id: true, createdAt: true, taskId: true, status: true, reward: true, user: person },
    }).then((rows) => rows.map((t) => ({
      type: 'game_task', at: t.createdAt,
      title: `Game task ${t.status}: ${t.taskId} (${t.reward} game coins)`,
      detail: who(t.user),
    }))));
  }
  const groups = await Promise.all(jobs);
  const events = groups.flat()
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, take);
  return { generatedAt: new Date().toISOString(), events };
}

// ---- CSV exports -------------------------------------------------------------
export const EXPORT_DATASETS = {
  registrations: 'analyticsRegistrations',
  subscriptions: 'analyticsSubscriptions',
  payments: 'analyticsFinancial',
  withdrawals: 'analyticsFinancial',
  geography: 'analyticsGeography',
};

export async function buildExport(db, dataset, query, range, now = new Date()) {
  if (dataset === 'registrations') {
    const where = registrationWhere(query, range);
    const users = await db.user.findMany({
      where, orderBy: { createdAt: 'desc' }, take: EXPORT_CAP,
      select: {
        id: true, email: true, status: true, verifiedAt: true, emailVerifiedAt: true,
        premiumUntil: true, referredById: true, lastActiveAt: true, createdAt: true,
        profile: { select: { displayName: true, country: true, city: true } },
      },
    });
    const headers = ['id', 'email', 'displayName', 'country', 'city', 'status',
      'verified', 'emailVerified', 'premium', 'referred', 'lastActiveAt', 'createdAt'];
    return { headers, rows: users.map((u) => serializeRegistration(u, now)) };
  }
  if (dataset === 'subscriptions') {
    const rows = await db.subscription.findMany({
      where: rangeWhere(range), orderBy: { createdAt: 'desc' }, take: EXPORT_CAP,
      select: {
        id: true, planId: true, status: true, startsAt: true, currentPeriodEnd: true,
        cancelledAt: true, createdAt: true,
        user: { select: { email: true, profile: { select: { country: true } } } },
      },
    });
    const headers = ['id', 'email', 'country', 'planId', 'status', 'startsAt', 'currentPeriodEnd', 'cancelledAt', 'createdAt'];
    return {
      headers,
      rows: rows.map((s) => ({
        id: s.id, email: s.user?.email || '', country: s.user?.profile?.country || '',
        planId: s.planId, status: s.status, startsAt: s.startsAt,
        currentPeriodEnd: s.currentPeriodEnd, cancelledAt: s.cancelledAt,
        createdAt: s.createdAt,
      })),
    };
  }
  if (dataset === 'payments') {
    const rows = await db.payment.findMany({
      where: rangeWhere(range), orderBy: { createdAt: 'desc' }, take: EXPORT_CAP,
      select: {
        id: true, kind: true, provider: true, status: true, amountUsd: true,
        refundedAmountUsd: true, currency: true, chargedAmount: true, chargedCurrency: true,
        packageId: true, planId: true, coins: true, capturedAt: true, refundedAt: true,
        createdAt: true, user: { select: { email: true } },
      },
    });
    const headers = ['id', 'email', 'kind', 'provider', 'status', 'amountUsd',
      'refundedAmountUsd', 'currency', 'chargedAmount', 'chargedCurrency',
      'packageId', 'planId', 'coins', 'capturedAt', 'refundedAt', 'createdAt'];
    return {
      headers,
      rows: rows.map((p) => ({
        id: p.id, email: p.user?.email || '', kind: p.kind, provider: p.provider,
        status: p.status,
        amountUsd: num(p.amountUsd).toFixed(2),
        refundedAmountUsd: num(p.refundedAmountUsd).toFixed(2),
        currency: p.currency,
        chargedAmount: p.chargedAmount === null || p.chargedAmount === undefined
          ? '' : num(p.chargedAmount).toFixed(2),
        chargedCurrency: p.chargedCurrency, packageId: p.packageId,
        planId: p.planId, coins: p.coins, capturedAt: p.capturedAt,
        refundedAt: p.refundedAt, createdAt: p.createdAt,
      })),
    };
  }
  if (dataset === 'withdrawals') {
    // Payout destination details are deliberately excluded from exports.
    const rows = await db.withdrawalRequest.findMany({
      where: rangeWhere(range), orderBy: { createdAt: 'desc' }, take: EXPORT_CAP,
      select: {
        id: true, coins: true, method: true, status: true,
        reviewedAt: true, createdAt: true, updatedAt: true,
        user: { select: { email: true } },
      },
    });
    const headers = ['id', 'email', 'coins', 'method', 'status', 'reviewedAt', 'createdAt', 'updatedAt'];
    return {
      headers,
      rows: rows.map((w) => ({
        id: w.id, email: w.user?.email || '', coins: w.coins, method: w.method,
        status: w.status, reviewedAt: w.reviewedAt, createdAt: w.createdAt,
        updatedAt: w.updatedAt,
      })),
    };
  }
  if (dataset === 'geography') {
    const geo = await getGeography(db, range, now);
    const headers = ['country', 'users', 'share', 'premiumUsers', 'newInRange'];
    return {
      headers,
      rows: [...geo.countries, {
        country: 'Unknown', users: geo.unknownCountry,
        share: geo.totalUsers > 0 ? round2(geo.unknownCountry / geo.totalUsers) : null,
        premiumUsers: '', newInRange: '',
      }],
    };
  }
  const error = new Error('UNKNOWN_EXPORT_DATASET');
  error.code = 'UNKNOWN_EXPORT_DATASET';
  throw error;
}
