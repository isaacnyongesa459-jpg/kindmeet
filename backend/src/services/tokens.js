import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';

// Access-token signing/verification, free of env/DB imports so it is
// unit-testable with an injected secret and a mocked db.
export const JWT_ISSUER = 'kindmeet-api';
export const JWT_AUDIENCE = 'kindmeet-web';
const ACCESS_TTL = '15m';

export function signAccessToken(user, secret) {
  return jwt.sign(
    { sub: user.id, role: user.role, tv: user.tokenVersion || 0 },
    secret,
    {
      expiresIn: ACCESS_TTL, algorithm: 'HS256',
      issuer: JWT_ISSUER, audience: JWT_AUDIENCE, jwtid: crypto.randomUUID(),
    },
  );
}

export function verifyAccessToken(token, secret) {
  return jwt.verify(token, secret, {
    algorithms: ['HS256'], issuer: JWT_ISSUER, audience: JWT_AUDIENCE,
  });
}

// Full access-token authentication against the database: a suspended,
// banned or deleted account, a password change (tokenVersion bump), or an
// explicit logout (revoked jti) takes effect immediately instead of at
// access-token expiry. Role is re-read from the DB, never trusted from
// the token claim alone. Returns { auth } or { error }.
export async function authenticateAccessToken(db, token, secret) {
  let payload;
  try {
    payload = verifyAccessToken(token, secret);
  } catch {
    return { error: 'INVALID_ACCESS_TOKEN' };
  }
  if (!payload.sub || typeof payload.tv !== 'number') return { error: 'INVALID_ACCESS_TOKEN' };
  const [user, revoked] = await Promise.all([
    db.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, role: true, adminRole: true, status: true, tokenVersion: true },
    }),
    payload.jti && db.revokedAccessToken
      ? db.revokedAccessToken.findUnique({ where: { jti: payload.jti }, select: { jti: true } })
      : Promise.resolve(null),
  ]);
  if (!user || user.status !== 'ACTIVE') return { error: 'ACCOUNT_UNAVAILABLE' };
  if ((user.tokenVersion || 0) !== payload.tv) return { error: 'INVALID_ACCESS_TOKEN' };
  if (revoked) return { error: 'INVALID_ACCESS_TOKEN' };
  return { auth: { sub: user.id, role: user.role, adminRole: user.adminRole || null, jti: payload.jti, exp: payload.exp } };
}
