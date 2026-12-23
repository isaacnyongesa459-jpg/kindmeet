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
| `REFERRAL_REWARD_COINS` (default 50) | Referral reward size | 50 |
| `DEPOSIT_MIN_USD_CENTS` / `DEPOSIT_MAX_USD_CENTS` (defaults 100 / 50000) | Deposit amount limits | defaults |
| `TRANSFER_MIN_USD_CENTS` / `TRANSFER_MAX_USD_CENTS` (defaults 100 / 50000) | Per-transfer limits | defaults |
| `TRANSFER_DAILY_MAX_USD_CENTS` (default 100000) | Daily outgoing transfer cap (UTC) | default |
| `WITHDRAWAL_MIN_USD_CENTS` (default 500) | Minimum coin withdrawal ($5 = 250 coins) | default |
| `BUY_COINS_MIN_USD_CENTS` (default 50) | Minimum coin purchase ($0.50) | default |

`render.yaml` declares all of these (`sync: false`, except `PAYPAL_MODE` and
`REFERRAL_REWARD_COINS`); fill values in Render → Environment, never in git.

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

To make a user an admin, set their `User.role` to `ADMIN` in the database
(no API for this by design).

## Not yet production-ready

- **KYC and calls**: feature flags stay `false`; no endpoints.
- **Payouts**: withdrawal requests are recorded and held only, and USD
  wallet balance cannot be withdrawn at all. Before activating payouts:
  encrypt `WithdrawalRequest.details` at rest, add KYC, resolve the
  money-transmission licensing question above, and integrate a payout
  provider with its own idempotency/audit trail.
- **Photo moderation**: uploads are `PENDING`; an approval workflow is still
  needed before they appear in discovery (which only shows `APPROVED`).
- Email/SMS verification and push notifications are not implemented;
  in-app notifications are.
