// Web Push (Phase C), VAPID env-gated. Without VAPID_PUBLIC_KEY /
// VAPID_PRIVATE_KEY / VAPID_SUBJECT the feature is honestly
// unavailable: config endpoints say configured:false and subscribe
// returns 503 PUSH_NOT_CONFIGURED — never a fake "subscribed".
//
// Sending uses the `web-push` package (VAPID JWT + aes128gcm payload
// encryption are too error-prone to hand-roll safely). The sender is
// injectable so tests never touch the network.
import { z } from 'zod';

export const PUSH_CATEGORIES = [
  'matches', 'messages', 'likes', 'gifts', 'referrals', 'subscriptionExpiry',
];

// Notification.type -> push category. Types not listed get no push
// (they still appear in the in-app notification list).
const TYPE_CATEGORY = {
  match: 'matches',
  message: 'messages',
  like: 'likes',
  superlike: 'likes',
  christmas_gift: 'gifts',
  gift: 'gifts',
  referral: 'referrals',
  game_referral_bonus: 'referrals',
  subscription_expiry: 'subscriptionExpiry',
};
export const pushCategoryForType = (type) => TYPE_CATEGORY[type] || null;

export function pushConfigFromEnv(env = {}) {
  return {
    publicKey: env.VAPID_PUBLIC_KEY || null,
    privateKey: env.VAPID_PRIVATE_KEY || null,
    subject: env.VAPID_SUBJECT || null,
  };
}
export const isPushConfigured = (config) =>
  Boolean(config?.publicKey && config?.privateKey && config?.subject);

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().trim().url().max(2048)
    .refine((value) => value.startsWith('https://'), 'endpoint must be https'),
  keys: z.object({
    p256dh: z.string().trim().min(10).max(512),
    auth: z.string().trim().min(5).max(512),
  }).strict(),
}).strict();

export const pushPreferencesSchema = z.object({
  matches: z.boolean().optional(),
  messages: z.boolean().optional(),
  likes: z.boolean().optional(),
  gifts: z.boolean().optional(),
  referrals: z.boolean().optional(),
  subscriptionExpiry: z.boolean().optional(),
}).strict().refine((data) => Object.keys(data).length > 0, {
  message: 'Provide at least one preference.',
});

export const defaultPushPreferences = () => ({
  matches: true, messages: true, likes: true,
  gifts: true, referrals: true, subscriptionExpiry: true,
});

export function serializePushPreferences(row) {
  const defaults = defaultPushPreferences();
  if (!row) return defaults;
  return Object.fromEntries(PUSH_CATEGORIES.map((key) => [key, row[key] !== false]));
}

let webPushPromise = null;
async function defaultSender(config) {
  if (!webPushPromise) webPushPromise = import('web-push').then((m) => m.default || m);
  const webPush = await webPushPromise;
  webPush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  return (subscription, payload) => webPush.sendNotification(subscription, payload, {
    TTL: 24 * 60 * 60, urgency: 'normal',
  });
}

// Send one push to every subscribed device of a user, honouring the
// per-category preference. Returns a plain result (never throws):
// { sent, skipped: 'not-configured'|'category-off'|'no-subscriptions'|null }.
// Dead endpoints (404/410 from the push service) are deleted.
export async function sendPushToUser(db, {
  userId, category, title, body, url = '/notifications.html', data = {},
}, { config, sender } = {}) {
  if (!isPushConfigured(config)) return { sent: 0, skipped: 'not-configured' };
  if (!PUSH_CATEGORIES.includes(category)) return { sent: 0, skipped: 'unknown-category' };
  try {
    const preference = db.pushPreference
      ? await db.pushPreference.findUnique({ where: { userId } }) : null;
    if (preference && preference[category] === false) {
      return { sent: 0, skipped: 'category-off' };
    }
    const subscriptions = await db.pushSubscription.findMany({ where: { userId } });
    if (!subscriptions.length) return { sent: 0, skipped: 'no-subscriptions' };
    const send = sender || await defaultSender(config);
    const payload = JSON.stringify({ title, body, url, category, data });
    let sent = 0;
    await Promise.all(subscriptions.map(async (sub) => {
      try {
        await send(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          payload,
        );
        sent += 1;
      } catch (error) {
        if ([404, 410].includes(error?.statusCode) && db.pushSubscription.deleteMany) {
          await db.pushSubscription.deleteMany({ where: { endpoint: sub.endpoint } })
            .catch(() => {});
        }
      }
    }));
    return { sent, skipped: null };
  } catch {
    return { sent: 0, skipped: 'send-failed' };
  }
}

// Fire-and-forget push for an already-created in-app notification.
// Call AFTER the transaction that created it has committed. Push
// failure never fails the originating request.
export function pushForNotification(db, notification, { config, sender } = {}) {
  const category = pushCategoryForType(notification?.type);
  if (!category || !notification?.userId) return Promise.resolve({ sent: 0, skipped: 'no-category' });
  const url = notification.data?.url
    || (category === 'messages' && notification.data?.conversationId
      ? `/messages.html?chat=${encodeURIComponent(notification.data.conversationId)}`
      : category === 'matches' ? '/matches.html'
        : category === 'likes' ? '/likes.html'
          : category === 'gifts' ? '/christmas.html'
            : category === 'referrals' ? '/referrals.html'
              : category === 'subscriptionExpiry' ? '/membership.html'
                : '/notifications.html');
  return sendPushToUser(db, {
    userId: notification.userId, category,
    title: notification.title, body: notification.body, url,
    data: { notificationId: notification.id, type: notification.type },
  }, { config, sender }).catch(() => ({ sent: 0, skipped: 'send-failed' }));
}

// Create an in-app notification and push it. For use outside a
// transaction (match/message/like/expiry hooks).
export async function notifyUser(db, { userId, type, title, body, data }, options = {}) {
  const notification = await db.notification.create({
    data: { userId, type, title, body, data: data || undefined },
  });
  const push = await pushForNotification(db, notification, options);
  return { notification, push };
}

// Subscription-expiry reminders: notify members whose premium ends
// within `withinDays`, at most once per expiry date (dedupe on the
// notification data). Run hourly from app.js; safe to run repeatedly
// and safe when push is unconfigured (in-app notification still lands).
export async function sendSubscriptionExpiryReminders(db, {
  now = new Date(), withinDays = 3, config, sender,
} = {}) {
  const until = new Date(now.getTime() + withinDays * 24 * 60 * 60 * 1000);
  const expiring = await db.user.findMany({
    where: { status: 'ACTIVE', premiumUntil: { gt: now, lte: until } },
    select: { id: true, premiumUntil: true },
    take: 500,
  });
  let notified = 0;
  for (const user of expiring) {
    const expiryKey = new Date(user.premiumUntil).toISOString();
    const existing = await db.notification.findFirst({
      where: { userId: user.id, type: 'subscription_expiry' },
      orderBy: { createdAt: 'desc' },
    });
    if (existing?.data?.premiumUntil === expiryKey) continue;
    await notifyUser(db, {
      userId: user.id,
      type: 'subscription_expiry',
      title: 'Premium expiring soon',
      body: `Your KindMeet Premium ends on ${expiryKey.slice(0, 10)}. Renew to keep Premium features.`,
      data: { premiumUntil: expiryKey, url: '/membership.html' },
    }, { config, sender });
    notified += 1;
  }
  return { checked: expiring.length, notified };
}
