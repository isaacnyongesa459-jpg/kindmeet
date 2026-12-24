import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  GAME_UPGRADES, DEFAULT_LEAGUE_THRESHOLDS, DEFAULT_DAILY_REWARDS,
  resolveGameConfig, leagueFor, coinsPerTapFor, profitPerHourFor,
  dailyLimitFor, pendingAutoFor, gameTasks, getGameState, tap, claimAuto,
  buyUpgrade, listTasks, submitTask, claimDaily, getLeaderboard, getFriends,
  updateGameConfig, listGameSubmissions, approveSubmission, rejectSubmission,
  setGameSuspended, getGameStats, gameConfigSchema, tapSchema,
} from '../src/services/game.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-24T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

// In-memory stand-in for the Prisma surface the game uses, with the same
// conditional updateMany (count 0 on guard mismatch), unique-key (P2002)
// and transaction rollback behaviour as the real database.
function fakeDb({ users = [], config = null } = {}) {
  let seq = 0;
  let state = {
    users: new Map(users.map((u) => [u.id, {
      status: 'ACTIVE', role: 'MEMBER', referralCode: null, referredById: null,
      createdAt: NOW, profile: { displayName: u.id, city: 'Nairobi' }, photos: [], ...u,
    }])),
    profiles: new Map(), ledger: [], submissions: [],
    notifications: [], walletTransactions: [], config,
  };
  const uniqueError = () => { const e = new Error('unique'); e.code = 'P2002'; return e; };
  const matches = (row, where = {}) => Object.entries(where).every(([key, cond]) => {
    const value = row[key];
    if (cond === null) return value === null || value === undefined;
    if (cond instanceof Date) return value && new Date(value).getTime() === cond.getTime();
    if (typeof cond === 'object') {
      if (cond.gte !== undefined && !(value >= cond.gte)) return false;
      if (cond.lte !== undefined && !(value <= cond.lte)) return false;
      if (cond.gt !== undefined && !(value > cond.gt)) return false;
      if (cond.lt !== undefined && !(value < cond.lt)) return false;
      if (cond.in !== undefined && !cond.in.includes(value)) return false;
      if (cond.not !== undefined && value === cond.not) return false;
      return true;
    }
    return value === cond;
  });
  const applyData = (row, data) => {
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === 'object' && !(value instanceof Date)) {
        if (value.increment !== undefined) row[key] = (row[key] || 0) + value.increment;
        else if (value.decrement !== undefined) row[key] = (row[key] || 0) - value.decrement;
      } else row[key] = value;
    }
    row.updatedAt = new Date();
    return row;
  };
  const sortRows = (rows, orderBy) => {
    if (!orderBy) return rows;
    const [field, dir] = Object.entries(orderBy)[0];
    return rows.sort((a, b) => (dir === 'desc' ? -1 : 1)
      * (a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0));
  };
  const findMany = (rows) => async ({ where = {}, orderBy, take, include } = {}) => {
    let out = sortRows(rows().filter((r) => matches(r, where)), orderBy);
    if (take) out = out.slice(0, take);
    return out.map((r) => (include?.user
      ? { ...r, user: state.users.get(r.userId) || null } : r));
  };
  const profileDefaults = (userId) => ({
    id: `gp-${userId}`, userId, balance: 0, totalEarned: 0, perTapLevel: 0,
    autoLevel: 0, dailyLimitLevel: 0, multiplierLevel: 0, streak: 0,
    lastClaimDate: null, dailyDateKey: null, dailyEarned: 0, lastAutoAt: null,
    suspended: false, createdAt: NOW, updatedAt: NOW,
  });
  const db = {
    get state() { return state; },
    seedProfile(userId, patch = {}) {
      const profile = { ...profileDefaults(userId), ...patch };
      state.profiles.set(userId, profile);
      return profile;
    },
    $transaction: async (fn) => {
      const snapshot = structuredClone(state);
      try { return await fn(db); } catch (error) { state = snapshot; throw error; }
    },
    gameConfig: {
      findUnique: async () => state.config,
      upsert: async ({ update, create }) => {
        state.config = state.config
          ? { ...state.config, ...update, updatedAt: new Date() }
          : {
            id: 1, enabled: true, basePerTap: 1, dailyTapLimit: 1000,
            followTaskReward: 100, dailyTaskReward: 20, referralBonus: 100,
            leagueThresholds: null, dailyRewards: null, ...create, updatedAt: new Date(),
          };
        return state.config;
      },
    },
    gameProfile: {
      upsert: async ({ where, create }) => {
        if (!state.profiles.has(where.userId)) {
          state.profiles.set(where.userId, { ...profileDefaults(where.userId), ...create });
        }
        return state.profiles.get(where.userId);
      },
      findUnique: async ({ where }) => [...state.profiles.values()].find((p) =>
        (where.userId && p.userId === where.userId) || (where.id && p.id === where.id)) || null,
      update: async ({ where, data }) => {
        const profile = [...state.profiles.values()].find((p) =>
          (where.userId && p.userId === where.userId) || (where.id && p.id === where.id));
        if (!profile) { const e = new Error('not found'); e.code = 'P2025'; throw e; }
        return applyData(profile, data);
      },
      updateMany: async ({ where, data }) => {
        const rows = [...state.profiles.values()].filter((p) => matches(p, where));
        rows.forEach((p) => applyData(p, data));
        return { count: rows.length };
      },
      findMany: findMany(() => [...state.profiles.values()]),
      count: async ({ where = {} } = {}) =>
        [...state.profiles.values()].filter((p) => matches(p, where)).length,
      aggregate: async ({ where = {}, _sum }) => {
        const rows = [...state.profiles.values()].filter((p) => matches(p, where));
        return {
          _sum: Object.fromEntries(Object.keys(_sum).map((f) => [
            f, rows.reduce((sum, r) => sum + (r[f] || 0), 0),
          ])),
        };
      },
    },
    gameLedger: {
      findUnique: async ({ where }) =>
        state.ledger.find((l) => l.ref === where.ref) || null,
      create: async ({ data }) => {
        if (state.ledger.some((l) => l.ref === data.ref)) throw uniqueError();
        const entry = { id: `gl${++seq}`, createdAt: NOW, metadata: null, ...data };
        state.ledger.push(entry);
        return entry;
      },
      aggregate: async ({ where = {}, _sum }) => {
        const rows = state.ledger.filter((l) => matches(l, where));
        return {
          _sum: Object.fromEntries(Object.keys(_sum).map((f) => [
            f, rows.reduce((sum, r) => sum + (r[f] || 0), 0),
          ])),
        };
      },
      groupBy: async ({ where = {}, _sum, take }) => {
        const groups = new Map();
        for (const row of state.ledger.filter((l) => matches(l, where))) {
          const group = groups.get(row.userId) || { userId: row.userId, _sum: { amount: 0 } };
          group._sum.amount += row.amount;
          groups.set(row.userId, group);
        }
        const out = [...groups.values()].sort((a, b) => b._sum.amount - a._sum.amount);
        return take ? out.slice(0, take) : out;
      },
    },
    gameTaskSubmission: {
      findUnique: async ({ where }) => state.submissions.find((s) =>
        (where.id && s.id === where.id)
        || (where.userId_taskId_dateKey
          && s.userId === where.userId_taskId_dateKey.userId
          && s.taskId === where.userId_taskId_dateKey.taskId
          && s.dateKey === where.userId_taskId_dateKey.dateKey)) || null,
      create: async ({ data }) => {
        if (state.submissions.some((s) => s.userId === data.userId
          && s.taskId === data.taskId && s.dateKey === data.dateKey)) throw uniqueError();
        const submission = {
          id: `sub${++seq}`, status: 'PENDING', reviewedById: null,
          reviewedAt: null, createdAt: NOW, updatedAt: NOW, ...data,
        };
        state.submissions.push(submission);
        return submission;
      },
      update: async ({ where, data }) => {
        const submission = state.submissions.find((s) => s.id === where.id);
        return applyData(submission, data);
      },
      updateMany: async ({ where, data }) => {
        const rows = state.submissions.filter((s) => matches(s, where));
        rows.forEach((s) => applyData(s, data));
        return { count: rows.length };
      },
      findMany: findMany(() => state.submissions),
      count: async ({ where = {} } = {}) =>
        state.submissions.filter((s) => matches(s, where)).length,
    },
    user: {
      findUnique: async ({ where }) => state.users.get(where.id) || null,
      update: async ({ where, data }) => {
        if (data.referralCode && [...state.users.values()].some(
          (u) => u.id !== where.id && u.referralCode === data.referralCode,
        )) throw uniqueError();
        return applyData(state.users.get(where.id), data);
      },
      findMany: findMany(() => [...state.users.values()]),
    },
    walletTransaction: {
      aggregate: async ({ where = {}, _sum }) => {
        const rows = state.walletTransactions.filter((t) => matches(t, where));
        return {
          _sum: Object.fromEntries(Object.keys(_sum).map((f) => [
            f, rows.reduce((sum, r) => sum + (r[f] || 0), 0),
          ])),
        };
      },
    },
    notification: { create: async ({ data }) => state.notifications.push(data) },
  };
  return db;
}

const twoUsers = (config = null) => fakeDb({
  config,
  users: [
    { id: 'u1', profile: { displayName: 'Amina', city: 'Kitale' } },
    {
      id: 'u2', profile: { displayName: 'Brian', city: 'Nakuru' },
      photos: [{ publicUrl: 'https://example.com/brian.jpg', isPrimary: true }],
    },
  ],
});

test('catalogues, defaults, derived stats and leagues', () => {
  const config = resolveGameConfig(null);
  assert.deepEqual(
    [config.enabled, config.basePerTap, config.dailyTapLimit,
      config.followTaskReward, config.dailyTaskReward, config.referralBonus],
    [true, 1, 1000, 100, 20, 100]);
  assert.deepEqual(config.leagueThresholds, DEFAULT_LEAGUE_THRESHOLDS);
  assert.deepEqual(config.dailyRewards, DEFAULT_DAILY_REWARDS);
  // Malformed stored JSON falls back to defaults.
  assert.deepEqual(
    resolveGameConfig({ leagueThresholds: [0, 5], dailyRewards: 'x' }).leagueThresholds,
    DEFAULT_LEAGUE_THRESHOLDS);

  const profile = {
    perTapLevel: 3, autoLevel: 2, dailyLimitLevel: 1, multiplierLevel: 1,
    lastAutoAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
  };
  assert.equal(coinsPerTapFor(config, profile), 8); // (1+3) x2
  assert.equal(profitPerHourFor(profile), 10);
  assert.equal(dailyLimitFor(config, profile), 1250);
  assert.equal(pendingAutoFor(profile, NOW), 80); // capped at 8 hours
  assert.equal(pendingAutoFor({ ...profile, autoLevel: 0 }, NOW), 0);

  assert.deepEqual(
    GAME_UPGRADES.map((u) => [u.id, u.priceFor(0), u.priceFor(1), u.maxLevel]),
    [['per-tap', 50, 200, 50], ['auto', 100, 400, 50],
      ['daily-limit', 75, 300, 50], ['multiplier', 300, 1200, 4]]);

  const league = leagueFor(config, 1250);
  assert.equal(league.name, 'Silver');
  assert.equal(league.nextName, 'Gold');
  assert.equal(league.progressPercent, 50);
  assert.equal(leagueFor(config, 999999).progressPercent, 100);
  assert.equal(leagueFor(config, 0).name, 'Bronze');

  const { follow, daily } = gameTasks(config);
  assert.deepEqual(follow.map((t) => t.id), [
    'follow-telegram', 'follow-whatsapp', 'follow-instagram',
    'follow-facebook', 'follow-tiktok', 'follow-x',
  ]);
  assert.deepEqual(daily.map((t) => t.id), [
    'daily-telegram', 'daily-whatsapp', 'daily-instagram',
    'daily-facebook', 'daily-tiktok', 'daily-x',
  ]);
  assert.ok(follow.every((t) => t.reward === 100 && t.url.startsWith('https://')));
  assert.ok(daily.every((t) => t.reward === 20 && t.instructions.length > 20));
  assert.equal(follow[0].url, 'https://t.me/kindmeetlove');
  assert.equal(follow[5].url, 'https://x.com/kindmeetlove');
  assert.equal(tapSchema.safeParse({ count: 51, idempotencyKey: 'tap-key-1' }).success, false);
  assert.equal(tapSchema.safeParse({ count: 50, idempotencyKey: 'tap-key-1' }).success, true);
});

test('state auto-creates profile and reports league/upgrades/user', async () => {
  const db = twoUsers();
  const state = await getGameState(db, { userId: 'u1', now: NOW });
  assert.equal(state.enabled, true);
  assert.equal(state.profile.balance, 0);
  assert.equal(state.profile.coinsPerTap, 1);
  assert.equal(state.profile.dailyLimit, 1000);
  assert.equal(state.profile.pendingAuto, 0);
  assert.equal(state.league.name, 'Bronze');
  assert.equal(state.leagues.length, 7);
  assert.equal(state.upgrades.length, 4);
  assert.equal(state.upgrades[0].price, 50);
  assert.deepEqual(state.dailyRewards, DEFAULT_DAILY_REWARDS);
  assert.equal(state.claimedToday, false);
  assert.deepEqual(state.user, {
    id: 'u1', displayName: 'Amina', city: 'Kitale', avatarUrl: null,
  });
  assert.ok(db.state.profiles.get('u1').lastAutoAt); // auto clock started
});

test('tap: credit + ledger, duplicate key, daily cap, next-day reset', async () => {
  const db = twoUsers({ dailyTapLimit: 10 });
  const first = await tap(db, {
    userId: 'u1', count: 4, idempotencyKey: 'tap-key-1', now: NOW,
  });
  assert.deepEqual(
    [first.credited, first.balance, first.dailyEarned, first.duplicate],
    [4, 4, 4, false]);
  assert.equal(db.state.ledger.length, 1);
  assert.equal(db.state.ledger[0].type, 'TAP');
  assert.equal(db.state.ledger[0].balanceAfter, 4);
  assert.equal(db.state.ledger[0].ref, 'tap:u1:tap-key-1');

  const dup = await tap(db, {
    userId: 'u1', count: 4, idempotencyKey: 'tap-key-1', now: NOW,
  });
  assert.deepEqual([dup.credited, dup.balance, dup.duplicate], [0, 4, true]);
  assert.equal(db.state.ledger.length, 1);

  // Partial credit up to the cap, then the cap blocks further taps.
  const capped = await tap(db, {
    userId: 'u1', count: 4, idempotencyKey: 'tap-key-2', now: NOW,
  });
  assert.deepEqual([capped.credited, capped.dailyEarned], [4, 8]);
  const partial = await tap(db, {
    userId: 'u1', count: 4, idempotencyKey: 'tap-key-2b', now: NOW,
  });
  assert.deepEqual([partial.credited, partial.dailyEarned], [2, 10]);
  await assert.rejects(
    tap(db, { userId: 'u1', count: 1, idempotencyKey: 'tap-key-3', now: NOW }),
    (e) => e.code === 'DAILY_LIMIT_REACHED' && e.details.dailyLimit === 10);
  assert.equal(db.state.profiles.get('u1').balance, 10);

  const nextDay = await tap(db, {
    userId: 'u1', count: 1, idempotencyKey: 'tap-key-4',
    now: new Date(NOW.getTime() + DAY),
  });
  assert.deepEqual([nextDay.credited, nextDay.dailyEarned, nextDay.balance], [1, 1, 11]);
});

test('upgrades: conditional debit, insufficient, max level, duplicate', async () => {
  const db = twoUsers();
  db.seedProfile('u1', { balance: 250, totalEarned: 250 });
  const bought = await buyUpgrade(db, {
    userId: 'u1', upgradeId: 'per-tap', idempotencyKey: 'up-key-1', now: NOW,
  });
  assert.deepEqual([bought.level, bought.price, bought.balance], [1, 50, 200]);
  assert.equal(bought.profile.coinsPerTap, 2);
  assert.equal(db.state.ledger[0].type, 'UPGRADE');
  assert.equal(db.state.ledger[0].amount, -50);

  const dup = await buyUpgrade(db, {
    userId: 'u1', upgradeId: 'per-tap', idempotencyKey: 'up-key-1', now: NOW,
  });
  assert.equal(dup.duplicate, true);
  assert.equal(db.state.profiles.get('u1').balance, 200);
  assert.equal(db.state.profiles.get('u1').perTapLevel, 1);

  await assert.rejects(
    buyUpgrade(db, {
      userId: 'u1', upgradeId: 'multiplier', idempotencyKey: 'up-key-2', now: NOW,
    }),
    (e) => e.code === 'INSUFFICIENT_GAME_COINS' && e.details.price === 300);
  assert.equal(db.state.profiles.get('u1').balance, 200);

  db.state.profiles.get('u1').multiplierLevel = 4;
  db.state.profiles.get('u1').balance = 999999;
  await assert.rejects(
    buyUpgrade(db, {
      userId: 'u1', upgradeId: 'multiplier', idempotencyKey: 'up-key-3', now: NOW,
    }),
    (e) => e.code === 'MAX_LEVEL');
  await assert.rejects(
    buyUpgrade(db, {
      userId: 'u1', upgradeId: 'nope', idempotencyKey: 'up-key-4', now: NOW,
    }),
    (e) => e.code === 'UNKNOWN_UPGRADE');
});

test('auto: buying starts the clock, claim pays once, 8h cap', async () => {
  const db = twoUsers();
  db.seedProfile('u1', {
    balance: 1000, lastAutoAt: new Date(NOW.getTime() - 30 * DAY),
  });
  await buyUpgrade(db, {
    userId: 'u1', upgradeId: 'auto', idempotencyKey: 'auto-buy-1', now: NOW,
  });
  // No retroactive earnings for the month before the purchase.
  await assert.rejects(
    claimAuto(db, { userId: 'u1', now: NOW }),
    (e) => e.code === 'NOTHING_TO_CLAIM');

  const twoHoursLater = new Date(NOW.getTime() + 2 * 60 * 60 * 1000);
  const state = await getGameState(db, { userId: 'u1', now: twoHoursLater });
  assert.equal(state.profile.pendingAuto, 10);
  assert.equal(state.profile.profitPerHour, 5);
  const claimed = await claimAuto(db, {
    userId: 'u1', idempotencyKey: 'auto-claim-1', now: twoHoursLater,
  });
  assert.deepEqual([claimed.credited, claimed.balance], [10, 910]); // 1000-100+10
  const dup = await claimAuto(db, {
    userId: 'u1', idempotencyKey: 'auto-claim-1', now: twoHoursLater,
  });
  assert.deepEqual([dup.credited, dup.duplicate], [0, true]);
  await assert.rejects(
    claimAuto(db, { userId: 'u1', now: twoHoursLater }),
    (e) => e.code === 'NOTHING_TO_CLAIM');
  assert.equal(db.state.ledger.filter((l) => l.type === 'AUTO').length, 1);
});

test('tasks: submit never auto-awards, duplicate, approve once, reject + resubmit', async () => {
  const db = twoUsers();
  const tasks = await listTasks(db, { userId: 'u1', now: NOW });
  assert.equal(tasks.dateKey, '2026-12-24');
  assert.equal(tasks.follow.length, 6);
  assert.equal(tasks.daily.length, 6);
  assert.equal(tasks.follow[0].status, 'NOT_STARTED');
  assert.equal(tasks.daily[0].dateKey, '2026-12-24');

  const { submission } = await submitTask(db, {
    userId: 'u1', taskId: 'follow-telegram', proof: '@amina254', now: NOW,
  });
  assert.equal(submission.status, 'PENDING');
  assert.equal(submission.reward, 100);
  assert.equal(submission.dateKey, 'once');
  // Nothing paid until an admin approves.
  assert.equal(db.state.profiles.get('u1').balance, 0);
  assert.equal(db.state.ledger.length, 0);

  await assert.rejects(
    submitTask(db, {
      userId: 'u1', taskId: 'follow-telegram', proof: '@amina254', now: NOW,
    }),
    (e) => e.code === 'TASK_ALREADY_SUBMITTED');
  await assert.rejects(
    submitTask(db, { userId: 'u1', taskId: 'follow-nope', proof: '@amina', now: NOW }),
    (e) => e.code === 'UNKNOWN_TASK');
  await assert.rejects(
    submitTask(db, { userId: 'u1', taskId: 'daily-x', proof: 'ab', now: NOW }),
    (e) => e.code === 'VALIDATION_ERROR');

  const approved = await approveSubmission(db, {
    submissionId: submission.id, adminId: 'admin', now: NOW,
  });
  assert.deepEqual([approved.credited, approved.balance], [100, 100]);
  assert.equal(approved.submission.status, 'APPROVED');
  assert.equal(db.state.ledger[0].type, 'TASK');
  assert.equal(db.state.ledger[0].ref, `task-approve:${submission.id}`);
  assert.equal(db.state.notifications[0].type, 'game_task_approved');
  await assert.rejects(
    approveSubmission(db, { submissionId: submission.id, adminId: 'admin', now: NOW }),
    (e) => e.code === 'ALREADY_REVIEWED');
  await assert.rejects(
    rejectSubmission(db, { submissionId: submission.id, adminId: 'admin', now: NOW }),
    (e) => e.code === 'ALREADY_REVIEWED');
  assert.equal(db.state.profiles.get('u1').balance, 100); // paid exactly once
  await assert.rejects(
    approveSubmission(db, { submissionId: 'missing', adminId: 'admin', now: NOW }),
    (e) => e.code === 'SUBMISSION_NOT_FOUND');

  // Daily task: reject, then resubmit with new proof and get approved.
  const daily = await submitTask(db, {
    userId: 'u1', taskId: 'daily-instagram', proof: '@amina254', now: NOW,
  });
  assert.equal(daily.submission.dateKey, '2026-12-24');
  assert.equal(daily.submission.reward, 20);
  const rejected = await rejectSubmission(db, {
    submissionId: daily.submission.id, adminId: 'admin', now: NOW,
  });
  assert.equal(rejected.submission.status, 'REJECTED');
  assert.equal(db.state.profiles.get('u1').balance, 100);
  const resubmitted = await submitTask(db, {
    userId: 'u1', taskId: 'daily-instagram',
    proof: 'https://example.com/proof.png', now: NOW,
  });
  assert.equal(resubmitted.resubmitted, true);
  assert.equal(resubmitted.submission.status, 'PENDING');
  assert.equal(resubmitted.submission.id, daily.submission.id);
  await approveSubmission(db, {
    submissionId: daily.submission.id, adminId: 'admin', now: NOW,
  });
  assert.equal(db.state.profiles.get('u1').balance, 120);

  const after = await listTasks(db, { userId: 'u1', now: NOW });
  assert.equal(after.follow[0].status, 'APPROVED');
  assert.equal(after.daily[2].status, 'APPROVED');
});

test('daily reward: once per UTC day, streak grows then resets', async () => {
  const db = twoUsers();
  const day1 = await claimDaily(db, { userId: 'u1', now: NOW });
  assert.deepEqual([day1.reward, day1.streak, day1.balance], [5, 1, 5]);
  await assert.rejects(
    claimDaily(db, { userId: 'u1', now: new Date('2026-12-24T23:59:00Z') }),
    (e) => e.code === 'ALREADY_CLAIMED');
  const day2 = await claimDaily(db, {
    userId: 'u1', now: new Date(NOW.getTime() + DAY),
  });
  assert.deepEqual([day2.reward, day2.streak, day2.balance], [10, 2, 15]);
  // Skipping a day resets the streak to day 1.
  const day4 = await claimDaily(db, {
    userId: 'u1', now: new Date(NOW.getTime() + 3 * DAY),
  });
  assert.deepEqual([day4.reward, day4.streak], [5, 1]);
  assert.equal(db.state.ledger.filter((l) => l.type === 'DAILY').length, 3);
  const state = await getGameState(db, {
    userId: 'u1', now: new Date(NOW.getTime() + 3 * DAY),
  });
  assert.equal(state.claimedToday, true);
});

test('suspended and disabled block earning actions but state still loads', async () => {
  const db = twoUsers();
  db.seedProfile('u1', { balance: 5000, autoLevel: 1, suspended: true, lastAutoAt: NOW });
  for (const action of [
    () => tap(db, { userId: 'u1', count: 1, idempotencyKey: 'tap-susp-1', now: NOW }),
    () => claimDaily(db, { userId: 'u1', now: NOW }),
    () => claimAuto(db, { userId: 'u1', now: new Date(NOW.getTime() + DAY) }),
    () => buyUpgrade(db, {
      userId: 'u1', upgradeId: 'per-tap', idempotencyKey: 'up-susp-1', now: NOW,
    }),
    () => submitTask(db, {
      userId: 'u1', taskId: 'follow-x', proof: '@amina254', now: NOW,
    }),
  ]) {
    await assert.rejects(action(), (e) => e.code === 'GAME_SUSPENDED');
  }
  assert.equal(db.state.profiles.get('u1').balance, 5000);
  const state = await getGameState(db, { userId: 'u1', now: NOW });
  assert.equal(state.profile.suspended, true);

  const disabled = twoUsers({ enabled: false });
  await assert.rejects(
    tap(disabled, { userId: 'u1', count: 1, idempotencyKey: 'tap-dis-1', now: NOW }),
    (e) => e.code === 'GAME_DISABLED');
  await assert.rejects(
    claimDaily(disabled, { userId: 'u1', now: NOW }),
    (e) => e.code === 'GAME_DISABLED');
  assert.equal((await getGameState(disabled, { userId: 'u1', now: NOW })).enabled, false);
});

test('leaderboard and friends shapes', async () => {
  const db = fakeDb({
    users: [
      { id: 'u1', profile: { displayName: 'Amina', city: 'Kitale' } },
      {
        id: 'u2', referredById: 'u1', profile: { displayName: 'Brian', city: 'Nakuru' },
        photos: [{ publicUrl: 'https://example.com/brian.jpg', isPrimary: true }],
      },
      { id: 'u3', profile: { displayName: 'Chebet', city: 'Eldoret' } },
    ],
  });
  db.seedProfile('u1', { balance: 300, totalEarned: 3000 });
  db.seedProfile('u2', { balance: 100, totalEarned: 6000 });
  db.seedProfile('u3', { balance: 9999, totalEarned: 9999, suspended: true });
  db.state.ledger.push(
    { id: 'l1', userId: 'u1', type: 'TAP', amount: 200, balanceAfter: 200, ref: 'r1', createdAt: NOW },
    { id: 'l2', userId: 'u1', type: 'UPGRADE', amount: -100, balanceAfter: 100, ref: 'r2', createdAt: NOW },
    { id: 'l3', userId: 'u2', type: 'DAILY', amount: 500, balanceAfter: 500, ref: 'r3', createdAt: NOW },
    { // older than 7 days: excluded from weekly
      id: 'l4', userId: 'u1', type: 'TAP', amount: 10000, balanceAfter: 0, ref: 'r4',
      createdAt: new Date(NOW.getTime() - 8 * DAY),
    },
    { id: 'l5', userId: 'u3', type: 'TAP', amount: 9999, balanceAfter: 0, ref: 'r5', createdAt: NOW },
  );
  const board = await getLeaderboard(db, { userId: 'u1', now: NOW });
  assert.deepEqual(board.weekly.map((r) => [r.rank, r.displayName, r.coins, r.isMe]),
    [[1, 'Brian', 500, false], [2, 'Amina', 200, true]]); // suspended Chebet hidden
  assert.equal(board.weekly[0].avatarUrl, 'https://example.com/brian.jpg');
  assert.deepEqual(board.allTime.map((r) => [r.displayName, r.coins]),
    [['Brian', 6000], ['Amina', 3000]]);
  assert.equal(board.me.weeklyCoins, 200);
  assert.equal(board.me.totalEarned, 3000);
  assert.equal(board.me.league.name, 'Gold'); // 3000 total earned

  db.state.walletTransactions.push(
    { userId: 'u1', type: 'REFERRAL_REWARD', amountCoins: 50 },
    { userId: 'u1', type: 'REFERRAL_REWARD', amountCoins: 50 },
    { userId: 'u1', type: 'PURCHASE', amountCoins: 999 },
  );
  const friends = await getFriends(db, { userId: 'u1', origin: 'https://kindmeet.love/' });
  assert.match(friends.code, /^KM-[A-Z0-9]{8}$/);
  assert.equal(friends.link, `https://kindmeet.love/register.html?ref=${friends.code}`);
  assert.equal(friends.invitedCount, 1);
  assert.equal(friends.referrals[0].displayName, 'Brian');
  assert.equal(friends.earningsCoins, 100);
  assert.equal(friends.referralBonus, 100);
  // Code is stable across calls.
  assert.equal(
    (await getFriends(db, { userId: 'u1', origin: 'https://kindmeet.love' })).code,
    friends.code);
});

test('admin config validation/merge, submissions list, suspend, stats', async () => {
  assert.equal(gameConfigSchema.safeParse({ basePerTap: 0 }).success, false);
  assert.equal(gameConfigSchema.safeParse({ basePerTap: 101 }).success, false);
  assert.equal(gameConfigSchema.safeParse({ dailyTapLimit: 99 }).success, false);
  assert.equal(gameConfigSchema.safeParse({
    leagueThresholds: [1, 2, 3, 4, 5, 6, 7],
  }).success, false);
  assert.equal(gameConfigSchema.safeParse({
    leagueThresholds: [0, 100, 100, 400, 500, 600, 700],
  }).success, false);
  assert.equal(gameConfigSchema.safeParse({ dailyRewards: [1, 2, 3] }).success, false);
  assert.equal(gameConfigSchema.safeParse({
    dailyRewards: [10, 20, 30, 40, 50, 60, 70],
  }).success, true);

  const db = twoUsers();
  await assert.rejects(
    updateGameConfig(db, { basePerTap: 0 }), (e) => e.code === 'VALIDATION_ERROR');
  const created = await updateGameConfig(db, { basePerTap: 5, followTaskReward: 750 });
  assert.deepEqual([created.basePerTap, created.followTaskReward, created.enabled],
    [5, 750, true]);
  const merged = await updateGameConfig(db, { enabled: false });
  assert.deepEqual([merged.basePerTap, merged.enabled], [5, false]); // partial merge

  const enabled = twoUsers();
  await submitTask(enabled, {
    userId: 'u1', taskId: 'follow-x', proof: '@amina254', now: NOW,
  });
  await tap(enabled, { userId: 'u1', count: 10, idempotencyKey: 'tap-stat-1', now: NOW });
  const pending = await listGameSubmissions(enabled, { status: 'PENDING' });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].taskTitle, 'Follow KindMeet on X');
  assert.equal(pending[0].user.displayName, 'Amina');
  assert.equal((await listGameSubmissions(enabled, { status: 'APPROVED' })).length, 0);
  await assert.rejects(
    listGameSubmissions(enabled, { status: 'NOPE' }),
    (e) => e.code === 'VALIDATION_ERROR');

  assert.deepEqual(
    await setGameSuspended(enabled, { userId: 'u2', suspended: true, now: NOW }),
    { userId: 'u2', suspended: true });
  await assert.rejects(
    setGameSuspended(enabled, { userId: 'ghost', suspended: true, now: NOW }),
    (e) => e.code === 'USER_NOT_FOUND');

  const stats = await getGameStats(enabled, { now: NOW });
  assert.equal(stats.players, 2);
  assert.equal(stats.totalBalance, 10);
  assert.equal(stats.totalEarned, 10);
  assert.equal(stats.pendingSubmissions, 1);
  assert.equal(stats.suspended, 1);
  assert.deepEqual(stats.suspicious.map((s) => [s.userId, s.dailyEarned]), [['u1', 10]]);
});

test('routes, admin guard, schema and migration are wired additively', async () => {
  const [app, admin, game, service, schema, migration] = await Promise.all([
    backendFile('src/app.js'), backendFile('src/routes/admin.js'),
    backendFile('src/routes/game.js'), backendFile('src/services/game.js'),
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261224020000_tap_game/migration.sql'),
  ]);
  assert.match(app, /app\.use\('\/api\/game\/tap', limiter\(300\)\)/);
  assert.match(app, /app\.use\('\/api\/game', gameRouter\)/);
  for (const route of [
    "gameRouter.get('/state'", "gameRouter.post('/tap'",
    "gameRouter.post('/auto/claim'", "gameRouter.post('/upgrades/:id'",
    "gameRouter.get('/tasks'", "gameRouter.post('/tasks/:id/submit'",
    "gameRouter.post('/daily/claim'", "gameRouter.get('/leaderboard'",
    "gameRouter.get('/friends'",
  ]) assert.ok(game.includes(route), `missing route ${route}`);
  assert.match(game, /gameRouter\.use\(requireAuth\)/);
  // Admin game endpoints sit behind the router-level DB role guard.
  const guardAt = admin.indexOf('effectiveAdminRole(user)'); // Phase C RBAC guard
  for (const route of [
    "adminRouter.get('/game/config'", "adminRouter.put('/game/config'",
    "adminRouter.get('/game/submissions'",
    "adminRouter.post('/game/submissions/:id/approve'",
    "adminRouter.post('/game/submissions/:id/reject'",
    "'/game/users/:id/suspend'", "adminRouter.get('/game/stats'",
  ]) {
    assert.ok(admin.includes(route), `missing admin route ${route}`);
    assert.ok(admin.indexOf(route) > guardAt, `${route} must be behind ADMIN guard`);
  }
  for (const model of ['model GameProfile', 'model GameLedger',
    'model GameTaskSubmission', 'model GameConfig']) {
    assert.ok(schema.includes(model), `missing ${model}`);
  }
  assert.match(schema, /@@unique\(\[userId, taskId, dateKey\]\)/);
  assert.match(schema, /ref\s+String\s+@unique/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE|ALTER TABLE "Wallet/i);
  assert.match(migration, /CREATE TABLE "GameProfile"/);
  // Game coins never touch the wallet or PayPal (friends earnings read aside).
  assert.doesNotMatch(service, /applyWalletTransaction|createPayPalClient|paypalConfig/);
  assert.doesNotMatch(service, /db\.wallet\.|tx\.wallet\./);
});
