import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { Server } from 'socket.io';
import { env } from './config/env.js';
import { prisma, disconnectDatabase } from './config/db.js';
import { authRouter } from './routes/auth.js';
import { profileRouter } from './routes/profile.js';
import { discoveryRouter } from './routes/discovery.js';
import { messagesRouter } from './routes/messages.js';
import { walletRouter } from './routes/wallet.js';
import { paymentsRouter } from './routes/payments.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { referralsRouter } from './routes/referrals.js';
import { notificationsRouter } from './routes/notifications.js';
import { communityRouter } from './routes/community.js';
import { accountRouter } from './routes/account.js';
import { adminRouter } from './routes/admin.js';
import { christmasRouter } from './routes/christmas.js';
import { gameRouter } from './routes/game.js';
import { pushRouter } from './routes/push.js';
import { callsRouter } from './routes/calls.js';
import { verificationRouter } from './routes/verification.js';
import { translateRouter } from './routes/translate.js';
import {
  pushConfigFromEnv, isPushConfigured, sendSubscriptionExpiryReminders,
} from './services/push.js';
import { attachCallSignalling } from './services/calls.js';
import { attachChat } from './services/chat.js';
import { socialConfigFromEnv, publishDueScheduledPosts } from './services/social.js';
import { publicConfig, walletLimitsFromEnv } from './config/catalog.js';
import { paypalConfigFromEnv, isPayPalConfigured } from './services/paypal.js';
import { cloudinaryConfigFromEnv, isCloudinaryConfigured } from './services/cloudinary.js';
import { emailConfigFromEnv, isEmailConfigured } from './services/email.js';
import { getPremiumConfig } from './services/premium.js';
import { mpesaConfigFromEnv, isMpesaConfigured } from './services/mpesa.js';
import { pesapalConfigFromEnv, isPesapalConfigured } from './services/pesapal.js';
import { errorHandler, notFound } from './middleware/http.js';
import { authenticateAccessToken } from './middleware/auth.js';
import { touchLastActiveSoon } from './services/activity.js';

const app = express();
const server = createServer(app);
const allowedOrigins = env.FRONTEND_ORIGIN.split(',').map((origin) => origin.trim());

app.set('trust proxy', 1);
app.disable('x-powered-by');
// Correlate logs and client bug reports without exposing internals.
app.use((req, res, next) => {
  const incoming = req.get('x-request-id');
  const requestId = incoming && /^[A-Za-z0-9._-]{1,64}$/.test(incoming) ? incoming : randomUUID();
  req.requestId = requestId;
  res.set('X-Request-Id', requestId);
  next();
});
// Cheap response-time headers (morgan already logs :response-time):
// X-Response-Time for clients/support, Server-Timing for devtools.
app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  const writeHead = res.writeHead;
  res.writeHead = function writeHeadWithTiming(...args) {
    if (!res.headersSent) {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      res.setHeader('X-Response-Time', `${ms.toFixed(1)}ms`);
      res.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`);
    }
    return writeHead.apply(this, args);
  };
  next();
});
app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
// Photo uploads carry a base64 image; everything else stays at 1 MB.
const jsonSmall = express.json({ limit: '1mb' });
const jsonPhoto = express.json({ limit: '8mb' });
app.use((req, res, next) => (req.path === '/api/profile/photos' ? jsonPhoto(req, res, next) : jsonSmall(req, res, next)));
app.use(cookieParser());
// Path only (no query string): admin search terms and referral codes in
// URLs must not be written to logs.
morgan.token('path', (req) => req.path);
app.use(morgan(':method :path :status :response-time ms'));
const rateLimitHandler = (req, res) => res.status(429).json({ error: 'RATE_LIMITED' });
const limiter = (limit) => rateLimit({
  windowMs: 15 * 60 * 1000, limit, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: rateLimitHandler,
});
// Global API limit (health probes exempt), stricter for auth/messages/payments.
const isPayPalWebhook = (req) => req.path === '/payments/paypal/webhook'
  || req.originalUrl?.startsWith('/api/payments/paypal/webhook');
// Provider callbacks/IPN come from shared provider IPs; a 429 there
// drops money events. Authenticity is verified in the handlers
// (PayPal signature, Daraja callback+query match, PesaPal status).
const isProviderCallback = (req) => isPayPalWebhook(req)
  || req.path === '/payments/mpesa/callback'
  || req.path === '/payments/pesapal/ipn'
  || req.originalUrl?.startsWith('/api/payments/mpesa/callback')
  || req.originalUrl?.startsWith('/api/payments/pesapal/ipn');
app.use('/api', rateLimit({
  windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: rateLimitHandler,
  skip: (req) => req.path === '/health/live' || isProviderCallback(req),
}));
// Email-token endpoints get a much stricter per-IP bucket (the
// per-account cooldown/hourly cap lives in services/accountEmail.js).
app.use('/api/auth/forgot-password', limiter(5));
app.use('/api/auth/reset-password', limiter(10));
app.use('/api/auth/verify-email', limiter(10));
app.use('/api/discover/reports', limiter(20));
app.use('/api/discover/blocks', limiter(60));
app.use('/api/auth', limiter(30));
app.use('/api/messages', limiter(180));
// Translation proxies a third-party provider quota; keep it tight.
app.use('/api/translate', limiter(60));
// Webhook gets its own generous bucket: PayPal sends from shared IPs and
// a 429 there drops money events; signature verification still applies.
app.use('/api/payments/paypal/webhook', limiter(600));
app.use('/api/payments/mpesa/callback', limiter(600));
app.use('/api/payments/pesapal/ipn', limiter(600));
app.use('/api/payments', rateLimit({
  windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false,
  skip: (req) => ['/paypal/webhook', '/mpesa/callback', '/pesapal/ipn'].includes(req.path),
}));

// Liveness: process is up (no database dependency) — use for platform probes.
app.get('/api/health/live', (req, res) => res.json({ ok: true, service: 'kindmeet-api', status: 'live' }));

app.get('/api/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return res.json({ ok: true, service: 'kindmeet-api', database: 'connected' });
  } catch {
    return res.status(503).json({ ok: false, service: 'kindmeet-api', database: 'unavailable' });
  }
});

app.get('/api/config/public', async (req, res) => {
  const paypalConfig = paypalConfigFromEnv(env);
  // Admin-priced plans; catalogue defaults if the config row cannot be
  // read (purchases themselves still resolve prices server-side and
  // fail honestly if the database is down).
  const premiumConfig = await getPremiumConfig(prisma).catch(() => null);
  return res.json(publicConfig({
    paypalConfigured: isPayPalConfigured(paypalConfig),
    paypalClientId: paypalConfig.clientId,
    paypalMode: paypalConfig.mode,
    photosConfigured: isCloudinaryConfigured(cloudinaryConfigFromEnv(env)),
    emailConfigured: isEmailConfigured(emailConfigFromEnv(env)),
    walletLimits: walletLimitsFromEnv(env),
    ...(premiumConfig ? {
      plans: premiumConfig.plans,
      freeDailySwipeLimit: premiumConfig.freeDailySwipeLimit,
    } : {}),
    mpesaConfigured: isMpesaConfigured(mpesaConfigFromEnv(env)),
    pesapalConfigured: isPesapalConfigured(pesapalConfigFromEnv(env)),
    usdKesRateApprox: env.USD_KES_RATE,
    pushConfigured: isPushConfigured(pushConfigFromEnv(env)),
  }));
});
app.use('/api/auth', authRouter);
app.use('/api/profile', profileRouter);
app.use('/api/discover', discoveryRouter);
app.use('/api/messages', messagesRouter);
app.use('/api/wallet', walletRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/subscriptions', subscriptionsRouter);
app.use('/api/referrals', referralsRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/community', communityRouter);
app.use('/api/account', accountRouter);
// Admin login gets a stricter bucket than the general auth limiter.
app.use('/api/admin/login', limiter(10));
app.use('/api/admin', adminRouter);
app.use('/api/christmas', christmasRouter);
// Tap batches (up to 50 taps each) get their own generous bucket.
app.use('/api/game/tap', limiter(300));
app.use('/api/game', gameRouter);
app.use('/api/push', pushRouter);
app.use('/api/calls', callsRouter);
app.use('/api/verification', verificationRouter);
app.use('/api/translate', translateRouter);

const io = new Server(server, { cors: { origin: allowedOrigins, credentials: true } });
app.set('io', io);
io.use(async (socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('AUTH_REQUIRED'));
  try {
    const { auth, error } = await authenticateAccessToken(prisma, token);
    if (error) return next(new Error(error));
    socket.user = auth;
    return next();
  } catch { return next(new Error('INVALID_ACCESS_TOKEN')); }
});
io.on('connection', (socket) => {
  touchLastActiveSoon(prisma, socket.user.sub);
  // Personal room for call signalling (matched-only, verified per event).
  socket.join(`user:${socket.user.sub}`);
  attachCallSignalling(io, socket, prisma);
  // Presence registry + presence:update to matches, conversation:join
  // (membership-verified), typing:start/stop, disconnect last-seen.
  attachChat(io, socket, prisma);
});

app.use(notFound);
app.use(errorHandler);

// Hourly housekeeping: subscription-expiry reminders and due social
// posts. Both are honest no-ops when their env config is absent
// (push unconfigured still creates the in-app notification; social
// posts stay QUEUED). unref() so they never hold the process open.
const housekeeping = () => {
  sendSubscriptionExpiryReminders(prisma, { config: pushConfigFromEnv(env) })
    .catch(() => {});
  publishDueScheduledPosts(prisma, { config: socialConfigFromEnv(env) })
    .catch(() => {});
};
setInterval(housekeeping, 60 * 60 * 1000).unref();
setTimeout(housekeeping, 60 * 1000).unref();

const serverInstance = server.listen(env.PORT, '0.0.0.0', () => console.log(`KindMeet API listening on 0.0.0.0:${env.PORT}`));
async function shutdown(signal) { console.log(`${signal} received; shutting down`); serverInstance.close(async () => { await disconnectDatabase(); process.exit(0); }); }
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
