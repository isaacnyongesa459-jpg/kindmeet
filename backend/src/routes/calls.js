import express from 'express';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { iceConfigFromEnv } from '../services/calls.js';

// Authenticated ICE config for WebRTC calls. TURN credentials are
// served only here (signed-in members), never in public config or
// frontend code. Without TURN env vars this is STUN-only and says so.
export const callsRouter = express.Router();
callsRouter.use(requireAuth);

callsRouter.get('/config', (req, res) => {
  const { iceServers, turnConfigured } = iceConfigFromEnv(env);
  return res.json({ iceServers, turnConfigured });
});
