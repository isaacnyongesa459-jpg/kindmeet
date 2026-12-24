import express from 'express';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { configFromEnv, translateSchema, translateText } from '../services/translate.js';

export const translateRouter = express.Router();
translateRouter.use(requireAuth);

// POST /api/translate { text, target, source? }
// -> 200 { translatedText, originalText, target, source, translated,
//          cached }
// Provider failure is a 200 fallback with translated:false and the
// original text (see services/translate.js) — the client just keeps
// showing the original. Stored content is never modified.
translateRouter.post('/', validate(translateSchema), async (req, res, next) => {
  try {
    const result = await translateText({
      prisma,
      text: req.body.text,
      target: req.body.target,
      source: req.body.source,
      config: configFromEnv(env),
    });
    return res.json(result);
  } catch (error) { return next(error); }
});
