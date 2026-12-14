# Deployment

## Frontend

The frontend defaults to local-only Preview mode. It is appropriate for product walkthroughs, not for handling real user accounts, messages, uploads, identity documents, or payments. The Preview banner discloses that sample profiles and actions are simulated. Payment interactions never collect card data or send a charge.

Push the repository to `main`. The included GitHub Actions workflow uploads the repository root as a Pages artifact. In repository settings, select **GitHub Actions** under Pages. The published project URL will be `https://isaacnyongesa459-jpg.github.io/kindmeet/` unless GitHub assigns a different owner or repository path.

To connect the frontend to the real backend, set `previewMode: false` and configure the public Render API URL in `assets/js/config.js`. This enables real account flows; do not switch to live mode until staging tests, policies, security review, and provider readiness are complete. The API URL is public. Backend secrets are not.

## Backend on Render

Create a Render Web Service with `backend` as the root directory. Use `npm install` as the build command and `npm start` as the start command. Use `npx prisma migrate deploy` as the pre-deploy command. Attach a managed PostgreSQL database and set `DATABASE_URL` to the private connection string.

Required runtime values are documented in `backend/.env.example`:

- `DATABASE_URL`
- `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` — distinct random values of at least 32 characters
- `FRONTEND_ORIGIN` — the origin only, for example `https://isaacnyongesa459-jpg.github.io`
- Provider values only when their corresponding feature is being enabled

The initial migration is checked in at `backend/prisma/migrations/20261214011500_initial/migration.sql`. Run migrations against staging first, then production, and verify a backup/restore path before enabling public registration.

## Security and provider gates

Do not add provider secret keys to frontend files. Live payment activation must be based on signed, idempotently processed webhooks and server-side transaction verification. KYC documents must remain provider-hosted or private server storage. Email/phone verification, object storage, media moderation, payment, KYC, notification, call, and admin credentials are required for a production launch. They are not part of local Preview mode.
