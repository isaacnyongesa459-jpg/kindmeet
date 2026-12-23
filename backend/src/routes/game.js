import express from 'express';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import {
  GAME_ERROR_STATUS, getGameState, tap, claimAuto, buyUpgrade, listTasks,
  submitTask, claimDaily, getLeaderboard, getFriends,
  tapSchema, upgradeSchema, autoClaimSchema, taskSubmitSchema,
} from '../services/game.js';

export const gameRouter = express.Router();
gameRouter.use(requireAuth);

export function gameError(res, error) {
  const status = GAME_ERROR_STATUS[error?.code];
  if (!status) return null;
  return res.status(status).json({ error: error.code, ...(error.details || {}) });
}

gameRouter.get('/state', async (req, res, next) => {
  try {
    return res.json(await getGameState(prisma, { userId: req.auth.sub }));
  } catch (error) { return gameError(res, error) || next(error); }
});

// Tap batches are rate-limited where the router is mounted in app.js
// (300/15min on /api/game/tap) on top of the global API limit.
gameRouter.post('/tap', validate(tapSchema), async (req, res, next) => {
  try {
    return res.json(await tap(prisma, { userId: req.auth.sub, ...req.body }));
  } catch (error) { return gameError(res, error) || next(error); }
});

gameRouter.post('/auto/claim', validate(autoClaimSchema), async (req, res, next) => {
  try {
    return res.json(await claimAuto(prisma, {
      userId: req.auth.sub, idempotencyKey: req.body.idempotencyKey,
    }));
  } catch (error) { return gameError(res, error) || next(error); }
});

gameRouter.post('/upgrades/:id', validate(upgradeSchema), async (req, res, next) => {
  try {
    return res.json(await buyUpgrade(prisma, {
      userId: req.auth.sub, upgradeId: req.params.id,
      idempotencyKey: req.body.idempotencyKey,
    }));
  } catch (error) { return gameError(res, error) || next(error); }
});

gameRouter.get('/tasks', async (req, res, next) => {
  try {
    return res.json(await listTasks(prisma, { userId: req.auth.sub }));
  } catch (error) { return gameError(res, error) || next(error); }
});

gameRouter.post('/tasks/:id/submit', validate(taskSubmitSchema), async (req, res, next) => {
  try {
    const result = await submitTask(prisma, {
      userId: req.auth.sub, taskId: req.params.id, proof: req.body.proof,
    });
    return res.status(201).json(result);
  } catch (error) { return gameError(res, error) || next(error); }
});

gameRouter.post('/daily/claim', async (req, res, next) => {
  try {
    return res.json(await claimDaily(prisma, { userId: req.auth.sub }));
  } catch (error) { return gameError(res, error) || next(error); }
});

gameRouter.get('/leaderboard', async (req, res, next) => {
  try {
    return res.json(await getLeaderboard(prisma, { userId: req.auth.sub }));
  } catch (error) { return gameError(res, error) || next(error); }
});

gameRouter.get('/friends', async (req, res, next) => {
  try {
    const origin = env.FRONTEND_ORIGIN.split(',')[0].trim();
    return res.json(await getFriends(prisma, { userId: req.auth.sub, origin }));
  } catch (error) { return gameError(res, error) || next(error); }
});
