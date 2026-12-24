import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  CHRISTMAS_GIFTS, resolveFestivalConfig, seasonalWindow, sendGift, listGifts,
  claimDailyReward, dailyRewardStatus, createWish, listWishes, deleteWish,
  updateFestivalConfig, wishSchema, sendGiftSchema, festivalConfigSchema,
} from '../src/services/christmas.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const IN_SEASON = new Date('2026-12-24T12:00:00Z');
const OUT_OF_SEASON = new Date('2026-06-15T12:00:00Z');

// In-memory stand-in for the Prisma surface the festival uses, with the
// same conditional-debit (P2025), unique-key (P2002) and transaction
// rollback behaviour as the real database.
function fakeDb({ users = [], config = null } = {}) {
  let seq = 0;
  const state = {
    users: new Map(users.map((u) => [u.id, {
      status: 'ACTIVE', deletedAt: null, role: 'MEMBER',
      profile: { displayName: u.id, city: 'Nairobi' }, photos: [], ...u,
    }])),
    wallets: new Map(), transactions: [], notifications: [],
    gifts: [], wishes: [], claims: [], config,
  };
  const walletFor = (userId) => {
    if (!state.wallets.has(userId)) {
      state.wallets.set(userId, {
        id: `w-${userId}`, userId, balanceCoins: 0, balanceUsdCents: 0, pendingUsdCents: 0,
      });
    }
    return state.wallets.get(userId);
  };
  const uniqueError = () => { const e = new Error('unique'); e.code = 'P2002'; return e; };
  const db = {
    state, walletFor,
    $transaction: async (fn) => {
      const snapshot = {
        wallets: new Map([...state.wallets].map(([k, v]) => [k, { ...v }])),
        transactions: [...state.transactions], notifications: [...state.notifications],
        gifts: [...state.gifts], wishes: [...state.wishes], claims: [...state.claims],
        config: state.config ? { ...state.config } : null,
      };
      try { return await fn(db); } catch (error) { Object.assign(state, snapshot); throw error; }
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
          || (data.reference && t.reference === data.reference))) throw uniqueError();
        const tx = { id: `tx${++seq}`, createdAt: new Date(), ...data };
        state.transactions.push(tx);
        return tx;
      },
    },
    user: {
      findUnique: async ({ where }) => state.users.get(where.id) || null,
    },
    festivalConfig: {
      findUnique: async () => state.config,
      upsert: async ({ update, create }) => {
        state.config = state.config
          ? { ...state.config, ...update, updatedAt: new Date() }
          : { enabled: true, startDate: null, endDate: null, dailyRewardCoins: 10, ...create, updatedAt: new Date() };
        return state.config;
      },
    },
    giftTransaction: {
      findUnique: async ({ where }) =>
        state.gifts.find((g) => g.idempotencyKey === where.idempotencyKey) || null,
      create: async ({ data }) => {
        if (state.gifts.some((g) => g.idempotencyKey === data.idempotencyKey)) throw uniqueError();
        const gift = { id: `gift${++seq}`, createdAt: new Date(), ...data };
        state.gifts.push(gift);
        return gift;
      },
      findMany: async ({ where }) => state.gifts
        .filter((g) => (where.senderId ? g.senderId === where.senderId : g.recipientId === where.recipientId))
        .map((g) => ({
          ...g,
          sender: state.users.get(g.senderId), recipient: state.users.get(g.recipientId),
        })),
    },
    dailyRewardClaim: {
      findUnique: async ({ where }) => state.claims.find((c) =>
        c.userId === where.userId_claimDate.userId
        && c.claimDate === where.userId_claimDate.claimDate) || null,
      create: async ({ data }) => {
        if (state.claims.some((c) => c.userId === data.userId && c.claimDate === data.claimDate)) {
          throw uniqueError();
        }
        const claim = { id: `claim${++seq}`, createdAt: new Date(), ...data };
        state.claims.push(claim);
        return claim;
      },
      findMany: async ({ where }) => state.claims
        .filter((c) => c.userId === where.userId)
        .sort((a, b) => b.claimDate.localeCompare(a.claimDate)),
    },
    christmasWish: {
      create: async ({ data }) => {
        const wish = { id: `wish${++seq}`, createdAt: new Date(), ...data };
        state.wishes.push(wish);
        return { ...wish, user: state.users.get(data.userId) };
      },
      findMany: async () => [...state.wishes].reverse()
        .map((w) => ({ ...w, user: state.users.get(w.userId) })),
      findUnique: async ({ where }) => state.wishes.find((w) => w.id === where.id) || null,
      delete: async ({ where }) => {
        state.wishes = state.wishes.filter((w) => w.id !== where.id);
        return {};
      },
    },
    notification: { create: async ({ data }) => state.notifications.push(data) },
  };
  return db;
}

const seedCoins = (db, userId, coins) => { db.walletFor(userId).balanceCoins = coins; };
const twoUsers = () => fakeDb({
  users: [
    { id: 'u1', profile: { displayName: 'Amina', city: 'Kitale' } },
    {
      id: 'u2', profile: { displayName: 'Brian', city: 'Nakuru' },
      photos: [{ publicUrl: 'https://example.com/brian.jpg', isPrimary: true }],
    },
  ],
});

test('gift catalogue is the server-side price list', () => {
  assert.deepEqual(CHRISTMAS_GIFTS.map((g) => [g.id, g.coins]), [
    ['candy-cane', 10], ['ornament', 25], ['gift-box', 50],
    ['christmas-tree', 100], ['golden-star', 250],
  ]);
  assert.ok(CHRISTMAS_GIFTS.every((g) => g.name && g.icon));
});

test('config gating: seasonal window, admin switch, explicit dates', () => {
  // No config row: seasonal Dec 1 – Jan 6, enabled by default.
  assert.equal(resolveFestivalConfig(null, IN_SEASON).enabled, true);
  assert.equal(resolveFestivalConfig(null, OUT_OF_SEASON).enabled, false);
  assert.equal(resolveFestivalConfig(null, new Date('2027-01-06T23:00:00Z')).enabled, true);
  assert.equal(resolveFestivalConfig(null, new Date('2027-01-07T00:00:00Z')).enabled, false);
  assert.equal(resolveFestivalConfig(null, new Date('2026-11-30T23:59:59Z')).enabled, false);
  const jan = seasonalWindow(new Date('2027-01-03T00:00:00Z'));
  assert.equal(jan.startsAt.toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(jan.endsAt.toISOString(), '2027-01-06T23:59:59.999Z');
  assert.equal(resolveFestivalConfig(null, IN_SEASON).dailyRewardCoins, 10);
  // Admin switch off wins even in season.
  assert.equal(resolveFestivalConfig({ enabled: false }, IN_SEASON).enabled, false);
  // Explicit dates override the season (e.g. a July festival).
  const july = {
    enabled: true, dailyRewardCoins: 40,
    startDate: new Date('2026-07-01T00:00:00Z'), endDate: new Date('2026-07-31T00:00:00Z'),
  };
  assert.equal(resolveFestivalConfig(july, new Date('2026-07-15T00:00:00Z')).enabled, true);
  assert.equal(resolveFestivalConfig(july, IN_SEASON).enabled, false);
  assert.equal(resolveFestivalConfig(july, OUT_OF_SEASON).dailyRewardCoins, 40);
});

test('send gift: atomic debit + ledger + notification, recipient gets no coins', async () => {
  const db = twoUsers();
  seedCoins(db, 'u1', 100);
  const result = await sendGift(db, {
    senderId: 'u1', recipientId: 'u2', giftId: 'gift-box',
    message: 'Merry Christmas!', idempotencyKey: 'gift-key-1', now: IN_SEASON,
  });
  assert.equal(result.duplicate, false);
  assert.equal(result.balanceCoins, 50);
  assert.equal(db.walletFor('u1').balanceCoins, 50);
  assert.equal(db.walletFor('u2').balanceCoins, 0); // gift, not a coin transfer
  assert.equal(result.gift.giftName, 'Gift Box');
  assert.equal(result.gift.coins, 50);
  assert.deepEqual(result.gift.counterparty, {
    id: 'u2', displayName: 'Brian', city: 'Nakuru',
    avatarUrl: 'https://example.com/brian.jpg',
  });
  assert.equal(db.state.transactions.length, 1);
  const entry = db.state.transactions[0];
  assert.equal(entry.type, 'GIFT_SENT');
  assert.equal(entry.amountCoins, -50);
  assert.equal(entry.balanceAfter, 50);
  assert.equal(entry.counterpartyUserId, 'u2');
  assert.equal(db.state.notifications.length, 1);
  assert.equal(db.state.notifications[0].userId, 'u2');
  assert.equal(db.state.notifications[0].type, 'christmas_gift');

  const received = await listGifts(db, { userId: 'u2', direction: 'received' });
  assert.equal(received.length, 1);
  assert.equal(received[0].counterparty.displayName, 'Amina');
  assert.equal(received[0].counterparty.city, 'Kitale');
  assert.equal('email' in received[0].counterparty, false);
  const sent = await listGifts(db, { userId: 'u1', direction: 'sent' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].message, 'Merry Christmas!');
});

test('send gift: duplicate idempotency key returns existing, no double debit', async () => {
  const db = twoUsers();
  seedCoins(db, 'u1', 100);
  const args = {
    senderId: 'u1', recipientId: 'u2', giftId: 'ornament',
    idempotencyKey: 'gift-key-2', now: IN_SEASON,
  };
  const first = await sendGift(db, args);
  const dup = await sendGift(db, args);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.gift.id, first.gift.id);
  assert.equal(db.walletFor('u1').balanceCoins, 75);
  assert.equal(db.state.gifts.length, 1);
  assert.equal(db.state.transactions.length, 1);
  assert.equal(db.state.notifications.length, 1);
  // Same key, different gift: conflict, still no debit.
  await assert.rejects(
    sendGift(db, { ...args, giftId: 'candy-cane' }),
    (e) => e.code === 'IDEMPOTENCY_KEY_CONFLICT');
  assert.equal(db.walletFor('u1').balanceCoins, 75);
});

test('send gift: insufficient, self, unknown gift/recipient, inactive festival', async () => {
  const db = twoUsers();
  seedCoins(db, 'u1', 20);
  await assert.rejects(sendGift(db, {
    senderId: 'u1', recipientId: 'u2', giftId: 'gift-box',
    idempotencyKey: 'gift-key-3', now: IN_SEASON,
  }), (e) => e.code === 'INSUFFICIENT_COINS');
  assert.equal(db.walletFor('u1').balanceCoins, 20);
  assert.equal(db.state.gifts.length, 0);
  assert.equal(db.state.transactions.length, 0);
  assert.equal(db.state.notifications.length, 0);

  await assert.rejects(sendGift(db, {
    senderId: 'u1', recipientId: 'u1', giftId: 'candy-cane',
    idempotencyKey: 'gift-key-4', now: IN_SEASON,
  }), (e) => e.code === 'SELF_GIFT');
  await assert.rejects(sendGift(db, {
    senderId: 'u1', recipientId: 'u2', giftId: 'nope',
    idempotencyKey: 'gift-key-5', now: IN_SEASON,
  }), (e) => e.code === 'UNKNOWN_GIFT');
  await assert.rejects(sendGift(db, {
    senderId: 'u1', recipientId: 'ghost', giftId: 'candy-cane',
    idempotencyKey: 'gift-key-6', now: IN_SEASON,
  }), (e) => e.code === 'RECIPIENT_NOT_FOUND');
  await assert.rejects(sendGift(db, {
    senderId: 'u1', recipientId: 'u2', giftId: 'candy-cane',
    idempotencyKey: 'gift-key-7', now: OUT_OF_SEASON,
  }), (e) => e.code === 'FESTIVAL_INACTIVE');

  const disabled = fakeDb({ users: [{ id: 'u1' }, { id: 'u2' }], config: { enabled: false } });
  seedCoins(disabled, 'u1', 100);
  await assert.rejects(sendGift(disabled, {
    senderId: 'u1', recipientId: 'u2', giftId: 'candy-cane',
    idempotencyKey: 'gift-key-8', now: IN_SEASON,
  }), (e) => e.code === 'FESTIVAL_INACTIVE');
  assert.equal(disabled.walletFor('u1').balanceCoins, 100);
});

test('daily reward: once per UTC day, credit + ledger + notification', async () => {
  const db = twoUsers();
  seedCoins(db, 'u1', 5);
  const before = await dailyRewardStatus(db, { userId: 'u1', now: IN_SEASON });
  assert.equal(before.claimedToday, false);
  assert.equal(before.dailyRewardCoins, 10);

  const claim = await claimDailyReward(db, { userId: 'u1', now: IN_SEASON });
  assert.equal(claim.claim.claimDate, '2026-12-24');
  assert.equal(claim.claim.coins, 10);
  assert.equal(claim.balanceCoins, 15);
  assert.equal(db.state.transactions[0].type, 'DAILY_REWARD');
  assert.equal(db.state.transactions[0].amountCoins, 10);
  assert.equal(db.state.notifications[0].type, 'christmas_daily_reward');

  await assert.rejects(
    claimDailyReward(db, { userId: 'u1', now: new Date('2026-12-24T23:59:00Z') }),
    (e) => e.code === 'ALREADY_CLAIMED' && e.details.claimedToday === true);
  assert.equal(db.walletFor('u1').balanceCoins, 15);
  assert.equal(db.state.claims.length, 1);

  // Next UTC day claims again; status carries history.
  const next = await claimDailyReward(db, { userId: 'u1', now: new Date('2026-12-25T00:01:00Z') });
  assert.equal(next.balanceCoins, 25);
  const status = await dailyRewardStatus(db, { userId: 'u1', now: new Date('2026-12-25T10:00:00Z') });
  assert.equal(status.claimedToday, true);
  assert.deepEqual(status.history.map((c) => c.claimDate), ['2026-12-25', '2026-12-24']);

  await assert.rejects(
    claimDailyReward(db, { userId: 'u2', now: OUT_OF_SEASON }),
    (e) => e.code === 'FESTIVAL_INACTIVE');
});

test('wishes: validation, public list privacy, delete own/admin only', async () => {
  assert.equal(wishSchema.safeParse({ text: '' }).success, false);
  assert.equal(wishSchema.safeParse({ text: '   ' }).success, false);
  assert.equal(wishSchema.safeParse({ text: 'x'.repeat(281) }).success, false);
  assert.equal(wishSchema.safeParse({ text: 'x'.repeat(280) }).success, true);
  assert.equal(sendGiftSchema.safeParse({
    recipientId: 'u2', giftId: 'ornament', idempotencyKey: 'short',
  }).success, false);

  const db = fakeDb({
    users: [
      { id: 'u1', profile: { displayName: 'Amina', city: 'Kitale' } },
      { id: 'u2', profile: { displayName: 'Brian', city: 'Nakuru' } },
      { id: 'admin', role: 'ADMIN' },
    ],
  });
  const wish = await createWish(db, { userId: 'u1', text: '  Peace and joy  ', now: IN_SEASON });
  assert.equal(wish.text, 'Peace and joy');
  assert.equal(wish.isMine, true);
  await assert.rejects(
    createWish(db, { userId: 'u1', text: 'x'.repeat(281), now: IN_SEASON }),
    (e) => e.code === 'VALIDATION_ERROR');
  await assert.rejects(
    createWish(db, { userId: 'u1', text: 'Too early', now: OUT_OF_SEASON }),
    (e) => e.code === 'FESTIVAL_INACTIVE');

  const list = await listWishes(db, { viewerId: 'u2' });
  assert.equal(list.length, 1);
  assert.equal(list[0].displayName, 'Amina');
  assert.equal(list[0].city, 'Kitale');
  assert.equal(list[0].isMine, false);
  assert.equal('email' in list[0], false);

  // Another member cannot delete it; an admin can; the owner can.
  await assert.rejects(
    deleteWish(db, { userId: 'u2', wishId: wish.id }), (e) => e.code === 'FORBIDDEN');
  await assert.rejects(
    deleteWish(db, { userId: 'u1', wishId: 'missing' }), (e) => e.code === 'WISH_NOT_FOUND');
  assert.deepEqual(await deleteWish(db, { userId: 'admin', wishId: wish.id }),
    { deleted: true, id: wish.id });
  const own = await createWish(db, { userId: 'u2', text: 'Mine', now: IN_SEASON });
  assert.deepEqual(await deleteWish(db, { userId: 'u2', wishId: own.id }),
    { deleted: true, id: own.id });
});

test('admin config update: upsert singleton, partial merge, validation', async () => {
  assert.equal(festivalConfigSchema.safeParse({ dailyRewardCoins: 0 }).success, false);
  assert.equal(festivalConfigSchema.safeParse({
    startDate: '2026-12-20', endDate: '2026-12-10',
  }).success, false);
  const db = twoUsers();
  const created = await updateFestivalConfig(db, { dailyRewardCoins: 40 }, IN_SEASON);
  assert.equal(created.id, 1);
  assert.equal(created.enabled, true);
  assert.equal(created.dailyRewardCoins, 40);
  assert.equal(created.effective.enabled, true);
  const disabled = await updateFestivalConfig(db, { enabled: false }, IN_SEASON);
  assert.equal(disabled.dailyRewardCoins, 40); // partial merge keeps prior fields
  assert.equal(disabled.effective.enabled, false);
  const claimDb = db;
  await assert.rejects(
    claimDailyReward(claimDb, { userId: 'u1', now: IN_SEASON }),
    (e) => e.code === 'FESTIVAL_INACTIVE');
});

test('routes, admin guard, schema and migration are wired additively', async () => {
  const [app, admin, christmas, schema, migration] = await Promise.all([
    backendFile('src/app.js'), backendFile('src/routes/admin.js'),
    backendFile('src/routes/christmas.js'), backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261224010000_christmas_festival/migration.sql'),
  ]);
  assert.match(app, /app\.use\('\/api\/christmas', christmasRouter\)/);
  for (const route of [
    "christmasRouter.get('/config'", "christmasRouter.post(\n  '/gifts/send'",
    "christmasRouter.get('/gifts/received'", "christmasRouter.get('/gifts/sent'",
    "christmasRouter.post('/rewards/daily'", "christmasRouter.get('/rewards/status'",
    "christmasRouter.get('/wishes'", "christmasRouter.delete('/wishes/:id'",
  ]) assert.ok(christmas.includes(route), `missing route ${route}`);
  // Admin config sits behind the router-level DB role guard: a MEMBER
  // gets 403 FORBIDDEN before any /api/admin route handler runs.
  // Phase C RBAC: effectiveAdminRole guard (legacy ADMIN = SUPER_ADMIN).
  const guardAt = admin.indexOf('effectiveAdminRole(user)');
  const configAt = admin.indexOf("adminRouter.put(\n  '/christmas/config'");
  assert.ok(guardAt > -1 && configAt > guardAt);
  assert.match(admin, /res\.status\(403\)\.json\(\{ error: 'FORBIDDEN' \}\)/);
  for (const model of ['model GiftTransaction', 'model ChristmasWish',
    'model DailyRewardClaim', 'model FestivalConfig']) {
    assert.ok(schema.includes(model), `missing ${model}`);
  }
  assert.match(schema, /@@unique\(\[userId, claimDate\]\)/);
  assert.match(migration, /ADD VALUE IF NOT EXISTS 'GIFT_SENT'/);
  assert.match(migration, /ADD VALUE IF NOT EXISTS 'DAILY_REWARD'/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE/i);
});
