// Refresh-token rotation with reuse detection. The presented token is
// claimed with a single conditional UPDATE (revokedAt IS NULL), so two
// concurrent refreshes with the same token cannot both mint sessions.
// Presenting an already-rotated token after a short grace window (for
// legitimate multi-tab races) is treated as theft: every refresh token
// for the user is revoked, forcing a fresh sign-in everywhere.
export const REFRESH_REUSE_GRACE_MS = 10_000;

export async function rotateRefreshToken(db, tokenHash, now = new Date()) {
  const stored = await db.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: { include: { profile: true } } },
  });
  if (!stored) return { error: 'INVALID_REFRESH_TOKEN' };
  if (stored.revokedAt) {
    if (now.getTime() - new Date(stored.revokedAt).getTime() > REFRESH_REUSE_GRACE_MS) {
      await db.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: now },
      });
      return { error: 'INVALID_REFRESH_TOKEN', reuseDetected: true };
    }
    return { error: 'INVALID_REFRESH_TOKEN' };
  }
  if (stored.expiresAt <= now || stored.user.status !== 'ACTIVE') {
    return { error: 'INVALID_REFRESH_TOKEN' };
  }
  const claimed = await db.refreshToken.updateMany({
    where: { id: stored.id, revokedAt: null, expiresAt: { gt: now } },
    data: { revokedAt: now },
  });
  if (claimed.count !== 1) return { error: 'INVALID_REFRESH_TOKEN' };
  return { user: stored.user };
}
