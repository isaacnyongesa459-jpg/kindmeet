# KindMeet

KindMeet is a deployment-first international dating platform. The repository currently contains the Phase 1 GitHub Pages experience: responsive navigation, discovery cards, profile and messaging shells, safety/community pages, and an admin overview. Backend-dependent actions intentionally show setup states until the API is deployed.

## GitHub Pages

The workflow in `.github/workflows/deploy.yml` publishes the repository root on every push to `main`. In GitHub, open **Settings → Pages**, choose **GitHub Actions** as the source, and open the published URL. All pages use relative asset paths and work as static HTML on project URLs.

## Backend preparation

The `backend/` directory is a separate Express + Prisma scaffold. Copy `.env.example` to `.env` when configuring a development or Render environment. The frontend API base URL is designed to be supplied later through a public configuration value; no secrets belong in this repository.

### Local backend commands

```bash
cd backend
npm install
npx prisma generate
npm run dev
```

The current backend exposes health, configuration, auth, discovery and payment route placeholders. Payment and KYC activation must only happen after provider credentials, webhook signing and server-side verification are configured.
