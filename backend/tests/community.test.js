import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  getCommunityStats, createStatsCache, communityStatsEtag,
  parseMembersQuery, listMembers, memberPresence,
  notificationUrl, serializeNotification, parseNotificationsQuery,
  listNotifications, deleteNotification, unreadNotificationCount,
  encodeCursor, decodeCursor,
} from '../src/services/community.js';
import {
  createPresenceRegistry, presenceFor, listConversations, attachChat,
} from '../src/services/chat.js';
import {
  profilePreferencesSchema, serializeProfilePreferences,
  defaultProfilePreferences,
} from '../src/services/translate.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-24T12:00:00Z');
const minutesAgo = (m) => new Date(NOW.getTime() - m * 60 * 1000);
const daysAgo = (d) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);

// In-memory stand-in for the Prisma surface community.js uses,
// interpreting the where/select/orderBy shapes the service sends
// (relation `is` filters, AND/OR/NOT, contains/has, cursor bounds).
function fakeDb() {
  const state = {
    users: [], blocks: [], notifications: [], matches: [], messages: [],
  };
  const calls = [];
  const eq = (a, b) => (a instanceof Date || b instanceof Date
    ? Boolean(a && b) && new Date(a).getTime() === new Date(b).getTime()
    : a === b);
  const matchField = (value, cond) => {
    if (cond === null || cond instanceof Date || typeof cond !== 'object') {
      return eq(value ?? null, cond);
    }
    return Object.entries(cond).every(([op, operand]) => {
      switch (op) {
        case 'in': return operand.includes(value);
        case 'notIn': return !operand.includes(value);
        case 'not': return operand === null ? value != null : !eq(value, operand);
        case 'gte': return value != null && new Date(value) >= operand;
        case 'gt': return value != null && new Date(value) > operand;
        case 'lte': return value != null && new Date(value) <= operand;
        case 'lt': return value != null && new Date(value) < operand;
        case 'contains': return typeof value === 'string'
          && value.toLowerCase().includes(String(operand).toLowerCase());
        case 'equals': return typeof value === 'string'
          && value.toLowerCase() === String(operand).toLowerCase();
        case 'mode': return true;
        case 'has': return Array.isArray(value) && value.includes(operand);
        default: throw new Error(`fakeDb: unsupported operator ${op}`);
      }
    });
  };
  const matchWhere = (row, where = {}) => Object.entries(where).every(([key, cond]) => {
    if (key === 'AND') return cond.every((w) => matchWhere(row, w));
    if (key === 'OR') return cond.some((w) => matchWhere(row, w));
    if (key === 'NOT') return !matchWhere(row, cond);
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && 'is' in cond) {
      const related = row[key];
      return Boolean(related) && matchWhere(related, cond.is);
    }
    if (key === 'user' && cond && typeof cond === 'object') {
      return Boolean(row.user) && matchWhere(row.user, cond);
    }
    return matchField(row[key], cond);
  });
  const sortRows = (rows, orderBy) => {
    const specs = Array.isArray(orderBy) ? orderBy : [orderBy].filter(Boolean);
    return rows.sort((a, b) => {
      for (const spec of specs) {
        const [[field, dir]] = Object.entries(spec);
        const av = a[field] instanceof Date ? a[field].getTime() : a[field];
        const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
        if (av !== bv) return (av < bv ? -1 : 1) * (dir === 'desc' ? -1 : 1);
      }
      return 0;
    });
  };
  const collection = (rows, name) => ({
    findMany: async (args = {}) => {
      calls.push({ model: name, method: 'findMany', args });
      const found = sortRows(rows.filter((r) => matchWhere(r, args.where)), args.orderBy);
      return args.take ? found.slice(0, args.take) : found;
    },
    count: async (args = {}) => {
      calls.push({ model: name, method: 'count', args });
      return rows.filter((r) => matchWhere(r, args.where)).length;
    },
    deleteMany: async ({ where }) => {
      let count = 0;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (matchWhere(rows[i], where)) { rows.splice(i, 1); count += 1; }
      }
      return { count };
    },
  });
  const profileRows = () => state.users
    .filter((u) => u.profile)
    .map((u) => ({ ...u.profile, userId: u.id, user: u }));
  const db = {
    state, calls,
    user: collection(state.users, 'user'),
    block: collection(state.blocks, 'block'),
    notification: collection(state.notifications, 'notification'),
    match: collection(state.matches, 'match'),
    message: collection(state.messages, 'message'),
    profile: {
      groupBy: async ({ by, where }) => {
        const groups = new Map();
        for (const row of profileRows().filter((r) => matchWhere(r, where))) {
          const key = by.map((f) => row[f]).join('|');
          if (!groups.has(key)) {
            groups.set(key, Object.fromEntries(by.map((f) => [f, row[f]])));
          }
        }
        return [...groups.values()];
      },
    },
  };
  const addUser = (user) => {
    const row = {
      status: 'ACTIVE', premiumUntil: null, verifiedAt: null,
      lastActiveAt: null, createdAt: daysAgo(90), preferences: null,
      photos: [], ...user,
      profile: user.profile === null ? null : {
        displayName: user.id, birthDate: new Date('1998-01-01'),
        country: 'Kenya', city: 'Nairobi', bio: '', intention: null,
        occupation: null, education: null, interests: [],
        isDiscoverable: true, ...(user.profile || {}),
      },
    };
    state.users.push(row);
    return row;
  };
  return { db, state, addUser };
}

function seedCommunity() {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'viewer', lastActiveAt: minutesAgo(3), createdAt: daysAgo(200) });
  addUser({
    id: 'amina', lastActiveAt: minutesAgo(5), createdAt: daysAgo(2),
    verifiedAt: daysAgo(30),
    profile: {
      displayName: 'Amina', birthDate: new Date('2000-06-01'),
      city: 'Nairobi', bio: 'Love hiking and music', interests: ['music', 'hiking'],
    },
    photos: [{ id: 'ph1', publicUrl: 'https://cdn.example.com/a.jpg', isPrimary: true }],
  });
  addUser({
    id: 'brian', lastActiveAt: minutesAgo(1), createdAt: daysAgo(3),
    preferences: { hideOnlineStatus: true },
    profile: { displayName: 'Brian', birthDate: new Date('1998-03-01'), city: 'Mombasa' },
  });
  addUser({
    id: 'chiku', lastActiveAt: minutesAgo(120), createdAt: daysAgo(400),
    verifiedAt: daysAgo(10),
    profile: {
      displayName: 'Chiku', birthDate: new Date('1990-01-01'),
      country: 'Tanzania', city: 'Arusha',
    },
  });
  addUser({
    id: 'henry', lastActiveAt: minutesAgo(60), createdAt: daysAgo(10),
    profile: { displayName: 'Henry', birthDate: new Date('1995-01-01'), country: 'Uganda', city: 'Kampala' },
  });
  addUser({
    id: 'today', createdAt: new Date('2026-12-24T01:00:00Z'),
    profile: { displayName: 'Tessa', birthDate: new Date('2005-01-01') },
  });
  // Excluded from the directory for different reasons.
  addUser({ id: 'david', createdAt: daysAgo(1), profile: { displayName: 'David' } });
  addUser({ id: 'eve', createdAt: daysAgo(1), profile: { displayName: 'Eve' } });
  addUser({
    id: 'faith', createdAt: daysAgo(1),
    profile: { displayName: 'Faith', isDiscoverable: false },
  });
  addUser({
    id: 'grace', status: 'SUSPENDED', createdAt: daysAgo(1),
    profile: { displayName: 'Grace', country: 'Rwanda' },
  });
  state.blocks.push(
    { blockerId: 'viewer', blockedId: 'david' },
    { blockerId: 'eve', blockedId: 'viewer' },
  );
  state.matches.push(
    { id: 'm1', status: 'ACTIVE', createdAt: daysAgo(1) },
    { id: 'm2', status: 'ACTIVE', createdAt: daysAgo(2) },
    { id: 'm3', status: 'UNMATCHED', createdAt: daysAgo(3) },
  );
  state.messages.push({ id: 'msg1' }, { id: 'msg2' }, { id: 'msg3' });
  return { db, state };
}

test('stats: real counts, socket union without double-counting', async () => {
  const { db } = seedCommunity();
  const registry = createPresenceRegistry();
  registry.register('henry', 's1'); // socket-only online (stale lastActiveAt)
  registry.register('amina', 's2'); // already counted via lastActiveAt
  registry.register('grace', 's3'); // suspended: never counted
  assert.deepEqual(registry.onlineUserIds().sort(), ['amina', 'grace', 'henry']);

  const stats = await getCommunityStats(db, { now: NOW, registry });
  assert.deepEqual(stats, {
    totalUsers: 9,
    onlineUsers: 4, // viewer + amina + brian (activity) + henry (socket)
    verifiedUsers: 2,
    totalMatches: 2,
    totalMessages: 3,
    countries: 3, // Kenya, Tanzania, Uganda (Rwanda is suspended)
    joinedToday: 1,
    joinedThisWeek: 6,
    generatedAt: NOW.toISOString(),
    cached: false,
  });
  // No registry: activity window only.
  const dbOnly = await getCommunityStats(db, { now: NOW });
  assert.equal(dbOnly.onlineUsers, 3);
});

test('stats cache: 60s TTL, labelled, single-flight, etag stable', async () => {
  const { db } = seedCommunity();
  const cached = createStatsCache();
  const countCalls = () => db.calls.filter((c) => c.method === 'count').length;

  const [first, concurrent] = await Promise.all([
    cached(db, { now: NOW }), cached(db, { now: NOW }),
  ]);
  assert.equal(first.cached, false);
  assert.equal(concurrent.cached, false);
  const afterFirst = countCalls();

  const hit = await cached(db, { now: new Date(NOW.getTime() + 30_000) });
  assert.equal(hit.cached, true);
  assert.equal(hit.generatedAt, first.generatedAt);
  assert.equal(countCalls(), afterFirst, 'cache hit runs no count queries');
  assert.equal(communityStatsEtag(hit), communityStatsEtag(first));
  assert.match(communityStatsEtag(first), /^W\/"community-stats-[0-9a-f]{32}"$/);

  const expired = await cached(db, { now: new Date(NOW.getTime() + 61_000) });
  assert.equal(expired.cached, false);
  assert.ok(countCalls() > afterFirst, 'expired cache recomputes');
});

test('members: exclusions, ordering, presence and memberSince', async () => {
  const { db } = seedCommunity();
  const result = await listMembers(db, 'viewer', {}, { now: NOW });
  assert.equal(result.ok, true);
  assert.deepEqual(result.members.map((m) => m.id),
    ['today', 'amina', 'brian', 'henry', 'chiku']);
  assert.equal(result.hasMore, false);
  assert.equal(result.nextCursor, null);

  const amina = result.members.find((m) => m.id === 'amina');
  assert.deepEqual(amina.presence, {
    online: true, lastSeenAt: minutesAgo(5).toISOString(), hidden: false,
  });
  assert.equal(amina.memberSince, daysAgo(2).toISOString());
  assert.equal(amina.isVerified, true);
  assert.equal(amina.profile.age, 26);
  assert.equal(amina.photos.length, 1);
  assert.ok(!('birthDate' in amina.profile), 'birthDate never exposed');

  const brian = result.members.find((m) => m.id === 'brian');
  assert.deepEqual(brian.presence, { online: false, lastSeenAt: null, hidden: true },
    'hidden member reads offline with no last-seen');
  assert.ok(!JSON.stringify(result.members).includes('hideOnlineStatus'),
    'preference itself is not leaked');

  // Trimmed select: one approved primary photo only.
  const findMany = db.calls.find((c) => c.model === 'user' && c.method === 'findMany');
  assert.equal(findMany.args.select.photos.take, 1);
  assert.equal(findMany.args.select.photos.where.moderationStatus, 'APPROVED');
  assert.equal(findMany.args.take, 21, 'limit + 1 lookahead');
});

test('members: search, country, interest, age, online and recent filters', async () => {
  const { db } = seedCommunity();
  const ids = async (query) => {
    const result = await listMembers(db, 'viewer', query, { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(query));
    return result.members.map((m) => m.id);
  };
  assert.deepEqual(await ids({ q: 'amina' }), ['amina']);
  assert.deepEqual(await ids({ q: 'MOMBASA' }), ['brian'], 'city search, insensitive');
  assert.deepEqual(await ids({ q: 'hiking' }), ['amina'], 'bio search');
  assert.deepEqual(await ids({ country: 'kenya' }), ['today', 'amina', 'brian']);
  assert.deepEqual(await ids({ country: 'ken' }), [], 'country is exact, not contains');
  assert.deepEqual(await ids({ interest: 'music' }), ['amina']);
  assert.deepEqual(await ids({ minAge: '25', maxAge: '30' }), ['amina', 'brian']);
  assert.deepEqual(await ids({ minAge: '36' }), ['chiku']);
  assert.deepEqual(await ids({ online: '1' }), ['amina'],
    'hidden-online brian excluded even though recently active');
  assert.deepEqual(await ids({ recent: '1' }), ['today', 'amina', 'brian', 'henry']);
  assert.deepEqual(await ids({ country: 'Kenya', online: '1', q: 'nairobi' }), ['amina']);
});

test('members: cursor pagination walks the whole directory once', async () => {
  const { db } = seedCommunity();
  const seen = [];
  let cursor;
  for (let page = 0; page < 5; page += 1) {
    const result = await listMembers(db, 'viewer',
      { limit: '2', ...(cursor ? { cursor } : {}) }, { now: NOW });
    seen.push(...result.members.map((m) => m.id));
    if (!result.hasMore) {
      assert.equal(result.nextCursor, null);
      break;
    }
    assert.ok(result.nextCursor);
    cursor = result.nextCursor;
  }
  assert.deepEqual(seen, ['today', 'amina', 'brian', 'henry', 'chiku']);
  assert.deepEqual(decodeCursor(encodeCursor({ id: 'x', createdAt: NOW })),
    { createdAt: NOW, id: 'x' });
});

test('members: query validation', () => {
  for (const bad of [
    { minAge: '17' }, { maxAge: '121' }, { minAge: '40', maxAge: '30' },
    { minAge: 'abc' }, { cursor: 'not-a-cursor' }, { limit: '0' },
    { limit: '-1' }, { limit: 'x' }, { online: 'maybe' }, { recent: '2' },
    { q: 'x'.repeat(101) },
  ]) {
    const parsed = parseMembersQuery(bad);
    assert.equal(parsed.ok, false, JSON.stringify(bad));
    assert.equal(parsed.status, 422);
    assert.equal(parsed.error, 'VALIDATION_ERROR');
  }
  assert.equal(parseMembersQuery({}).limit, 20);
  assert.equal(parseMembersQuery({ limit: '999' }).limit, 50, 'limit clamped to max');
  assert.equal(parseMembersQuery({ online: 'true' }).online, true);
});

test('memberPresence: socket counts as online, hidden always wins', () => {
  const registry = createPresenceRegistry();
  registry.register('u1', 's1');
  assert.deepEqual(
    memberPresence({ id: 'u1', lastActiveAt: daysAgo(1), preferences: null },
      { now: NOW, registry }),
    { online: true, lastSeenAt: daysAgo(1).toISOString(), hidden: false });
  assert.deepEqual(
    memberPresence(
      { id: 'u1', lastActiveAt: NOW, preferences: { hideOnlineStatus: true } },
      { now: NOW, registry }),
    { online: false, lastSeenAt: null, hidden: true });
});

function seedNotifications() {
  const { db, state } = fakeDb();
  const at = (h) => new Date(NOW.getTime() - h * 60 * 60 * 1000);
  state.notifications.push(
    {
      id: 'n1', userId: 'viewer', type: 'message', title: 'New message',
      body: 'Hi', data: { conversationId: 'c1' }, readAt: null, createdAt: at(1),
    },
    {
      id: 'n2', userId: 'viewer', type: 'match', title: 'New match',
      body: 'Hi', data: { matchId: 'm1' }, readAt: at(1), createdAt: at(2),
    },
    {
      id: 'n3a', userId: 'viewer', type: 'like', title: 'Liked',
      body: 'Hi', data: null, readAt: null, createdAt: at(3),
    },
    {
      id: 'n3b', userId: 'viewer', type: 'payment', title: 'Deposit',
      body: 'Hi', data: null, readAt: null, createdAt: at(3),
    },
    {
      id: 'n4', userId: 'viewer', type: 'security', title: 'Password changed',
      body: 'Hi', data: null, readAt: at(3), createdAt: at(4),
    },
    {
      id: 'n5', userId: 'someone-else', type: 'like', title: 'Liked',
      body: 'Hi', data: null, readAt: null, createdAt: at(1),
    },
  );
  return { db, state };
}

test('notifications: filter, cursor pagination over tied timestamps, urls', async () => {
  const { db } = seedNotifications();
  const all = await listNotifications(db, 'viewer', {});
  assert.deepEqual(all.notifications.map((n) => n.id),
    ['n1', 'n2', 'n3b', 'n3a', 'n4'], 'createdAt desc, id desc tiebreak');
  assert.equal(all.unreadCount, 3);
  assert.equal(all.notifications[0].url, '/messages.html?chat=c1');
  assert.equal(all.notifications[1].url, '/matches.html');

  const unread = await listNotifications(db, 'viewer', { filter: 'unread' });
  assert.deepEqual(unread.notifications.map((n) => n.id), ['n1', 'n3b', 'n3a']);
  assert.equal(unread.unreadCount, 3, 'unreadCount is filter-independent');
  const read = await listNotifications(db, 'viewer', { filter: 'read' });
  assert.deepEqual(read.notifications.map((n) => n.id), ['n2', 'n4']);

  const seen = [];
  let cursor;
  for (let page = 0; page < 5; page += 1) {
    const result = await listNotifications(db, 'viewer',
      { limit: '2', ...(cursor ? { cursor } : {}) });
    seen.push(...result.notifications.map((n) => n.id));
    if (!result.hasMore) break;
    cursor = result.nextCursor;
  }
  assert.deepEqual(seen, ['n1', 'n2', 'n3b', 'n3a', 'n4'], 'no skips/dupes on ties');

  assert.equal(parseNotificationsQuery({ filter: 'bogus' }).status, 422);
  assert.equal(parseNotificationsQuery({ cursor: 'junk' }).status, 422);
  assert.equal(parseNotificationsQuery({}).limit, 50, 'historical default kept');
  assert.equal(parseNotificationsQuery({ limit: '999' }).limit, 100);
});

test('notifications: delete own only, unread count', async () => {
  const { db, state } = seedNotifications();
  assert.equal(await unreadNotificationCount(db, 'viewer'), 3);

  const other = await deleteNotification(db, 'viewer', 'n5');
  assert.deepEqual(other, { ok: false, error: 'NOTIFICATION_NOT_FOUND', status: 404 });
  assert.ok(state.notifications.some((n) => n.id === 'n5'), 'other member row untouched');

  const missing = await deleteNotification(db, 'viewer', 'nope');
  assert.equal(missing.status, 404);

  const deleted = await deleteNotification(db, 'viewer', 'n1');
  assert.deepEqual(deleted, {
    ok: true, deleted: true, id: 'n1', unreadCount: 2,
  });
  assert.ok(!state.notifications.some((n) => n.id === 'n1'));
});

test('notificationUrl: canonical deep links and safe fallback', () => {
  const cases = [
    ['message', { conversationId: 'c 1' }, '/messages.html?chat=c%201'],
    ['message', null, '/messages.html'],
    ['match', null, '/matches.html'],
    ['like', null, '/likes.html'],
    ['superlike', null, '/likes.html'],
    ['christmas_gift', null, '/christmas.html'],
    ['christmas_daily_reward', null, '/christmas.html'],
    ['gift', null, '/christmas.html'],
    ['referral', null, '/referrals.html'],
    ['game_referral_bonus', null, '/referrals.html'],
    ['payment', null, '/wallet.html'],
    ['transfer', null, '/wallet.html'],
    ['withdrawal', null, '/wallet.html'],
    ['subscription', null, '/premium.html'],
    ['subscription_expiry', null, '/premium.html'],
    ['verification', null, '/verification.html'],
    ['security', null, '/security.html'],
    ['game_task_approved', null, '/games.html'],
    ['game_daily', null, '/games.html'],
    // Unknown type: safe relative data.url honoured, anything else not.
    ['announcement', { url: '/community.html' }, '/community.html'],
    ['announcement', { url: 'https://evil.example/phish' }, '/notifications.html'],
    ['announcement', { url: '//evil.example/phish' }, '/notifications.html'],
    ['announcement', { url: '/\\evil' }, '/notifications.html'],
    ['announcement', null, '/notifications.html'],
    // Known type wins over a stale/hostile data.url.
    ['match', { url: 'https://evil.example' }, '/matches.html'],
  ];
  for (const [type, data, expected] of cases) {
    assert.equal(notificationUrl(type, data), expected, type);
  }
  const serialized = serializeNotification({
    id: 'n', type: 'like', title: 't', body: 'b', data: null,
    readAt: null, createdAt: NOW,
  });
  assert.equal(serialized.url, '/likes.html');
});

test('presence hiding: preferences schema/serializer and chat presence', async () => {
  assert.equal(profilePreferencesSchema.safeParse({ hideOnlineStatus: true }).success, true);
  assert.equal(profilePreferencesSchema.safeParse({ hideOnlineStatus: 'yes' }).success, false);
  assert.equal(defaultProfilePreferences().hideOnlineStatus, false);
  assert.equal(serializeProfilePreferences({ hideOnlineStatus: true }).hideOnlineStatus, true);
  assert.equal(serializeProfilePreferences({}).hideOnlineStatus, false);

  const registry = createPresenceRegistry();
  registry.register('u2', 's1');
  assert.deepEqual(
    presenceFor('u2', NOW, { registry, now: NOW, hideOnlineStatus: true }),
    { userId: 'u2', online: false, lastActiveAt: null, hidden: true });
  assert.deepEqual(
    presenceFor('u2', NOW, { registry, now: NOW }),
    { userId: 'u2', online: true, lastActiveAt: NOW },
    'visible shape unchanged');

  // listConversations otherPresence respects the other member hiding.
  const member = (userId, hide) => ({
    conversationId: 'c1', userId, lastReadAt: null,
    user: {
      id: userId, premiumUntil: null, verifiedAt: null, lastActiveAt: NOW,
      preferences: { hideOnlineStatus: hide },
      profile: { displayName: userId, interests: [] }, photos: [],
    },
  });
  const chatDb = {
    conversation: {
      findMany: async () => [{
        id: 'c1', createdAt: NOW, messages: [],
        members: [member('u1', false), member('u2', true)],
      }],
    },
    block: { findMany: async () => [] },
    message: { groupBy: async () => [] },
  };
  const list = await listConversations(chatDb, 'u1', { registry, now: NOW });
  assert.deepEqual(list.conversations[0].otherPresence,
    { userId: 'u2', online: false, lastActiveAt: null, hidden: true });
  assert.ok(!JSON.stringify(list.conversations[0].members).includes('hideOnlineStatus'));
});

test('presence broadcast: hidden member never broadcast online; fake-db guard', async () => {
  const flush = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((r) => { setImmediate(r); });
  };
  const run = async (db) => {
    const emits = [];
    const io = { to: (room) => ({ emit: (event, payload) => emits.push({ room, event, payload }) }) };
    const socket = {
      id: 's1', user: { sub: 'u1' }, rooms: new Set(), handlers: {},
      on(event, fn) { this.handlers[event] = fn; },
      join() {}, to: () => ({ emit: () => {} }),
    };
    attachChat(io, socket, db, { registry: createPresenceRegistry() });
    await flush();
    return emits;
  };
  const matchDb = {
    match: { findMany: async () => [{ userAId: 'u1', userBId: 'u2' }] },
  };
  // No preference model at all (older fake dbs): normal broadcast.
  let emits = await run({ ...matchDb });
  assert.deepEqual(emits.map((e) => [e.room, e.payload.online]), [['user:u2', true]]);

  emits = await run({
    ...matchDb,
    preference: { findUnique: async () => ({ hideOnlineStatus: true }) },
  });
  assert.deepEqual(emits.map((e) => e.payload),
    [{ userId: 'u1', online: false, lastActiveAt: null, hidden: true }]);

  emits = await run({
    ...matchDb,
    preference: { findUnique: async () => ({ hideOnlineStatus: false }) },
  });
  assert.equal(emits[0].payload.online, true);
});

test('schema, additive migration, routes and docs are wired', async () => {
  const [schema, migration, app, discovery, notifications, community,
    account, auth, docs] = await Promise.all([
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261224180000_community_discovery_notifications/migration.sql'),
    backendFile('src/app.js'),
    backendFile('src/routes/discovery.js'),
    backendFile('src/routes/notifications.js'),
    backendFile('src/routes/community.js'),
    backendFile('src/routes/account.js'),
    backendFile('src/routes/auth.js'),
    readFile(new URL('../../docs/RENDER_UPGRADE.md', import.meta.url), 'utf8'),
  ]);
  assert.match(schema, /hideOnlineStatus Boolean @default\(false\)/);
  for (const index of [
    '@@index([status, lastActiveAt])', '@@index([verifiedAt])',
    '@@index([isDiscoverable, country])', '@@index([displayName])',
    '@@index([status, createdAt])', '@@index([userAId, status])',
    '@@index([userId, createdAt])', '@@index([fromId, createdAt])',
    '@@index([senderId, createdAt])', '@@index([userId])',
  ]) assert.ok(schema.includes(index), `schema missing ${index}`);
  assert.match(migration,
    /ALTER TABLE "Preference" ADD COLUMN "hideOnlineStatus" BOOLEAN NOT NULL DEFAULT false;/);
  for (const name of [
    'User_status_lastActiveAt_idx', 'User_verifiedAt_idx',
    'Profile_isDiscoverable_country_idx', 'Profile_displayName_idx',
    'Match_status_createdAt_idx', 'Match_userAId_status_idx',
    'Notification_userId_createdAt_idx', 'Swipe_fromId_createdAt_idx',
    'Message_senderId_createdAt_idx', 'ConversationMember_userId_idx',
  ]) {
    assert.ok(migration.includes(`CREATE INDEX IF NOT EXISTS "${name}"`),
      `migration missing ${name}`);
  }
  assert.doesNotMatch(migration, /^\s*(DROP|DELETE|TRUNCATE)\b/im);

  assert.match(app, /app\.use\('\/api\/community', communityRouter\)/);
  assert.match(app, /X-Response-Time/);
  assert.match(app, /Server-Timing/);
  assert.match(community, /communityRouter\.get\('\/stats'/);
  assert.match(community, /Cache-Control', 'public, max-age=60'/);
  assert.match(community, /status\(304\)/);
  assert.doesNotMatch(community, /requireAuth/, 'stats are public');
  assert.match(discovery, /discoveryRouter\.get\('\/members'/);
  assert.match(discovery, /private, no-store/);
  assert.match(notifications, /notificationsRouter\.get\('\/unread-count'/);
  assert.match(notifications, /notificationsRouter\.delete\('\/:id'/);
  assert.match(notifications, /private, no-store/);
  // Security notifications on password change and reset.
  assert.match(account, /type: 'security', title: 'Password changed'/);
  assert.match(auth, /type: 'security', title: 'Password reset'/);
  assert.match(docs, /cold start/i);
  assert.match(docs, /No artificial pinging/);
});
