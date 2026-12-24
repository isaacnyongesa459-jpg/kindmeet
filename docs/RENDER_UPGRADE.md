# KindMeet on Render: free-tier limits and the upgrade path

Honest notes on running `kindmeet-api-sg` (Singapore) + the existing
Singapore PostgreSQL database on Render's free tier, what has been
optimised in code, and what to upgrade — in what order — as real
members arrive. Pricing and exact free-tier allowances change over
time, so this document deliberately avoids quoting figures: check
Render's current pricing page before deciding.

## Free-tier limits that actually bite

- **Web service sleeps when idle.** A free web service spins down
  after a period without traffic. The next request then pays a
  **cold start**: the process boots, connects to Postgres, and only
  then answers — the first visitor after a quiet spell waits
  noticeably (seconds, sometimes longer), and a request that arrives
  mid-boot can fail and need a retry. The frontend already retries
  login with a wake-up pattern; that hides some of it, not all.
- **Cold starts also hit real-time features.** Socket.IO presence,
  typing and call signalling only exist while the process is awake.
  A sleeping service means no live presence and delayed message
  delivery until someone makes an HTTP request that wakes it.
- **Free Postgres is small and temporary.** Free databases have
  tight storage/connection limits and a limited lifetime before
  they expire or must be upgraded — treat the free database as a
  trial, never as the long-term home of member accounts, wallets
  and payments. Losing it means losing real users and money records.
  Backups/point-in-time recovery are paid-tier features.
- **Shared, modest compute.** Free instances have limited CPU/RAM
  and no horizontal scaling, so bursts (a social post doing well, a
  game event) queue up behind one small process. In-process caches
  (community stats, presence registry) also assume a single
  instance; they stay correct-but-approximate if scaled out, which
  is when Redis (below) becomes worthwhile.
- **No artificial pinging.** We deliberately do **not** run a
  keep-alive pinger to defeat the sleep timer: it works against the
  free tier's intent, can be treated as abuse, and still doesn't fix
  database expiry or capacity. The honest fix for cold starts is a
  paid always-on instance.

## What was optimised in code (so paid capacity goes further)

- **Community stats** (`GET /api/community/stats`) are real counts,
  cached in-process for 60 seconds with single-flight (concurrent
  requests share one set of count queries), served with
  `Cache-Control: public, max-age=60` and a weak `ETag` so repeat
  views revalidate to a cheap `304`.
- **Member directory** (`GET /api/discover/members`) and
  **notifications** (`GET /api/notifications`) use cursor pagination
  (stable `createdAt`/`id` ordering, `limit + 1` lookahead instead
  of a `COUNT(*)`), trimmed `select`s (one approved primary photo,
  no birth dates/coordinates), and `Cache-Control: private, no-store`
  because they are personal data.
- **Indexes** added for the hot paths: user status/activity,
  verified members, discoverable-by-country, display-name search,
  match status/recency, notification inbox ordering, swipe/message
  sender history, and conversation membership by user
  (migration `20261224180000_community_discovery_notifications`,
  additive only).
- **Response-time visibility:** every response carries
  `X-Response-Time` and `Server-Timing: app;dur=…` headers, and
  morgan logs `:response-time` per request (path only, no query
  strings), so slow endpoints are visible in Render logs before
  members complain.
- Existing protections stay: rate limits per surface, provider
  webhook/IPN exemptions, additive Prisma migrations at startup
  (`prisma migrate deploy`), and secrets only in Render environment
  variables.

## Recommended upgrade order

1. **Paid PostgreSQL first.** This is the data-safety step: no
   expiry, more storage/connections, backups. Do this before
   inviting real members with real wallet balances. Keep the
   database in the same region as the web service (Singapore) —
   Render private networking does not cross regions.
2. **Paid always-on web service.** Removes sleep/cold starts, keeps
   Socket.IO presence and calls live, and gives predictable CPU/RAM.
   This is the single biggest perceived-speed upgrade.
3. **Object storage / CDN for media.** Photos already go through
   Cloudinary when configured; keep user media off the web service's
   disk and behind a CDN as uploads grow.
4. **Redis when scaling beyond one instance.** Needed for shared
   Socket.IO presence/rooms, rate limiting and caches across
   instances — not before. Until then the in-process registry and
   stats cache are correct for a single instance.
5. **Then capacity:** larger instance or multiple instances behind
   Render's load balancing, watching `X-Response-Time`/logs and
   database connection counts as the guide.

## Deployment checklist for this upgrade

- Deploy the backend commit to `kindmeet-api-sg` (Manual Deploy →
  Deploy latest commit if auto-deploy is off). Startup runs
  `prisma migrate deploy`, which applies the additive community
  migration; it must not create a second database or delete the old
  Oregon services.
- Verify after deploy: `GET /api/health`, `GET /api/community/stats`
  (counts + `ETag`, second call `304` with `If-None-Match`),
  `GET /api/discover/members` and `GET /api/notifications` with a
  labelled test account, and that presence hiding
  (`PUT /api/profile/preferences { "hideOnlineStatus": true }`)
  removes the member from `?online=1` results.
- No new environment variables are required for this upgrade.
