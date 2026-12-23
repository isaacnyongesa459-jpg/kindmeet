# Deployment

## Frontend

Push the repository to `main`. The included GitHub Actions workflow uploads the repository root as a Pages artifact. In repository settings, select **GitHub Actions** under Pages. The published project URL will be `https://isaacnyongesa459-jpg.github.io/kindmeet/` unless GitHub assigns a different owner or repository path.

After the backend is live, set the public Render URL in `assets/js/config.js`. The value is safe to expose; backend secrets are not.

## Backend on Render

The repository root contains a `render.yaml` Blueprint for the `kindmeet-api-sg` web service (`rootDir: backend`, build `npm install && npx prisma generate`, start `npm start`, health check `/api/health/live`). The service will not boot — and every URL will time out — until the environment variables below are set, because the API validates them at startup and exits with a message naming the missing variables.

Exact steps:

1. In Render, create a **PostgreSQL** database (New → PostgreSQL), in the same region as the web service. Wait until it is available, then copy its **Internal Database URL**.
2. Create or open the **kindmeet-api-sg** web service (New → Blueprint → select this repository to use `render.yaml`, or open the existing service). Confirm: Root Directory `backend`, Build Command `npm install && npx prisma generate`, Start Command `npm start`, Health Check Path `/api/health/live`.
3. Open **kindmeet-api-sg → Environment** and set:
   - `DATABASE_URL` — the Internal Database URL from step 1
   - `JWT_ACCESS_SECRET` — a distinct random value of at least 32 characters
   - `JWT_REFRESH_SECRET` — a different random value of at least 32 characters
   - `FRONTEND_ORIGIN` — optional; defaults to `https://isaacnyongesa459-jpg.github.io` (comma-separated list allowed)
   - `NODE_ENV` — `production` (already set by the Blueprint)
   Never paste these values into GitHub, frontend files, or chat.
4. No Pre-Deploy Command is needed (unavailable on Render Free): `npm start` runs `backend/scripts/start.mjs`, which validates the environment, runs `prisma migrate deploy` (idempotent — applied migrations are skipped), and only then starts the server. If migrations fail it exits safely without accepting requests. Keep the existing **kindmeet-api-sg** service; do not delete or recreate it.
5. Press **Manual Deploy → Deploy latest commit** and watch the logs. A healthy boot logs `Database migrations are up to date.` then `KindMeet API listening on 0.0.0.0:<PORT>`. If it instead lists missing environment variable names, fix those names in step 3 and redeploy. Local development only: `SKIP_MIGRATIONS=1 npm start` skips migrations; never set it on Render.
6. Verify: `https://kindmeet-api-sg.onrender.com/api/health/live` returns `{"ok":true,...}` and `https://kindmeet-api-sg.onrender.com/api/health` returns `"database":"connected"`. Note the free tier sleeps, so the first request after idle can take ~30–60 seconds.

Required runtime values are also documented in `backend/.env.example`. Provider values are only needed when their corresponding feature is being enabled. Run migrations against staging first, then production, and verify a backup/restore path before enabling public registration.

## Security and provider gates

Do not add provider secret keys to frontend files. Payment activation must be based on signed, idempotently processed webhooks and server-side transaction verification. KYC documents must remain provider-hosted or private server storage. Email/phone verification, object storage, media moderation, payment, KYC, notification, call, and admin credentials are not optional for a production launch; they are deliberately not simulated by this repository.

The frontend (`assets/js/config.js`) points at `https://kindmeet-api-sg.onrender.com` (Singapore, same region as `kindmeet-db`). Before applying any Blueprint sync, check the preview carefully: it must not create a second database or delete the existing service/database.
