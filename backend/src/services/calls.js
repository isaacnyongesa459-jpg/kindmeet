// WebRTC voice/video call signalling (Phase C). Media is peer-to-peer;
// the server only relays SDP/ICE between two MATCHED members (match
// verified server-side on every event, blocks honoured). STUN is the
// default; TURN is env-configured (TURN_URLS comma-separated,
// TURN_USERNAME, TURN_CREDENTIAL) and served only to authenticated
// members via GET /api/calls/config — credentials never ship in
// frontend code or public config.

export const DEFAULT_STUN_URLS = [
  'stun:stun.l.google.com:19302',
  'stun:stun1.l.google.com:19302',
];

export function iceConfigFromEnv(env = {}) {
  const turnUrls = String(env.TURN_URLS || '')
    .split(',').map((url) => url.trim()).filter(Boolean);
  const iceServers = [{ urls: DEFAULT_STUN_URLS }];
  const turnConfigured = Boolean(
    turnUrls.length && env.TURN_USERNAME && env.TURN_CREDENTIAL,
  );
  if (turnConfigured) {
    iceServers.push({
      urls: turnUrls,
      username: env.TURN_USERNAME,
      credential: env.TURN_CREDENTIAL,
    });
  }
  return { iceServers, turnConfigured };
}

export const CALL_EVENTS = [
  'call:offer', 'call:answer', 'call:ice', 'call:end', 'call:reject',
];

// A call may only be signalled between the two members of an ACTIVE
// match with no block in either direction. Returns { ok, matchId } or
// { ok:false, error }.
export async function verifyCallPair(db, fromId, toId) {
  if (!fromId || !toId || fromId === toId) return { ok: false, error: 'INVALID_PEER' };
  const [userAId, userBId] = [fromId, toId].sort();
  const [match, block] = await Promise.all([
    db.match.findUnique({
      where: { userAId_userBId: { userAId, userBId } },
      select: { id: true, status: true },
    }),
    db.block.findFirst({
      where: {
        OR: [
          { blockerId: fromId, blockedId: toId },
          { blockerId: toId, blockedId: fromId },
        ],
      },
      select: { blockerId: true },
    }),
  ]);
  if (!match || match.status !== 'ACTIVE') return { ok: false, error: 'NOT_MATCHED' };
  if (block) return { ok: false, error: 'BLOCKED' };
  return { ok: true, matchId: match.id };
}

// Validate a signalling payload before relaying: peer id required,
// SDP/ICE shapes bounded so a socket cannot flood arbitrary data.
export function validateCallPayload(event, payload) {
  if (!CALL_EVENTS.includes(event)) return { ok: false, error: 'UNKNOWN_EVENT' };
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'INVALID_PAYLOAD' };
  const { toUserId, sdp, candidate, kind } = payload;
  if (typeof toUserId !== 'string' || !toUserId || toUserId.length > 64) {
    return { ok: false, error: 'INVALID_PEER' };
  }
  if (event === 'call:offer' || event === 'call:answer') {
    if (!sdp || typeof sdp.sdp !== 'string' || sdp.sdp.length > 65536
      || !['offer', 'answer'].includes(sdp.type)) {
      return { ok: false, error: 'INVALID_SDP' };
    }
  }
  if (event === 'call:offer' && kind !== undefined && !['voice', 'video'].includes(kind)) {
    return { ok: false, error: 'INVALID_KIND' };
  }
  if (event === 'call:ice' && candidate !== null && candidate !== undefined) {
    if (typeof candidate !== 'object'
      || (candidate.candidate !== undefined
        && (typeof candidate.candidate !== 'string' || candidate.candidate.length > 2048))) {
      return { ok: false, error: 'INVALID_CANDIDATE' };
    }
  }
  return { ok: true };
}

// Attach call signalling to a connected socket. `io` delivers to the
// peer's personal room (`user:<id>`, joined on connect in app.js);
// the sender identity always comes from the authenticated socket,
// never from the payload.
export function attachCallSignalling(io, socket, db) {
  for (const event of CALL_EVENTS) {
    socket.on(event, async (payload, callback = () => {}) => {
      try {
        const check = validateCallPayload(event, payload);
        if (!check.ok) return callback({ ok: false, error: check.error });
        const pair = await verifyCallPair(db, socket.user.sub, payload.toUserId);
        if (!pair.ok) return callback({ ok: false, error: pair.error });
        const { toUserId, ...rest } = payload;
        io.to(`user:${toUserId}`).emit(event, {
          ...rest, fromUserId: socket.user.sub, matchId: pair.matchId,
        });
        return callback({ ok: true });
      } catch {
        return callback({ ok: false, error: 'CALL_SIGNAL_FAILED' });
      }
    });
  }
}
