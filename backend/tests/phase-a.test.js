import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  createEmailClient, emailConfigFromEnv, isEmailConfigured, parseFrom,
  frontendBaseUrl, resetPasswordUrl,
} from '../src/services/email.js';
import {
  hashEmailToken, issueEmailToken, consumeEmailToken, requestPasswordReset,
  requestEmailVerification, resetPasswordWithToken, verifyEmailWithToken,
  EMAIL_TOKEN_TTL_MS,
} from '../src/services/accountEmail.js';
import {
  REPORT_CATEGORIES, blockUser, unblockUser, createReport, reviewReport,
  isBlockedEitherWay,
} from '../src/services/safety.js';
import {
  validatePhotoInput, deleteFromCloudinary, MAX_PHOTOS_PER_USER,
} from '../src/services/cloudinary.js';
import { publicConfig } from '../src/config/catalog.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-24T12:00:00Z');

// In-memory stand-in for the Prisma surface Phase A services use.
function fakeDb() {
  let seq = 0;
  const state = {
    users: new Map(), emailTokens: [], blocks: [], reports: [],
    refreshTokens: [], members: [],
  };
  const matchWhere = (row, where = {}) => Object.entries(where).every(([key, cond]) => {
    if (key === 'OR') return cond.some((w) => matchWhere(row, w));
    if (key === 'NOT') return !cond.some((w) => matchWhere(row, w));
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('in' in cond) return cond.in.includes(row[key]);
      if ('gt' in cond) return new Date(row[key]) > cond.gt;
      if ('not' in cond) return row[key] !== cond.not;
      // Composite unique keys (blockerId_blockedId etc.) match subfields.
      return Object.entries(cond).every(([k, v]) => row[k] === v);
    }
    return row[key] === cond;
  });
  const collection = (rows) => ({
    findUnique: async ({ where }) => rows.find((r) => matchWhere(r, where)) || null,
    findFirst: async ({ where = {}, orderBy } = {}) => {
      const found = rows.filter((r) => matchWhere(r, where));
      if (orderBy?.createdAt === 'desc') found.sort((a, b) => b.createdAt - a.createdAt);
      return found[0] || null;
    },
    findMany: async ({ where = {}, orderBy } = {}) => {
      const found = rows.filter((r) => matchWhere(r, where));
      if (orderBy?.createdAt === 'desc') found.sort((a, b) => b.createdAt - a.createdAt);
      return found;
    },
    create: async ({ data }) => {
      const row = { id: `id${++seq}`, createdAt: NOW, usedAt: null, status: 'OPEN', ...data };
      rows.push(row);
      return row;
    },
    update: async ({ where, data }) => {
      const row = rows.find((r) => matchWhere(r, where));
      if (!row) { const e = new Error('not found'); e.code = 'P2025'; throw e; }
      for (const [k, v] of Object.entries(data)) {
        row[k] = v && typeof v === 'object' && 'increment' in v ? (row[k] || 0) + v.increment : v;
      }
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
      const row = { id: `id${++seq}`, createdAt: NOW, usedAt: null, ...create };
      rows.push(row);
      return row;
    },
  });
  const db = {
    state,
    $transaction: async (fn) => fn(db),
    user: {
      ...collection([...state.users.values()]),
      findUnique: async ({ where }) => (where.id
        ? state.users.get(where.id) || null
        : [...state.users.values()].find((u) => u.email === where.email) || null),
      update: async ({ where, data }) => {
        const user = state.users.get(where.id);
        for (const [k, v] of Object.entries(data)) {
          user[k] = v && typeof v === 'object' && 'increment' in v ? (user[k] || 0) + v.increment : v;
        }
        return user;
      },
    },
    emailToken: collection(state.emailTokens),
    block: collection(state.blocks),
    report: collection(state.reports),
    refreshToken: collection(state.refreshTokens),
    conversationMember: collection(state.members),
  };
  const addUser = (user) => state.users.set(user.id, {
    status: 'ACTIVE', role: 'MEMBER', tokenVersion: 0, emailVerifiedAt: null, ...user,
  });
  return { db, state, addUser };
}

const fakeMailer = (configured = true, fail = false) => ({
  configured,
  sent: [],
  async send(message) {
    if (!configured) { const e = new Error('EMAIL_NOT_CONFIGURED'); e.code = 'EMAIL_NOT_CONFIGURED'; e.status = 503; throw e; }
    if (fail) { const e = new Error('EMAIL_SEND_FAILED'); e.code = 'EMAIL_SEND_FAILED'; e.status = 502; throw e; }
    this.sent.push(message);
    return { sent: true };
  },
});
const tokenFromMail = (mailer) => decodeURIComponent(
  /#token=([A-Za-z0-9\-_%]+)/.exec(mailer.sent[0].text)[1],
);

test('email config: provider inference, honest unconfigured, from parsing', async () => {
  assert.equal(isEmailConfigured(emailConfigFromEnv({})), false);
  assert.equal(isEmailConfigured(emailConfigFromEnv({ RESEND_API_KEY: 'k' })), false, 'needs EMAIL_FROM');
  assert.equal(isEmailConfigured(emailConfigFromEnv({
    RESEND_API_KEY: 'k', EMAIL_FROM: 'KindMeet <hello@kindmeet.love>',
  })), true);
  assert.equal(emailConfigFromEnv({ SENDGRID_API_KEY: 'k' }).provider, 'sendgrid');
  assert.equal(isEmailConfigured(emailConfigFromEnv({
    EMAIL_PROVIDER: 'resend', SENDGRID_API_KEY: 'k', EMAIL_FROM: 'a@b.co',
  })), false, 'provider/key mismatch is unconfigured');
  assert.deepEqual(parseFrom('KindMeet <hello@kindmeet.love>'), { name: 'KindMeet', email: 'hello@kindmeet.love' });
  assert.deepEqual(parseFrom('hello@kindmeet.love'), { email: 'hello@kindmeet.love' });
  assert.equal(parseFrom('not-an-email'), null);
  const client = createEmailClient(emailConfigFromEnv({}));
  assert.equal(client.configured, false);
  await assert.rejects(() => client.send({ to: 'a@b.co', subject: 'x', text: 'y' }),
    (e) => e.code === 'EMAIL_NOT_CONFIGURED' && e.status === 503);
  assert.equal(frontendBaseUrl({ FRONTEND_URL: 'https://x.example/app/', FRONTEND_ORIGIN: 'https://o.example' }),
    'https://x.example/app');
  assert.match(resetPasswordUrl('https://kindmeet.love', 'a b'), /reset-password\.html#token=a%20b$/);
});

test('email client: Resend and SendGrid request shapes, provider failure is 502', async () => {
  const calls = [];
  const okFetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, status: 202, json: async () => ({}) };
  };
  const resend = createEmailClient(
    { provider: 'resend', resendApiKey: 'rk', from: 'KindMeet <hello@kindmeet.love>' }, okFetch);
  await resend.send({ to: 'member@example.com', subject: 'Hi', text: 'Body', html: '<p>Body</p>' });
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer rk');
  assert.deepEqual(JSON.parse(calls[0].options.body).to, ['member@example.com']);

  const sendgrid = createEmailClient(
    { provider: 'sendgrid', sendgridApiKey: 'sk', from: 'KindMeet <hello@kindmeet.love>' }, okFetch);
  await sendgrid.send({ to: 'member@example.com', subject: 'Hi', text: 'Body' });
  assert.equal(calls[1].url, 'https://api.sendgrid.com/v3/mail/send');
  const body = JSON.parse(calls[1].options.body);
  assert.deepEqual(body.from, { name: 'KindMeet', email: 'hello@kindmeet.love' });
  assert.deepEqual(body.personalizations, [{ to: [{ email: 'member@example.com' }] }]);

  const failing = createEmailClient(
    { provider: 'resend', resendApiKey: 'rk', from: 'a@b.co' },
    async () => ({ ok: false, status: 422, json: async () => ({ message: 'secret detail' }) }));
  await assert.rejects(() => failing.send({ to: 'm@example.com', subject: 'x', text: 'y' }),
    (e) => e.code === 'EMAIL_SEND_FAILED' && e.status === 502 && !e.message.includes('secret'));
});

test('forgot password: 503 unconfigured, generic answer, hashed single-use token', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'member@example.com' });
  const url = (t) => resetPasswordUrl('https://kindmeet.love', t);

  const unconfigured = await requestPasswordReset(db, {
    email: 'member@example.com', mailer: fakeMailer(false), resetUrlForToken: url, now: NOW,
  });
  assert.deepEqual(unconfigured, { error: 'EMAIL_NOT_CONFIGURED', status: 503 });
  assert.equal(state.emailTokens.length, 0, 'no token issued when email is unconfigured');

  const mailer = fakeMailer();
  const known = await requestPasswordReset(db, {
    email: 'member@example.com', mailer, resetUrlForToken: url, now: NOW,
  });
  assert.equal(known.ok, true);
  assert.equal(mailer.sent.length, 1);
  const token = tokenFromMail(mailer);
  assert.equal(state.emailTokens[0].tokenHash, hashEmailToken(token), 'only the hash is stored');
  assert.ok(!JSON.stringify(state.emailTokens).includes(token), 'raw token never stored');
  assert.equal(state.emailTokens[0].expiresAt.getTime() - NOW.getTime(), EMAIL_TOKEN_TTL_MS.PASSWORD_RESET);

  // Unknown and non-active accounts get the same generic answer, no mail.
  const unknown = await requestPasswordReset(db, {
    email: 'nobody@example.com', mailer, resetUrlForToken: url, now: NOW,
  });
  assert.equal(unknown.message, known.message);
  assert.equal(mailer.sent.length, 1);

  // Immediate re-request is throttled (cooldown) but still generic.
  const throttled = await requestPasswordReset(db, {
    email: 'member@example.com', mailer, resetUrlForToken: url, now: new Date(NOW.getTime() + 1000),
  });
  assert.equal(throttled.message, known.message);
  assert.equal(mailer.sent.length, 1);

  // Reset consumes the token once and revokes sessions.
  state.refreshTokens.push({ id: 'r1', userId: 'u1', revokedAt: null });
  const reset = await resetPasswordWithToken(db, { token, passwordHash: 'new-hash', now: NOW });
  assert.equal(reset.ok, true);
  assert.equal(state.users.get('u1').passwordHash, 'new-hash');
  assert.equal(state.users.get('u1').tokenVersion, 1);
  assert.ok(state.refreshTokens[0].revokedAt);
  const reuse = await resetPasswordWithToken(db, { token, passwordHash: 'x', now: NOW });
  assert.equal(reuse.error, 'INVALID_OR_EXPIRED_TOKEN', 'single-use');
});

test('email tokens: expiry, supersede, wrong purpose, send-failure invalidation', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'member@example.com' });
  const first = await issueEmailToken(db, { userId: 'u1', purpose: 'PASSWORD_RESET', now: NOW });
  const second = await issueEmailToken(db, { userId: 'u1', purpose: 'PASSWORD_RESET', now: NOW });
  assert.equal((await consumeEmailToken(db, { token: first, purpose: 'PASSWORD_RESET', now: NOW })).error,
    'INVALID_OR_EXPIRED_TOKEN', 'superseded token is dead');
  assert.equal((await consumeEmailToken(db, { token: second, purpose: 'EMAIL_VERIFICATION', now: NOW })).error,
    'INVALID_OR_EXPIRED_TOKEN', 'wrong purpose is dead');
  const expired = await issueEmailToken(db, { userId: 'u1', purpose: 'EMAIL_VERIFICATION', now: NOW });
  const later = new Date(NOW.getTime() + EMAIL_TOKEN_TTL_MS.EMAIL_VERIFICATION + 1);
  assert.equal((await consumeEmailToken(db, { token: expired, purpose: 'EMAIL_VERIFICATION', now: later })).error,
    'INVALID_OR_EXPIRED_TOKEN', 'expired token is dead');

  const mailer = fakeMailer(true, true);
  const failed = await requestEmailVerification(db, {
    userId: 'u1', mailer, verifyUrlForToken: (t) => `https://kindmeet.love/verify-email.html#token=${t}`,
    now: new Date(NOW.getTime() + 2 * 60 * 60 * 1000),
  });
  assert.deepEqual(failed, { error: 'EMAIL_SEND_FAILED', status: 502 });
  assert.ok(state.emailTokens.filter((t) => t.purpose === 'EMAIL_VERIFICATION').every((t) => t.usedAt), 'failed send leaves no live verification token');
});

test('email verification: sends, verifies once, already-verified is honest', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'member@example.com' });
  const mailer = fakeMailer();
  const sent = await requestEmailVerification(db, {
    userId: 'u1', mailer,
    verifyUrlForToken: (t) => `https://kindmeet.love/verify-email.html#token=${t}`, now: NOW,
  });
  assert.deepEqual(sent, { ok: true, sent: true });
  const token = tokenFromMail(mailer);
  const verified = await verifyEmailWithToken(db, { token, now: NOW });
  assert.equal(verified.ok, true);
  assert.equal(state.users.get('u1').emailVerifiedAt, NOW);
  assert.equal((await verifyEmailWithToken(db, { token, now: NOW })).error, 'INVALID_OR_EXPIRED_TOKEN');
  const again = await requestEmailVerification(db, {
    userId: 'u1', mailer, verifyUrlForToken: (t) => t, now: NOW,
  });
  assert.deepEqual(again, { ok: true, alreadyVerified: true, sent: false });
  const unconfigured = await requestEmailVerification(db, {
    userId: 'u1', mailer: fakeMailer(false), verifyUrlForToken: (t) => t, now: NOW,
  });
  assert.equal(unconfigured.status, 503);
});

test('block/report: categories, duplicate window, alsoBlock, unblock', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'u1', email: 'a@example.com' });
  addUser({ id: 'u2', email: 'b@example.com' });
  assert.deepEqual(REPORT_CATEGORIES, ['harassment', 'scam', 'fake', 'inappropriate', 'other']);
  assert.equal((await blockUser(db, { blockerId: 'u1', targetUserId: 'u1' })).error, 'CANNOT_BLOCK_SELF');
  assert.equal((await createReport(db, {
    reporterId: 'u1', targetUserId: 'u2', reason: 'rude', now: NOW,
  })).error, 'VALIDATION_ERROR');
  const report = await createReport(db, {
    reporterId: 'u1', targetUserId: 'u2', reason: 'scam', details: 'Asked for money',
    alsoBlock: true, now: NOW,
  });
  assert.equal(report.ok, true);
  assert.equal(report.blocked, true);
  assert.equal(await isBlockedEitherWay(db, 'u1', 'u2'), true);
  assert.equal(await isBlockedEitherWay(db, 'u2', 'u1'), true, 'enforced both directions');
  const duplicate = await createReport(db, {
    reporterId: 'u1', targetUserId: 'u2', reason: 'scam', now: NOW,
  });
  assert.equal(duplicate.duplicate, true);
  assert.equal(state.reports.length, 1);
  // Chat-context reports require conversation membership.
  const foreign = await createReport(db, {
    reporterId: 'u1', targetUserId: 'u2', reason: 'harassment', conversationId: 'cX', now: NOW,
  });
  assert.equal(foreign.error, 'FORBIDDEN');
  await unblockUser(db, { blockerId: 'u1', targetUserId: 'u2' });
  assert.equal(await isBlockedEitherWay(db, 'u1', 'u2'), false);
});

test('admin review: suspend/ban revoke sessions, admins and self protected', async () => {
  const { db, state, addUser } = fakeDb();
  addUser({ id: 'admin', email: 'admin@example.com', role: 'ADMIN' });
  addUser({ id: 'u2', email: 'b@example.com' });
  addUser({ id: 'admin2', email: 'admin2@example.com', role: 'ADMIN' });
  state.reports.push({
    id: 'rep1', reporterId: 'u2', targetId: 'u2', reason: 'fake', status: 'OPEN', createdAt: NOW,
  });
  state.refreshTokens.push({ id: 'r1', userId: 'u2', revokedAt: null });
  const suspended = await reviewReport(db, {
    reportId: 'rep1', adminId: 'admin', action: 'suspend', adminNote: 'Verified scam', now: NOW,
  });
  assert.equal(suspended.report.status, 'RESOLVED');
  assert.equal(suspended.report.reviewedById, 'admin');
  assert.equal(suspended.target.status, 'SUSPENDED');
  assert.equal(state.users.get('u2').tokenVersion, 1);
  assert.ok(state.refreshTokens[0].revokedAt);

  state.reports.push({
    id: 'rep2', reporterId: 'u2', targetId: 'admin2', reason: 'other', status: 'OPEN', createdAt: NOW,
  });
  assert.equal((await reviewReport(db, { reportId: 'rep2', adminId: 'admin', action: 'ban', now: NOW })).error,
    'CANNOT_MODERATE_ADMIN');
  state.reports.push({
    id: 'rep3', reporterId: 'u2', targetId: 'admin', reason: 'other', status: 'OPEN', createdAt: NOW,
  });
  assert.equal((await reviewReport(db, { reportId: 'rep3', adminId: 'admin', action: 'ban', now: NOW })).error,
    'CANNOT_CHANGE_OWN_STATUS');
  assert.equal((await reviewReport(db, { reportId: 'nope', adminId: 'admin', action: 'resolve', now: NOW })).status, 404);
  const reviewed = await reviewReport(db, { reportId: 'rep2', adminId: 'admin', action: 'under_review', now: NOW });
  assert.equal(reviewed.report.status, 'UNDER_REVIEW');
});

test('photo validation: magic bytes, gif, size; cloudinary delete signs destroy', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString('base64');
  assert.equal(validatePhotoInput({ imageDataUrl: `data:image/png;base64,${png}` }).ok, true);
  assert.equal(validatePhotoInput({ imageDataUrl: `data:image/jpeg;base64,${png}` }).ok, false,
    'declared type must match bytes');
  const gif = Buffer.from('GIF89a123456').toString('base64');
  assert.equal(validatePhotoInput({ imageDataUrl: `data:image/gif;base64,${gif}` }).ok, true);
  const html = Buffer.from('<script>alert(1)</script>').toString('base64');
  assert.equal(validatePhotoInput({ imageDataUrl: `data:image/png;base64,${html}` }).ok, false);
  assert.equal(MAX_PHOTOS_PER_USER, 10);

  const calls = [];
  const config = { cloudName: 'demo', apiKey: 'k', apiSecret: 's' };
  const ok = await deleteFromCloudinary(config, 'kindmeet/users/u1/abc', async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ result: 'ok' }) };
  });
  assert.equal(ok, true);
  assert.match(calls[0].url, /\/image\/destroy$/);
  assert.equal(calls[0].options.body.get('public_id'), 'kindmeet/users/u1/abc');
  await assert.rejects(
    () => deleteFromCloudinary(config, 'x', async () => ({ ok: false, json: async () => ({}) })),
    (e) => e.code === 'PHOTO_DELETE_FAILED');
});

test('public config exposes the email feature flag honestly', () => {
  const off = publicConfig({ paypalConfigured: false, photosConfigured: false, emailConfigured: false });
  assert.equal(off.features.email, false);
  const on = publicConfig({ paypalConfigured: false, photosConfigured: true, emailConfigured: true });
  assert.equal(on.features.email, true);
  assert.equal(on.features.photos, true);
});

test('phase A schema, additive migration and routes are registered', async () => {
  const [schema, migration, auth, discovery, admin, profile, app] = await Promise.all([
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261224040000_phase_a_email_safety_photos/migration.sql'),
    backendFile('src/routes/auth.js'),
    backendFile('src/routes/discovery.js'),
    backendFile('src/routes/admin.js'),
    backendFile('src/routes/profile.js'),
    backendFile('src/app.js'),
  ]);
  assert.match(schema, /model EmailToken \{/);
  assert.match(schema, /tokenHash String\s+@unique/);
  assert.match(migration, /CREATE TABLE "EmailToken"/);
  assert.match(migration, /ADD COLUMN "sortOrder" INTEGER NOT NULL DEFAULT 0/);
  assert.doesNotMatch(migration, /DROP (TABLE|COLUMN|TYPE)/);
  for (const needle of [
    "post('/forgot-password'", "post('/reset-password'", "post('/verify-email'",
    "post('/verify-email/request'", 'EMAIL_NOT_CONFIGURED',
  ]) assert.ok(auth.includes(needle) || app.includes(needle), `auth missing ${needle}`);
  for (const needle of ["get('/blocks'", "post('/blocks'", "delete('/blocks/:targetUserId'", "post('/reports'"]) {
    assert.ok(discovery.includes(needle), `discovery missing ${needle}`);
  }
  for (const needle of ["get('/reports'", "post(\n  '/reports/:id/review'", "get('/photos'", "patch(\n  '/photos/:id'"]) {
    assert.ok(admin.includes(needle), `admin missing ${needle}`);
  }
  for (const needle of ["get('/photos'", "post('/photos'", "patch('/photos/:id'", "put(\n  '/photos/order'", "delete('/photos/:id'", 'PHOTOS_NOT_CONFIGURED']) {
    assert.ok(profile.includes(needle), `profile missing ${needle}`);
  }
  assert.match(app, /\/api\/auth\/forgot-password', limiter\(5\)/);
  // Blocked enforcement points stay in place.
  const messages = await backendFile('src/routes/messages.js');
  assert.match(messages, /BLOCKED/);
  assert.match(discovery, /blocksMade/);
  assert.match(discovery, /blocked/);
});
