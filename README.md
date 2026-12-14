# KindMeet

KindMeet is a static, frontend-only dating-app Preview. It runs in the browser and does not require or connect to a backend, database, or external account service.

## Open the Preview

Publish the repository with GitHub Pages, then open the site and choose **Sign in**. Sign-in accepts any input, including blank fields; no account lookup is performed. Account creation is equally permissive: every field is optional and there are no age, email-format, or consent checks. Credentials are ignored and never stored or transmitted.

Sample profiles and interactions—likes, matches, messages, preferences, profile edits, reports, blocks, community/event selections, and plan selection—are simulated locally and saved in this browser's local storage. The local session is restored after page refreshes and navigation in this browser; signing out ends the session. They do not contact real people or services. The persistent Preview notice explains this in the app. Premium checkout does not collect card details or charge money; verification does not check identity or award a badge.

Local state is specific to this browser. It is not synced between devices and may be removed using the in-app local account deletion control or by clearing this site's browser data. Do not enter sensitive information.

## Publish with GitHub Pages

The workflow in `.github/workflows/deploy.yml` publishes the repository root when changes are pushed to `main`. In GitHub, open **Settings → Pages**, select **GitHub Actions** as the source, and use the published URL. All app pages and assets are static files.

## Local checks

Run `node --test` to verify the network-free frontend, unrestricted local sign-in and registration (including blank fields), credential non-storage, and absence of payment inputs or gateway code.

## Scope

This repository contains the browser frontend only. There is no API server, database, authentication service, payment processor, identity verification, media upload, notification service, or real moderation workflow. All Preview interactions are local simulations. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and [`docs/PRODUCTION_AUDIT.md`](docs/PRODUCTION_AUDIT.md) for deployment and capability notes.
