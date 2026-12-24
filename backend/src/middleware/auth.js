import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../config/db.js';
import { touchLastActiveSoon } from '../services/activity.js';

export { JWT_ISSUER, JWT_AUDIENCE } from '../services/tokens.js';
import {
  signAccessToken as signToken,
  verifyAccessToken as verifyToken,
  authenticateAccessToken as authenticateToken,
} from '../services/tokens.js';

export const signAccessToken = (user) => signToken(user, env.JWT_ACCESS_SECRET);
export const verifyAccessToken = (token) => verifyToken(token, env.JWT_ACCESS_SECRET);
export const authenticateAccessToken = (db, token) =>
  authenticateToken(db, token, env.JWT_ACCESS_SECRET);

export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function createRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function persistRefreshToken({ token, userId, req }) {
  return prisma.refreshToken.create({
    data: {
      userId,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      userAgent: req.get('user-agent')?.slice(0, 500),
      ipAddress: req.ip,
    },
  });
}

const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
  domain: env.COOKIE_DOMAIN,
  path: '/api/auth',
});

export function setRefreshCookie(res, token) {
  res.cookie('kindmeet_refresh', token, { ...refreshCookieOptions(), maxAge: REFRESH_TTL_MS });
}

export function clearRefreshCookie(res) {
  res.clearCookie('kindmeet_refresh', refreshCookieOptions());
}

export function requireAuth(req, res, next) {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'AUTH_REQUIRED' });
  return authenticateAccessToken(prisma, header.slice(7))
    .then(({ auth, error }) => {
      if (error) return res.status(401).json({ error });
      req.auth = auth;
      // Phase D: throttled last-seen tracking for DAU/WAU/MAU and the
      // honest "online" count. Fire-and-forget; never blocks a request.
      touchLastActiveSoon(prisma, auth.sub);
      return next();
    })
    .catch(next);
}

export function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.auth?.role)
    ? next()
    : res.status(403).json({ error: 'FORBIDDEN' });
}
