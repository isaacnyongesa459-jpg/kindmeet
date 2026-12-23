import 'dotenv/config';
import { z } from 'zod';

// Optional integration vars: an empty string in Render/.env means "unset",
// so the feature stays disabled (503) instead of crashing startup.
const optionalString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  // Optional: defaults to the KindMeet GitHub Pages origin so a missing
  // value cannot crash production. Comma-separated list allowed.
  FRONTEND_ORIGIN: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().default('https://isaacnyongesa459-jpg.github.io'),
  ).refine(
    (value) => value.split(',').every((origin) => { try { new URL(origin.trim()); return true; } catch { return false; } }),
    { message: 'FRONTEND_ORIGIN must be a URL or comma-separated URLs' },
  ),
  COOKIE_DOMAIN: optionalString,
  // PayPal (optional; payments return 503 PAYMENTS_NOT_CONFIGURED until set).
  PAYPAL_CLIENT_ID: optionalString,
  PAYPAL_CLIENT_SECRET: optionalString,
  PAYPAL_MODE: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['sandbox', 'live']).default('sandbox'),
  ),
  PAYPAL_WEBHOOK_ID: optionalString,
  // Cloudinary photo uploads (optional; 503 PHOTOS_NOT_CONFIGURED until set).
  CLOUDINARY_CLOUD_NAME: optionalString,
  CLOUDINARY_API_KEY: optionalString,
  CLOUDINARY_API_SECRET: optionalString,
  REFERRAL_REWARD_COINS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(0).max(100000).default(50),
  ),
  // Unified USD wallet limits, integer cents (optional; defaults in
  // config/catalog.js DEFAULT_WALLET_LIMITS).
  DEPOSIT_MIN_USD_CENTS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(10_000_000).default(100),
  ),
  DEPOSIT_MAX_USD_CENTS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(10_000_000).default(50000),
  ),
  TRANSFER_MIN_USD_CENTS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(10_000_000).default(100),
  ),
  TRANSFER_MAX_USD_CENTS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(10_000_000).default(50000),
  ),
  TRANSFER_DAILY_MAX_USD_CENTS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(100_000_000).default(100000),
  ),
  WITHDRAWAL_MIN_USD_CENTS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(10_000_000).default(500),
  ),
  BUY_COINS_MIN_USD_CENTS: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().int().min(1).max(10_000_000).default(50),
  ),
});

const result = schema.safeParse({
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
  DATABASE_URL: process.env.DATABASE_URL,
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET,
  FRONTEND_ORIGIN: process.env.FRONTEND_ORIGIN,
  COOKIE_DOMAIN: process.env.COOKIE_DOMAIN,
  PAYPAL_CLIENT_ID: process.env.PAYPAL_CLIENT_ID,
  PAYPAL_CLIENT_SECRET: process.env.PAYPAL_CLIENT_SECRET,
  PAYPAL_MODE: process.env.PAYPAL_MODE,
  PAYPAL_WEBHOOK_ID: process.env.PAYPAL_WEBHOOK_ID,
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
  REFERRAL_REWARD_COINS: process.env.REFERRAL_REWARD_COINS,
  DEPOSIT_MIN_USD_CENTS: process.env.DEPOSIT_MIN_USD_CENTS,
  DEPOSIT_MAX_USD_CENTS: process.env.DEPOSIT_MAX_USD_CENTS,
  TRANSFER_MIN_USD_CENTS: process.env.TRANSFER_MIN_USD_CENTS,
  TRANSFER_MAX_USD_CENTS: process.env.TRANSFER_MAX_USD_CENTS,
  TRANSFER_DAILY_MAX_USD_CENTS: process.env.TRANSFER_DAILY_MAX_USD_CENTS,
  WITHDRAWAL_MIN_USD_CENTS: process.env.WITHDRAWAL_MIN_USD_CENTS,
  BUY_COINS_MIN_USD_CENTS: process.env.BUY_COINS_MIN_USD_CENTS,
});

if (!result.success) {
  const problems = [...new Set(result.error.issues.map((issue) => issue.path.join('.') || 'environment'))];
  console.error(
    [
      'KindMeet API cannot start: missing or invalid environment variables:',
      ...problems.map((name) => `  - ${name}`),
      'Set them in Render → kindmeet-api → Environment (see docs/DEPLOYMENT.md).',
      'DATABASE_URL comes from your Render PostgreSQL database; JWT secrets must each be at least 32 characters; FRONTEND_ORIGIN is optional (defaults to the GitHub Pages origin)',
    ].join('\n'),
  );
  process.exit(1);
}

// Cross-field checks the per-variable schema cannot express. Names only in
// the error, never values.
const crossProblems = [];
if (result.data.JWT_ACCESS_SECRET === result.data.JWT_REFRESH_SECRET) {
  crossProblems.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
}
if (result.data.NODE_ENV === 'production'
    && [result.data.JWT_ACCESS_SECRET, result.data.JWT_REFRESH_SECRET]
      .some((s) => /replace-with|change-me|example/i.test(s))) {
  crossProblems.push('JWT secrets must not be placeholder values in production');
}
if (result.data.DEPOSIT_MIN_USD_CENTS > result.data.DEPOSIT_MAX_USD_CENTS) {
  crossProblems.push('DEPOSIT_MIN_USD_CENTS must not exceed DEPOSIT_MAX_USD_CENTS');
}
if (result.data.TRANSFER_MIN_USD_CENTS > result.data.TRANSFER_MAX_USD_CENTS) {
  crossProblems.push('TRANSFER_MIN_USD_CENTS must not exceed TRANSFER_MAX_USD_CENTS');
}
if (result.data.TRANSFER_DAILY_MAX_USD_CENTS < result.data.TRANSFER_MIN_USD_CENTS) {
  crossProblems.push('TRANSFER_DAILY_MAX_USD_CENTS must be at least TRANSFER_MIN_USD_CENTS');
}
if (!/^postgres(ql)?:\/\//.test(result.data.DATABASE_URL)) {
  crossProblems.push('DATABASE_URL must be a postgresql:// URL');
}
// Origin shape problems only warn: a path-bearing or http origin simply
// never matches a browser Origin header, and crashing the API for it
// would be worse than the misconfiguration.
for (const origin of result.data.FRONTEND_ORIGIN.split(',').map((o) => o.trim())) {
  const url = new URL(origin);
  const isLocal = ['localhost', '127.0.0.1'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !isLocal) || url.pathname !== '/' || url.search || url.hash) {
    console.warn(`FRONTEND_ORIGIN entry is not a bare https origin and will not match browsers: ${url.origin}`);
  }
}
if (crossProblems.length) {
  console.error(['KindMeet API cannot start: invalid environment configuration:',
    ...crossProblems.map((m) => `  - ${m}`)].join('\n'));
  process.exit(1);
}

export const env = result.data;
