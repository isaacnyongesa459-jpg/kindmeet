import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/db.js';

const ACCESS_TTL = '15m';
const REFRESH_TTL_MS = 1000 * 60 * 60 * 24 * 30;

export function signAccessToken(user) {
  return jwt.sign({ sub: user.id, role: user.role }, env.JWT_ACCESS_SECRET, { expiresIn: ACCESS_TTL });
}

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

export function setRefreshCookie(res, token) {
  res.cookie('kindmeet_refresh', token, {
    httpOnly: true,
    secure: env.NODE_ENV === 'production',
    sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
    domain: env.COOKIE_DOMAIN,
    path: '/api/auth',
    maxAge: REFRESH_TTL_MS,
  });
}

export function clearRefreshCookie(res) {
  res.clearCookie('kindmeet_refresh', { path: '/api/auth', domain: env.COOKIE_DOMAIN });
}

export async function requireAuth(req, res, next) {
  const header = req.get('authorization');
  if (!header?.startsWith('Bearer ')) return res.status(401).json({ error: 'AUTH_REQUIRED' });
  let claims;
  try {
    claims = jwt.verify(header.slice(7), env.JWT_ACCESS_SECRET);
  } catch {
    return res.status(401).json({ error: 'INVALID_ACCESS_TOKEN' });
  }
  try {
    const account = await prisma.user.findUnique({ where: { id: claims.sub }, select: { status: true } });
    if (!account || account.status !== 'ACTIVE') return res.status(401).json({ error: 'ACCOUNT_UNAVAILABLE' });
    req.auth = claims;
    return next();
  } catch (error) {
    return next(error);
  }
}

export function requireRole(...roles) {
  return (req, res, next) => roles.includes(req.auth?.role)
    ? next()
    : res.status(403).json({ error: 'FORBIDDEN' });
}
