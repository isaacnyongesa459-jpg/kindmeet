// Admin social-media scheduling (Phase C). Posts are created/edited
// in the admin panel and published through a configured webhook
// (SOCIAL_WEBHOOK_URL, optional SOCIAL_WEBHOOK_SECRET bearer) that
// forwards to the platform APIs. Without the webhook, publishing is
// honestly unavailable: the post stays QUEUED with error
// NOT_CONFIGURED — it is never marked PUBLISHED on hope.
import { z } from 'zod';

export const SOCIAL_PLATFORMS = [
  'instagram', 'facebook', 'telegram', 'whatsapp', 'tiktok', 'x',
];
export const SCHEDULED_POST_STATUSES = [
  'DRAFT', 'QUEUED', 'PUBLISHED', 'FAILED', 'CANCELLED',
];

export const scheduledPostSchema = z.object({
  platform: z.enum(SOCIAL_PLATFORMS),
  content: z.string().trim().min(1).max(4000),
  mediaUrl: z.string().trim().url().max(2048)
    .refine((value) => value.startsWith('https://'), 'mediaUrl must be https')
    .optional().nullable(),
  scheduledFor: z.string().datetime(),
  status: z.enum(['DRAFT', 'QUEUED']).optional(),
}).strict();

export const scheduledPostPatchSchema = z.object({
  platform: z.enum(SOCIAL_PLATFORMS).optional(),
  content: z.string().trim().min(1).max(4000).optional(),
  mediaUrl: z.string().trim().url().max(2048)
    .refine((value) => value.startsWith('https://'), 'mediaUrl must be https')
    .optional().nullable(),
  scheduledFor: z.string().datetime().optional(),
  status: z.enum(['DRAFT', 'QUEUED', 'CANCELLED']).optional(),
}).strict().refine((data) => Object.keys(data).length > 0, {
  message: 'Provide at least one field to update.',
});

export function socialConfigFromEnv(env = {}) {
  return {
    webhookUrl: env.SOCIAL_WEBHOOK_URL || null,
    webhookSecret: env.SOCIAL_WEBHOOK_SECRET || null,
  };
}
export const isSocialConfigured = (config) => Boolean(config?.webhookUrl);

export const serializeScheduledPost = (post) => ({
  id: post.id,
  platform: post.platform,
  content: post.content,
  mediaUrl: post.mediaUrl ?? null,
  scheduledFor: post.scheduledFor,
  status: post.status,
  providerPostId: post.providerPostId ?? null,
  error: post.error ?? null,
  publishedAt: post.publishedAt ?? null,
  createdById: post.createdById ?? null,
  createdAt: post.createdAt,
  updatedAt: post.updatedAt,
});

// Attempt to publish one post now. Only a 2xx webhook response marks
// it PUBLISHED (providerPostId taken from the JSON body when given).
// Unconfigured -> stays QUEUED, error NOT_CONFIGURED, { ok:false }.
export async function publishScheduledPost(db, post, { config, fetchImpl = fetch } = {}) {
  if (post.status === 'PUBLISHED') return { ok: true, post, alreadyPublished: true };
  if (!isSocialConfigured(config)) {
    const updated = await db.scheduledPost.update({
      where: { id: post.id },
      data: { status: 'QUEUED', error: 'NOT_CONFIGURED' },
    });
    return { ok: false, error: 'SOCIAL_NOT_CONFIGURED', post: updated };
  }
  let response;
  try {
    response = await fetchImpl(config.webhookUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(config.webhookSecret
          ? { authorization: `Bearer ${config.webhookSecret}` } : {}),
      },
      body: JSON.stringify({
        id: post.id, platform: post.platform, content: post.content,
        mediaUrl: post.mediaUrl || null, scheduledFor: post.scheduledFor,
      }),
    });
  } catch {
    const updated = await db.scheduledPost.update({
      where: { id: post.id },
      data: { status: 'FAILED', error: 'WEBHOOK_UNREACHABLE' },
    });
    return { ok: false, error: 'SOCIAL_PUBLISH_FAILED', post: updated };
  }
  if (!response.ok) {
    const updated = await db.scheduledPost.update({
      where: { id: post.id },
      data: { status: 'FAILED', error: `WEBHOOK_HTTP_${response.status}` },
    });
    return { ok: false, error: 'SOCIAL_PUBLISH_FAILED', post: updated };
  }
  let providerPostId = null;
  try {
    const body = await response.json();
    providerPostId = body?.providerPostId || body?.id || null;
  } catch { /* a bare 2xx still confirms publication */ }
  const updated = await db.scheduledPost.update({
    where: { id: post.id },
    data: {
      status: 'PUBLISHED', error: null,
      providerPostId: providerPostId ? String(providerPostId).slice(0, 256) : null,
      publishedAt: new Date(),
    },
  });
  return { ok: true, post: updated };
}

// Publish every QUEUED post whose time has come. Run on an interval
// from app.js; when unconfigured this is a no-op report, not a fake
// publish, and posts remain QUEUED for when credentials arrive.
export async function publishDueScheduledPosts(db, { now = new Date(), config, fetchImpl } = {}) {
  if (!isSocialConfigured(config)) return { due: 0, published: 0, skipped: 'not-configured' };
  const due = await db.scheduledPost.findMany({
    where: { status: 'QUEUED', scheduledFor: { lte: now } },
    orderBy: { scheduledFor: 'asc' }, take: 50,
  });
  let published = 0;
  for (const post of due) {
    const result = await publishScheduledPost(db, post, { config, fetchImpl });
    if (result.ok) published += 1;
  }
  return { due: due.length, published, skipped: null };
}
