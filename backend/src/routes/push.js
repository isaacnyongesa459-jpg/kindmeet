import express from 'express';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import {
  pushConfigFromEnv, isPushConfigured, pushSubscriptionSchema,
  pushPreferencesSchema, serializePushPreferences, PUSH_CATEGORIES,
} from '../services/push.js';

export const pushRouter = express.Router();
pushRouter.use(requireAuth);
const config = () => pushConfigFromEnv(env);

// Public key + current state for the Settings subscribe UI. The
// private key never leaves the server.
pushRouter.get('/config', async (req, res, next) => {
  try {
    const cfg = config();
    const [preference, subscriptions] = await Promise.all([
      prisma.pushPreference.findUnique({ where: { userId: req.auth.sub } }),
      prisma.pushSubscription.count({ where: { userId: req.auth.sub } }),
    ]);
    return res.json({
      configured: isPushConfigured(cfg),
      publicKey: isPushConfigured(cfg) ? cfg.publicKey : null,
      categories: PUSH_CATEGORIES,
      preferences: serializePushPreferences(preference),
      subscriptionCount: subscriptions,
    });
  } catch (error) { return next(error); }
});

pushRouter.post('/subscribe', validate(pushSubscriptionSchema), async (req, res, next) => {
  try {
    if (!isPushConfigured(config())) {
      return res.status(503).json({ error: 'PUSH_NOT_CONFIGURED' });
    }
    const { endpoint, keys } = req.body;
    // Same endpoint re-subscribing (possibly after account switch on a
    // shared device) moves to the current member.
    const subscription = await prisma.pushSubscription.upsert({
      where: { endpoint },
      update: {
        userId: req.auth.sub, p256dh: keys.p256dh, auth: keys.auth,
        userAgent: req.get('user-agent')?.slice(0, 500),
      },
      create: {
        userId: req.auth.sub, endpoint, p256dh: keys.p256dh, auth: keys.auth,
        userAgent: req.get('user-agent')?.slice(0, 500),
      },
    });
    return res.status(201).json({ subscribed: true, subscriptionId: subscription.id });
  } catch (error) { return next(error); }
});

pushRouter.post('/unsubscribe', validate(
  pushSubscriptionSchema.pick({ endpoint: true }),
), async (req, res, next) => {
  try {
    const result = await prisma.pushSubscription.deleteMany({
      where: { endpoint: req.body.endpoint, userId: req.auth.sub },
    });
    return res.json({ subscribed: false, removed: result.count });
  } catch (error) { return next(error); }
});

pushRouter.get('/preferences', async (req, res, next) => {
  try {
    const preference = await prisma.pushPreference.findUnique({
      where: { userId: req.auth.sub },
    });
    return res.json({
      configured: isPushConfigured(config()),
      preferences: serializePushPreferences(preference),
    });
  } catch (error) { return next(error); }
});

pushRouter.put('/preferences', validate(pushPreferencesSchema), async (req, res, next) => {
  try {
    const preference = await prisma.pushPreference.upsert({
      where: { userId: req.auth.sub },
      update: req.body,
      create: { userId: req.auth.sub, ...req.body },
    });
    return res.json({ preferences: serializePushPreferences(preference) });
  } catch (error) { return next(error); }
});
