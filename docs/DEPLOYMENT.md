# Deployment

## Frontend

Push the repository to `main`. The included GitHub Actions workflow uploads the repository root as a Pages artifact. In repository settings, select **GitHub Actions** under Pages. The published project URL will be `https://isaacnyongesa459-jpg.github.io/kindmeet/` unless GitHub assigns a different owner or repository path.

## Backend later on Render

Create a Render Web Service using `backend` as the root directory. Use `npm install` as the build command and `npm start` as the start command. Add the variables in `backend/.env.example`, including a managed PostgreSQL `DATABASE_URL`, a long random `JWT_SECRET`, the GitHub Pages origin, and provider webhook secrets. Run `npx prisma migrate deploy` as a pre-deploy command after the first migration is created.

Do not add provider secret keys to frontend files. Payment activation must be based on signed, idempotently processed webhooks and server-side transaction verification. KYC documents must remain provider-hosted or private server storage.
