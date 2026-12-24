import express from 'express';
import rateLimit from 'express-rate-limit';
import { prisma } from '../config/db.js';
import { requireAuth, authenticateAccessToken } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { env } from '../config/env.js';
import { pushForNotification, pushConfigFromEnv } from '../services/push.js';
import {
  getFestivalConfig, sendGift, listGifts, claimDailyReward, dailyRewardStatus,
  listWishes, createWish, deleteWish, sendGiftSchema, wishSchema,
} from '../services/christmas.js';

export const christmasRouter = express.Router();

const moneyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
});
const wishLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
});

const CHRISTMAS_ERROR_STATUS = {
  FESTIVAL_INACTIVE: 403,
  SELF_GIFT: 422,
  UNKNOWN_GIFT: 422,
  INSUFFICIENT_COINS: 422,
  RECIPIENT_NOT_FOUND: 404,
  WISH_NOT_FOUND: 404,
  FORBIDDEN: 403,
  VALIDATION_ERROR: 422,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  ALREADY_CLAIMED: 409,
};
function christmasError(res, error) {
  const status = CHRISTMAS_ERROR_STATUS[error?.code];
  if (!status) return null;
  return res.status(status).json({ error: error.code, ...(error.details || {}) });
}

// Public config: the frontend renders the festival (or hides it) from
// this alone. Gift prices come from the server catalogue only.
christmasRouter.get('/config', async (req, res, next) => {
  try {
    const config = await getFestivalConfig(prisma);
    return res.json({
      enabled: config.enabled,
      startsAt: config.startsAt,
      endsAt: config.endsAt,
      dailyRewardCoins: config.dailyRewardCoins,
      gifts: config.gifts,
    });
  } catch (error) { return next(error); }
});

christmasRouter.post(
  '/gifts/send', requireAuth, moneyLimiter, validate(sendGiftSchema),
  async (req, res, next) => {
    try {
      const result = await sendGift(prisma, { senderId: req.auth.sub, ...req.body });
      if (!result.duplicate) {
        // In-app gift notification was created in the gift transaction;
        // push it now that it has committed.
        pushForNotification(prisma, {
          userId: req.body.recipientId, type: 'christmas_gift',
          title: 'You received a Christmas gift',
          body: `You received a ${result.gift?.giftName || 'Christmas'} gift on KindMeet.`,
          data: { giftTransactionId: result.gift?.id, senderId: req.auth.sub },
        }, { config: pushConfigFromEnv(env) }).catch(() => {});
      }
      return res.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) { return christmasError(res, error) || next(error); }
  },
);

christmasRouter.get('/gifts/received', requireAuth, async (req, res, next) => {
  try {
    return res.json({ gifts: await listGifts(prisma, { userId: req.auth.sub, direction: 'received' }) });
  } catch (error) { return next(error); }
});

christmasRouter.get('/gifts/sent', requireAuth, async (req, res, next) => {
  try {
    return res.json({ gifts: await listGifts(prisma, { userId: req.auth.sub, direction: 'sent' }) });
  } catch (error) { return next(error); }
});

christmasRouter.post('/rewards/daily', requireAuth, moneyLimiter, async (req, res, next) => {
  try {
    const result = await claimDailyReward(prisma, { userId: req.auth.sub });
    return res.status(201).json(result);
  } catch (error) { return christmasError(res, error) || next(error); }
});

christmasRouter.get('/rewards/status', requireAuth, async (req, res, next) => {
  try {
    return res.json(await dailyRewardStatus(prisma, { userId: req.auth.sub }));
  } catch (error) { return next(error); }
});

// Wishes wall is public to read; a valid token only marks isMine.
christmasRouter.get('/wishes', async (req, res, next) => {
  try {
    let viewerId = null;
    const header = req.get('authorization');
    if (header?.startsWith('Bearer ')) {
      const { auth } = await authenticateAccessToken(prisma, header.slice(7)).catch(() => ({}));
      viewerId = auth?.sub || null;
    }
    return res.json({ wishes: await listWishes(prisma, { viewerId }) });
  } catch (error) { return next(error); }
});

christmasRouter.post(
  '/wishes', requireAuth, wishLimiter, validate(wishSchema),
  async (req, res, next) => {
    try {
      const wish = await createWish(prisma, { userId: req.auth.sub, text: req.body.text });
      return res.status(201).json({ wish });
    } catch (error) { return christmasError(res, error) || next(error); }
  },
);

christmasRouter.delete('/wishes/:id', requireAuth, async (req, res, next) => {
  try {
    const result = await deleteWish(prisma, { userId: req.auth.sub, wishId: req.params.id });
    return res.json(result);
  } catch (error) { return christmasError(res, error) || next(error); }
});
