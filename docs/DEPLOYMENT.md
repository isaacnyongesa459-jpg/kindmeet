# Deployment

## GitHub Pages

KindMeet is a static, frontend-only Preview. The GitHub Actions workflow in `.github/workflows/deploy.yml` publishes the repository root to GitHub Pages when changes reach `main`.

In the repository's **Settings → Pages**, select **GitHub Actions** as the publishing source. After the workflow completes, open the HTTPS URL shown in Pages. Project-page routes, manifest links and the service-worker scope are relative to the deployed repository path.

The app needs a secure HTTPS origin for service workers and PWA installation. `localhost` is treated as secure for development. No server, API URL, database, environment secret, payment provider, identity service or media service is required.

## Install and offline behavior

The manifest uses standalone display mode and local 192-pixel, 512-pixel, maskable and Apple touch icons. Supported browsers may offer an in-app **Install app** prompt. Prompt availability depends on browser, platform and install state. On iPhone or iPad, open KindMeet in Safari, tap **Share**, then **Add to Home Screen**. Desktop install options depend on the browser. The Help Centre contains the steps.

The service worker caches local app pages and assets during installation. It serves cached pages and assets when available and uses `offline.html` for an unavailable navigation. The first visit must load successfully while online before offline use. LocalStorage remains local to the same browser and device. Browser connectivity indicators are approximate.

There are no push notifications. The notification centre is a local list of bundled sample items and browser-local activity. No permission prompt or notification server is used.

## Preview behavior and data

Sign-in and account creation accept any input, including blank fields. The app ignores sign-in text and passwords; they are never stored or sent. Local profile and interaction state uses `kindmeet_preview_state_v1`; the theme uses `kindmeet_theme`. Signing out leaves local Preview data in place. The delete control clears the main local state, and it does not clear the separate theme key.

All profiles are fictional. Likes, matches, conversations, call rooms, notifications, verification, moderation, events, reports, plans and admin data are local simulations. Messages, reports, RSVPs and calls are not delivered. Plans have no payment fields and take no money. The app does not request geolocation, camera, microphone or push permissions. LocalStorage is visible to anyone with access to the browser, so do not enter sensitive personal, financial, credential or precise location details.

## Publish branch

GitHub Pages publishes from `main`. Changes on a pull-request branch do not appear on the live site until the PR is merged and the main-branch deployment completes.

## Verification

Run `node --check assets/js/app.js` and `node --test`. Confirm that the published manifest, icon files and service worker return successfully over HTTPS. Test installation through the browser's own install flow. For offline checks, first load the site online, then disconnect and open a cached page; request an unavailable route to view the offline fallback. Check mobile and desktop widths.
