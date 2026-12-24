import crypto from 'node:crypto';
import { z } from 'zod';
import { codedError } from './fulfillment.js';

// KindMeet Tap Game. Game coins are a SEPARATE currency from the wallet:
// nothing here reads or writes Wallet/WalletTransaction balances (the one
// wallet read is the friends endpoint summing past REFERRAL_REWARD coin
// earnings for display), and PayPal is never involved. Every credit/debit
// is a GameProfile update + a GameLedger row with a unique `ref` inside
// one transaction, so retries/races can never credit or debit twice.
// Task rewards are never auto-awarded: a submission only pays out when an
// admin approves it (conditional PENDING -> APPROVED claim).

export const GAME_ERROR_STATUS = {
  GAME_DISABLED: 403,
  GAME_SUSPENDED: 403,
  DAILY_LIMIT_REACHED: 422,
  INSUFFICIENT_GAME_COINS: 422,
  MAX_LEVEL: 422,
  UNKNOWN_UPGRADE: 404,
  UNKNOWN_TASK: 404,
  TASK_ALREADY_SUBMITTED: 409,
  ALREADY_CLAIMED: 409,
  ALREADY_REVIEWED: 409,
  NOTHING_TO_CLAIM: 422,
  SUBMISSION_NOT_FOUND: 404,
  USER_NOT_FOUND: 404,
  VALIDATION_ERROR: 422,
};

export const LEAGUE_NAMES = [
  { name: 'Bronze', badge: '🥉' },
  { name: 'Silver', badge: '🥈' },
  { name: 'Gold', badge: '🥇' },
  { name: 'Platinum', badge: '💠' },
  { name: 'Diamond', badge: '💎' },
  { name: 'Master', badge: '👑' },
  { name: 'Legendary', badge: '🏆' },
];
export const DEFAULT_LEAGUE_THRESHOLDS = [0, 500, 2000, 5000, 12000, 30000, 75000];
export const DEFAULT_DAILY_REWARDS = [5, 10, 15, 20, 25, 35, 50];

export const DEFAULT_GAME_CONFIG = {
  enabled: true,
  basePerTap: 1,
  dailyTapLimit: 1000,
  followTaskReward: 100,
  dailyTaskReward: 20,
  referralBonus: 100,
  leagueThresholds: DEFAULT_LEAGUE_THRESHOLDS,
  dailyRewards: DEFAULT_DAILY_REWARDS,
};

// Stored leagueThresholds may be an int array (admin editor) or an array
// of {name, threshold} objects; both normalise to 7 ascending ints.
function normalizeThresholds(value) {
  if (!Array.isArray(value) || value.length !== LEAGUE_NAMES.length) {
    return [...DEFAULT_LEAGUE_THRESHOLDS];
  }
  const ints = value.map((v) => (typeof v === 'number' ? v : v?.threshold));
  const valid = ints.every((n, i) => Number.isInteger(n) && n >= 0
    && (i === 0 ? n === 0 : n > ints[i - 1]));
  return valid ? ints : [...DEFAULT_LEAGUE_THRESHOLDS];
}

function normalizeDailyRewards(value) {
  if (!Array.isArray(value) || value.length !== 7
    || !value.every((n) => Number.isInteger(n) && n >= 0)) {
    return [...DEFAULT_DAILY_REWARDS];
  }
  return [...value];
}

export function resolveGameConfig(config) {
  return {
    id: 1,
    enabled: config?.enabled ?? DEFAULT_GAME_CONFIG.enabled,
    basePerTap: config?.basePerTap ?? DEFAULT_GAME_CONFIG.basePerTap,
    dailyTapLimit: config?.dailyTapLimit ?? DEFAULT_GAME_CONFIG.dailyTapLimit,
    followTaskReward: config?.followTaskReward ?? DEFAULT_GAME_CONFIG.followTaskReward,
    dailyTaskReward: config?.dailyTaskReward ?? DEFAULT_GAME_CONFIG.dailyTaskReward,
    referralBonus: config?.referralBonus ?? DEFAULT_GAME_CONFIG.referralBonus,
    leagueThresholds: normalizeThresholds(config?.leagueThresholds),
    dailyRewards: normalizeDailyRewards(config?.dailyRewards),
    updatedAt: config?.updatedAt ?? null,
  };
}

export async function getGameConfig(db) {
  return resolveGameConfig(await db.gameConfig.findUnique({ where: { id: 1 } }));
}

export const leaguesFor = (config) => LEAGUE_NAMES.map((league, i) => ({
  ...league, threshold: config.leagueThresholds[i],
}));

export function leagueFor(config, totalEarned) {
  const leagues = leaguesFor(config);
  let index = 0;
  leagues.forEach((league, i) => { if (totalEarned >= league.threshold) index = i; });
  const current = leagues[index];
  const next = leagues[index + 1] || null;
  const progressPercent = !next ? 100
    : Math.min(100, Math.max(0, Math.floor(
      ((totalEarned - current.threshold) / (next.threshold - current.threshold)) * 100,
    )));
  return {
    name: current.name,
    badge: current.badge,
    threshold: current.threshold,
    nextName: next?.name ?? null,
    nextThreshold: next?.threshold ?? null,
    progressPercent,
  };
}

// ---- Derived stats -------------------------------------------------------
export const coinsPerTapFor = (config, profile) =>
  (config.basePerTap + profile.perTapLevel) * (1 + profile.multiplierLevel);
export const profitPerHourFor = (profile) => profile.autoLevel * 5;
export const dailyLimitFor = (config, profile) =>
  config.dailyTapLimit + profile.dailyLimitLevel * 250;

export const utcDateKey = (now = new Date()) => now.toISOString().slice(0, 10);
const yesterdayKey = (now) => utcDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000));

// Offline auto earnings: profitPerHour for the hours since lastAutoAt,
// capped at 8 hours. Zero until the auto upgrade is bought.
export function pendingAutoFor(profile, now = new Date()) {
  if (!profile.autoLevel || !profile.lastAutoAt) return 0;
  const hours = Math.min(8, Math.max(0, (now - new Date(profile.lastAutoAt)) / 3_600_000));
  return Math.floor(profitPerHourFor(profile) * hours);
}

// ---- Upgrades catalogue --------------------------------------------------
export const GAME_UPGRADES = [
  {
    id: 'per-tap', field: 'perTapLevel', name: 'Stronger Tap', maxLevel: 50,
    description: '+1 base coin on every tap.',
    priceFor: (level) => 50 * (level + 1) ** 2,
    nextBenefit: (profile, config) => `${coinsPerTapFor(config, { ...profile, perTapLevel: profile.perTapLevel + 1 })} coins per tap`,
  },
  {
    id: 'auto', field: 'autoLevel', name: 'Auto Tapper', maxLevel: 50,
    description: 'Earns coins automatically, even while you are away (up to 8 hours).',
    priceFor: (level) => 100 * (level + 1) ** 2,
    nextBenefit: (profile) => `${(profile.autoLevel + 1) * 5} coins per hour`,
  },
  {
    id: 'daily-limit', field: 'dailyLimitLevel', name: 'Daily Limit Boost', maxLevel: 50,
    description: '+250 coins on your daily tap limit.',
    priceFor: (level) => 75 * (level + 1) ** 2,
    nextBenefit: (profile, config) => `${dailyLimitFor(config, { ...profile, dailyLimitLevel: profile.dailyLimitLevel + 1 })} coins per day`,
  },
  {
    id: 'multiplier', field: 'multiplierLevel', name: 'Tap Multiplier', maxLevel: 4,
    description: 'Multiplies every tap: x2, x3, x4, then x5.',
    priceFor: (level) => 300 * (level + 1) ** 2,
    nextBenefit: (profile) => `x${profile.multiplierLevel + 2} on every tap`,
  },
];
export const findUpgrade = (id) => GAME_UPGRADES.find((u) => u.id === id) || null;

export function serializeUpgrades(config, profile) {
  return GAME_UPGRADES.map((upgrade) => {
    const level = profile[upgrade.field];
    const maxed = level >= upgrade.maxLevel;
    return {
      id: upgrade.id,
      name: upgrade.name,
      description: upgrade.description,
      level,
      maxLevel: upgrade.maxLevel,
      price: maxed ? null : upgrade.priceFor(level),
      nextBenefit: maxed ? null : upgrade.nextBenefit(profile, config),
    };
  });
}

// ---- Tasks catalogue -----------------------------------------------------
const PLATFORMS = [
  {
    id: 'telegram', name: 'Telegram', url: 'https://t.me/kindmeetlove',
    dailyAction: 'React to the latest post in the KindMeet Telegram channel',
  },
  {
    id: 'whatsapp', name: 'WhatsApp', url: 'https://whatsapp.com/channel/0029VbDz7PX05MUVtqxl6F3q',
    dailyAction: 'React to the latest update in the KindMeet WhatsApp channel',
  },
  {
    id: 'instagram', name: 'Instagram', url: 'https://www.instagram.com/kindmeet.love/',
    dailyAction: 'Like and comment on the latest KindMeet Instagram post',
  },
  {
    id: 'facebook', name: 'Facebook', url: 'https://www.facebook.com/profile.php?id=61597620736416',
    dailyAction: 'Like and comment on the latest KindMeet Facebook post',
  },
  {
    id: 'tiktok', name: 'TikTok', url: 'https://www.tiktok.com/@kindmeet.love',
    dailyAction: 'Like and comment on the latest KindMeet TikTok video',
  },
  {
    id: 'x', name: 'X', url: 'https://x.com/kindmeetlove',
    dailyAction: 'Like and reply to the latest KindMeet post on X',
  },
];

export function gameTasks(config) {
  const follow = PLATFORMS.map((p) => ({
    id: `follow-${p.id}`,
    kind: 'follow',
    platform: p.id,
    title: `Follow KindMeet on ${p.name}`,
    instructions: `Follow KindMeet on ${p.name}, then submit your username/handle `
      + 'or a screenshot link as proof. An admin reviews every submission before coins are paid.',
    url: p.url,
    reward: config.followTaskReward,
  }));
  const daily = PLATFORMS.map((p) => ({
    id: `daily-${p.id}`,
    kind: 'daily',
    platform: p.id,
    title: `Daily ${p.name} task`,
    instructions: `${p.dailyAction}, then submit your username/handle or a screenshot `
      + 'link as proof. An admin reviews every submission before coins are paid.',
    url: p.url,
    reward: config.dailyTaskReward,
  }));
  return { follow, daily, all: [...follow, ...daily] };
}
export const findTask = (config, id) => gameTasks(config).all.find((t) => t.id === id) || null;

// ---- Validation schemas --------------------------------------------------
const idempotencyKeySchema = z.string().trim().regex(/^[A-Za-z0-9._-]{8,128}$/);
export const tapSchema = z.object({
  count: z.number().int().min(1).max(50),
  idempotencyKey: idempotencyKeySchema,
});
export const upgradeSchema = z.object({ idempotencyKey: idempotencyKeySchema });
export const autoClaimSchema = z.object({
  idempotencyKey: idempotencyKeySchema.optional(),
});
export const taskSubmitSchema = z.object({
  proof: z.string().trim().min(3).max(500),
});
export const gameSuspendSchema = z.object({ suspended: z.boolean() });
export const gameConfigSchema = z.object({
  enabled: z.boolean().optional(),
  basePerTap: z.number().int().min(1).max(100).optional(),
  dailyTapLimit: z.number().int().min(100).max(1_000_000).optional(),
  followTaskReward: z.number().int().min(0).max(1_000_000).optional(),
  dailyTaskReward: z.number().int().min(0).max(1_000_000).optional(),
  referralBonus: z.number().int().min(0).max(1_000_000).optional(),
  leagueThresholds: z.array(z.number().int().min(0).max(100_000_000)).length(7)
    .refine((a) => a[0] === 0 && a.every((n, i) => i === 0 || n > a[i - 1]), {
      message: 'leagueThresholds must start at 0 and strictly ascend',
    }).optional(),
  dailyRewards: z.array(z.number().int().min(0).max(1_000_000)).length(7).optional(),
});

// ---- Profile helpers -----------------------------------------------------
const counterpartySelect = {
  id: true,
  profile: { select: { displayName: true, city: true } },
  photos: {
    where: { isPrimary: true, moderationStatus: 'APPROVED' },
    select: { publicUrl: true }, take: 1,
  },
};
export const serializeGameUser = (user) => (user ? {
  id: user.id,
  displayName: user.profile?.displayName || 'KindMeet member',
  city: user.profile?.city || null,
  avatarUrl: user.photos?.[0]?.publicUrl || null,
} : null);

export async function ensureGameProfile(db, userId, now = new Date()) {
  return db.gameProfile.upsert({
    where: { userId }, update: {},
    create: { userId, lastAutoAt: now },
  });
}

function assertPlayable(config, profile) {
  if (!config.enabled) throw codedError('GAME_DISABLED');
  if (profile.suspended) throw codedError('GAME_SUSPENDED');
}

const dailyEarnedToday = (profile, now) =>
  (profile.dailyDateKey === utcDateKey(now) ? profile.dailyEarned : 0);

export function serializeProfile(config, profile, now = new Date()) {
  return {
    balance: profile.balance,
    totalEarned: profile.totalEarned,
    coinsPerTap: coinsPerTapFor(config, profile),
    profitPerHour: profitPerHourFor(profile),
    perTapLevel: profile.perTapLevel,
    autoLevel: profile.autoLevel,
    dailyLimitLevel: profile.dailyLimitLevel,
    multiplierLevel: profile.multiplierLevel,
    streak: profile.streak,
    lastClaimDate: profile.lastClaimDate ?? null,
    suspended: profile.suspended,
    dailyEarned: dailyEarnedToday(profile, now),
    dailyLimit: dailyLimitFor(config, profile),
    pendingAuto: pendingAutoFor(profile, now),
    lastAutoAt: profile.lastAutoAt ?? null,
  };
}

async function writeLedger(tx, { userId, type, amount, ref, metadata }) {
  const profile = await tx.gameProfile.findUnique({ where: { userId } });
  return tx.gameLedger.create({
    data: {
      userId, type, amount, balanceAfter: profile.balance, ref,
      ...(metadata ? { metadata } : {}),
    },
  });
}

// ---- State ---------------------------------------------------------------
export async function getGameState(db, { userId, now = new Date() }) {
  const [config, user] = await Promise.all([
    getGameConfig(db),
    db.user.findUnique({ where: { id: userId }, select: counterpartySelect }),
  ]);
  let profile = await ensureGameProfile(db, userId, now);
  if (!profile.lastAutoAt) {
    // First sight of an older profile: start the auto clock now so no
    // retroactive earnings appear.
    profile = await db.gameProfile.update({
      where: { id: profile.id }, data: { lastAutoAt: now },
    });
  }
  const today = utcDateKey(now);
  return {
    enabled: config.enabled,
    profile: serializeProfile(config, profile, now),
    league: leagueFor(config, profile.totalEarned),
    leagues: leaguesFor(config),
    upgrades: serializeUpgrades(config, profile),
    dailyRewards: config.dailyRewards,
    claimedToday: profile.lastClaimDate === today,
    user: serializeGameUser(user),
  };
}

// ---- Tap -----------------------------------------------------------------
export async function tap(db, { userId, count, idempotencyKey, now = new Date() }) {
  const ref = `tap:${userId}:${idempotencyKey}`;
  const today = utcDateKey(now);
  try {
    return await db.$transaction(async (tx) => {
      const config = await getGameConfig(tx);
      let profile = await ensureGameProfile(tx, userId, now);
      const existing = await tx.gameLedger.findUnique({ where: { ref } });
      if (existing) {
        return {
          credited: 0, duplicate: true,
          balance: profile.balance, totalEarned: profile.totalEarned,
          dailyEarned: dailyEarnedToday(profile, now),
          dailyLimit: dailyLimitFor(config, profile),
        };
      }
      assertPlayable(config, profile);
      const dailyLimit = dailyLimitFor(config, profile);
      const perTap = coinsPerTapFor(config, profile);
      // Conditional increments guarded on the exact daily counter read:
      // a racing tap that moves the counter makes updateMany match 0
      // rows, and we re-read/recompute instead of over-crediting the cap.
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const earned = dailyEarnedToday(profile, now);
        const remaining = dailyLimit - earned;
        if (remaining <= 0) {
          throw codedError('DAILY_LIMIT_REACHED', { dailyEarned: earned, dailyLimit });
        }
        const credited = Math.min(count * perTap, remaining);
        const claimed = await tx.gameProfile.updateMany({
          where: {
            id: profile.id, suspended: false,
            dailyDateKey: profile.dailyDateKey ?? null,
            dailyEarned: profile.dailyEarned,
          },
          data: {
            balance: { increment: credited },
            totalEarned: { increment: credited },
            dailyDateKey: today,
            dailyEarned: earned + credited,
          },
        });
        if (claimed.count === 1) {
          await writeLedger(tx, {
            userId, type: 'TAP', amount: credited, ref,
            metadata: { count, coinsPerTap: perTap, dateKey: today },
          });
          profile = await tx.gameProfile.findUnique({ where: { userId } });
          return {
            credited, duplicate: false,
            balance: profile.balance, totalEarned: profile.totalEarned,
            dailyEarned: profile.dailyEarned, dailyLimit,
          };
        }
        profile = await tx.gameProfile.findUnique({ where: { userId } });
        assertPlayable(config, profile);
      }
      throw codedError('DAILY_LIMIT_REACHED', {
        dailyEarned: dailyEarnedToday(profile, now), dailyLimit,
      });
    });
  } catch (error) {
    // A racing duplicate won the unique ledger ref: report no new credit.
    if (error?.code === 'P2002') {
      const existing = await db.gameLedger.findUnique({ where: { ref } });
      if (existing && existing.userId === userId) {
        const [config, profile] = await Promise.all([
          getGameConfig(db), ensureGameProfile(db, userId, now),
        ]);
        return {
          credited: 0, duplicate: true,
          balance: profile.balance, totalEarned: profile.totalEarned,
          dailyEarned: dailyEarnedToday(profile, now),
          dailyLimit: dailyLimitFor(config, profile),
        };
      }
    }
    throw error;
  }
}

// ---- Auto claim ----------------------------------------------------------
export async function claimAuto(db, { userId, idempotencyKey, now = new Date() }) {
  const ref = idempotencyKey
    ? `auto:${userId}:${idempotencyKey}`
    : `auto:${userId}:${now.toISOString()}`;
  try {
    return await db.$transaction(async (tx) => {
      const config = await getGameConfig(tx);
      let profile = await ensureGameProfile(tx, userId, now);
      if (idempotencyKey) {
        const existing = await tx.gameLedger.findUnique({ where: { ref } });
        if (existing) {
          return {
            credited: 0, duplicate: true, pendingAuto: pendingAutoFor(profile, now),
            balance: profile.balance, totalEarned: profile.totalEarned,
          };
        }
      }
      assertPlayable(config, profile);
      if (!profile.lastAutoAt) {
        profile = await tx.gameProfile.update({
          where: { id: profile.id }, data: { lastAutoAt: now },
        });
      }
      const credited = pendingAutoFor(profile, now);
      if (credited <= 0) throw codedError('NOTHING_TO_CLAIM', { pendingAuto: 0 });
      // Claim the exact accrual window read: a racing claim moves
      // lastAutoAt first and this update then matches 0 rows.
      const claimed = await tx.gameProfile.updateMany({
        where: { id: profile.id, suspended: false, lastAutoAt: profile.lastAutoAt },
        data: {
          balance: { increment: credited },
          totalEarned: { increment: credited },
          lastAutoAt: now,
        },
      });
      if (claimed.count !== 1) throw codedError('NOTHING_TO_CLAIM', { pendingAuto: 0 });
      await writeLedger(tx, {
        userId, type: 'AUTO', amount: credited, ref,
        metadata: { profitPerHour: profitPerHourFor(profile) },
      });
      profile = await tx.gameProfile.findUnique({ where: { userId } });
      return {
        credited, duplicate: false, pendingAuto: 0,
        balance: profile.balance, totalEarned: profile.totalEarned,
      };
    });
  } catch (error) {
    if (error?.code === 'P2002' && idempotencyKey) {
      const existing = await db.gameLedger.findUnique({ where: { ref } });
      if (existing && existing.userId === userId) {
        const profile = await ensureGameProfile(db, userId, now);
        return {
          credited: 0, duplicate: true, pendingAuto: pendingAutoFor(profile, now),
          balance: profile.balance, totalEarned: profile.totalEarned,
        };
      }
    }
    throw error;
  }
}

// ---- Upgrades ------------------------------------------------------------
export async function buyUpgrade(db, { userId, upgradeId, idempotencyKey, now = new Date() }) {
  const upgrade = findUpgrade(upgradeId);
  if (!upgrade) throw codedError('UNKNOWN_UPGRADE');
  const ref = `upgrade:${userId}:${idempotencyKey}`;
  try {
    return await db.$transaction(async (tx) => {
      const config = await getGameConfig(tx);
      let profile = await ensureGameProfile(tx, userId, now);
      const existing = await tx.gameLedger.findUnique({ where: { ref } });
      if (existing) {
        return {
          upgradeId, level: profile[upgrade.field], price: -existing.amount,
          balance: profile.balance, duplicate: true,
          profile: serializeProfile(config, profile, now),
          upgrades: serializeUpgrades(config, profile),
        };
      }
      assertPlayable(config, profile);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const level = profile[upgrade.field];
        if (level >= upgrade.maxLevel) {
          throw codedError('MAX_LEVEL', { upgradeId, level, maxLevel: upgrade.maxLevel });
        }
        const price = upgrade.priceFor(level);
        if (profile.balance < price) {
          throw codedError('INSUFFICIENT_GAME_COINS', { price, balance: profile.balance });
        }
        // Conditional debit: balance and level must still be what we
        // priced, so concurrent buys can never overspend or skip a price.
        const claimed = await tx.gameProfile.updateMany({
          where: {
            id: profile.id, suspended: false,
            balance: { gte: price }, [upgrade.field]: level,
          },
          data: {
            balance: { decrement: price },
            [upgrade.field]: { increment: 1 },
            // Buying the auto tapper starts its clock now: no retroactive
            // earnings for time before the purchase.
            ...(upgrade.id === 'auto' && level === 0 ? { lastAutoAt: now } : {}),
          },
        });
        if (claimed.count === 1) {
          await writeLedger(tx, {
            userId, type: 'UPGRADE', amount: -price, ref,
            metadata: { upgradeId, level: level + 1 },
          });
          profile = await tx.gameProfile.findUnique({ where: { userId } });
          return {
            upgradeId, level: profile[upgrade.field], price,
            balance: profile.balance, duplicate: false,
            profile: serializeProfile(config, profile, now),
            upgrades: serializeUpgrades(config, profile),
          };
        }
        profile = await tx.gameProfile.findUnique({ where: { userId } });
        assertPlayable(config, profile);
      }
      throw codedError('INSUFFICIENT_GAME_COINS', { balance: profile.balance });
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      const existing = await db.gameLedger.findUnique({ where: { ref } });
      if (existing && existing.userId === userId) {
        const [config, profile] = await Promise.all([
          getGameConfig(db), ensureGameProfile(db, userId, now),
        ]);
        return {
          upgradeId, level: profile[upgrade.field], price: -existing.amount,
          balance: profile.balance, duplicate: true,
          profile: serializeProfile(config, profile, now),
          upgrades: serializeUpgrades(config, profile),
        };
      }
    }
    throw error;
  }
}

// ---- Tasks ---------------------------------------------------------------
export const serializeSubmission = (submission) => (submission ? {
  id: submission.id,
  userId: submission.userId,
  taskId: submission.taskId,
  dateKey: submission.dateKey,
  proof: submission.proof,
  status: submission.status,
  reward: submission.reward,
  reviewedById: submission.reviewedById ?? null,
  reviewedAt: submission.reviewedAt ?? null,
  createdAt: submission.createdAt,
  updatedAt: submission.updatedAt,
} : null);

export async function listTasks(db, { userId, now = new Date() }) {
  const config = await getGameConfig(db);
  const dateKey = utcDateKey(now);
  const { follow, daily } = gameTasks(config);
  const submissions = await db.gameTaskSubmission.findMany({
    where: { userId }, orderBy: { createdAt: 'desc' }, take: 100,
  });
  const byKey = new Map(submissions.map((s) => [`${s.taskId}:${s.dateKey}`, s]));
  const decorate = (task, key) => {
    const submission = byKey.get(`${task.id}:${key}`) || null;
    return {
      ...task,
      dateKey: key,
      status: submission?.status ?? 'NOT_STARTED',
      submissionId: submission?.id ?? null,
    };
  };
  return {
    dateKey,
    follow: follow.map((task) => decorate(task, 'once')),
    daily: daily.map((task) => decorate(task, dateKey)),
  };
}

export async function submitTask(db, { userId, taskId, proof, now = new Date() }) {
  const parsed = taskSubmitSchema.safeParse({ proof });
  if (!parsed.success) throw codedError('VALIDATION_ERROR');
  const config = await getGameConfig(db);
  const task = findTask(config, taskId);
  if (!task) throw codedError('UNKNOWN_TASK');
  const profile = await ensureGameProfile(db, userId, now);
  assertPlayable(config, profile);
  const dateKey = task.kind === 'daily' ? utcDateKey(now) : 'once';
  const existing = await db.gameTaskSubmission.findUnique({
    where: { userId_taskId_dateKey: { userId, taskId, dateKey } },
  });
  if (existing) {
    if (existing.status !== 'REJECTED') {
      throw codedError('TASK_ALREADY_SUBMITTED', {
        status: existing.status, submissionId: existing.id,
      });
    }
    // Rejected submissions may be resubmitted with new proof; the reward
    // is re-read from config and an admin must still approve it.
    const updated = await db.gameTaskSubmission.update({
      where: { id: existing.id },
      data: {
        proof: parsed.data.proof, status: 'PENDING', reward: task.reward,
        reviewedById: null, reviewedAt: null,
      },
    });
    return { submission: serializeSubmission(updated), resubmitted: true };
  }
  try {
    const created = await db.gameTaskSubmission.create({
      data: { userId, taskId, dateKey, proof: parsed.data.proof, reward: task.reward },
    });
    return { submission: serializeSubmission(created), resubmitted: false };
  } catch (error) {
    if (error?.code === 'P2002') throw codedError('TASK_ALREADY_SUBMITTED');
    throw error;
  }
}

// ---- Daily reward --------------------------------------------------------
export async function claimDaily(db, { userId, now = new Date() }) {
  const today = utcDateKey(now);
  const ref = `daily:${userId}:${today}`;
  try {
    return await db.$transaction(async (tx) => {
      const config = await getGameConfig(tx);
      let profile = await ensureGameProfile(tx, userId, now);
      if (profile.lastClaimDate === today) {
        throw codedError('ALREADY_CLAIMED', { claimedToday: true, streak: profile.streak });
      }
      assertPlayable(config, profile);
      const streak = profile.lastClaimDate === yesterdayKey(now) ? profile.streak + 1 : 1;
      const reward = config.dailyRewards[Math.min(streak, 7) - 1];
      // Guard on the exact lastClaimDate read (null-safe): a racing claim
      // moves it to today first and this update matches 0 rows.
      const claimed = await tx.gameProfile.updateMany({
        where: {
          id: profile.id, suspended: false,
          lastClaimDate: profile.lastClaimDate ?? null,
        },
        data: {
          balance: { increment: reward },
          totalEarned: { increment: reward },
          streak, lastClaimDate: today,
        },
      });
      if (claimed.count !== 1) {
        throw codedError('ALREADY_CLAIMED', { claimedToday: true });
      }
      await writeLedger(tx, {
        userId, type: 'DAILY', amount: reward, ref,
        metadata: { dateKey: today, streak },
      });
      profile = await tx.gameProfile.findUnique({ where: { userId } });
      return {
        credited: reward, reward, streak, claimedToday: true, duplicate: false,
        balance: profile.balance, totalEarned: profile.totalEarned,
      };
    });
  } catch (error) {
    if (error?.code === 'P2002') {
      const existing = await db.gameLedger.findUnique({ where: { ref } });
      if (existing && existing.userId === userId) {
        throw codedError('ALREADY_CLAIMED', { claimedToday: true });
      }
    }
    throw error;
  }
}

// ---- Leaderboard ---------------------------------------------------------
const WEEKLY_TYPES = ['TAP', 'DAILY', 'TASK', 'AUTO'];

export async function getLeaderboard(db, { userId, now = new Date() }) {
  const config = await getGameConfig(db);
  const profile = await ensureGameProfile(db, userId, now);
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const [weeklyGroups, allTimeProfiles, myWeekly] = await Promise.all([
    db.gameLedger.groupBy({
      by: ['userId'],
      where: { createdAt: { gte: since }, amount: { gt: 0 }, type: { in: WEEKLY_TYPES } },
      _sum: { amount: true },
      orderBy: { _sum: { amount: 'desc' } },
      take: 50,
    }),
    db.gameProfile.findMany({
      where: { suspended: false, totalEarned: { gt: 0 } },
      orderBy: { totalEarned: 'desc' }, take: 20,
      include: { user: { select: counterpartySelect } },
    }),
    db.gameLedger.aggregate({
      where: {
        userId, createdAt: { gte: since }, amount: { gt: 0 }, type: { in: WEEKLY_TYPES },
      },
      _sum: { amount: true },
    }),
  ]);
  // Suspended players are hidden; fetch a few extra groups to still fill 20.
  const weeklyIds = weeklyGroups.map((g) => g.userId);
  const [weeklyUsers, weeklyProfiles] = await Promise.all([
    weeklyIds.length
      ? db.user.findMany({ where: { id: { in: weeklyIds } }, select: counterpartySelect })
      : [],
    weeklyIds.length
      ? db.gameProfile.findMany({ where: { userId: { in: weeklyIds } } })
      : [],
  ]);
  const userById = new Map(weeklyUsers.map((u) => [u.id, u]));
  const suspendedIds = new Set(
    weeklyProfiles.filter((p) => p.suspended).map((p) => p.userId),
  );
  const weekly = weeklyGroups
    .filter((g) => !suspendedIds.has(g.userId) && (g._sum.amount || 0) > 0)
    .slice(0, 20)
    .map((g, i) => {
      const user = serializeGameUser(userById.get(g.userId));
      return {
        rank: i + 1, userId: g.userId,
        displayName: user?.displayName || 'KindMeet member',
        city: user?.city ?? null, avatarUrl: user?.avatarUrl ?? null,
        coins: g._sum.amount || 0, isMe: g.userId === userId,
      };
    });
  const allTime = allTimeProfiles.map((p, i) => {
    const user = serializeGameUser(p.user);
    return {
      rank: i + 1, userId: p.userId,
      displayName: user?.displayName || 'KindMeet member',
      city: user?.city ?? null, avatarUrl: user?.avatarUrl ?? null,
      coins: p.totalEarned, totalEarned: p.totalEarned, isMe: p.userId === userId,
    };
  });
  return {
    weekly,
    allTime,
    me: {
      weeklyCoins: myWeekly._sum.amount || 0,
      totalEarned: profile.totalEarned,
      league: leagueFor(config, profile.totalEarned),
    },
  };
}

// ---- Referral game-coin bonus -------------------------------------------
// Phase B: a qualifying registration (new account created with the
// referrer's code; referredById is set once, at creation, and the
// referrer is necessarily a different, pre-existing account, so
// self-referral is impossible) credits the referrer
// GameConfig.referralBonus game coins (default 100) exactly once. The
// unique ledger ref `referral-game:<referredUserId>` makes a retry or
// duplicate registration incapable of paying twice, and the same daily
// cap as the wallet referral reward limits throwaway-account farming.
// Game coins only — the USD wallet and wallet coins are untouched.
export async function creditReferralGameBonus(tx, {
  referrerId, referredUserId, dailyCap = 10, now = new Date(),
}) {
  if (!referrerId || !referredUserId || referrerId === referredUserId) {
    return { credited: 0, reason: 'self-or-missing' };
  }
  const config = await getGameConfig(tx);
  const bonus = config.referralBonus;
  if (!bonus || bonus <= 0) return { credited: 0, reason: 'bonus-disabled' };
  const ref = `referral-game:${referredUserId}`;
  const existing = await tx.gameLedger.findUnique({ where: { ref } });
  if (existing) return { credited: 0, duplicate: true, bonus };
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const creditedToday = await tx.gameLedger.count({
    where: { userId: referrerId, type: 'REFERRAL', createdAt: { gt: since } },
  });
  if (creditedToday >= dailyCap) return { credited: 0, reason: 'daily-cap', bonus };
  await ensureGameProfile(tx, referrerId, now);
  await tx.gameProfile.updateMany({
    where: { userId: referrerId },
    data: {
      balance: { increment: bonus },
      totalEarned: { increment: bonus },
    },
  });
  await writeLedger(tx, {
    userId: referrerId, type: 'REFERRAL', amount: bonus, ref,
    metadata: { referredUserId },
  });
  await tx.notification.create({
    data: {
      userId: referrerId, type: 'game_referral_bonus',
      title: 'Referral game bonus',
      body: `Someone joined with your code. ${bonus} game coins were added to your Tap Game balance.`,
      data: { referredUserId },
    },
  });
  return { credited: bonus, bonus };
}

// ---- Friends (existing referral system, read-only earnings) --------------
const generateReferralCode = () =>
  `KM-${crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase().padEnd(8, 'X')}`;

async function ensureReferralCode(db, userId) {
  const user = await db.user.findUnique({
    where: { id: userId }, select: { referralCode: true },
  });
  if (user?.referralCode) return user.referralCode;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const updated = await db.user.update({
        where: { id: userId }, data: { referralCode: generateReferralCode() },
        select: { referralCode: true },
      });
      return updated.referralCode;
    } catch (error) {
      if (error?.code !== 'P2002') throw error; // collision: retry with a new code
    }
  }
  throw new Error('Could not allocate a referral code');
}

export async function getFriends(db, { userId, origin }) {
  const config = await getGameConfig(db);
  const code = await ensureReferralCode(db, userId);
  const cleanOrigin = String(origin || '').replace(/\/$/, '');
  const [referrals, earnings, gameEarnings] = await Promise.all([
    db.user.findMany({
      where: { referredById: userId },
      select: {
        id: true, status: true, createdAt: true,
        profile: { select: { displayName: true } },
      },
      orderBy: { createdAt: 'desc' }, take: 100,
    }),
    // Read-only display of wallet referral earnings; game coins are separate.
    db.walletTransaction.aggregate({
      where: { userId, type: 'REFERRAL_REWARD' },
      _sum: { amountCoins: true },
    }),
    db.gameLedger?.aggregate
      ? db.gameLedger.aggregate({
        where: { userId, type: 'REFERRAL' },
        _sum: { amount: true },
      })
      : Promise.resolve({ _sum: { amount: 0 } }),
  ]);
  return {
    code,
    link: `${cleanOrigin}/register.html?ref=${encodeURIComponent(code)}`,
    invitedCount: referrals.length,
    invited: referrals.length,
    referrals: referrals.map((r) => ({
      id: r.id,
      displayName: r.profile?.displayName || null,
      status: r.status,
      joinedAt: r.createdAt,
    })),
    earningsCoins: earnings._sum.amountCoins || 0,
    gameCoinsEarned: gameEarnings?._sum?.amount || 0,
    referralBonus: config.referralBonus,
  };
}

// ---- Admin ---------------------------------------------------------------
export async function updateGameConfig(db, patch) {
  const parsed = gameConfigSchema.safeParse(patch);
  if (!parsed.success) throw codedError('VALIDATION_ERROR');
  const data = { ...parsed.data };
  const row = await db.gameConfig.upsert({
    where: { id: 1 }, update: data, create: { id: 1, ...data },
  });
  return resolveGameConfig(row);
}

export async function listGameSubmissions(db, { status } = {}) {
  if (status !== undefined && !['PENDING', 'APPROVED', 'REJECTED'].includes(status)) {
    throw codedError('VALIDATION_ERROR');
  }
  const config = await getGameConfig(db);
  const submissions = await db.gameTaskSubmission.findMany({
    where: status ? { status } : {},
    orderBy: { createdAt: 'asc' }, take: 100,
    include: {
      user: {
        select: {
          id: true, email: true,
          profile: { select: { displayName: true, city: true } },
        },
      },
    },
  });
  return submissions.map((s) => ({
    ...serializeSubmission(s),
    taskTitle: findTask(config, s.taskId)?.title || s.taskId,
    user: s.user ? {
      id: s.user.id, email: s.user.email,
      displayName: s.user.profile?.displayName || 'KindMeet member',
      city: s.user.profile?.city || null,
    } : null,
  }));
}

export async function approveSubmission(db, { submissionId, adminId, now = new Date() }) {
  return db.$transaction(async (tx) => {
    const submission = await tx.gameTaskSubmission.findUnique({ where: { id: submissionId } });
    if (!submission) throw codedError('SUBMISSION_NOT_FOUND');
    // Atomic claim: only a still-PENDING submission can be approved, so
    // two admins (or a retry) can never pay the reward twice.
    const claimed = await tx.gameTaskSubmission.updateMany({
      where: { id: submissionId, status: 'PENDING' },
      data: { status: 'APPROVED', reviewedById: adminId, reviewedAt: now },
    });
    if (claimed.count !== 1) throw codedError('ALREADY_REVIEWED', { status: submission.status });
    await ensureGameProfile(tx, submission.userId, now);
    await tx.gameProfile.updateMany({
      where: { userId: submission.userId },
      data: {
        balance: { increment: submission.reward },
        totalEarned: { increment: submission.reward },
      },
    });
    await writeLedger(tx, {
      userId: submission.userId, type: 'TASK', amount: submission.reward,
      ref: `task-approve:${submissionId}`,
      metadata: { taskId: submission.taskId, dateKey: submission.dateKey },
    });
    await tx.notification.create({
      data: {
        userId: submission.userId, type: 'game_task_approved',
        title: 'Task approved',
        body: `${submission.reward} game coins were added to your Tap Game balance.`,
        data: { submissionId, taskId: submission.taskId, reward: submission.reward },
      },
    });
    const [updated, profile] = await Promise.all([
      tx.gameTaskSubmission.findUnique({ where: { id: submissionId } }),
      tx.gameProfile.findUnique({ where: { userId: submission.userId } }),
    ]);
    return {
      submission: serializeSubmission(updated),
      credited: submission.reward, balance: profile.balance,
    };
  });
}

export async function rejectSubmission(db, { submissionId, adminId, now = new Date() }) {
  return db.$transaction(async (tx) => {
    const submission = await tx.gameTaskSubmission.findUnique({ where: { id: submissionId } });
    if (!submission) throw codedError('SUBMISSION_NOT_FOUND');
    const claimed = await tx.gameTaskSubmission.updateMany({
      where: { id: submissionId, status: 'PENDING' },
      data: { status: 'REJECTED', reviewedById: adminId, reviewedAt: now },
    });
    if (claimed.count !== 1) throw codedError('ALREADY_REVIEWED', { status: submission.status });
    await tx.notification.create({
      data: {
        userId: submission.userId, type: 'game_task_rejected',
        title: 'Task not approved',
        body: 'Your task submission was not approved. You can submit it again with clearer proof.',
        data: { submissionId, taskId: submission.taskId },
      },
    });
    const updated = await tx.gameTaskSubmission.findUnique({ where: { id: submissionId } });
    return { submission: serializeSubmission(updated) };
  });
}

export async function setGameSuspended(db, { userId, suspended, now = new Date() }) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw codedError('USER_NOT_FOUND');
  await ensureGameProfile(db, userId, now);
  const profile = await db.gameProfile.update({
    where: { userId }, data: { suspended },
  });
  return { userId, suspended: profile.suspended };
}

export async function getGameStats(db, { now = new Date() } = {}) {
  const today = utcDateKey(now);
  const [players, totals, pendingSubmissions, suspended, topDaily] = await Promise.all([
    db.gameProfile.count(),
    db.gameProfile.aggregate({ _sum: { balance: true, totalEarned: true } }),
    db.gameTaskSubmission.count({ where: { status: 'PENDING' } }),
    db.gameProfile.count({ where: { suspended: true } }),
    db.gameProfile.findMany({
      where: { dailyDateKey: today, dailyEarned: { gt: 0 } },
      orderBy: { dailyEarned: 'desc' }, take: 10,
      include: { user: { select: counterpartySelect } },
    }),
  ]);
  return {
    players,
    totalBalance: totals._sum.balance || 0,
    totalEarned: totals._sum.totalEarned || 0,
    pendingSubmissions,
    suspended,
    suspicious: topDaily.map((p) => ({
      userId: p.userId,
      displayName: p.user?.profile?.displayName || 'KindMeet member',
      dailyEarned: p.dailyEarned,
      balance: p.balance,
      totalEarned: p.totalEarned,
      suspended: p.suspended,
    })),
  };
}
