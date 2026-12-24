# KindMeet production — backend

Stage A backend (`backend/`, deployed on Render from `render.yaml`). The
frontend is a separate static site and is not covered here.

## What is implemented

- Auth (register/login/refresh/logout/me), profiles, discovery, matches,
  blocks, reports, conversations/messages (REST + Socket.IO).
- `GET /api/config/public` — `{ apiVersion, features, paypal, coinPackages, plans, wallet }`.
  Prices live only in `backend/src/config/catalog.js`; the client sends a
  `packageId`/`planId`, never an amount. `wallet` carries the USD limits
  below plus `currency: 'USD'`.
- Wallet: `GET /api/wallet` (`{ balanceCoins, balanceUsdCents,
  pendingUsdCents, transactions }`), `GET /api/wallet/transactions`.
- Unified USD wallet (integer cents): PayPal deposits
  (`POST /api/payments/paypal/orders` with `{ kind: 'deposit',
  amountUsdCents }`), `POST /api/wallet/buy-coins`
  (`{ packageId, idempotencyKey }`), `POST /api/wallet/buy-premium`
  (`{ planId, idempotencyKey }`), `GET /api/wallet/recipient?q=` (exact
  user id, referral code, or email; returns only `{ id, displayName,
  city }`, rate-limited 30/15 min), and `POST /api/wallet/transfers`
  (`{ recipientId, amountUsdCents, idempotencyKey, note? }`).
- PayPal (official REST, Orders v2, no SDK): create order, capture, webhook,
  `GET /api/payments/history`. Sandbox by default (`PAYPAL_MODE=sandbox`),
  `live` for production.
- Subscriptions: `GET /api/subscriptions/me`, `POST /api/subscriptions/cancel`
  (premium runs until `premiumUntil`; cancelling only stops renewal).
  The status response carries `isPremium`, `status`
  (`active|cancelled|expired|free`), the priced `plans`, and free-tier
  swipe usage. Expired premium is a free account everywhere.
- Premium plans (Phase B): 1 week $1.99, 1 month $4.99, 3 months
  $11.99, 6 months $19.99, 12 months $34.99 (catalogue defaults in
  `config/catalog.js`). An admin can reprice any plan (integer USD
  cents) and set the free daily swipe limit via
  `GET/PUT /api/admin/premium/config` (stored in the `PremiumConfig`
  singleton); `GET /api/config/public` serves the priced plans, and
  both PayPal premium orders and `POST /api/wallet/buy-premium`
  resolve the price server-side from that config. Retired plan ids
  (e.g. `premium-quarterly`) are not purchasable but still resolve
  their duration for fulfilment/refund of existing payments.
- Premium gating (server-enforced): `GET /api/discover/likes` is
  premium-only (`403 PREMIUM_REQUIRED` for free/expired accounts);
  free accounts get 30 new swipes per UTC day
  (`403 DAILY_SWIPE_LIMIT_REACHED`, re-swiping a seen profile does not
  count), premium is unlimited; Super Likes are premium-only
  (`403 PREMIUM_REQUIRED`). Public profile serializers expose
  `isPremium`/`premiumBadge` derived from `premiumUntil` (never the
  expiry date).
- M-Pesa Daraja + PesaPal wallet deposits (Phase B, env-gated):
  `POST /api/payments/mpesa/deposits` (`{ amountUsdCents, phoneNumber,
  idempotencyKey? }`, STK push), `POST /api/payments/mpesa/callback`
  (Daraja callback), `POST /api/payments/mpesa/deposits/:id/verify`;
  `POST /api/payments/pesapal/deposits` (`{ amountUsdCents,
  idempotencyKey? }`, hosted checkout redirect),
  `GET|POST /api/payments/pesapal/ipn`, `POST /api/payments/pesapal/verify`.
  Without credentials these return `503 MPESA_NOT_CONFIGURED` /
  `503 PESAPAL_NOT_CONFIGURED` and create nothing. Initiation creates a
  pending payment (`CREATED`, USD amount counted in `pendingUsdCents`,
  unique `providerReference`); the wallet is credited only after
  server-side verification — M-Pesa requires a success callback whose
  amount/receipt/checkout match the payment row **and** an STK query
  confirming `ResultCode 0`; PesaPal requires `GetTransactionStatus`
  Completed with matching amount/currency/merchant reference.
  Crediting uses the shared idempotent fulfilment keyed by the
  provider receipt/confirmation code. M-Pesa charges whole KES
  (rounded up) at `USD_KES_RATE` for the USD credit; the exact KES is
  stored in `chargedAmount`/`chargedCurrency`. PesaPal charges USD.
  KES figures in the UI are labelled approximate.
- Referrals: `GET /api/referrals/me` (code, link, invited count,
  wallet coins earned, game coins earned, both reward sizes);
  registration accepts an optional `referralCode` (the frontend
  captures `?ref=` on any landing page, persists it on the device and
  sends it at registration) and credits the referrer
  `REFERRAL_REWARD_COINS` wallet coins (default 50) plus the Tap Game
  referral bonus (`GameConfig.referralBonus`, default 100 game coins,
  unique ledger ref `referral-game:<referredUserId>`, same 10/day
  cap). Game coins stay separate from wallet coins and USD.
- Notifications: list, `POST /api/notifications/:id/read`, `.../read-all`.
- Photos: `POST /api/profile/photos` (`imageDataUrl` JPEG/PNG/WebP/GIF
  ≤ 5 MB with magic-byte check, or an https `url`), uploaded to
  Cloudinary; new photos are `moderationStatus: PENDING` until an admin
  approves them (`GET/PATCH /api/admin/photos`). Members manage up to
  10 photos: `GET /api/profile/photos`, `PATCH /api/profile/photos/:id`
  (primary/order), `PUT /api/profile/photos/order`,
  `DELETE /api/profile/photos/:id` (destroys the Cloudinary asset when
  configured; a failed destroy keeps the row and returns 502).
- Email: `POST /api/auth/forgot-password` (generic answer, no account
  enumeration), `POST /api/auth/reset-password`,
  `POST /api/auth/verify-email`, `POST /api/auth/verify-email/request`
  (signed-in resend). Tokens are SHA-256-hashed at rest, single-use,
  expiring (reset 1h, verification 24h), superseded on re-issue, and
  throttled per IP (5–10/15 min) and per account (60s cooldown,
  5/hour). Registration attempts a verification email and reports
  `emailVerification: sent|unavailable|failed` honestly. Reset revokes
  all sessions. Without email env vars these return
  `503 EMAIL_NOT_CONFIGURED` — never a fake "sent".
- Safety: `GET/POST /api/discover/blocks`,
  `DELETE /api/discover/blocks/:targetUserId`,
  `POST /api/discover/reports` (category
  `harassment|scam|fake|inappropriate|other`, optional details,
  conversation context and `alsoBlock`; same-category repeats within
  24h return the existing open report). Blocks are enforced in
  discovery, likes, matches, swipes (403) and message sending (403);
  conversations surface a `blocked` flag for the UI banner. Admins
  review via `GET /api/admin/reports` (status/category filters),
  `PATCH /api/admin/reports/:id`, and
  `POST /api/admin/reports/:id/review`
  (`under_review|resolve|dismiss|suspend|ban`; suspend/ban revokes the
  target's sessions and cannot target an admin or oneself).
- `GET /api/discover/likes`, `POST /api/account/change-password`
  (revokes all refresh tokens), `DELETE /api/account` (soft delete).
- Withdrawals: `POST/GET /api/wallet/withdrawals` records a **PENDING**
  request and holds the coins. **Payouts are not activated** — no money is
  sent. An admin rejecting a request refunds the hold.
- Admin (`ADMIN` role, checked against the database): stats, users,
  user status, reports, wallet transactions, subscriptions, withdrawals,
  and `POST /api/admin/payments/:id/refund` (PayPal refund + local reversal).
- Rate limits: global `/api` 600/15 min, auth 30, messages 180, payments 120,
  wallet recipient lookup 30, wallet money movement 60.

## Money-safety rules

- Capture is verified server-side: status, amount, currency and the
  `custom_id` (our payment id) must match the payment row before anything is
  credited.
- Fulfilment runs in one DB transaction. `WalletTransaction.idempotencyKey`
  is unique (`paypal:capture:<captureId>`, `paypal:refund:<refundId>`,
  `withdrawal-hold:<id>`, `referral:<userId>`), and `Subscription.paymentId`
  is unique — a retried capture, a duplicate webhook, or both racing cannot
  credit coins or extend premium twice.
- Webhooks are verified through PayPal's `verify-webhook-signature` API
  (requires `PAYPAL_WEBHOOK_ID`); unverified events are rejected.
- Secrets never leave the server. `/api/config/public` exposes only the
  PayPal client ID (public by design) and mode.

## Unified USD wallet rules

- Balances are integer cents (`Wallet.balanceUsdCents`,
  `Wallet.pendingUsdCents`). A deposit counts as pending from order
  creation until its capture completes (credited, pending released) or
  fails/is denied/voided (pending released, payment `FAILED`). A
  `PENDING` capture credits nothing; the completed webhook or a capture
  retry fulfils it idempotently.
- Deposit amounts are user-chosen but validated server-side against
  `DEPOSIT_MIN_USD_CENTS` / `DEPOSIT_MAX_USD_CENTS` (defaults 100 /
  50000). Coin/premium prices still come only from the catalogue; smallest coin
  package is 25 coins for $0.50 (`BUY_COINS_MIN_USD_CENTS`, default 50).
  Coin withdrawal requests below $5.00 are rejected
  (`WITHDRAWAL_MIN_USD_CENTS`, default 500; valued at 2 cents/coin =
  250 coins minimum).
- Buy-coins, buy-premium, and transfers each run in one DB transaction
  with a conditional debit (`WHERE balanceUsdCents >= amount`), so
  concurrent spends cannot overdraw or double-spend. Insufficient funds
  return `422 INSUFFICIENT_FUNDS`. Client idempotency keys are
  namespaced by user + operation; a retry returns the original result
  (`duplicate: true`), and key reuse with different terms is
  `409 IDEMPOTENCY_KEY_CONFLICT`.
- Transfers: self-transfer `422 SELF_TRANSFER`; per-transfer limits
  `TRANSFER_MIN_USD_CENTS` / `TRANSFER_MAX_USD_CENTS` (defaults 100 /
  50000, `422 TRANSFER_AMOUNT_OUT_OF_RANGE`); daily cap
  `TRANSFER_DAILY_MAX_USD_CENTS` (default 100000, UTC day,
  `422 DAILY_TRANSFER_LIMIT_EXCEEDED`). Both ledger entries share a base
  `reference` (`:out` / `:in` suffixes; buy-coins uses `:usd` / `:coin`)
  and both users are notified.
- Refunding a deposit debits the USD cents even if already spent or
  transferred: the balance may go negative (debt). While it cannot cover
  an amount, spending and transfers are blocked by the conditional
  debit; new deposits repay the debt first. The `REFUND` ledger entry is
  the audit trail. Coin/premium refund behaviour is unchanged.
- **Withdrawals/payouts of USD balance are not activated.** There is no
  endpoint that sends wallet USD out of KindMeet; the coin withdrawal
  request flow remains record-and-hold only.
- **Money-transmission licensing flag:** holding user USD balances and
  letting users transfer value to each other can be regulated money
  transmission / stored-value activity depending on jurisdiction (and
  PayPal's own acceptable-use terms). Get legal advice and any required
  licences/partner arrangements before enabling deposits and transfers
  for real money in production; keep `PAYPAL_MODE=sandbox` until then.

## Environment variables

Required (existing): `DATABASE_URL`, `JWT_ACCESS_SECRET`,
`JWT_REFRESH_SECRET`. Optional: `FRONTEND_ORIGIN`, `COOKIE_DOMAIN`.

Optional integrations — until set, the endpoints return a clear 503 and the
feature flag in `/api/config/public` is `false`:

| Variable | Enables | Unset behaviour |
| --- | --- | --- |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET` | PayPal orders/capture/refunds | `503 PAYMENTS_NOT_CONFIGURED` |
| `PAYPAL_MODE` (`sandbox`/`live`, default `sandbox`) | PayPal environment | sandbox |
| `PAYPAL_WEBHOOK_ID` | Webhook verification | webhook returns 503 |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Photo uploads | `503 PHOTOS_NOT_CONFIGURED` |
| `EMAIL_PROVIDER` (`resend`/`sendgrid`), `RESEND_API_KEY` or `SENDGRID_API_KEY`, `EMAIL_FROM` | Password reset + email verification | `503 EMAIL_NOT_CONFIGURED` |
| `FRONTEND_URL` | Base URL for emailed links (may include a path) | first `FRONTEND_ORIGIN` |
| `REFERRAL_REWARD_COINS` (default 50) | Referral reward size | 50 |
| `DEPOSIT_MIN_USD_CENTS` / `DEPOSIT_MAX_USD_CENTS` (defaults 100 / 50000) | Deposit amount limits | defaults |
| `TRANSFER_MIN_USD_CENTS` / `TRANSFER_MAX_USD_CENTS` (defaults 100 / 50000) | Per-transfer limits | defaults |
| `TRANSFER_DAILY_MAX_USD_CENTS` (default 100000) | Daily outgoing transfer cap (UTC) | default |
| `WITHDRAWAL_MIN_USD_CENTS` (default 500) | Minimum coin withdrawal ($5 = 250 coins) | default |
| `BUY_COINS_MIN_USD_CENTS` (default 50) | Minimum coin purchase ($0.50) | default |
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`, `MPESA_CALLBACK_URL` | M-Pesa Daraja STK deposits | `503 MPESA_NOT_CONFIGURED` |
| `MPESA_ENV` (`sandbox`/`live`, default `sandbox`), `MPESA_TRANSACTION_TYPE` | Daraja environment / PayBill vs till | sandbox / `CustomerPayBillOnline` |
| `PESAPAL_CONSUMER_KEY`, `PESAPAL_CONSUMER_SECRET`, `PESAPAL_IPN_ID` | PesaPal hosted-checkout deposits | `503 PESAPAL_NOT_CONFIGURED` |
| `PESAPAL_ENV` (`sandbox`/`live`, default `sandbox`), `PESAPAL_CALLBACK_URL` | PesaPal environment / browser return URL | sandbox / wallet page |
| `USD_KES_RATE` (default 130) | Approximate USD→KES rate for M-Pesa pricing + KES display | 130 — set a current rate before enabling M-Pesa |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:`/https) | Web Push notifications | `503 PUSH_NOT_CONFIGURED`; Settings shows push unavailable |
| `TURN_URLS` (comma-separated), `TURN_USERNAME`, `TURN_CREDENTIAL` | WebRTC TURN relay for calls | public STUN only (some networks will fail to connect) |
| `SOCIAL_WEBHOOK_URL`, `SOCIAL_WEBHOOK_SECRET` | Publishing scheduled social posts | posts stay `QUEUED`/`NOT_CONFIGURED`, never fake-published |

`render.yaml` declares all of these (`sync: false`, except `PAYPAL_MODE` and
`REFERRAL_REWARD_COINS`); fill values in Render → Environment, never in git.

## M-Pesa / PesaPal setup checklist

1. M-Pesa (Daraja): create an app (sandbox first), set the `MPESA_*`
   variables; `MPESA_CALLBACK_URL` must be the public https URL of
   `POST /api/payments/mpesa/callback` on this API. Set `USD_KES_RATE`
   to a current rate. Test a sandbox STK deposit end to end (prompt,
   callback, query verification, single credit, duplicate callback)
   before `MPESA_ENV=live`.
2. PesaPal: set `PESAPAL_CONSUMER_KEY`/`PESAPAL_CONSUMER_SECRET`,
   register an IPN URL pointing at `/api/payments/pesapal/ipn` on this
   API, and set its id as `PESAPAL_IPN_ID`. Test a sandbox deposit
   (redirect, IPN, `GetTransactionStatus` verification, single
   credit) before `PESAPAL_ENV=live`.
3. Known limitation: if Daraja accepts an STK push but the initiation
   response is lost (network failure), we have no `CheckoutRequestID`
   to reconcile automatically; the pending payment is failed and any
   money actually taken needs manual reconciliation/refund against
   the M-Pesa statement.

## PayPal setup checklist

1. Create a PayPal app (sandbox first) and set `PAYPAL_CLIENT_ID` /
   `PAYPAL_CLIENT_SECRET` on Render.
2. Add a webhook pointing at `https://<api-host>/api/payments/paypal/webhook`
   subscribed to `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.PENDING`,
   `PAYMENT.CAPTURE.DENIED`, `PAYMENT.CAPTURE.DECLINED`,
   `PAYMENT.CAPTURE.REFUNDED`, `PAYMENT.CAPTURE.REVERSED`,
   `CHECKOUT.ORDER.VOIDED`; set its ID as `PAYPAL_WEBHOOK_ID`.
3. Test a full sandbox purchase (coins, premium, and a wallet deposit),
   a duplicate capture, a transfer, and an admin refund (including a
   deposit refund after the money was spent) before switching
   `PAYPAL_MODE=live` with live keys.

## Database

Prisma + PostgreSQL. Stage A adds an **additive-only** migration
(`20261223170000_stage_a_wallet_payments`): new tables `Wallet`,
`WalletTransaction`, `Payment`, `Subscription`, `WithdrawalRequest`,
`Notification`, new enums, and nullable `User.referralCode` /
`User.referredById` / `User.premiumUntil`. Nothing is dropped. It applies
through the existing startup flow (`prisma migrate deploy` in
`backend/scripts/start.mjs`, before the server accepts requests). Existing
users get a wallet/referral code lazily on first use; new registrations get
both immediately.

The unified USD wallet adds migration
`20261223184500_unified_usd_wallet` (additive: `Wallet.balanceUsdCents` /
`pendingUsdCents`, USD ledger columns on `WalletTransaction` including a
unique `reference`, `DEPOSIT` payment kind, and the `DEPOSIT` /
`TRANSFER_IN` / `TRANSFER_OUT` / `COIN_PURCHASE` / `PREMIUM_PURCHASE`
ledger types). The only replaced object is the amount-nonzero CHECK,
widened to accept USD-only entries; no table, column, or data is dropped.

Phase B adds migration `20261224050000_phase_b_money_premium_referral`
(additive: `PremiumConfig` singleton table; nullable
`Payment.providerReference` (unique), `chargedAmount`,
`chargedCurrency`). Nothing is dropped.

Phase C adds migration
`20261224060000_phase_c_push_admin_calls_verification_social`
(additive: `AdminRole` enum + nullable `User.adminRole`/`User.verifiedAt`
with legacy `ADMIN`→`SUPER_ADMIN`, `MODERATOR`→`MODERATOR` backfill;
`PushSubscription`, `PushPreference`, `AdminAuditLog`,
`VerificationRequest`, `ScheduledPost` tables). Nothing is dropped.

## Phase C: push, private admin panel, calls, verification, social

- **Web Push**: `GET /api/push/config`, `POST /api/push/subscribe`,
  `POST /api/push/unsubscribe`, `GET/PUT /api/push/preferences`
  (categories: matches, messages, likes, gifts, referrals,
  subscription expiry). Match/message/like create in-app notifications
  and push; gift/referral push after their existing notifications
  commit; an hourly job sends subscription-expiry reminders (deduped
  per expiry date). Generate VAPID keys once
  (`npx web-push generate-vapid-keys`), set them on Render only.
- **Private admin panel**: `/admin/` + separate `/admin/login.html`
  (`POST /api/admin/login`, audited, generic 401 for non-admins). No
  admin links in member UI. RBAC `SUPER_ADMIN`/`FINANCE`/`MODERATOR`/
  `SUPPORT` enforced per endpoint from the database role; only
  `SUPER_ADMIN` creates admins/assigns roles
  (`GET/POST /api/admin/admins`, `PATCH /api/admin/admins/:id`) and
  reads `GET /api/admin/audit-log`. `GET /api/admin/analytics` returns
  only the sections the caller's role may see (users, reports,
  finance, game tasks, withdrawals, referrals, premium), computed
  from real records. Every mutating admin action and login is written
  to `AdminAuditLog`. To bootstrap the first Super Admin, set an
  existing account's `User.role` to `ADMIN` in the database once
  (maps to `SUPER_ADMIN`); afterwards use the panel.
- **Calls**: WebRTC voice/video between matched members only.
  Socket.IO `call:offer/answer/ice/end/reject` signalling verifies an
  active match (and no block) server-side on every event.
  `GET /api/calls/config` (authenticated) serves ICE servers: public
  STUN by default, TURN added when `TURN_*` is set. Without TURN,
  calls behind strict NATs may fail to connect — the UI says so.
- **Verified badge**: `POST /api/verification` (document URL + note),
  `GET /api/verification/me`; admins approve/reject in the panel
  (`/api/admin/verification-requests`). Documents are visible only to
  reviewing admins; public serializers expose only the badge boolean.
- **Social scheduling**: admin CRUD at `/api/admin/social-posts`
  (Super Admin/Support), `POST /api/admin/social-posts/:id/publish`.
  Publishing POSTs to `SOCIAL_WEBHOOK_URL` (Bearer
  `SOCIAL_WEBHOOK_SECRET` when set) and marks `PUBLISHED` only on a
  2xx response; an hourly job publishes due `QUEUED` posts. Without
  the webhook, posts stay queued with `NOT_CONFIGURED`.
- **Kiswahili**: `locales/sw.json` covers the main UI; English remains
  the default and fallback. Selector is in Settings.
- **Game subdomain**: see `docs/GAME_SUBDOMAIN.md`.


## Phase D: Super Admin analytics

Migration `20261224070000_phase_d_analytics_indexes` is additive
(indexes only). `User.lastActiveAt` (already present) is now refreshed
on authenticated HTTP and Socket.IO activity, throttled to one write
per 5 minutes per account in the update itself. No new environment
variables are required.

All endpoints are under the private admin API (separate admin login,
DB-checked role on every request) and accept `?from=YYYY-MM-DD&to=
YYYY-MM-DD` (inclusive) or `?days=N` date filters; invalid ranges
return `422 INVALID_DATE_RANGE`. Every number is computed from real
records at request time — there are no hardcoded/sample stats.

- `GET /api/admin/analytics/overview` — all admin roles, payload
  section-filtered: users (total/today/week/month, online = seen in
  last 15 minutes, verified, suspended/banned, premium/free),
  engagement (DAU/WAU/MAU by `lastActiveAt`, matches, messages,
  gifts), safety (reports/blocks), finance (earned revenue
  today/week/month/range/total from verified COINS+PREMIUM payments
  net of refunds; received including deposits; pending
  payments/withdrawals), referrals, game participants/rewards.
- `GET /api/admin/analytics/registrations` (Super/Moderator/Support)
  — search, country/status/verified/premium filters, daily series.
- `GET /api/admin/analytics/subscriptions` (Super/Finance) — status
  and plan mix, expiring in 7/30 days, premium share, recent list.
- `GET /api/admin/analytics/financial` (Super/Finance) — by provider
  and kind: received (verified, net) vs pending vs refunds/failed;
  liabilities (wallet USD/coins outstanding, pending withdrawals,
  game coins kept separate); daily received/earned series.
- `GET /api/admin/analytics/engagement` (Super/Moderator/Support) —
  DAU/WAU/MAU plus daily registration/message/match/swipe series.
  Past daily actives cannot be reconstructed from `lastActiveAt`
  alone, so the series shows real events and says so.
- `GET /api/admin/analytics/geography` (Super/Moderator/Support) —
  profile-country users/share/premium/new-in-range, Unknown counted.
- `GET /api/admin/analytics/activity` — role-filtered live feed
  (registrations, matches, messages without bodies, gifts, reports,
  payments, withdrawals without payout details, subscriptions, game
  tasks); the admin UI auto-refreshes it every 30 seconds.
- `GET /api/admin/analytics/export/:dataset` — CSV for
  `registrations|subscriptions|payments|withdrawals|geography`,
  same RBAC as viewing, formula-injection-safe, capped at 5,000 rows,
  audit-logged as `admin.analytics.export`. Payout details are never
  exported. The admin UI also offers Print / Save PDF (print
  stylesheet) for the dashboard.

RBAC: Super Admin sees everything; Finance sees financial,
subscriptions, referrals and finance activity; Moderator sees users,
safety, engagement, geography and game; Support sees limited
user/engagement/safety/geography views. The legacy
`GET /api/admin/analytics` summary remains for compatibility.

## Not yet production-ready

- **Identity KYC provider**: verification is manual admin review of a
  submitted document link; no automated KYC provider is integrated.
- **Payouts**: withdrawal requests are recorded and held only, and USD
  wallet balance cannot be withdrawn at all. Before activating payouts:
  encrypt `WithdrawalRequest.details` at rest, add KYC, resolve the
  money-transmission licensing question above, and integrate a payout
  provider with its own idempotency/audit trail.
- **Photo moderation**: uploads are `PENDING`; an approval workflow is still
  needed before they appear in discovery (which only shows `APPROVED`).
- SMS notifications are not implemented. Email and Web Push are
  env-gated as above; in-app notifications always work.
