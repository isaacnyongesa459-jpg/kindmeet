# Deployment

## GitHub Pages

KindMeet is a static frontend-only demo. The GitHub Actions workflow in `.github/workflows/deploy.yml` publishes the repository root to GitHub Pages when changes reach `main`.

In the repository's **Settings → Pages**, select **GitHub Actions** as the publishing source. After the workflow completes, open the URL shown in Pages. App links are relative so the site works at a GitHub project URL. CSS, JavaScript and fictional sample portraits are bundled in the repository; no remote font or media assets are required.

No API URL, server, database, environment secrets, payment provider, identity service or media service is required. The interface does not request geolocation or camera/microphone access. Do not add a backend, real payment, identity, or data-submission flow to this demo without separately redesigning and reviewing the product.

## Demo behavior

Sign-in and account creation accept any input, including blank fields, and make no account request. Sign-in text and passwords are ignored and never stored or transmitted. Optional onboarding can be skipped. The app supports local discovery filters, swipes, rewinds, sample matches, messages/reactions, stories, polls, events, profile edits, AI-style canned helpers, plan selection and admin controls using fictional data and simulated behavior only.

Feature state is stored in localStorage in the current browser under `kindmeet_preview_state_v1`; the theme is stored separately under `kindmeet_theme`. Signing out ends the local session but retains demo state. The in-app delete control clears the demo state without clearing the theme. Local data is not synced between devices and may be visible to anyone with access to the browser.

All portraits and profiles are fictional. Message, typing/read/presence, call, story, poll, event, notification, verification, moderation, revenue and plan indicators are simulations; no action contacts a service or person. Checkout has no payment fields and no payment is taken. The admin dashboard is a public synthetic Preview surface, not a protected staff console. Verification is informational and does not check identity or award a real badge. Reports are local and are not reviewed or transmitted.

The GitHub Actions workflow publishes from `main`; changes made on a pull-request branch will not update the published Pages site until the PR is merged and the main-branch deployment runs.
