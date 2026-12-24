// lastActiveAt tracking for honest DAU/WAU/MAU + "online" (last-seen)
// analytics. Updated on authenticated activity, throttled in the
// database itself: the conditional updateMany only writes when the
// stored value is missing or older than the throttle window, so a
// busy member causes at most one write per window. Fire-and-forget:
// a failure here must never fail the member's request.
export const ACTIVITY_THROTTLE_MS = 5 * 60 * 1000;

export async function touchLastActive(db, userId, now = new Date(), throttleMs = ACTIVITY_THROTTLE_MS) {
  if (!db?.user?.updateMany || !userId) return { count: 0 };
  const cutoff = new Date(now.getTime() - throttleMs);
  return db.user.updateMany({
    where: {
      id: userId,
      OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: cutoff } }],
    },
    data: { lastActiveAt: now },
  });
}

export function touchLastActiveSoon(db, userId) {
  touchLastActive(db, userId).catch(() => {});
}
