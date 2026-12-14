# KindMeet

KindMeet is an API-backed dating-platform prototype with a browser-based Preview for product testing. It is not launch-ready until integrations, legal policies, security review, and staging acceptance tests are complete.

## Current implementation

The backend under `backend/` provides a PostgreSQL/Prisma data model and API foundation for adult account registration, password-hashed authentication, rotating refresh sessions, profiles, preferences, discovery, likes, swipes, matches, blocks, reports, and messaging. It also uses authenticated Socket.IO rooms. See [`docs/API.md`](docs/API.md) for the implemented routes and their limits.

The static GitHub Pages frontend includes local Preview mode by default, plus a separate API-connected mode. Preview interactions are stored in the browser and use fictional sample profiles; they do not create backend accounts, transmit messages, upload media, or process payments. The payment screen is a checkout simulation: it has no card fields, does not call a gateway, and never charges money. The Preview banner discloses that the displayed people and actions are simulated. New profiles remain subject to the 18+ age requirement.

## Browser Preview

After the GitHub Pages site is published, open its sign-in page and enter any text in either field to access Preview. Preview login is local-only; the password is not stored or sent. Preview profiles and interactions are fictional and persist only in that browser's local storage. Clearing site data resets the Preview state. No external payment, messaging, verification, notification, or media service is contacted by Preview mode.

To switch the frontend to the real API, update `assets/js/config.js` and set `previewMode` to `false`, then configure the public API origin:

```js
window.KINDMEET_CONFIG = {
  previewMode: false,
  apiBase: 'https://your-render-service.onrender.com',
};
```

Changing this setting exposes the real account flows. The frontend must not contain database, payment, KYC, storage, email, or JWT secrets. Run a staging acceptance test before enabling public registration.

## GitHub Pages

The workflow in `.github/workflows/deploy.yml` publishes the repository root on every push to `main`. In GitHub, open **Settings → Pages**, choose **GitHub Actions** as the source, and open the published URL. All pages use relative asset paths and work as static HTML on project URLs.

## Backend and Render

Copy `backend/.env.example` into the Render environment rather than committing a local `.env` file. `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `FRONTEND_ORIGIN` are required by the running service.

For local backend development:

```bash
cd backend
npm install
cp .env.example .env
# Replace example values with a real PostgreSQL URL and random secrets.
npx prisma generate
npx prisma migrate deploy
npm run dev
```

Render should use `backend` as the root directory, `npm install` as the build command, `npx prisma migrate deploy` as a pre-deploy command, and `npm start` as the start command. A real PostgreSQL service is required; the backend does not fall back to sample or in-memory data.

## Production blockers

Before calling KindMeet production-ready, configure and test email/phone verification, private object storage and media scanning, provider-hosted KYC, eligible payment processing with signed idempotent webhooks/refunds/entitlements, transactional notifications, calls, moderation queues and admin MFA/RBAC, privacy export/retention/deletion, abuse controls, observability, backups/restore drills, load tests, and country-specific legal/payment/KYC/tax/age-policy review. Gender filtering also needs a supported profile attribute. Age/country preferences are implemented; distance is applied only when trusted coordinates exist. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), [`docs/API.md`](docs/API.md), and [`docs/PRODUCTION_AUDIT.md`](docs/PRODUCTION_AUDIT.md).
