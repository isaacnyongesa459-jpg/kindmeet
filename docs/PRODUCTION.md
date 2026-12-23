# KindMeet production — backend

Stage A backend (`backend/`, deployed on Render from `render.yaml`). The
frontend is a separate static site and is not covered here.

## What is implemented

- Auth (register/login/refresh/logout/me), profiles, discovery, matches,
  blocks, reports, conversations/messages (REST + Socket.IO).
- `GET /api/config/public` — `{ apiVersion, features, paypal, coinPackages, plans }`.
  Prices live only in `backend/src/config/catalog.js`; the client sends a
  `packageId`/`planId`, never an amount.
- Wallet: `GET /api/wallet`, `GET /api/wallet/transactions`.
- PayPal (official REST, Orders v2, no SDK): create order, capture, webhook,
  `GET /api/payments/history`. Sandbox by default (`PAYPAL_MODE=sandbox`),
  `live` for production.
- Subscriptions: `GET /api/subscriptions/me`, `POST /api/subscriptions/cancel`
  (premium runs until `premiumUntil`; cancelling only stops renewal).
- Referrals: `GET /api/referrals/me`; registration accepts an optional
  `referralCode` and credits the referrer `REFERRAL_REWARD_COINS` (default 50).
- Notifications: list, `POST /api/notifications/:id/read`, `.../read-all`.
- Photos: `POST /api/profile/photos` (`imageDataUrl` PNG/JPEG/WebP ≤ 5 MB, or
  an https `url`), uploaded to Cloudinary; new photos are
  `moderationStatus: PENDING`.
- `GET /api/discover/likes`, `POST /api/account/change-password`
  (revokes all refresh tokens), `DELETE /api/account` (soft delete).
- Withdrawals: `POST/GET /api/wallet/withdrawals` records a **PENDING**
  request and holds the coins. **Payouts are not activated** — no money is
  sent. An admin rejecting a request refunds the hold.
- Admin (`ADMIN` role, checked against the database): stats, users,
  user status, reports, wallet transactions, subscriptions, withdrawals,
  and `POST /api/admin/payments/:id/refund` (PayPal refund + local reversal).
- Rate limits: global `/api` 600/15 min, auth 30, messages 180, payments 120.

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
| `REFERRAL_REWARD_COINS` (default 50) | Referral reward size | 50 |

`render.yaml` declares all of these (`sync: false`, except `PAYPAL_MODE` and
`REFERRAL_REWARD_COINS`); fill values in Render → Environment, never in git.

## PayPal setup checklist

1. Create a PayPal app (sandbox first) and set `PAYPAL_CLIENT_ID` /
   `PAYPAL_CLIENT_SECRET` on Render.
2. Add a webhook pointing at `https://<api-host>/api/payments/paypal/webhook`
   subscribed to `PAYMENT.CAPTURE.COMPLETED`, `PAYMENT.CAPTURE.REFUNDED`,
   `PAYMENT.CAPTURE.REVERSED`; set its ID as `PAYPAL_WEBHOOK_ID`.
3. Test a full sandbox purchase (coins and premium), a duplicate capture,
   and an admin refund before switching `PAYPAL_MODE=live` with live keys.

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

To make a user an admin, set their `User.role` to `ADMIN` in the database
(no API for this by design).

## Not yet production-ready

- **KYC and calls**: feature flags stay `false`; no endpoints.
- **Payouts**: withdrawal requests are recorded and held only. Before
  activating payouts: encrypt `WithdrawalRequest.details` at rest, add KYC,
  and integrate a payout provider with its own idempotency/audit trail.
- **Photo moderation**: uploads are `PENDING`; an approval workflow is still
  needed before they appear in discovery (which only shows `APPROVED`).
- Email/SMS verification and push notifications are not implemented;
  in-app notifications are.
