// Chat completeness: image messages, unread counts, read receipts,
// presence (online / last-seen) and typing indicators, plus the
// admin report-conversation review lookup. Database client is
// injected so the logic is unit-testable (same pattern as safety.js);
// routes in routes/messages.js and routes/admin.js stay thin.
//
// Privacy: there is deliberately no way to browse an arbitrary
// conversation. Members only ever see conversations they belong to,
// and admins only see the conversation attached to a specific report
// (guarded by the reportsReview permission + audit-logged in the
// admin route).
import { z } from 'zod';
import { publicProfileSelect, serializePublicUser } from '../routes/helpers.js';

export const MAX_MESSAGE_BODY = 4000;
export const MAX_IMAGE_URL = 2048;
// A member counts as online while they hold a live socket, or for
// this long after their last recorded activity (covers a socket that
// just dropped / a second device that only made HTTP requests).
export const ONLINE_WINDOW_MS = 2 * 60 * 1000;

// A message is text, an image, or an image with a caption. imageUrl
// must be an https URL (the frontend uploads via the existing photo
// flow and sends the resulting URL); credentials embedded in the URL
// are rejected. An image-only message stores body '' (the column is
// required), so existing clients rendering `body` keep working.
export const messageInputSchema = z.object({
  body: z.string().trim().max(MAX_MESSAGE_BODY).nullable().optional(),
  imageUrl: z.string().trim().max(MAX_IMAGE_URL).url().nullable().optional()
    .refine((value) => {
      if (!value) return true;
      try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password;
      } catch { return false; }
    }, { message: 'imageUrl must be an https URL' }),
}).refine(
  (value) => Boolean(value.body) || Boolean(value.imageUrl),
  { message: 'body or imageUrl is required' },
);

export function validateMessageInput(input) {
  const parsed = messageInputSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: 'VALIDATION_ERROR', status: 422 };
  return {
    ok: true,
    body: parsed.data.body || '',
    imageUrl: parsed.data.imageUrl || null,
  };
}

// ---- Presence registry ----------------------------------------------
// userId -> Set of live socket ids for this process. (Single-instance
// deployment; lastActiveAt below is the cross-check that also covers
// HTTP-only activity.)
export function createPresenceRegistry() {
  const socketsByUser = new Map();
  return {
    // Returns true when this is the user's first live socket.
    register(userId, socketId) {
      let sockets = socketsByUser.get(userId);
      if (!sockets) { sockets = new Set(); socketsByUser.set(userId, sockets); }
      const first = sockets.size === 0;
      sockets.add(socketId);
      return first;
    },
    // Returns true when that was the user's last live socket.
    unregister(userId, socketId) {
      const sockets = socketsByUser.get(userId);
      if (!sockets) return true;
      sockets.delete(socketId);
      if (sockets.size === 0) { socketsByUser.delete(userId); return true; }
      return false;
    },
    isOnline(userId) {
      return (socketsByUser.get(userId)?.size || 0) > 0;
    },
    socketCount(userId) {
      return socketsByUser.get(userId)?.size || 0;
    },
    // User ids holding at least one live socket (community stats).
    onlineUserIds() {
      return [...socketsByUser.entries()]
        .filter(([, sockets]) => sockets.size > 0)
        .map(([userId]) => userId);
    },
    onlineCount() {
      return this.onlineUserIds().length;
    },
  };
}

// Shared registry: attachChat writes it, the conversations route
// reads it for otherPresence.
export const presence = createPresenceRegistry();

export function isUserOnline(userId, lastActiveAt, {
  registry = presence, now = new Date(),
} = {}) {
  if (registry.isOnline(userId)) return true;
  if (!lastActiveAt) return false;
  return now.getTime() - new Date(lastActiveAt).getTime() <= ONLINE_WINDOW_MS;
}

// Members who hide their online status always read as offline with
// no last-seen, whatever the registry / activity says.
export const presenceFor = (userId, lastActiveAt, options = {}) => (
  options.hideOnlineStatus
    ? {
      userId, online: false, lastActiveAt: null, hidden: true,
    }
    : {
      userId,
      online: isUserOnline(userId, lastActiveAt, options),
      lastActiveAt: lastActiveAt ?? null,
    }
);

// ---- Conversations --------------------------------------------------

// Conversation list for one member: last message, blocked flags
// (surfaced, not hidden, so the UI can show a blocked banner),
// per-conversation unreadCount, top-level totalUnread, and the other
// member's presence. lastActiveAt is selected for the presence
// calculation only; serializePublicUser strips it from member users.
export async function listConversations(db, userId, {
  registry = presence, now = new Date(),
} = {}) {
  const conversations = await db.conversation.findMany({
    where: { members: { some: { userId } } },
    include: {
      members: {
        include: {
          user: {
            select: {
              id: true, premiumUntil: true, verifiedAt: true, lastActiveAt: true,
              preferences: { select: { hideOnlineStatus: true } },
              profile: { select: publicProfileSelect },
              photos: { where: { isPrimary: true, moderationStatus: 'APPROVED' } },
            },
          },
        },
      },
      messages: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
    orderBy: { createdAt: 'desc' },
  });
  const [made, received, unreadGroups] = await Promise.all([
    db.block.findMany({ where: { blockerId: userId }, select: { blockedId: true } }),
    db.block.findMany({ where: { blockedId: userId }, select: { blockerId: true } }),
    conversations.length
      ? db.message.groupBy({
        by: ['conversationId'],
        where: {
          conversationId: { in: conversations.map((c) => c.id) },
          senderId: { not: userId },
          readAt: null,
        },
        _count: { _all: true },
      })
      : [],
  ]);
  const blockedByMe = new Set(made.map((b) => b.blockedId));
  const blockedMe = new Set(received.map((b) => b.blockerId));
  const unreadByConversation = new Map(
    unreadGroups.map((g) => [g.conversationId, g._count?._all ?? g._count ?? 0]),
  );
  let totalUnread = 0;
  const serialized = conversations.map((c) => {
    const other = c.members.find((m) => m.user.id !== userId);
    const unreadCount = unreadByConversation.get(c.id) || 0;
    totalUnread += unreadCount;
    return {
      ...c,
      blocked: Boolean(other && (blockedByMe.has(other.user.id) || blockedMe.has(other.user.id))),
      blockedByMe: Boolean(other && blockedByMe.has(other.user.id)),
      unreadCount,
      otherPresence: other
        ? presenceFor(other.user.id, other.user.lastActiveAt, {
          registry,
          now,
          hideOnlineStatus: Boolean(other.user.preferences?.hideOnlineStatus),
        })
        : null,
      members: c.members.map((m) => ({ ...m, user: serializePublicUser(m.user, now) })),
    };
  });
  return { conversations: serialized, totalUnread };
}

export async function requireConversationMember(db, conversationId, userId) {
  return db.conversationMember.findUnique({
    where: { conversationId_userId: { conversationId, userId } },
  });
}

// Send a text and/or image message. Membership and blocks (either
// direction) are enforced here; the route emits message:new and the
// deduped notification to `others`.
export async function sendChatMessage(db, { conversationId, senderId, body, imageUrl }) {
  const input = validateMessageInput({ body, imageUrl });
  if (!input.ok) return input;
  const member = await requireConversationMember(db, conversationId, senderId);
  if (!member) return { ok: false, error: 'FORBIDDEN', status: 403 };
  const others = await db.conversationMember.findMany({
    where: { conversationId, userId: { not: senderId } },
    select: { userId: true },
  });
  const blocked = others.length ? await db.block.findFirst({
    where: {
      OR: others.flatMap((o) => [
        { blockerId: senderId, blockedId: o.userId },
        { blockerId: o.userId, blockedId: senderId },
      ]),
    },
    select: { blockerId: true },
  }) : null;
  if (blocked) return { ok: false, error: 'BLOCKED', status: 403 };
  const message = await db.message.create({
    data: {
      conversationId, senderId, body: input.body, imageUrl: input.imageUrl,
    },
  });
  return { ok: true, message, others };
}

// Total unread messages across every conversation the member is in
// (messages from other members with readAt still null).
export async function unreadMessageCount(db, userId) {
  const memberships = await db.conversationMember.findMany({
    where: { userId }, select: { conversationId: true },
  });
  if (!memberships.length) return 0;
  return db.message.count({
    where: {
      conversationId: { in: memberships.map((m) => m.conversationId) },
      senderId: { not: userId },
      readAt: null,
    },
  });
}

// Mark a conversation read for one member: their lastReadAt, readAt
// on every unread message from the other member(s), and the deduped
// message notifications for this conversation. Returns the counts so
// the route can emit message:read and answer { readAt, updated }.
export async function markConversationRead(db, {
  conversationId, userId, now = new Date(),
}) {
  const member = await requireConversationMember(db, conversationId, userId);
  if (!member) return { ok: false, error: 'FORBIDDEN', status: 403 };
  await db.conversationMember.update({
    where: { conversationId_userId: { conversationId, userId } },
    data: { lastReadAt: now },
  });
  const updated = await db.message.updateMany({
    where: { conversationId, senderId: { not: userId }, readAt: null },
    data: { readAt: now },
  });
  // Message notifications carry data.conversationId; filter in code
  // (portable across the JSON column) and clear only this chat's.
  const unreadNotifications = await db.notification.findMany({
    where: { userId, type: 'message', readAt: null },
    select: { id: true, data: true },
  });
  const notificationIds = unreadNotifications
    .filter((n) => n.data?.conversationId === conversationId)
    .map((n) => n.id);
  let notificationsUpdated = 0;
  if (notificationIds.length) {
    const cleared = await db.notification.updateMany({
      where: { id: { in: notificationIds }, readAt: null },
      data: { readAt: now },
    });
    notificationsUpdated = cleared.count;
  }
  return {
    ok: true, readAt: now, updated: updated.count, notificationsUpdated,
  };
}

// ---- Admin report review --------------------------------------------
// The ONLY admin path to message content: the conversation attached
// to one report. No conversation on the report -> 404, so admins
// cannot browse arbitrary chats. The route guards this with the
// reportsReview permission and audit-logs every view.
export async function getReportConversation(db, reportId) {
  const report = await db.report.findUnique({
    where: { id: reportId },
    include: {
      reporter: { select: { id: true, profile: { select: { displayName: true } } } },
      target: { select: { id: true, profile: { select: { displayName: true } } } },
    },
  });
  if (!report) return { ok: false, error: 'REPORT_NOT_FOUND', status: 404 };
  if (!report.conversationId) {
    return { ok: false, error: 'REPORT_HAS_NO_CONVERSATION', status: 404 };
  }
  const messages = await db.message.findMany({
    where: { conversationId: report.conversationId },
    orderBy: { createdAt: 'asc' },
    take: 500,
    include: {
      sender: { select: { id: true, profile: { select: { displayName: true } } } },
    },
  });
  const person = (user, fallbackId) => ({
    id: user?.id || fallbackId,
    displayName: user?.profile?.displayName || null,
  });
  return {
    ok: true,
    report: {
      id: report.id,
      reporterId: report.reporterId,
      targetId: report.targetId,
      reason: report.reason,
      details: report.details ?? null,
      status: report.status,
      conversationId: report.conversationId,
      createdAt: report.createdAt,
      reporter: person(report.reporter, report.reporterId),
      target: person(report.target, report.targetId),
    },
    messages: messages.map((m) => ({
      id: m.id,
      conversationId: m.conversationId,
      senderId: m.senderId,
      senderDisplayName: m.sender?.profile?.displayName || null,
      body: m.body,
      imageUrl: m.imageUrl ?? null,
      readAt: m.readAt ?? null,
      createdAt: m.createdAt,
    })),
  };
}

// ---- Socket wiring ----------------------------------------------------
// Presence is broadcast only to the member's ACTIVE matches (their
// personal user: rooms), never to everyone. Typing is relayed only
// inside a conversation room the socket has actually joined (join
// itself verifies membership), and never back to the sender.
async function broadcastPresence(io, db, userId, online, lastActiveAt) {
  try {
    // A member who hides their online status is never broadcast as
    // online (and no last-seen leaks): matches get an explicit
    // offline/hidden update so any stale "online" clears. Guarded
    // for fake dbs without a preference model; a lookup failure
    // falls back to the normal broadcast rather than breaking.
    let hideOnlineStatus = false;
    try {
      const preference = await db.preference?.findUnique({
        where: { userId }, select: { hideOnlineStatus: true },
      });
      hideOnlineStatus = Boolean(preference?.hideOnlineStatus);
    } catch { /* best-effort */ }
    const matches = await db.match.findMany({
      where: {
        status: 'ACTIVE',
        OR: [{ userAId: userId }, { userBId: userId }],
      },
      select: { userAId: true, userBId: true },
    });
    const payload = hideOnlineStatus
      ? {
        userId, online: false, lastActiveAt: null, hidden: true,
      }
      : { userId, online, lastActiveAt };
    for (const match of matches) {
      const otherId = match.userAId === userId ? match.userBId : match.userAId;
      io.to(`user:${otherId}`).emit('presence:update', payload);
    }
  } catch { /* presence is best-effort; never break the socket */ }
}

const conversationIdFrom = (payload) => (typeof payload === 'string'
  ? payload
  : payload?.conversationId);

export function attachChat(io, socket, db, { registry = presence } = {}) {
  const userId = socket.user.sub;
  const firstSocket = registry.register(userId, socket.id);
  if (firstSocket) {
    // They are active right now, whatever the stored lastActiveAt says.
    broadcastPresence(io, db, userId, true, new Date());
  }

  socket.on('conversation:join', async (payload, callback = () => {}) => {
    try {
      const conversationId = conversationIdFrom(payload);
      if (!conversationId || typeof conversationId !== 'string') {
        return callback({ ok: false, error: 'FORBIDDEN' });
      }
      const member = await requireConversationMember(db, conversationId, userId);
      if (!member) return callback({ ok: false, error: 'FORBIDDEN' });
      socket.join(`conversation:${conversationId}`);
      return callback({ ok: true });
    } catch {
      return callback({ ok: false, error: 'JOIN_FAILED' });
    }
  });

  const typing = (isTyping) => (payload, callback = () => {}) => {
    const conversationId = conversationIdFrom(payload);
    // Only relay for a room this socket joined (membership was
    // verified at join); anything else is silently dropped.
    if (!conversationId || typeof conversationId !== 'string'
      || !socket.rooms?.has(`conversation:${conversationId}`)) {
      return callback({ ok: false, error: 'FORBIDDEN' });
    }
    socket.to(`conversation:${conversationId}`).emit('typing:update', {
      conversationId, userId, typing: isTyping,
    });
    return callback({ ok: true });
  };
  socket.on('typing:start', typing(true));
  socket.on('typing:stop', typing(false));

  socket.on('disconnect', async () => {
    const lastSocket = registry.unregister(userId, socket.id);
    if (!lastSocket) return;
    const lastActiveAt = new Date();
    try {
      await db.user.update({ where: { id: userId }, data: { lastActiveAt } });
    } catch { /* best-effort; the broadcast still carries the time */ }
    await broadcastPresence(io, db, userId, false, lastActiveAt);
  });
}
