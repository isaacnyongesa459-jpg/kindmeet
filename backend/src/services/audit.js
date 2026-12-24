// Admin audit log (Phase C): append-only record of admin logins and
// mutating admin actions. Best-effort — an audit write failure must
// never break the admin action itself, but it is never faked either.
// Metadata is scrubbed of anything secret-shaped before storage.
const SECRET_KEY = /password|token|secret|credential|authorization|cookie|details/i;

export function scrubAuditMetadata(value, depth = 0) {
  if (value == null || depth > 3) return value ?? null;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrubAuditMetadata(v, depth + 1));
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !SECRET_KEY.test(key))
      .slice(0, 30)
      .map(([key, v]) => [key, scrubAuditMetadata(v, depth + 1)]));
  }
  return typeof value === 'string' ? value.slice(0, 500) : value;
}

export async function writeAuditLog(db, {
  actorId = null, actorEmail = null, adminRole = null, action,
  targetType = null, targetId = null, metadata = null, req = null,
} = {}) {
  if (!db?.adminAuditLog || !action) return null;
  try {
    return await db.adminAuditLog.create({
      data: {
        actorId, actorEmail, adminRole, action, targetType,
        targetId: targetId ? String(targetId).slice(0, 128) : null,
        metadata: metadata ? scrubAuditMetadata(metadata) : undefined,
        ipAddress: req?.ip || null,
        userAgent: req?.get?.('user-agent')?.slice(0, 500) || null,
      },
    });
  } catch {
    return null;
  }
}
