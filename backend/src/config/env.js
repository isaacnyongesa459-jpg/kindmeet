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
  // Email (optional; forgot-password / verification return
  // 503 EMAIL_NOT_CONFIGURED until provider + key + EMAIL_FROM are set).
  EMAIL_PROVIDER: optionalString,
  RESEND_API_KEY: optionalString,
  SENDGRID_API_KEY: optionalString,
  EMAIL_FROM: optionalString,
  // Full frontend base URL for emailed links (may include a path);
  // defaults to the first FRONTEND_ORIGIN.
  FRONTEND_URL: optionalString,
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
  // M-Pesa Daraja (optional; deposit initiation returns
  // 503 MPESA_NOT_CONFIGURED until key/secret/shortcode/passkey/
  // callback URL are all set). MPESA_ENV is sandbox (default) or live.
  MPESA_CONSUMER_KEY: optionalString,
  MPESA_CONSUMER_SECRET: optionalString,
  MPESA_SHORTCODE: optionalString,
  MPESA_PASSKEY: optionalString,
  MPESA_CALLBACK_URL: optionalString,
  MPESA_ENV: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['sandbox', 'live']).default('sandbox'),
  ),
  // CustomerPayBillOnline (default) or CustomerBuyGoodsOnline (till).
  MPESA_TRANSACTION_TYPE: optionalString,
  // PesaPal (optional; 503 PESAPAL_NOT_CONFIGURED until key/secret/IPN
  // id are set). PESAPAL_ENV is sandbox (default) or live;
  // PESAPAL_CALLBACK_URL is the browser return URL (defaults to the
  // wallet page on FRONTEND_URL / first FRONTEND_ORIGIN).
  PESAPAL_CONSUMER_KEY: optionalString,
  PESAPAL_CONSUMER_SECRET: optionalString,
  PESAPAL_IPN_ID: optionalString,
  PESAPAL_ENV: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.enum(['sandbox', 'live']).default('sandbox'),
  ),
  PESAPAL_CALLBACK_URL: optionalString,
  // Approximate USD->KES rate used to price an M-Pesa (KES) deposit for
  // a USD wallet credit and for labelled-approximate KES display.
  // Set it to a current rate before enabling M-Pesa; the exact KES
  // charged is stored on the payment record.
  // Web Push VAPID (optional; push returns 503 PUSH_NOT_CONFIGURED
  // until all three are set). Generate a pair once and keep the
  // private key server-side only. SUBJECT is a mailto: or https URL.
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString,
  // WebRTC TURN relay (optional; calls use public STUN until set).
  // TURN_URLS is comma-separated turn:/turns: URLs. Served only to
  // authenticated members, never in public config or frontend code.
  TURN_URLS: optionalString,
  TURN_USERNAME: optionalString,
  TURN_CREDENTIAL: optionalString,
  // Social scheduling publishing webhook (optional; scheduled posts
  // stay QUEUED/NOT_CONFIGURED until SOCIAL_WEBHOOK_URL is set).
  SOCIAL_WEBHOOK_URL: optionalString,
  SOCIAL_WEBHOOK_SECRET: optionalString,
  // Dynamic translation (optional). TRANSLATION_API_URL is a
  // LibreTranslate-compatible endpoint; when unset, translation
  // falls back to the free MyMemory API, and any provider failure
  // returns the original text untranslated (never an error).
  TRANSLATION_API_URL: optionalString,
  TRANSLATION_API_KEY: optionalString,
  USD_KES_RATE: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().positive().max(100000).default(130),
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
  EMAIL_PROVIDER: process.env.EMAIL_PROVIDER,
  RESEND_API_KEY: process.env.RESEND_API_KEY,
  SENDGRID_API_KEY: process.env.SENDGRID_API_KEY,
  EMAIL_FROM: process.env.EMAIL_FROM,
  FRONTEND_URL: process.env.FRONTEND_URL,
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
  MPESA_CONSUMER_KEY: process.env.MPESA_CONSUMER_KEY,
  MPESA_CONSUMER_SECRET: process.env.MPESA_CONSUMER_SECRET,
  MPESA_SHORTCODE: process.env.MPESA_SHORTCODE,
  MPESA_PASSKEY: process.env.MPESA_PASSKEY,
  MPESA_CALLBACK_URL: process.env.MPESA_CALLBACK_URL,
  MPESA_ENV: process.env.MPESA_ENV,
  MPESA_TRANSACTION_TYPE: process.env.MPESA_TRANSACTION_TYPE,
  PESAPAL_CONSUMER_KEY: process.env.PESAPAL_CONSUMER_KEY,
  PESAPAL_CONSUMER_SECRET: process.env.PESAPAL_CONSUMER_SECRET,
  PESAPAL_IPN_ID: process.env.PESAPAL_IPN_ID,
  PESAPAL_ENV: process.env.PESAPAL_ENV,
  PESAPAL_CALLBACK_URL: process.env.PESAPAL_CALLBACK_URL,
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY,
  VAPID_SUBJECT: process.env.VAPID_SUBJECT,
  TURN_URLS: process.env.TURN_URLS,
  TURN_USERNAME: process.env.TURN_USERNAME,
  TURN_CREDENTIAL: process.env.TURN_CREDENTIAL,
  SOCIAL_WEBHOOK_URL: process.env.SOCIAL_WEBHOOK_URL,
  SOCIAL_WEBHOOK_SECRET: process.env.SOCIAL_WEBHOOK_SECRET,
  TRANSLATION_API_URL: process.env.TRANSLATION_API_URL,
  TRANSLATION_API_KEY: process.env.TRANSLATION_API_KEY,
  USD_KES_RATE: process.env.USD_KES_RATE,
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
if (result.data.FRONTEND_URL) {
  try {
    const url = new URL(result.data.FRONTEND_URL);
    if (!['https:', 'http:'].includes(url.protocol)) crossProblems.push('FRONTEND_URL must be an http(s) URL');
  } catch { crossProblems.push('FRONTEND_URL must be a valid URL'); }
}
if (result.data.EMAIL_PROVIDER && !['resend', 'sendgrid'].includes(result.data.EMAIL_PROVIDER.toLowerCase())) {
  crossProblems.push('EMAIL_PROVIDER must be resend or sendgrid');
}
// TRANSLATION_API_URL may be a self-hosted LibreTranslate on http,
// so only the URL shape is enforced, not https.
if (result.data.TRANSLATION_API_URL) {
  try {
    const url = new URL(result.data.TRANSLATION_API_URL);
    if (!['https:', 'http:'].includes(url.protocol)) crossProblems.push('TRANSLATION_API_URL must be an http(s) URL');
  } catch { crossProblems.push('TRANSLATION_API_URL must be a valid URL'); }
}
for (const name of ['MPESA_CALLBACK_URL', 'PESAPAL_CALLBACK_URL', 'SOCIAL_WEBHOOK_URL']) {
  if (result.data[name]) {
    try {
      const url = new URL(result.data[name]);
      if (url.protocol !== 'https:') crossProblems.push(`${name} must be an https URL`);
    } catch { crossProblems.push(`${name} must be a valid https URL`); }
  }
}
if (result.data.VAPID_SUBJECT
    && !/^(mailto:|https:\/\/)/.test(result.data.VAPID_SUBJECT)) {
  crossProblems.push('VAPID_SUBJECT must be a mailto: address or https URL');
}
if (result.data.MPESA_TRANSACTION_TYPE
    && !['CustomerPayBillOnline', 'CustomerBuyGoodsOnline'].includes(result.data.MPESA_TRANSACTION_TYPE)) {
  crossProblems.push('MPESA_TRANSACTION_TYPE must be CustomerPayBillOnline or CustomerBuyGoodsOnline');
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
