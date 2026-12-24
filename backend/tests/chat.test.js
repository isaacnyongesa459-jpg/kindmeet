import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  validateMessageInput, createPresenceRegistry, isUserOnline,
  listConversations, sendChatMessage, unreadMessageCount,
  markConversationRead, getReportConversation, attachChat,
  ONLINE_WINDOW_MS,
} from '../src/services/chat.js';
import { createReport } from '../src/services/safety.js';
import { canAdmin } from '../src/services/rbac.js';
import { writeAuditLog } from '../src/services/audit.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-24T12:00:00Z');
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((r) => { setImmediate(r); });
};

// In-memory stand-in for the Prisma surface chat/safety use, in the
// same style as phase-a.test.js (users seeded as a matched pair).
function fakeDb() {
  let seq = 0;
  const state = {
    users: new Map(), conversations: [], members: [], messages: [],
    blocks: [], notifications: [], reports: [], matches: [], auditLogs: [],
  };
  const matchWhere = (row, where = {}) => Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return cond.some((w) => matchWhere(row, w));
    if (key === 'members') { // conversation members: { some: { userId } }
      return state.members.some((m) => m.conversationId === row.id
        && matchWhere(m, cond.some));
    }
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond) return cond.in.includes(row[key]);
      if ('not' in cond) return row[key] !== cond.not;
      if ('gt' in cond) return new Date(row[key]) > cond.gt;
      if ('gte' in cond) return new Date(row[key]) >= cond.gte;
      if ('lt' in cond) return new Date(row[key]) < cond.lt;
      // Composite unique keys (conversationId_userId etc.).
      return Object.entries(cond).every(([k, v]) => row[k] === v);
    }
    return row[key] === cond;
  });
  const sortRows = (rows, orderBy) => {
    if (orderBy?.createdAt === 'desc') rows.sort((a, b) => b.createdAt - a.createdAt);
    if (orderBy?.createdAt === 'asc') rows.sort((a, b) => a.createdAt - b.createdAt);
    return rows;
  };
  const collection = (rows, decorate = (row) => row) => ({
    findUnique: async ({ where, include } = {}) => {
      const row = rows.find((r) => matchWhere(r, where));
      return row ? decorate(row, include) : null;
    },
    findFirst: async ({ where = {}, orderBy } = {}) => (
      sortRows(rows.filter((r) => matchWhere(r, where)), orderBy)[0] || null),
    findMany: async ({ where = {}, orderBy, take, include } = {}) => {
      const found = sortRows(rows.filter((r) => matchWhere(r, where)), orderBy);
      return (take ? found.slice(0, take) : found).map((r) => decorate(r, include));
    },
    count: async ({ where = {} } = {}) => rows.filter((r) => matchWhere(r, where)).length,
    groupBy: async ({ by, where = {} }) => {
      const groups = new Map();
      for (const row of rows.filter((r) => matchWhere(r, where))) {
        const key = by.map((field) => row[field]).join('|');
        if (!groups.has(key)) {
          groups.set(key, {
            ...Object.fromEntries(by.map((field) => [field, row[field]])),
            _count: { _all: 0 },
          });
        }
        groups.get(key)._count._all += 1;
      }
      return [...groups.values()];
    },
    create: async ({ data }) => {
      seq += 1;
      const row = {
        id: `id${seq}`, createdAt: new Date(NOW.getTime() + seq * 1000),
        readAt: null, status: 'OPEN', ...data,
      };
      rows.push(row);
      return row;
    },
    update: async ({ where, data }) => {
      const row = rows.find((r) => matchWhere(r, where));
      if (!row) { const e = new Error('not found'); e.code = 'P2025'; throw e; }
      Object.assign(row, data);
      return row;
    },
    updateMany: async ({ where, data }) => {
      const found = rows.filter((r) => matchWhere(r, where));
      found.forEach((row) => Object.assign(row, data));
      return { count: found.length };
    },
    deleteMany: async ({ where }) => {
      const before = rows.length;
      for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (matchWhere(rows[i], where)) rows.splice(i, 1);
      }
      return { count: before - rows.length };
    },
    upsert: async ({ where, create }) => {
      const existing = rows.find((r) => matchWhere(r, where));
      if (existing) return existing;
      seq += 1;
      const row = { id: `id${seq}`, createdAt: NOW, ...create };
      rows.push(row);
      return row;
    },
  });
  const publicUser = (id) => {
    const user = state.users.get(id);
    return user ? { ...user, photos: user.photos || [] } : null;
  };
  const db = {
    state,
    $transaction: async (fn) => fn(db),
    user: {
      findUnique: async ({ where }) => state.users.get(where.id) || null,
      update: async ({ where, data }) => {
        const user = state.users.get(where.id);
        Object.assign(user, data);
        return user;
      },
    },
    conversation: collection(state.conversations, (row, include) => ({
      ...row,
      ...(include?.members ? {
        members: state.members
          .filter((m) => m.conversationId === row.id)
          .map((m) => ({ ...m, user: publicUser(m.userId) })),
      } : {}),
      ...(include?.messages ? {
        messages: sortRows(
          state.messages.filter((m) => m.conversationId === row.id), { createdAt: 'desc' },
        ).slice(0, include.messages.take || undefined),
      } : {}),
    })),
    conversationMember: collection(state.members),
    message: collection(state.messages, (row, include) => ({
      ...row,
      ...(include?.sender ? { sender: publicUser(row.senderId) } : {}),
    })),
    block: collection(state.blocks),
    notification: collection(state.notifications),
    report: collection(state.reports, (row, include) => ({
      ...row,
      ...(include?.reporter ? { reporter: publicUser(row.reporterId) } : {}),
      ...(include?.target ? { target: publicUser(row.targetId) } : {}),
    })),
    match: collection(state.matches),
    adminAuditLog: collection(state.auditLogs),
  };
  const addUser = (user) => state.users.set(user.id, {
    status: 'ACTIVE', role: 'MEMBER', adminRole: null, premiumUntil: null,
    verifiedAt: null, lastActiveAt: null, photos: [], ...user,
  });
  // Two matched members (u1/u2) with conversation c1, plus outsider u3.
  const seedMatched = () => {
    addUser({
      id: 'u1', email: 'amina@example.com',
      profile: { displayName: 'Amina', birthDate: new Date('1998-01-01'), interests: [] },
    });
    addUser({
      id: 'u2', email: 'brian@example.com',
      profile: { displayName: 'Brian', birthDate: new Date('1996-01-01'), interests: [] },
    });
    addUser({ id: 'u3', email: 'outsider@example.com', profile: { displayName: 'Outsider', interests: [] } });
    state.matches.push({ id: 'm1', userAId: 'u1', userBId: 'u2', status: 'ACTIVE', createdAt: NOW });
    state.conversations.push({ id: 'c1', matchId: 'm1', createdAt: NOW });
    state.members.push(
      { conversationId: 'c1', userId: 'u1', lastReadAt: null },
      { conversationId: 'c1', userId: 'u2', lastReadAt: null },
    );
  };
  return { db, state, addUser, seedMatched };
}

test('message input: text, image, caption; https-only and limits enforced', () => {
  assert.deepEqual(validateMessageInput({ body: '  hello  ' }),
    { ok: true, body: 'hello', imageUrl: null });
  assert.deepEqual(validateMessageInput({ imageUrl: 'https://cdn.example.com/a.jpg' }),
    { ok: true, body: '', imageUrl: 'https://cdn.example.com/a.jpg' }, 'image-only caption defaults to empty');
  assert.deepEqual(
    validateMessageInput({ body: 'look', imageUrl: 'https://cdn.example.com/a.jpg' }),
    { ok: true, body: 'look', imageUrl: 'https://cdn.example.com/a.jpg' });
  assert.equal(validateMessageInput({ body: null, imageUrl: 'https://cdn.example.com/a.jpg' }).ok, true);
  for (const bad of [
    {}, { body: '' }, { body: '   ' }, { body: null, imageUrl: null },
    { imageUrl: 'http://cdn.example.com/a.jpg' }, // not https
    { imageUrl: 'not-a-url' },
    { imageUrl: 'https://user:pass@cdn.example.com/a.jpg' }, // embedded credentials
    { body: 'x'.repeat(4001) },
    { imageUrl: `https://cdn.example.com/${'a'.repeat(2048)}` },
  ]) {
    const result = validateMessageInput(bad);
    assert.equal(result.ok, false, JSON.stringify(bad).slice(0, 60));
    assert.equal(result.error, 'VALIDATION_ERROR');
    assert.equal(result.status, 422);
  }
  assert.equal(validateMessageInput({ body: 'x'.repeat(4000) }).ok, true);
});

test('send/receive: matched pair, image message, history persists on re-fetch', async () => {
  const { db, state, seedMatched } = fakeDb();
  seedMatched();
  const text = await sendChatMessage(db, { conversationId: 'c1', senderId: 'u1', body: 'Hi Brian' });
  assert.equal(text.ok, true);
  assert.equal(text.message.body, 'Hi Brian');
  assert.equal(text.message.imageUrl, null);
  assert.deepEqual(text.others.map((o) => o.userId), ['u2'], 'route notifies the other member');

  const image = await sendChatMessage(db, {
    conversationId: 'c1', senderId: 'u2', imageUrl: 'https://cdn.example.com/pic.jpg',
  });
  assert.equal(image.ok, true);
  assert.equal(image.message.body, '');
  assert.equal(image.message.imageUrl, 'https://cdn.example.com/pic.jpg');

  // History re-fetch (what GET .../messages returns) keeps both, in order.
  const history = await db.message.findMany({
    where: { conversationId: 'c1' }, orderBy: { createdAt: 'asc' }, take: 100,
  });
  assert.deepEqual(history.map((m) => [m.senderId, m.body, m.imageUrl]), [
    ['u1', 'Hi Brian', null],
    ['u2', '', 'https://cdn.example.com/pic.jpg'],
  ]);
  // Conversation list surfaces the image as the last message.
  const list = await listConversations(db, 'u1', { registry: createPresenceRegistry(), now: NOW });
  assert.equal(list.conversations[0].messages[0].imageUrl, 'https://cdn.example.com/pic.jpg');

  // Non-members cannot send; invalid input never reaches the store.
  assert.deepEqual(
    await sendChatMessage(db, { conversationId: 'c1', senderId: 'u3', body: 'hi' }),
    { ok: false, error: 'FORBIDDEN', status: 403 });
  assert.equal((await sendChatMessage(db, {
    conversationId: 'c1', senderId: 'u1', imageUrl: 'http://insecure.example.com/x.jpg',
  })).status, 422);
  assert.equal(state.messages.length, 2);
});

test('unread counts per conversation and total; presence from socket or last-seen', async () => {
  const { db, state, seedMatched } = fakeDb();
  seedMatched();
  await sendChatMessage(db, { conversationId: 'c1', senderId: 'u1', body: 'one' });
  await sendChatMessage(db, { conversationId: 'c1', senderId: 'u1', body: 'two' });
  await sendChatMessage(db, { conversationId: 'c1', senderId: 'u2', body: 'reply' });

  assert.equal(await unreadMessageCount(db, 'u2'), 2);
  assert.equal(await unreadMessageCount(db, 'u1'), 1);
  assert.equal(await unreadMessageCount(db, 'u3'), 0);

  // Stale last-seen + no socket = offline; presence fields present.
  state.users.get('u2').lastActiveAt = new Date(NOW.getTime() - 10 * 60 * 1000);
  let list = await listConversations(db, 'u1', { registry: createPresenceRegistry(), now: NOW });
  assert.equal(list.totalUnread, 1);
  assert.equal(list.conversations[0].unreadCount, 1);
  assert.deepEqual(list.conversations[0].otherPresence, {
    userId: 'u2', online: false, lastActiveAt: state.users.get('u2').lastActiveAt,
  });
  // Member users never leak lastActiveAt/birthDate through the serializer.
  const other = list.conversations[0].members.find((m) => m.user.id === 'u2').user;
  assert.equal(other.profile.displayName, 'Brian');
  assert.equal('lastActiveAt' in other, false);
  assert.equal('birthDate' in other.profile, false);

  // Recent last-seen (within the window) counts as online...
  state.users.get('u2').lastActiveAt = new Date(NOW.getTime() - ONLINE_WINDOW_MS + 1000);
  list = await listConversations(db, 'u1', { registry: createPresenceRegistry(), now: NOW });
  assert.equal(list.conversations[0].otherPresence.online, true);

  // ...and so does a live socket, however stale last-seen is.
  state.users.get('u2').lastActiveAt = new Date(NOW.getTime() - 60 * 60 * 1000);
  const registry = createPresenceRegistry();
  registry.register('u2', 'socket-1');
  list = await listConversations(db, 'u1', { registry, now: NOW });
  assert.equal(list.conversations[0].otherPresence.online, true);
  assert.equal(isUserOnline('u2', null, { registry, now: NOW }), true);
  assert.equal(isUserOnline('nobody', null, { registry, now: NOW }), false);
});

test('read receipt: readAt + lastReadAt stamped, chat notifications cleared', async () => {
  const { db, state, seedMatched } = fakeDb();
  seedMatched();
  await sendChatMessage(db, { conversationId: 'c1', senderId: 'u1', body: 'one' });
  await sendChatMessage(db, { conversationId: 'c1', senderId: 'u1', body: 'two' });
  await sendChatMessage(db, { conversationId: 'c1', senderId: 'u2', body: 'mine' });
  state.notifications.push(
    { id: 'n1', userId: 'u2', type: 'message', readAt: null, data: { conversationId: 'c1' }, createdAt: NOW },
    { id: 'n2', userId: 'u2', type: 'message', readAt: null, data: { conversationId: 'other' }, createdAt: NOW },
    { id: 'n3', userId: 'u2', type: 'like', readAt: null, data: {}, createdAt: NOW },
  );

  const readAt = new Date(NOW.getTime() + 60 * 1000);
  const result = await markConversationRead(db, { conversationId: 'c1', userId: 'u2', now: readAt });
  assert.deepEqual(result, { ok: true, readAt, updated: 2, notificationsUpdated: 1 });
  assert.ok(state.messages.filter((m) => m.senderId === 'u1').every((m) => m.readAt === readAt));
  assert.equal(state.messages.find((m) => m.senderId === 'u2').readAt, null, 'own messages untouched');
  assert.equal(state.members.find((m) => m.userId === 'u2').lastReadAt, readAt);
  assert.equal(state.notifications.find((n) => n.id === 'n1').readAt, readAt);
  assert.equal(state.notifications.find((n) => n.id === 'n2').readAt, null, 'other chats stay unread');
  assert.equal(state.notifications.find((n) => n.id === 'n3').readAt, null);
  assert.equal(await unreadMessageCount(db, 'u2'), 0);
  assert.equal(await unreadMessageCount(db, 'u1'), 1, 'the other direction is unaffected');

  // Idempotent, and members only.
  assert.equal((await markConversationRead(db, { conversationId: 'c1', userId: 'u2', now: readAt })).updated, 0);
  assert.deepEqual(await markConversationRead(db, { conversationId: 'c1', userId: 'u3', now: readAt }),
    { ok: false, error: 'FORBIDDEN', status: 403 });
});

test('block prevents sending either way and is surfaced on the list', async () => {
  const { db, state, seedMatched } = fakeDb();
  seedMatched();
  state.blocks.push({ id: 'b1', blockerId: 'u2', blockedId: 'u1', createdAt: NOW });
  assert.deepEqual(await sendChatMessage(db, { conversationId: 'c1', senderId: 'u1', body: 'hi' }),
    { ok: false, error: 'BLOCKED', status: 403 });
  assert.deepEqual(await sendChatMessage(db, {
    conversationId: 'c1', senderId: 'u2', imageUrl: 'https://cdn.example.com/x.jpg',
  }), { ok: false, error: 'BLOCKED', status: 403 }, 'image messages are blocked too');
  assert.equal(state.messages.length, 0);
  const list = await listConversations(db, 'u1', { registry: createPresenceRegistry(), now: NOW });
  assert.equal(list.conversations[0].blocked, true);
  assert.equal(list.conversations[0].blockedByMe, false);
});

test('admin report conversation: report context only, RBAC, audit', async () => {
  const { db, state, seedMatched } = fakeDb();
  seedMatched();
  await sendChatMessage(db, { conversationId: 'c1', senderId: 'u2', body: 'send me money' });
  await sendChatMessage(db, {
    conversationId: 'c1', senderId: 'u1', imageUrl: 'https://cdn.example.com/proof.jpg',
  });
  const created = await createReport(db, {
    reporterId: 'u1', targetUserId: 'u2', reason: 'scam',
    details: 'Asked for money', conversationId: 'c1', now: NOW,
  });
  assert.equal(created.ok, true);

  const result = await getReportConversation(db, created.report.id);
  assert.equal(result.ok, true);
  assert.equal(result.report.conversationId, 'c1');
  assert.equal(result.report.reporter.displayName, 'Amina');
  assert.equal(result.report.target.displayName, 'Brian');
  assert.deepEqual(result.messages.map((m) => [m.senderDisplayName, m.body, m.imageUrl]), [
    ['Brian', 'send me money', null],
    ['Amina', '', 'https://cdn.example.com/proof.jpg'],
  ]);

  // No conversation on the report -> nothing to review; unknown report.
  state.reports.push({
    id: 'rep-plain', reporterId: 'u1', targetId: 'u2', reason: 'fake',
    conversationId: null, status: 'OPEN', createdAt: NOW,
  });
  assert.deepEqual(await getReportConversation(db, 'rep-plain'),
    { ok: false, error: 'REPORT_HAS_NO_CONVERSATION', status: 404 });
  assert.deepEqual(await getReportConversation(db, 'nope'),
    { ok: false, error: 'REPORT_NOT_FOUND', status: 404 });

  // Ordinary members (and Support/Finance) have no reportsReview:
  // the admin route guard turns them away with 403.
  assert.equal(canAdmin('SUPER_ADMIN', 'reportsReview'), true);
  assert.equal(canAdmin('MODERATOR', 'reportsReview'), true);
  assert.equal(canAdmin('SUPPORT', 'reportsReview'), false);
  assert.equal(canAdmin('FINANCE', 'reportsReview'), false);
  assert.equal(canAdmin(null, 'reportsReview'), false);

  // The view is audit-logged through the existing audit service.
  await writeAuditLog(db, {
    actorId: 'mod1', adminRole: 'MODERATOR',
    action: 'admin.report.conversation.view',
    targetType: 'report', targetId: created.report.id,
    metadata: { conversationId: 'c1', messageCount: result.messages.length },
  });
  assert.equal(state.auditLogs.length, 1);
  assert.equal(state.auditLogs[0].action, 'admin.report.conversation.view');
  assert.equal(state.auditLogs[0].metadata.messageCount, 2);
});

// Fake socket.io pair: io.to(room).emit records room broadcasts;
// socket.to(room).emit records sender-excluded relays.
function fakeSocketIo() {
  const roomEmits = [];
  const relayEmits = [];
  const io = {
    to: (room) => ({
      emit: (event, payload) => roomEmits.push({ room, event, payload }),
    }),
  };
  const makeSocket = (id, userId) => {
    const socket = {
      id, user: { sub: userId }, rooms: new Set([id]), handlers: {},
      on(event, handler) { socket.handlers[event] = handler; },
      join(room) { socket.rooms.add(room); },
      to: (room) => ({
        emit: (event, payload) => relayEmits.push({ from: id, room, event, payload }),
      }),
      fire: async (event, ...args) => socket.handlers[event](...args),
    };
    return socket;
  };
  return { io, makeSocket, roomEmits, relayEmits };
}

test('presence + typing over sockets: matches only, joined rooms only', async () => {
  const { db, state, seedMatched } = fakeDb();
  seedMatched();
  // u1-u3 unmatched (no presence), u2-u3 active.
  state.matches.push(
    { id: 'm2', userAId: 'u1', userBId: 'u3', status: 'UNMATCHED', createdAt: NOW },
    { id: 'm3', userAId: 'u2', userBId: 'u3', status: 'ACTIVE', createdAt: NOW },
  );
  const { io, makeSocket, roomEmits, relayEmits } = fakeSocketIo();
  const registry = createPresenceRegistry();

  const s1 = makeSocket('s1', 'u1');
  attachChat(io, s1, db, { registry });
  await flush();
  assert.equal(registry.isOnline('u1'), true);
  assert.deepEqual(roomEmits.map((e) => [e.room, e.event, e.payload.userId, e.payload.online]),
    [['user:u2', 'presence:update', 'u1', true]], 'online broadcast to active matches only');
  assert.ok(roomEmits[0].payload.lastActiveAt instanceof Date);

  // A second socket for the same member does not re-broadcast.
  const s1b = makeSocket('s1b', 'u1');
  attachChat(io, s1b, db, { registry });
  await flush();
  assert.equal(roomEmits.length, 1);
  assert.equal(registry.socketCount('u1'), 2);

  // Join verifies membership; outsiders are refused.
  let ack;
  await s1.fire('conversation:join', 'c1', (r) => { ack = r; });
  assert.deepEqual(ack, { ok: true });
  assert.ok(s1.rooms.has('conversation:c1'));
  const s3 = makeSocket('s3', 'u3');
  attachChat(io, s3, db, { registry });
  await flush();
  await s3.fire('conversation:join', 'c1', (r) => { ack = r; });
  assert.deepEqual(ack, { ok: false, error: 'FORBIDDEN' });
  assert.equal(s3.rooms.has('conversation:c1'), false);

  // Typing relays to the room except the sender, only from joined rooms.
  await s1.fire('typing:start', { conversationId: 'c1' }, (r) => { ack = r; });
  assert.deepEqual(ack, { ok: true });
  await s1.fire('typing:stop', { conversationId: 'c1' });
  assert.deepEqual(relayEmits.map((e) => [e.from, e.room, e.event, e.payload]), [
    ['s1', 'conversation:c1', 'typing:update', { conversationId: 'c1', userId: 'u1', typing: true }],
    ['s1', 'conversation:c1', 'typing:update', { conversationId: 'c1', userId: 'u1', typing: false }],
  ]);
  await s3.fire('typing:start', { conversationId: 'c1' }, (r) => { ack = r; });
  assert.deepEqual(ack, { ok: false, error: 'FORBIDDEN' }, 'not in the room, no relay');
  await s1.fire('typing:start', { conversationId: 'cX' }, (r) => { ack = r; });
  assert.deepEqual(ack, { ok: false, error: 'FORBIDDEN' });
  assert.equal(relayEmits.length, 2);

  // Disconnecting one of two sockets: still online, no broadcast.
  roomEmits.length = 0;
  await s1.fire('disconnect');
  await flush();
  assert.equal(registry.isOnline('u1'), true);
  assert.equal(roomEmits.length, 0);
  assert.equal(state.users.get('u1').lastActiveAt, null);

  // Last socket gone: offline broadcast to matches + last-seen touched.
  await s1b.fire('disconnect');
  await flush();
  assert.equal(registry.isOnline('u1'), false);
  assert.deepEqual(roomEmits.map((e) => [e.room, e.event, e.payload.online]),
    [['user:u2', 'presence:update', false]]);
  assert.ok(state.users.get('u1').lastActiveAt instanceof Date);
  assert.equal(roomEmits[0].payload.lastActiveAt, state.users.get('u1').lastActiveAt);
});

test('schema, additive migration and route/socket wiring are registered', async () => {
  const [schema, migration, messages, admin, app, chat] = await Promise.all([
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261224160000_chat_images/migration.sql'),
    backendFile('src/routes/messages.js'),
    backendFile('src/routes/admin.js'),
    backendFile('src/app.js'),
    backendFile('src/services/chat.js'),
  ]);
  assert.match(schema, /imageUrl\s+String\?/);
  assert.match(migration, /ALTER TABLE "Message" ADD COLUMN "imageUrl" TEXT/);
  assert.doesNotMatch(migration, /DROP (TABLE|COLUMN|TYPE)/);
  for (const needle of [
    "get('/conversations'", "get('/unread-count'",
    "post(\n  '/conversations/:conversationId/messages'",
    "post('/conversations/:conversationId/read'",
    'validate(messageInputSchema)', "'message:new'", "'message:read'",
    'listConversations', 'markConversationRead', 'unreadMessageCount',
  ]) assert.ok(messages.includes(needle), `messages missing ${needle}`);
  for (const needle of [
    "get('/reports/:id/conversation', guard('reportsReview')",
    'getReportConversation', 'admin.report.conversation.view', 'writeAuditLog',
  ]) assert.ok(admin.includes(needle), `admin missing ${needle}`);
  // Privacy: no admin endpoint browses arbitrary conversations.
  assert.doesNotMatch(admin, /adminRouter\.\w+\('\/conversations/);
  assert.match(app, /attachChat\(io, socket, prisma\)/);
  assert.doesNotMatch(app, /socket\.on\('conversation:join'/, 'join moved into attachChat, not duplicated');
  for (const needle of [
    "'presence:update'", "'typing:start'", "'typing:stop'", "'typing:update'",
    "'conversation:join'", 'createPresenceRegistry',
  ]) assert.ok(chat.includes(needle), `chat service missing ${needle}`);
});
