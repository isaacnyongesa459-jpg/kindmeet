import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  ADMIN_ROLES, effectiveAdminRole, canAdmin, analyticsSectionsFor,
} from '../src/services/rbac.js';
import {
  pushConfigFromEnv, isPushConfigured, pushCategoryForType,
  pushSubscriptionSchema, pushPreferencesSchema, sendPushToUser,
  pushForNotification, sendSubscriptionExpiryReminders,
} from '../src/services/push.js';
import {
  iceConfigFromEnv, verifyCallPair, validateCallPayload,
} from '../src/services/calls.js';
import {
  socialConfigFromEnv, isSocialConfigured, publishScheduledPost,
  publishDueScheduledPosts, scheduledPostSchema,
} from '../src/services/social.js';
import { scrubAuditMetadata, writeAuditLog } from '../src/services/audit.js';
import { serializePublicUser } from '../src/routes/helpers.js';
import { verificationSubmitSchema } from '../src/services/verification.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const VAPID = { publicKey: 'pub', privateKey: 'priv', subject: 'mailto:team@example.com' };

test('RBAC: legacy ADMIN maps to SUPER_ADMIN, members have no admin role', () => {
  assert.equal(effectiveAdminRole({ role: 'ADMIN' }), 'SUPER_ADMIN');
  assert.equal(effectiveAdminRole({ role: 'MODERATOR' }), 'MODERATOR');
  assert.equal(effectiveAdminRole({ role: 'MEMBER' }), null);
  assert.equal(effectiveAdminRole({ role: 'MEMBER', adminRole: 'FINANCE' }), 'FINANCE');
  assert.equal(effectiveAdminRole(null), null);
  assert.deepEqual(ADMIN_ROLES, ['SUPER_ADMIN', 'FINANCE', 'MODERATOR', 'SUPPORT']);
});

test('RBAC: per-endpoint permissions and ordinary-user denial', () => {
  // Ordinary member: every permission denied (router returns 403).
  for (const permission of ['stats', 'usersRead', 'finance', 'adminsManage', 'auditRead', 'social', 'verification']) {
    assert.equal(canAdmin(null, permission), false, permission);
  }
  // Only Super Admin manages admins / reads audit.
  for (const role of ['FINANCE', 'MODERATOR', 'SUPPORT']) {
    assert.equal(canAdmin(role, 'adminsManage'), false, role);
    assert.equal(canAdmin(role, 'auditRead'), false, role);
  }
  assert.equal(canAdmin('SUPER_ADMIN', 'adminsManage'), true);
  // Finance: money yes, moderation no. Moderator: reports/game yes, money no.
  assert.equal(canAdmin('FINANCE', 'finance'), true);
  assert.equal(canAdmin('FINANCE', 'reportsReview'), false);
  assert.equal(canAdmin('MODERATOR', 'reportsReview'), true);
  assert.equal(canAdmin('MODERATOR', 'game'), true);
  assert.equal(canAdmin('MODERATOR', 'finance'), false);
  // Support: read + social, no review/money.
  assert.equal(canAdmin('SUPPORT', 'social'), true);
  assert.equal(canAdmin('SUPPORT', 'reportsRead'), true);
  assert.equal(canAdmin('SUPPORT', 'reportsReview'), false);
  // Analytics sections are role-filtered.
  assert.deepEqual(analyticsSectionsFor('FINANCE'),
    ['finance', 'withdrawals', 'referrals', 'premium']);
  assert.deepEqual(analyticsSectionsFor('MODERATOR'), ['users', 'reports', 'gameTasks']);
  assert.equal(analyticsSectionsFor('SUPER_ADMIN').length, 7);
  assert.deepEqual(analyticsSectionsFor(null), []);
});

test('push: env-gated config and category mapping', () => {
  assert.equal(isPushConfigured(pushConfigFromEnv({})), false);
  assert.equal(isPushConfigured(pushConfigFromEnv({
    VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b',
  })), false, 'subject required too');
  assert.equal(isPushConfigured(pushConfigFromEnv({
    VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b', VAPID_SUBJECT: 'mailto:x@y.z',
  })), true);
  assert.equal(pushCategoryForType('match'), 'matches');
  assert.equal(pushCategoryForType('message'), 'messages');
  assert.equal(pushCategoryForType('superlike'), 'likes');
  assert.equal(pushCategoryForType('christmas_gift'), 'gifts');
  assert.equal(pushCategoryForType('game_referral_bonus'), 'referrals');
  assert.equal(pushCategoryForType('subscription_expiry'), 'subscriptionExpiry');
  assert.equal(pushCategoryForType('payment'), null);
  assert.equal(pushSubscriptionSchema.safeParse({
    endpoint: 'https://push.example/sub', keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) },
  }).success, true);
  assert.equal(pushSubscriptionSchema.safeParse({
    endpoint: 'http://push.example/sub', keys: { p256dh: 'x'.repeat(20), auth: 'y'.repeat(10) },
  }).success, false, 'endpoint must be https');
  assert.equal(pushPreferencesSchema.safeParse({ messages: false }).success, true);
  assert.equal(pushPreferencesSchema.safeParse({}).success, false);
  assert.equal(pushPreferencesSchema.safeParse({ everything: true }).success, false);
});

function pushDb({ preference = null, subscriptions = [] } = {}) {
  const state = { subscriptions: [...subscriptions], deleted: [] };
  return {
    state,
    pushPreference: { findUnique: async () => preference },
    pushSubscription: {
      findMany: async () => state.subscriptions,
      deleteMany: async ({ where }) => {
        state.deleted.push(where.endpoint);
        state.subscriptions = state.subscriptions.filter((s) => s.endpoint !== where.endpoint);
        return { count: 1 };
      },
    },
  };
}
const SUB = { endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a' };

test('push: unconfigured / category-off / no-subscriptions are honest skips', async () => {
  const db = pushDb({ subscriptions: [SUB] });
  assert.deepEqual(
    await sendPushToUser(db, { userId: 'u1', category: 'matches', title: 't', body: 'b' }, { config: {} }),
    { sent: 0, skipped: 'not-configured' });
  const off = pushDb({ preference: { matches: false }, subscriptions: [SUB] });
  assert.equal((await sendPushToUser(off,
    { userId: 'u1', category: 'matches', title: 't', body: 'b' },
    { config: VAPID, sender: async () => {} })).skipped, 'category-off');
  const none = pushDb();
  assert.equal((await sendPushToUser(none,
    { userId: 'u1', category: 'likes', title: 't', body: 'b' },
    { config: VAPID, sender: async () => {} })).skipped, 'no-subscriptions');
});

test('push: sends payload, deletes dead endpoints (410)', async () => {
  const sent = [];
  const db = pushDb({ subscriptions: [SUB, { ...SUB, endpoint: 'https://push.example/dead' }] });
  const result = await sendPushToUser(db,
    { userId: 'u1', category: 'messages', title: 'New message', body: 'hi', url: '/messages.html?chat=c1' },
    {
      config: VAPID,
      sender: async (subscription, payload) => {
        if (subscription.endpoint.endsWith('/dead')) {
          const error = new Error('gone'); error.statusCode = 410; throw error;
        }
        sent.push({ subscription, payload: JSON.parse(payload) });
      },
    });
  assert.equal(result.sent, 1);
  assert.equal(sent[0].payload.title, 'New message');
  assert.equal(sent[0].payload.url, '/messages.html?chat=c1');
  assert.deepEqual(db.state.deleted, ['https://push.example/dead']);
  // pushForNotification maps type + deep link.
  const viaNotification = await pushForNotification(db, {
    id: 'n1', userId: 'u1', type: 'match', title: 'New match', body: 'x', data: {},
  }, { config: VAPID, sender: async () => {} });
  assert.equal(viaNotification.sent, 1);
});

test('push: subscription-expiry reminders dedupe per expiry date', async () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const notifications = [];
  const db = {
    user: {
      findMany: async () => [
        { id: 'u1', premiumUntil: new Date('2026-12-26T00:00:00Z') },
        { id: 'u2', premiumUntil: new Date('2026-12-25T00:00:00Z') },
      ],
    },
    notification: {
      findFirst: async ({ where }) => notifications
        .filter((n) => n.userId === where.userId && n.type === where.type)
        .at(-1) || null,
      create: async ({ data }) => {
        const row = { id: `n${notifications.length}`, ...data };
        notifications.push(row);
        return row;
      },
    },
    pushPreference: { findUnique: async () => null },
    pushSubscription: { findMany: async () => [] },
  };
  const first = await sendSubscriptionExpiryReminders(db, { now, config: {} });
  assert.deepEqual(first, { checked: 2, notified: 2 });
  const second = await sendSubscriptionExpiryReminders(db, { now, config: {} });
  assert.deepEqual(second, { checked: 2, notified: 0 }, 'no duplicate reminders');
  assert.equal(notifications[0].type, 'subscription_expiry');
});

test('calls: ICE config is STUN-only until TURN env is complete', () => {
  const stunOnly = iceConfigFromEnv({});
  assert.equal(stunOnly.turnConfigured, false);
  assert.equal(stunOnly.iceServers.length, 1);
  assert.match(stunOnly.iceServers[0].urls[0], /^stun:/);
  const partial = iceConfigFromEnv({ TURN_URLS: 'turn:turn.example:3478' });
  assert.equal(partial.turnConfigured, false, 'username+credential required');
  const full = iceConfigFromEnv({
    TURN_URLS: 'turn:turn.example:3478, turns:turn.example:5349',
    TURN_USERNAME: 'u', TURN_CREDENTIAL: 'c',
  });
  assert.equal(full.turnConfigured, true);
  assert.equal(full.iceServers[1].urls.length, 2);
  assert.equal(full.iceServers[1].username, 'u');
});

test('calls: signalling only between matched, unblocked members', async () => {
  const dbWith = ({ match, block }) => ({
    match: { findUnique: async () => match },
    block: { findFirst: async () => block },
  });
  assert.deepEqual(
    await verifyCallPair(dbWith({ match: { id: 'm1', status: 'ACTIVE' }, block: null }), 'a', 'b'),
    { ok: true, matchId: 'm1' });
  assert.equal((await verifyCallPair(dbWith({ match: null, block: null }), 'a', 'b')).error, 'NOT_MATCHED');
  assert.equal((await verifyCallPair(
    dbWith({ match: { id: 'm1', status: 'UNMATCHED' }, block: null }), 'a', 'b')).error, 'NOT_MATCHED');
  assert.equal((await verifyCallPair(
    dbWith({ match: { id: 'm1', status: 'ACTIVE' }, block: { blockerId: 'b' } }), 'a', 'b')).error, 'BLOCKED');
  assert.equal((await verifyCallPair(dbWith({ match: null, block: null }), 'a', 'a')).error, 'INVALID_PEER');
  // Payload validation.
  assert.equal(validateCallPayload('call:offer',
    { toUserId: 'b', kind: 'video', sdp: { type: 'offer', sdp: 'v=0' } }).ok, true);
  assert.equal(validateCallPayload('call:offer', { toUserId: 'b' }).ok, false);
  assert.equal(validateCallPayload('call:ice',
    { toUserId: 'b', candidate: { candidate: 'candidate:1' } }).ok, true);
  assert.equal(validateCallPayload('call:end', { toUserId: 'b' }).ok, true);
  assert.equal(validateCallPayload('call:hack', { toUserId: 'b' }).ok, false);
});

test('social: unconfigured publish stays QUEUED, never fake-published', async () => {
  const post = {
    id: 'p1', platform: 'instagram', content: 'hi', status: 'QUEUED',
    scheduledFor: new Date(), mediaUrl: null,
  };
  const updates = [];
  const db = {
    scheduledPost: {
      update: async ({ data }) => { updates.push(data); return { ...post, ...data }; },
      findMany: async () => [post],
    },
  };
  const result = await publishScheduledPost(db, post, { config: socialConfigFromEnv({}) });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'SOCIAL_NOT_CONFIGURED');
  assert.equal(result.post.status, 'QUEUED');
  assert.equal(result.post.error, 'NOT_CONFIGURED');
  assert.deepEqual(
    await publishDueScheduledPosts(db, { config: {} }),
    { due: 0, published: 0, skipped: 'not-configured' });
  assert.equal(isSocialConfigured(socialConfigFromEnv({ SOCIAL_WEBHOOK_URL: 'https://x' })), true);
  assert.equal(scheduledPostSchema.safeParse({
    platform: 'instagram', content: 'hi', scheduledFor: new Date().toISOString(),
  }).success, true);
  assert.equal(scheduledPostSchema.safeParse({
    platform: 'myspace', content: 'hi', scheduledFor: new Date().toISOString(),
  }).success, false);
});

test('social: publish marks PUBLISHED only on webhook 2xx', async () => {
  const post = {
    id: 'p1', platform: 'x', content: 'hi', status: 'QUEUED',
    scheduledFor: new Date(), mediaUrl: null,
  };
  const db = {
    scheduledPost: { update: async ({ data }) => ({ ...post, ...data }) },
  };
  const config = { webhookUrl: 'https://publisher.example/hook', webhookSecret: 's' };
  const ok = await publishScheduledPost(db, post, {
    config,
    fetchImpl: async (url, options) => {
      assert.equal(options.headers.authorization, 'Bearer s');
      return { ok: true, status: 200, json: async () => ({ providerPostId: 'ext-1' }) };
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.post.status, 'PUBLISHED');
  assert.equal(ok.post.providerPostId, 'ext-1');
  const failed = await publishScheduledPost(db, post, {
    config, fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }),
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.post.status, 'FAILED');
});

test('audit: metadata is scrubbed of secrets', async () => {
  const scrubbed = scrubAuditMetadata({
    status: 200, password: 'hunter2', nested: { token: 'abc', keep: 'yes' },
  });
  assert.deepEqual(scrubbed, { status: 200, nested: { keep: 'yes' } });
  let created = null;
  const db = { adminAuditLog: { create: async ({ data }) => { created = data; return data; } } };
  await writeAuditLog(db, {
    actorId: 'a1', action: 'admin.login', metadata: { secret: 'x', ok: true },
  });
  assert.deepEqual(created.metadata, { ok: true });
  // Audit failure never throws.
  const broken = { adminAuditLog: { create: async () => { throw new Error('db down'); } } };
  assert.equal(await writeAuditLog(broken, { action: 'admin.login' }), null);
});

test('verified badge: serializer exposes boolean only, never the document', () => {
  const user = {
    id: 'u1', premiumUntil: null, verifiedAt: new Date(),
    profile: { displayName: 'Ama', interests: [] }, photos: [],
  };
  const serialized = serializePublicUser(user);
  assert.equal(serialized.isVerified, true);
  assert.equal(serialized.verifiedBadge, 'verified');
  assert.equal(serialized.profile.isVerified, true);
  assert.ok(!JSON.stringify(serialized).includes('document'));
  const plain = serializePublicUser({ ...user, verifiedAt: null });
  assert.equal(plain.isVerified, false);
  assert.equal(plain.verifiedBadge, null);
  assert.equal(verificationSubmitSchema.safeParse({
    documentUrl: 'https://docs.example/id.jpg', note: 'hi',
  }).success, true);
  assert.equal(verificationSubmitSchema.safeParse({
    documentUrl: 'http://docs.example/id.jpg',
  }).success, false, 'document link must be https');
});

test('wiring: routes mounted, admin guards, schema and migration additive', async () => {
  const [app, admin, schema, migration, envExample, pkg] = await Promise.all([
    backendFile('src/app.js'), backendFile('src/routes/admin.js'),
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261224060000_phase_c_push_admin_calls_verification_social/migration.sql'),
    backendFile('.env.example'), backendFile('package.json'),
  ]);
  for (const mount of ["app.use('/api/push', pushRouter)", "app.use('/api/calls', callsRouter)",
    "app.use('/api/verification', verificationRouter)", "app.use('/api/admin', adminRouter)"]) {
    assert.ok(app.includes(mount), mount);
  }
  assert.match(app, /attachCallSignalling\(io, socket, prisma\)/);
  assert.match(app, /sendSubscriptionExpiryReminders/);
  // Separate admin login + audit + per-endpoint guards.
  assert.match(admin, /adminRouter\.post\('\/login'/);
  assert.match(admin, /admin\.login\.failed/);
  for (const guardUse of ["guard('finance')", "guard('reportsReview')", "guard('adminsManage')",
    "guard('auditRead')", "guard('verification')", "guard('social')", "guard('game')"]) {
    assert.ok(admin.includes(guardUse), guardUse);
  }
  assert.match(admin, /adminRouter\.get\('\/analytics'/);
  assert.match(admin, /LAST_SUPER_ADMIN/);
  assert.match(admin, /CANNOT_CHANGE_OWN_ROLE/);
  for (const model of ['model PushSubscription', 'model PushPreference',
    'model AdminAuditLog', 'model VerificationRequest', 'model ScheduledPost',
    'enum AdminRole']) {
    assert.ok(schema.includes(model), model);
  }
  assert.match(migration, /UPDATE "User" SET "adminRole" = 'SUPER_ADMIN' WHERE "role" = 'ADMIN'/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|DELETE FROM|TRUNCATE/i);
  for (const name of ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT',
    'TURN_URLS', 'TURN_USERNAME', 'TURN_CREDENTIAL',
    'SOCIAL_WEBHOOK_URL', 'SOCIAL_WEBHOOK_SECRET']) {
    assert.ok(envExample.includes(name), name);
  }
  assert.match(pkg, /"web-push"/, 'web-push dependency declared');
});
