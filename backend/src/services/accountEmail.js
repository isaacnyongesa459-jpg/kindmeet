// Password-reset and email-verification token flows. The database
// client and mailer are injected so every branch is unit-testable with
// fakes; routes stay thin. Security properties:
//  - only the SHA-256 hash of a token is stored (raw token is emailed)
//  - tokens expire (reset 1h, verification 24h) and are single-use,
//    claimed with a conditional UPDATE so racing uses cannot both win
//  - issuing a token supersedes earlier unused tokens for that purpose
//  - forgot-password answers identically whether or not the account
//    exists (no account enumeration), and sends nothing for
//    non-ACTIVE accounts
//  - without email configuration the result is an honest
//    503 EMAIL_NOT_CONFIGURED; a provider failure is 502 and the
//    just-issued token is invalidated
//  - per-account issuance is throttled (cooldown + hourly cap) on top
//    of the per-IP rate limit in app.js
import crypto from 'node:crypto';
import { passwordResetEmail, verifyEmailEmail } from './email.js';

export const EMAIL_TOKEN_TTL_MS = {
  PASSWORD_RESET: 60 * 60 * 1000,
  EMAIL_VERIFICATION: 24 * 60 * 60 * 1000,
};
export const EMAIL_TOKEN_COOLDOWN_MS = 60 * 1000;
export const EMAIL_TOKEN_HOURLY_CAP = 5;

export const hashEmailToken = (token) =>
  crypto.createHash('sha256').update(String(token)).digest('hex');

export const generateEmailToken = () => crypto.randomBytes(32).toString('base64url');

// Issues a fresh token, superseding unused ones for the same purpose.
// Returns the raw token (for the emailed link) — never stored.
export async function issueEmailToken(db, { userId, purpose, now = new Date() }) {
  const token = generateEmailToken();
  await db.emailToken.updateMany({
    where: { userId, purpose, usedAt: null },
    data: { usedAt: now },
  });
  await db.emailToken.create({
    data: {
      userId,
      purpose,
      tokenHash: hashEmailToken(token),
      expiresAt: new Date(now.getTime() + EMAIL_TOKEN_TTL_MS[purpose]),
      createdAt: now,
    },
  });
  return token;
}

async function invalidateToken(db, token, now = new Date()) {
  await db.emailToken.updateMany({
    where: { tokenHash: hashEmailToken(token), usedAt: null },
    data: { usedAt: now },
  }).catch(() => {});
}

// True when issuance for this user/purpose is inside the cooldown or
// over the hourly cap (mail-bomb / abuse throttle).
export async function emailTokenThrottled(db, { userId, purpose, now = new Date() }) {
  const recent = await db.emailToken.findMany({
    where: {
      userId, purpose,
      createdAt: { gt: new Date(now.getTime() - 60 * 60 * 1000) },
    },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  if (recent.length >= EMAIL_TOKEN_HOURLY_CAP) return true;
  const last = recent[0]?.createdAt;
  return Boolean(last && now.getTime() - new Date(last).getTime() < EMAIL_TOKEN_COOLDOWN_MS);
}

// Claims a token exactly once. Returns { userId } or
// { error: 'INVALID_OR_EXPIRED_TOKEN' } — the same answer for unknown,
// expired, already-used and wrong-purpose tokens.
export async function consumeEmailToken(db, { token, purpose, now = new Date() }) {
  if (!token || typeof token !== 'string') return { error: 'INVALID_OR_EXPIRED_TOKEN' };
  const row = await db.emailToken.findUnique({ where: { tokenHash: hashEmailToken(token) } });
  if (!row || row.purpose !== purpose || row.usedAt) {
    return { error: 'INVALID_OR_EXPIRED_TOKEN' };
  }
  if (new Date(row.expiresAt) <= now) {
    // Retire expired tokens on first sight so they cannot linger live.
    await db.emailToken.updateMany({
      where: { id: row.id, usedAt: null }, data: { usedAt: now },
    }).catch(() => {});
    return { error: 'INVALID_OR_EXPIRED_TOKEN' };
  }
  const claimed = await db.emailToken.updateMany({
    where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  });
  if (claimed.count !== 1) return { error: 'INVALID_OR_EXPIRED_TOKEN' };
  return { userId: row.userId };
}

const GENERIC_RESET = {
  ok: true,
  message: 'If an account exists for that email, a password reset link has been sent.',
};

// POST /api/auth/forgot-password core. `mailer` is a createEmailClient
// result; `resetUrlForToken(token)` builds the emailed link.
export async function requestPasswordReset(db, { email, mailer, resetUrlForToken, now = new Date() }) {
  if (!mailer?.configured) return { error: 'EMAIL_NOT_CONFIGURED', status: 503 };
  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, email: true, status: true },
  });
  if (!user || user.status !== 'ACTIVE') return { ...GENERIC_RESET, sent: false };
  if (await emailTokenThrottled(db, { userId: user.id, purpose: 'PASSWORD_RESET', now })) {
    return { ...GENERIC_RESET, sent: false, throttled: true };
  }
  const token = await issueEmailToken(db, { userId: user.id, purpose: 'PASSWORD_RESET', now });
  try {
    await mailer.send({ to: user.email, ...passwordResetEmail(resetUrlForToken(token)) });
  } catch (error) {
    await invalidateToken(db, token, now);
    return { error: error.code || 'EMAIL_SEND_FAILED', status: error.status || 502 };
  }
  return { ...GENERIC_RESET, sent: true };
}

// Verification email for a known (signed-in or just-registered) user.
export async function requestEmailVerification(db, { userId, mailer, verifyUrlForToken, now = new Date() }) {
  if (!mailer?.configured) return { error: 'EMAIL_NOT_CONFIGURED', status: 503 };
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, status: true, emailVerifiedAt: true },
  });
  if (!user || user.status !== 'ACTIVE') return { error: 'ACCOUNT_UNAVAILABLE', status: 403 };
  if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true, sent: false };
  if (await emailTokenThrottled(db, { userId: user.id, purpose: 'EMAIL_VERIFICATION', now })) {
    return { error: 'RATE_LIMITED', status: 429 };
  }
  const token = await issueEmailToken(db, { userId: user.id, purpose: 'EMAIL_VERIFICATION', now });
  try {
    await mailer.send({ to: user.email, ...verifyEmailEmail(verifyUrlForToken(token)) });
  } catch (error) {
    await invalidateToken(db, token, now);
    return { error: error.code || 'EMAIL_SEND_FAILED', status: error.status || 502 };
  }
  return { ok: true, sent: true };
}

// Consumes a reset token and sets the new password, revoking every
// session (tokenVersion bump + refresh-token revocation) and any other
// outstanding reset tokens, in one transaction.
export async function resetPasswordWithToken(db, { token, passwordHash, now = new Date() }) {
  const run = async (tx) => {
    const consumed = await consumeEmailToken(tx, { token, purpose: 'PASSWORD_RESET', now });
    if (consumed.error) return consumed;
    const user = await tx.user.findUnique({
      where: { id: consumed.userId }, select: { id: true, status: true },
    });
    if (!user || user.status !== 'ACTIVE') return { error: 'INVALID_OR_EXPIRED_TOKEN' };
    await tx.user.update({
      where: { id: user.id },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null }, data: { revokedAt: now },
    });
    await tx.emailToken.updateMany({
      where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null },
      data: { usedAt: now },
    });
    return { ok: true, userId: user.id };
  };
  return db.$transaction ? db.$transaction(run) : run(db);
}

export async function verifyEmailWithToken(db, { token, now = new Date() }) {
  const run = async (tx) => {
    const consumed = await consumeEmailToken(tx, { token, purpose: 'EMAIL_VERIFICATION', now });
    if (consumed.error) return consumed;
    const user = await tx.user.findUnique({
      where: { id: consumed.userId },
      select: { id: true, status: true, emailVerifiedAt: true },
    });
    if (!user || user.status !== 'ACTIVE') return { error: 'INVALID_OR_EXPIRED_TOKEN' };
    if (!user.emailVerifiedAt) {
      await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } });
    }
    return { ok: true, userId: user.id, emailVerifiedAt: user.emailVerifiedAt || now };
  };
  return db.$transaction ? db.$transaction(run) : run(db);
}
