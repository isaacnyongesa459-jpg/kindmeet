# KindMeet

KindMeet is a deployment-first international dating platform. This repository is being implemented in production stages; it must not be treated as launch-ready until external integrations, legal policies, security review, and staging acceptance tests are complete.

## Current implementation stage

KindMeet is an API-backed dating app foundation with a responsive, multi-page frontend and a PostgreSQL-backed Express service. The current implementation includes:

- PostgreSQL/Prisma schema and initial migration for users, profiles, preferences, photos, refresh sessions, swipes, matches, conversations, messages, blocks, and reports.
- Password hashing with bcrypt, short-lived access tokens, rotating refresh-token cookies, adult-age validation, role claims, and auth rate limiting.
- Persisted profile and preference retrieval/update, account deletion with refresh-session revocation, and server-side account-status checks.
- Server-side discovery with age/country filters, optional coordinate-based distance filtering, basic shared-interest/location ranking, pass/like/super-like persistence, mutual match creation, incoming likes, blocks, and reports.
- Authenticated Socket.IO handshakes, active-match conversation authorization, and REST-backed conversation history and message sending.
- A responsive GitHub Pages frontend with real registration/sign-in, profile editing, discovery actions, likes, matches, messages, settings, privacy controls, and a persisted light/dark theme. It contains no sample members or demo-login path and shows an explicit connection state until `apiBase` is configured.

This is not yet a complete production dating platform. Gender filtering, KYC, payment processing, media storage/moderation, email/SMS verification, push notifications, calls, admin workflows, privacy export/retention, and security/load acceptance are still required before launch.

## GitHub Pages

The workflow in `.github/workflows/deploy.yml` publishes the repository root on every push to `main`. In GitHub, open **Settings → Pages**, choose **GitHub Actions** as the source, and open the published URL. All pages use relative asset paths and work as static HTML on project URLs.

After the backend is deployed, set the public Render API URL in `assets/js/config.js`:

```js
window.KINDMEET_CONFIG = { apiBase: 'https://your-render-service.onrender.com' };
```

This value is public. Never put database, payment, KYC, storage, email, or JWT secrets in the frontend.

## Backend and Render

The backend is an Express + Prisma service under `backend/`. Copy `.env.example` into the Render environment rather than committing a local `.env` file. `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `FRONTEND_ORIGIN` are required by the running service.

### Local backend commands

```bash
cd backend
npm install
cp .env.example .env
# Replace example values with a real PostgreSQL URL and random secrets.
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Render should use `backend` as the root directory, `npm install` as the build command, `npx prisma migrate deploy` as a pre-deploy command, and `npm start` as the start command. A real PostgreSQL service is required; the application intentionally does not fall back to sample or in-memory data.

## Production blockers still required

Before calling KindMeet production-ready, configure and test: email and phone verification; private object storage and media scanning; provider-hosted KYC such as Sumsub; a merchant-eligible international payment provider with signed idempotent webhooks, refunds, and entitlement checks; transactional email/SMS/push; managed WebRTC calling; moderation queues and admin MFA/RBAC; data export/retention/deletion; bot/risk controls; observability; backups and restore drills; and country-by-country legal, payment, KYC, tax, and age-policy review. Age/country preferences are supported; distance applies only when trusted coordinates exist. Gender filtering and provider-backed features still require implementation and testing. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and [`docs/API.md`](docs/API.md).
