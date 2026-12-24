import express from 'express';
import { prisma } from '../config/db.js';
import { presence } from '../services/chat.js';
import { cachedCommunityStats, communityStatsEtag } from '../services/community.js';

export const communityRouter = express.Router();

// Public aggregate stats for the community page: real counts, cached
// in-process for 60s (labelled via `cached`/`generatedAt`), with a
// weak ETag so repeat views revalidate to a 304. No member-level
// data is exposed here.
communityRouter.get('/stats', async (req, res, next) => {
  try {
    const stats = await cachedCommunityStats(prisma, { registry: presence });
    const etag = communityStatsEtag(stats);
    res.set('Cache-Control', 'public, max-age=60');
    res.set('ETag', etag);
    const ifNoneMatch = req.get('if-none-match');
    if (ifNoneMatch && (ifNoneMatch === etag || ifNoneMatch === '*'
      || ifNoneMatch.split(',').map((value) => value.trim()).includes(etag))) {
      return res.status(304).end();
    }
    // Flat fields plus the nested `stats` object, so clients can use
    // either shape.
    return res.json({ ...stats, stats });
  } catch (error) { return next(error); }
});
