# KindMeet

KindMeet is a static, frontend-only dating-app Preview with fictional people and local interactions. It is also an installable Progressive Web App (PWA) on browsers that support installation.

## Open and sign in

Publish the repository with GitHub Pages, then open the HTTPS site. Sign-in and account creation accept any input, including blank or incorrect details. The app ignores sign-in text and passwords; it never stores or transmits them. Registration leads to an optional onboarding flow that can be skipped.

## What you can explore

- **Discover:** 32 fictional profiles, sample portraits and illustrated avatars, profile cards, likes and Super Likes, pass, rewind, favorites, recommendations and local discovery filters.
- **Likes, matches and messages:** seeded sample likes and notification examples, locally created mutual matches, scripted conversations, conversation starters, reactions, typing/read indicators, media placeholders and simulated call controls.
- **Profiles and settings:** local profile editing, profile prompts, sample bio suggestions, text-only introductions, discovery preferences, theme choices and account-data deletion.
- **Community and events:** fictional groups, text stories, polls, events, save and RSVP controls, and double-date preferences.
- **Video dating:** visual-only virtual-room and call-invitation previews. No camera, microphone or call service is accessed.
- **Plans and admin:** Free, Premium and VIP tier previews, a local review flow, fictional dashboard figures and reversible sample controls. No real purchase or administrative action occurs.
- **Notifications:** local sample and activity notices with read/unread state, preferences and clear-all controls. There are no push notifications or delivery service.
- **Help, safety, privacy and terms:** installation steps for Android, iOS and desktop browsers, local-data guidance and safety information.

## Install KindMeet

The manifest, local icons and service worker provide an installable app shell. Where supported, the browser's native installation prompt appears through the in-app install control. On iPhone or iPad, open KindMeet in Safari, tap **Share**, then **Add to Home Screen**. Desktop install options vary by browser. The Help Centre has device-specific instructions.

Installation requires a secure HTTPS origin, such as GitHub Pages, except for local development on `localhost`. After the first successful load, the service worker caches app pages, styles, scripts, bundled portraits and icons. Cached pages can open offline. A standalone offline page appears when a requested page is unavailable. Offline and online state uses the browser's connectivity hint, which may not reflect every network condition.

All local interactions remain local while offline and online. Messages, calls, likes, reports, RSVPs and notifications are not delivered to another person or service. The app does not request notification permission.

## Local data and privacy boundary

Profile and interaction state is stored in this browser's `kindmeet_preview_state_v1` localStorage entry. The theme is stored separately under `kindmeet_theme`. Signing out ends the local session but keeps Preview data. **Delete local Preview account** clears the main app state while leaving the theme choice in place. Anyone with access to this browser can inspect its localStorage, so do not enter sensitive details.

There is no backend, database, authentication provider, API, payment processor, identity service, media service or third-party runtime client. No payment fields are collected. No transaction, verification, moderation, safety or dating service action is performed. Do not use this Preview for real-world safety decisions.

## Publish with GitHub Pages

The GitHub Actions workflow in `.github/workflows/deploy.yml` publishes the repository root when changes reach `main`. In GitHub, open **Settings → Pages**, select **GitHub Actions** as the source, and use the HTTPS URL shown after deployment. Relative routes and a service-worker scope derived from the shared app script support GitHub Pages project URLs.

Changes pushed to a pull-request branch do not update the live Pages site until the PR is merged to `main` and the deployment workflow completes.

## Local checks

Run:

```sh
node --check assets/js/app.js
node --test
```

The tests cover backend-free operation, permissive sign-in, credential non-storage, simulated plans, local session restoration, app interactions, bundled assets, migration of older state, PWA manifest and icons, page metadata, and offline messaging disclosures.
