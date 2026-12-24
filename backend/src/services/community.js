// Community discovery + notification helpers: real aggregate stats
// for the public community page, a searchable/paginated member
// directory, and notification deep links / filtering.
//
// Database client is injected (same pattern as chat.js / safety.js)
// so everything here is unit-testable with a fake db. All counts are
// real database counts — never sampled, estimated or hardcoded. The
// only approximation is the 60s stats cache, which is labelled in the
// response (`cached`, `generatedAt`).
import { createHash } from 'node:crypto';
import { publicProfileSelect, serializePublicUser } from '../routes/helpers.js';

// A member counts as "online" for community stats / the directory
// filter while they hold a live socket, or for this long after their
// last recorded activity. (Chat presence uses the tighter 2-minute
// window in services/chat.js; this wider window suits a directory.)
export const COMMUNITY_ONLINE_WINDOW_MS = 15 * 60 * 1000;
export const STATS_CACHE_TTL_MS = 60 * 1000;
export const MEMBERS_DEFAULT_LIMIT = 20;
export const MEMBERS_MAX_LIMIT = 50;
export const NOTIFICATIONS_DEFAULT_LIMIT = 50;
export const NOTIFICATIONS_MAX_LIMIT = 100;
export const RECENT_MEMBER_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

// ---- Cursor pagination ----------------------------------------------
// Opaque base64url JSON { c: createdAt ISO, id }. Ordering is always
// createdAt desc, id desc, so the cursor is a strict "older than"
// boundary and pages never overlap or skip on tied timestamps.
export const encodeCursor = (row) => Buffer.from(JSON.stringify({
  c: new Date(row.createdAt).toISOString(),
  id: row.id,
}), 'utf8').toString('base64url');

export function decodeCursor(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.id !== 'string' || !parsed.id
      || typeof parsed.c !== 'string') return null;
    const createdAt = new Date(parsed.c);
    if (Number.isNaN(createdAt.getTime())) return null;
    return { createdAt, id: parsed.id };
  } catch { return null; }
}

const cursorWhere = (cursor) => ({
  OR: [
    { createdAt: { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: { lt: cursor.id } },
  ],
});

const pageOf = (rows, limit) => {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    page,
    hasMore,
    nextCursor: hasMore && page.length ? encodeCursor(page[page.length - 1]) : null,
  };
};

const validationError = (message) => ({
  ok: false, error: 'VALIDATION_ERROR', status: 422, message,
});

// ---- Community stats --------------------------------------------------
export async function getCommunityStats(db, { now = new Date(), registry = null } = {}) {
  const onlineCutoff = new Date(now.getTime() - COMMUNITY_ONLINE_WINDOW_MS);
  const dayStart = new Date(Date.UTC(
    now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(),
  ));
  const weekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const socketIds = registry?.onlineUserIds ? registry.onlineUserIds() : [];

  const [
    totalUsers, recentlyActive, socketOnlyOnline, verifiedUsers,
    totalMatches, totalMessages, countryGroups, joinedToday, joinedThisWeek,
  ] = await Promise.all([
    db.user.count({ where: { status: 'ACTIVE' } }),
    db.user.count({
      where: { status: 'ACTIVE', lastActiveAt: { gte: onlineCutoff } },
    }),
    // Live-socket members whose stored lastActiveAt is stale/null
    // (e.g. connected before the activity touch landed). One extra
    // count over just the socket ids keeps the union exact without
    // double-counting anyone already in recentlyActive. Members who
    // hide their online status are still counted in this anonymous
    // aggregate — it identifies nobody.
    socketIds.length
      ? db.user.count({
        where: {
          id: { in: socketIds },
          status: 'ACTIVE',
          OR: [{ lastActiveAt: null }, { lastActiveAt: { lt: onlineCutoff } }],
        },
      })
      : 0,
    db.user.count({ where: { status: 'ACTIVE', verifiedAt: { not: null } } }),
    db.match.count({ where: { status: 'ACTIVE' } }),
    db.message.count(),
    // Distinct countries among discoverable active members.
    db.profile.groupBy({
      by: ['country'],
      where: {
        country: { not: null },
        isDiscoverable: true,
        user: { status: 'ACTIVE' },
      },
    }),
    db.user.count({ where: { status: 'ACTIVE', createdAt: { gte: dayStart } } }),
    db.user.count({ where: { status: 'ACTIVE', createdAt: { gte: weekStart } } }),
  ]);

  return {
    totalUsers,
    onlineUsers: recentlyActive + socketOnlyOnline,
    verifiedUsers,
    totalMatches,
    totalMessages,
    countries: countryGroups.length,
    joinedToday,
    joinedThisWeek,
    generatedAt: now.toISOString(),
    cached: false,
  };
}

// 60s single-entry in-memory cache with single-flight: concurrent
// requests during a miss share one set of count queries. The clock
// comes from the caller's `now` so tests can travel in time.
export function createStatsCache({ ttlMs = STATS_CACHE_TTL_MS } = {}) {
  let entry = null; // { stats, expiresAtMs }
  let inflight = null;
  const cached = async (db, { now = new Date(), registry = null } = {}) => {
    if (entry && now.getTime() < entry.expiresAtMs) {
      return { ...entry.stats, cached: true };
    }
    if (!inflight) {
      inflight = getCommunityStats(db, { now, registry })
        .then((stats) => {
          entry = { stats, expiresAtMs: now.getTime() + ttlMs };
          return stats;
        })
        .finally(() => { inflight = null; });
    }
    const stats = await inflight;
    return { ...stats, cached: false };
  };
  cached.clear = () => { entry = null; };
  return cached;
}

// Shared instance for the public route.
export const cachedCommunityStats = createStatsCache();

// Weak ETag over the counts + generation time: unchanged cached
// stats revalidate to a cheap 304.
export function communityStatsEtag(stats) {
  const fingerprint = [
    stats.totalUsers, stats.onlineUsers, stats.verifiedUsers,
    stats.totalMatches, stats.totalMessages, stats.countries,
    stats.joinedToday, stats.joinedThisWeek, stats.generatedAt,
  ].join(':');
  const hash = createHash('sha256').update(fingerprint).digest('hex').slice(0, 32);
  return `W/"community-stats-${hash}"`;
}

// ---- Member directory -------------------------------------------------
const parseBooleanFlag = (value) => {
  if (value === undefined || value === null || value === '') return false;
  if (value === true || value === '1' || value === 'true') return true;
  if (value === false || value === '0' || value === 'false') return false;
  return null; // invalid
};

const parseAge = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 18 || n > 120) return undefined; // invalid
  return n;
};

const parseText = (value, max) => {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.length > max ? undefined : trimmed;
};

// Validate/normalise GET /api/discover/members query params.
// Returns { ok: true, ... } or a 422 validation error object.
export function parseMembersQuery(query = {}) {
  const q = parseText(query.q, 100);
  const country = parseText(query.country, 80);
  const interest = parseText(query.interest, 60);
  if (q === undefined || country === undefined || interest === undefined) {
    return validationError('Search filters are too long.');
  }
  const minAge = parseAge(query.minAge);
  const maxAge = parseAge(query.maxAge);
  if (minAge === undefined || maxAge === undefined) {
    return validationError('minAge/maxAge must be whole numbers between 18 and 120.');
  }
  if (minAge !== null && maxAge !== null && minAge > maxAge) {
    return validationError('minAge must not exceed maxAge.');
  }
  const online = parseBooleanFlag(query.online);
  const recent = parseBooleanFlag(query.recent);
  if (online === null || recent === null) {
    return validationError('online/recent must be 1 or 0.');
  }
  let limit = MEMBERS_DEFAULT_LIMIT;
  if (query.limit !== undefined && query.limit !== null && query.limit !== '') {
    const n = Number(query.limit);
    if (!Number.isInteger(n) || n < 1) {
      return validationError('limit must be a positive whole number.');
    }
    limit = Math.min(n, MEMBERS_MAX_LIMIT);
  }
  let cursor = null;
  if (query.cursor !== undefined && query.cursor !== null && query.cursor !== '') {
    cursor = decodeCursor(query.cursor);
    if (!cursor) return validationError('cursor is invalid.');
  }
  return {
    ok: true, q, country, interest, minAge, maxAge, online, recent, limit, cursor,
  };
}

const yearsBefore = (now, years) => {
  const date = new Date(now.getTime());
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date;
};

// Presence for directory cards. Hidden members never expose online
// state or last-seen, whatever the socket registry / activity says.
export function memberPresence(user, { now = new Date(), registry = null } = {}) {
  if (user.preferences?.hideOnlineStatus) {
    return { online: false, lastSeenAt: null, hidden: true };
  }
  const lastActiveAt = user.lastActiveAt ? new Date(user.lastActiveAt) : null;
  const online = Boolean(registry?.isOnline?.(user.id))
    || Boolean(lastActiveAt
      && now.getTime() - lastActiveAt.getTime() <= COMMUNITY_ONLINE_WINDOW_MS);
  return {
    online,
    lastSeenAt: lastActiveAt ? lastActiveAt.toISOString() : null,
    hidden: false,
  };
}

export const serializeMember = (user, options = {}) => ({
  ...serializePublicUser(user, options.now || new Date()),
  presence: memberPresence(user, options),
  memberSince: user.createdAt ? new Date(user.createdAt).toISOString() : null,
  createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
});

// Paginated directory. Excludes the viewer, non-ACTIVE accounts,
// non-discoverable profiles and anyone blocked in either direction.
// Accepts raw query params or a parseMembersQuery result.
export async function listMembers(db, viewerId, query = {}, {
  now = new Date(), registry = null,
} = {}) {
  const parsed = query?.ok === true ? query : parseMembersQuery(query);
  if (!parsed.ok) return parsed;
  const {
    q, country, interest, minAge, maxAge, online, recent, limit, cursor,
  } = parsed;

  const [made, received] = await Promise.all([
    db.block.findMany({ where: { blockerId: viewerId }, select: { blockedId: true } }),
    db.block.findMany({ where: { blockedId: viewerId }, select: { blockerId: true } }),
  ]);
  const excludedIds = [
    viewerId,
    ...made.map((b) => b.blockedId),
    ...received.map((b) => b.blockerId),
  ];

  const profileFilters = [];
  if (q) {
    profileFilters.push({
      OR: ['displayName', 'city', 'country', 'bio'].map((field) => ({
        [field]: { contains: q, mode: 'insensitive' },
      })),
    });
  }
  if (country) profileFilters.push({ country: { equals: country, mode: 'insensitive' } });
  if (interest) profileFilters.push({ interests: { has: interest } });
  if (minAge !== null || maxAge !== null) {
    const birthDate = {};
    // age >= minAge  <=>  born on/before (now - minAge years)
    if (minAge !== null) birthDate.lte = yearsBefore(now, minAge);
    // age <= maxAge  <=>  born after (now - (maxAge + 1) years)
    if (maxAge !== null) birthDate.gt = yearsBefore(now, maxAge + 1);
    profileFilters.push({ birthDate });
  }

  const conditions = [];
  if (recent) {
    conditions.push({
      createdAt: { gte: new Date(now.getTime() - RECENT_MEMBER_WINDOW_MS) },
    });
  }
  if (online) {
    conditions.push({
      lastActiveAt: { gte: new Date(now.getTime() - COMMUNITY_ONLINE_WINDOW_MS) },
      // Members who hide their online status never appear as online.
      NOT: { preferences: { is: { hideOnlineStatus: true } } },
    });
  }
  if (cursor) conditions.push(cursorWhere(cursor));

  const rows = await db.user.findMany({
    where: {
      status: 'ACTIVE',
      id: { notIn: excludedIds },
      profile: { is: { isDiscoverable: true, AND: profileFilters } },
      ...(conditions.length ? { AND: conditions } : {}),
    },
    select: {
      id: true,
      premiumUntil: true,
      verifiedAt: true,
      lastActiveAt: true,
      createdAt: true,
      preferences: { select: { hideOnlineStatus: true } },
      profile: { select: publicProfileSelect },
      photos: {
        where: { moderationStatus: 'APPROVED' },
        orderBy: [{ isPrimary: 'desc' }, { sortOrder: 'asc' }, { createdAt: 'asc' }],
        take: 1,
      },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });

  const { page, hasMore, nextCursor } = pageOf(rows, limit);
  return {
    ok: true,
    members: page.map((user) => serializeMember(user, { now, registry })),
    hasMore,
    nextCursor,
    limit,
  };
}

// ---- Notifications ------------------------------------------------------
// Deep link for a notification type. Known types always map to their
// canonical page (a stale data.url cannot redirect elsewhere);
// unknown types fall back to data.url only when it is a safe
// same-site relative path.
const NOTIFICATION_URLS = {
  match: '/matches.html',
  like: '/likes.html',
  superlike: '/likes.html',
  christmas_gift: '/christmas.html',
  gift: '/christmas.html',
  referral: '/referrals.html',
  game_referral_bonus: '/referrals.html',
  payment: '/wallet.html',
  transfer: '/wallet.html',
  withdrawal: '/wallet.html',
  wallet: '/wallet.html',
  subscription: '/premium.html',
  subscription_expiry: '/premium.html',
  verification: '/verification.html',
  security: '/security.html',
};

export const isSafeRelativeUrl = (value) => typeof value === 'string'
  && value.length <= 512
  && value.startsWith('/')
  && !value.startsWith('//')
  && !value.includes('\\')
  // eslint-disable-next-line no-control-regex
  && !/[\u0000-\u001f\u007f]/.test(value);

export function notificationUrl(type, data) {
  const payload = data && typeof data === 'object' ? data : {};
  if (type === 'message') {
    return payload.conversationId
      ? `/messages.html?chat=${encodeURIComponent(String(payload.conversationId))}`
      : '/messages.html';
  }
  if (NOTIFICATION_URLS[type]) return NOTIFICATION_URLS[type];
  if (typeof type === 'string' && type.startsWith('game_')) return '/games.html';
  if (typeof type === 'string' && type.startsWith('christmas_')) return '/christmas.html';
  if (isSafeRelativeUrl(payload.url)) return payload.url;
  return '/notifications.html';
}

export const serializeNotification = (n) => ({
  id: n.id,
  type: n.type,
  title: n.title,
  body: n.body,
  data: n.data ?? null,
  url: notificationUrl(n.type, n.data),
  readAt: n.readAt ?? null,
  createdAt: n.createdAt,
});

export const NOTIFICATION_FILTERS = ['all', 'unread', 'read'];

// Validate/normalise GET /api/notifications query params. Limit keeps
// the historical behaviour (default 50, clamped to 100, junk falls
// back to the default); filter/cursor are strict.
export function parseNotificationsQuery(query = {}) {
  const filter = query.filter === undefined || query.filter === ''
    ? 'all' : query.filter;
  if (!NOTIFICATION_FILTERS.includes(filter)) {
    return validationError('filter must be all, unread or read.');
  }
  let limit = NOTIFICATIONS_DEFAULT_LIMIT;
  if (query.limit !== undefined && query.limit !== null && query.limit !== '') {
    const n = Number.parseInt(query.limit, 10);
    if (Number.isFinite(n) && n > 0) limit = Math.min(n, NOTIFICATIONS_MAX_LIMIT);
  }
  let cursor = null;
  if (query.cursor !== undefined && query.cursor !== null && query.cursor !== '') {
    cursor = decodeCursor(query.cursor);
    if (!cursor) return validationError('cursor is invalid.');
  }
  return { ok: true, filter, limit, cursor };
}

export async function unreadNotificationCount(db, userId) {
  return db.notification.count({ where: { userId, readAt: null } });
}

export async function listNotifications(db, userId, query = {}) {
  const parsed = query?.ok === true ? query : parseNotificationsQuery(query);
  if (!parsed.ok) return parsed;
  const { filter, limit, cursor } = parsed;
  const conditions = [];
  if (filter === 'unread') conditions.push({ readAt: null });
  if (filter === 'read') conditions.push({ readAt: { not: null } });
  if (cursor) conditions.push(cursorWhere(cursor));

  const [rows, unreadCount] = await Promise.all([
    db.notification.findMany({
      where: {
        userId,
        ...(conditions.length ? { AND: conditions } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    }),
    unreadNotificationCount(db, userId),
  ]);
  const { page, hasMore, nextCursor } = pageOf(rows, limit);
  return {
    ok: true,
    notifications: page.map(serializeNotification),
    unreadCount,
    hasMore,
    nextCursor,
    filter,
    limit,
  };
}

// Delete one of the member's own notifications. Someone else's (or a
// missing) id is a plain 404 — existence is never leaked.
export async function deleteNotification(db, userId, id) {
  const result = await db.notification.deleteMany({ where: { id, userId } });
  if (!result.count) {
    return { ok: false, error: 'NOTIFICATION_NOT_FOUND', status: 404 };
  }
  return {
    ok: true,
    deleted: true,
    id,
    unreadCount: await unreadNotificationCount(db, userId),
  };
}
