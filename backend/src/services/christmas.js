import { createHash } from 'node:crypto';
import { z } from 'zod';
import { applyWalletTransaction, ensureWallet, walletBalances, codedError } from './fulfillment.js';

// Christmas Festival: coin-priced gifts, a once-per-UTC-day coin reward,
// and a wishes wall. Gift coins are spent (debited from the sender only;
// the recipient receives the gift record + notification, not coins), so
// the ledger carries GIFT_SENT debits and DAILY_REWARD credits. Every
// money movement is conditional/atomic via applyWalletTransaction and
// idempotent, exactly like the USD wallet operations.

export const CHRISTMAS_GIFTS = [
  { id: 'candy-cane', name: 'Candy Cane', coins: 10, icon: '🍬' },
  { id: 'ornament', name: 'Ornament', coins: 25, icon: '🔮' },
  { id: 'gift-box', name: 'Gift Box', coins: 50, icon: '🎁' },
  { id: 'christmas-tree', name: 'Christmas Tree', coins: 100, icon: '🎄' },
  { id: 'golden-star', name: 'Golden Star', coins: 250, icon: '⭐' },
];

export const findGift = (id) => CHRISTMAS_GIFTS.find((g) => g.id === id) || null;

export const DEFAULT_DAILY_REWARD_COINS = 10;

// Seasonal window: 1 Dec 00:00 UTC through 6 Jan 23:59:59.999 UTC,
// crossing the year boundary. Returns the window containing `now`, or
// the next upcoming one when `now` is outside the season.
export function seasonalWindow(now = new Date()) {
  const year = now.getUTCFullYear();
  const windows = [
    { startsAt: new Date(Date.UTC(year - 1, 11, 1)), endsAt: new Date(Date.UTC(year, 0, 6, 23, 59, 59, 999)) },
    { startsAt: new Date(Date.UTC(year, 11, 1)), endsAt: new Date(Date.UTC(year + 1, 0, 6, 23, 59, 59, 999)) },
  ];
  return windows.find((w) => now <= w.endsAt) || windows[1];
}

// Resolve the effective festival state from the (possibly absent)
// FestivalConfig singleton row. Enabled = admin switch on AND now inside
// the window: explicit config dates when set (a missing bound is
// open-ended), otherwise the Dec 1 – Jan 6 seasonal window.
export function resolveFestivalConfig(config, now = new Date()) {
  const dailyRewardCoins = config?.dailyRewardCoins ?? DEFAULT_DAILY_REWARD_COINS;
  let startsAt; let endsAt; let inWindow;
  if (config?.startDate || config?.endDate) {
    startsAt = config.startDate ? new Date(config.startDate) : null;
    endsAt = config.endDate ? new Date(config.endDate) : null;
    inWindow = (!startsAt || now >= startsAt) && (!endsAt || now <= endsAt);
  } else {
    ({ startsAt, endsAt } = seasonalWindow(now));
    inWindow = now >= startsAt && now <= endsAt;
  }
  return {
    enabled: (config?.enabled ?? true) && inWindow,
    startsAt, endsAt, dailyRewardCoins,
    gifts: CHRISTMAS_GIFTS,
  };
}

export async function getFestivalConfig(db, now = new Date()) {
  const config = await db.festivalConfig.findUnique({ where: { id: 1 } });
  return resolveFestivalConfig(config, now);
}

export const utcClaimDate = (now = new Date()) => now.toISOString().slice(0, 10);

const idempotencyKeySchema = z.string().trim().regex(/^[A-Za-z0-9._-]{8,128}$/);
export const sendGiftSchema = z.object({
  recipientId: z.string().trim().min(1).max(100),
  giftId: z.string().trim().min(1).max(60),
  message: z.string().trim().max(280).optional(),
  idempotencyKey: idempotencyKeySchema,
});
export const wishSchema = z.object({ text: z.string().trim().min(1).max(280) });
export const festivalConfigSchema = z.object({
  enabled: z.boolean().optional(),
  startDate: z.coerce.date().nullable().optional(),
  endDate: z.coerce.date().nullable().optional(),
  dailyRewardCoins: z.number().int().min(1).max(10_000).optional(),
}).refine(
  (d) => !(d.startDate && d.endDate) || d.startDate < d.endDate,
  { message: 'startDate must be before endDate' },
);

const counterpartySelect = {
  id: true,
  profile: { select: { displayName: true, city: true } },
  photos: {
    where: { isPrimary: true, moderationStatus: 'APPROVED' },
    select: { publicUrl: true }, take: 1,
  },
};

// Public counterparty view: displayName/city/avatar only, never email.
export const serializeCounterparty = (user) => (user ? {
  id: user.id,
  displayName: user.profile?.displayName || 'KindMeet member',
  city: user.profile?.city || null,
  avatarUrl: user.photos?.[0]?.publicUrl || null,
} : null);

export const serializeGift = (gift, counterparty) => ({
  id: gift.id,
  senderId: gift.senderId,
  recipientId: gift.recipientId,
  giftId: gift.giftId,
  giftName: gift.giftName,
  icon: findGift(gift.giftId)?.icon || null,
  coins: gift.coins,
  message: gift.message ?? null,
  createdAt: gift.createdAt,
  ...(counterparty ? { counterparty: serializeCounterparty(counterparty) } : {}),
});

const giftKey = (senderId, idempotencyKey) => `christmas-gift:${senderId}:${idempotencyKey}`;

export async function sendGift(db, {
  senderId, recipientId, giftId, message, idempotencyKey, now = new Date(),
}) {
  const gift = findGift(giftId);
  if (!gift) throw codedError('UNKNOWN_GIFT');
  if (recipientId === senderId) throw codedError('SELF_GIFT');
  const key = giftKey(senderId, idempotencyKey);
  const cleanMessage = typeof message === 'string' && message.trim() ? message.trim().slice(0, 280) : null;
  try {
    return await db.$transaction(async (tx) => {
      // Idempotent retry: return the original gift, never debit twice.
      // Checked before the festival gate so a retry after the festival
      // ends still reports the gift that was actually sent.
      const existing = await tx.giftTransaction.findUnique({ where: { idempotencyKey: key } });
      if (existing) {
        if (existing.recipientId !== recipientId || existing.giftId !== giftId) {
          throw codedError('IDEMPOTENCY_KEY_CONFLICT');
        }
        const wallet = await ensureWallet(tx, senderId);
        return { gift: serializeGift(existing), balanceCoins: wallet.balanceCoins, duplicate: true };
      }
      const config = resolveFestivalConfig(
        await tx.festivalConfig.findUnique({ where: { id: 1 } }), now,
      );
      if (!config.enabled) throw codedError('FESTIVAL_INACTIVE');
      const recipient = await tx.user.findUnique({
        where: { id: recipientId },
        select: { ...counterpartySelect, status: true, deletedAt: true },
      });
      if (!recipient || recipient.status !== 'ACTIVE' || recipient.deletedAt) {
        throw codedError('RECIPIENT_NOT_FOUND');
      }
      const sender = await tx.user.findUnique({
        where: { id: senderId }, select: { profile: { select: { displayName: true } } },
      });
      const reference = `GF-${createHash('sha256').update(key).digest('hex').slice(0, 20)}`;
      // Conditional debit first: insufficient coins roll everything back.
      const debited = await applyWalletTransaction(tx, {
        userId: senderId, type: 'GIFT_SENT', amountCoins: -gift.coins,
        currency: 'COIN', reference, counterpartyUserId: recipientId,
        description: `Sent a ${gift.name} Christmas gift`,
        referenceType: 'christmas_gift', referenceId: reference,
        idempotencyKey: key,
        metadata: { giftId: gift.id, giftName: gift.name, source: 'christmas_festival' },
      });
      const created = await tx.giftTransaction.create({
        data: {
          senderId, recipientId, giftId: gift.id, giftName: gift.name,
          coins: gift.coins, message: cleanMessage, idempotencyKey: key,
        },
      });
      const senderName = sender?.profile?.displayName || 'A KindMeet member';
      await tx.notification.create({
        data: {
          userId: recipientId, type: 'christmas_gift',
          title: 'You received a Christmas gift',
          body: `${senderName} sent you a ${gift.name}.${cleanMessage ? ` “${cleanMessage}”` : ''}`,
          data: { giftTransactionId: created.id, giftId: gift.id, senderId },
        },
      });
      return {
        gift: serializeGift(created, recipient),
        balanceCoins: debited.balanceCoins, duplicate: false,
      };
    });
  } catch (error) {
    // A racing duplicate won a unique constraint: report its gift.
    if (error?.code === 'P2002') {
      const existing = await db.giftTransaction.findUnique({ where: { idempotencyKey: key } });
      if (existing && existing.senderId === senderId) {
        const wallet = await ensureWallet(db, senderId);
        return { gift: serializeGift(existing), balanceCoins: wallet.balanceCoins, duplicate: true };
      }
    }
    throw error;
  }
}

export async function listGifts(db, { userId, direction }) {
  const sent = direction === 'sent';
  const gifts = await db.giftTransaction.findMany({
    where: sent ? { senderId: userId } : { recipientId: userId },
    orderBy: { createdAt: 'desc' }, take: 50,
    include: sent
      ? { recipient: { select: counterpartySelect } }
      : { sender: { select: counterpartySelect } },
  });
  return gifts.map((g) => serializeGift(g, sent ? g.recipient : g.sender));
}

export async function claimDailyReward(db, { userId, now = new Date() }) {
  const claimDate = utcClaimDate(now);
  try {
    return await db.$transaction(async (tx) => {
      const existing = await tx.dailyRewardClaim.findUnique({
        where: { userId_claimDate: { userId, claimDate } },
      });
      const config = resolveFestivalConfig(
        await tx.festivalConfig.findUnique({ where: { id: 1 } }), now,
      );
      if (existing) {
        throw codedError('ALREADY_CLAIMED', {
          claimedToday: true, dailyRewardCoins: config.dailyRewardCoins,
          claim: { id: existing.id, claimDate: existing.claimDate, coins: existing.coins, createdAt: existing.createdAt },
        });
      }
      if (!config.enabled) throw codedError('FESTIVAL_INACTIVE');
      const claim = await tx.dailyRewardClaim.create({
        data: { userId, claimDate, coins: config.dailyRewardCoins },
      });
      const credited = await applyWalletTransaction(tx, {
        userId, type: 'DAILY_REWARD', amountCoins: config.dailyRewardCoins,
        currency: 'COIN', reference: `christmas-daily:${userId}:${claimDate}`,
        description: 'Christmas Festival daily reward',
        referenceType: 'christmas_daily_reward', referenceId: claim.id,
        idempotencyKey: `christmas-daily:${userId}:${claimDate}`,
        metadata: { claimDate, source: 'christmas_festival' },
      });
      await tx.notification.create({
        data: {
          userId, type: 'christmas_daily_reward',
          title: 'Daily Christmas reward',
          body: `${config.dailyRewardCoins} coins were added to your wallet.`,
          data: { claimId: claim.id, claimDate, coins: config.dailyRewardCoins },
        },
      });
      return {
        claimedToday: true, dailyRewardCoins: config.dailyRewardCoins,
        claim: { id: claim.id, claimDate, coins: claim.coins, createdAt: claim.createdAt },
        balanceCoins: credited.balanceCoins,
      };
    });
  } catch (error) {
    // Racing claim won the unique (userId, claimDate): report as claimed.
    if (error?.code === 'P2002') {
      const existing = await db.dailyRewardClaim.findUnique({
        where: { userId_claimDate: { userId, claimDate } },
      });
      if (existing) {
        throw codedError('ALREADY_CLAIMED', {
          claimedToday: true, dailyRewardCoins: existing.coins,
          claim: { id: existing.id, claimDate: existing.claimDate, coins: existing.coins, createdAt: existing.createdAt },
        });
      }
    }
    throw error;
  }
}

export async function dailyRewardStatus(db, { userId, now = new Date() }) {
  const claimDate = utcClaimDate(now);
  const [config, history] = await Promise.all([
    getFestivalConfig(db, now),
    db.dailyRewardClaim.findMany({
      where: { userId }, orderBy: { claimDate: 'desc' }, take: 50,
    }),
  ]);
  return {
    claimedToday: history.some((c) => c.claimDate === claimDate),
    dailyRewardCoins: config.dailyRewardCoins,
    festivalEnabled: config.enabled,
    history: history.map((c) => ({
      id: c.id, claimDate: c.claimDate, coins: c.coins, createdAt: c.createdAt,
    })),
  };
}

export const serializeWish = (wish, viewerId = null) => ({
  id: wish.id,
  text: wish.text,
  createdAt: wish.createdAt,
  userId: wish.userId,
  displayName: wish.user?.profile?.displayName || 'KindMeet member',
  city: wish.user?.profile?.city || null,
  isMine: viewerId ? wish.userId === viewerId : false,
});

export async function listWishes(db, { viewerId = null } = {}) {
  const wishes = await db.christmasWish.findMany({
    orderBy: { createdAt: 'desc' }, take: 50,
    include: { user: { select: { id: true, profile: { select: { displayName: true, city: true } } } } },
  });
  return wishes.map((w) => serializeWish(w, viewerId));
}

export async function createWish(db, { userId, text, now = new Date() }) {
  const parsed = wishSchema.safeParse({ text });
  if (!parsed.success) throw codedError('VALIDATION_ERROR');
  const config = await getFestivalConfig(db, now);
  if (!config.enabled) throw codedError('FESTIVAL_INACTIVE');
  const wish = await db.christmasWish.create({
    data: { userId, text: parsed.data.text },
    include: { user: { select: { id: true, profile: { select: { displayName: true, city: true } } } } },
  });
  return serializeWish(wish, userId);
}

// Own wish, or any wish for an admin (role re-read from the DB).
export async function deleteWish(db, { userId, wishId }) {
  const wish = await db.christmasWish.findUnique({ where: { id: wishId } });
  if (!wish) throw codedError('WISH_NOT_FOUND');
  if (wish.userId !== userId) {
    const user = await db.user.findUnique({ where: { id: userId }, select: { role: true, status: true } });
    if (!user || user.status !== 'ACTIVE' || user.role !== 'ADMIN') throw codedError('FORBIDDEN');
  }
  await db.christmasWish.delete({ where: { id: wishId } });
  return { deleted: true, id: wishId };
}

// Admin upsert of the singleton config row (partial updates merge).
export async function updateFestivalConfig(db, patch, now = new Date()) {
  const data = {};
  if (patch.enabled !== undefined) data.enabled = patch.enabled;
  if (patch.startDate !== undefined) data.startDate = patch.startDate;
  if (patch.endDate !== undefined) data.endDate = patch.endDate;
  if (patch.dailyRewardCoins !== undefined) data.dailyRewardCoins = patch.dailyRewardCoins;
  const config = await db.festivalConfig.upsert({
    where: { id: 1 }, update: data, create: { id: 1, ...data },
  });
  return {
    id: config.id,
    enabled: config.enabled,
    startDate: config.startDate ?? null,
    endDate: config.endDate ?? null,
    dailyRewardCoins: config.dailyRewardCoins,
    updatedAt: config.updatedAt,
    effective: resolveFestivalConfig(config, now),
  };
}
