# KindMeet

KindMeet is a deployment-first international dating platform. This repository is being implemented in production stages; it must not be treated as launch-ready until external integrations, legal policies, security review, and staging acceptance tests are complete.

## Current implementation stage

The current commit replaces demo auth and demo profile data with a real API-backed foundation:

- PostgreSQL/Prisma schema and initial migration for users, profiles, preferences, photos, refresh sessions, swipes, matches, conversations, messages, blocks, and reports.
- Password hashing with bcrypt, short-lived access tokens, rotating refresh-token cookies, adult-age validation, role claims, and auth rate limiting.
- Persisted profile retrieval, update, and deletion endpoints.
- Server-side discovery eligibility, pass/like/super-like persistence, mutual match creation, conversation creation, blocks, and reports.
- Authenticated Socket.IO handshakes and authorized conversation rooms.
- A GitHub Pages frontend that works fully for guests. Public pages show clearly labelled demo content; member actions use the API when `apiBase` is configured and a member is signed in, otherwise they run locally in demo mode.

This is not yet a complete production dating platform. KYC, payment processing, media storage/moderation, email/SMS verification, push notifications, calls, admin workflows, privacy export/retention, and security/load acceptance are still required before launch.

## Public navigation and guest access

Visitors can explore the whole public site without an account. Nothing redirects a guest to the login page.

| Area | Pages |
| --- | --- |
| Main navigation | Home (`index.html`), Discover, Party & Games (demo, `games.html`), Browse Profiles, Matches (demo preview), Events |
| Mobile bottom navigation | Home, Discover, Games, Messages, Profile |
| "More" menu | How It Works, Membership Plans, Premium Features, Local Stores, About Us, Contact Us, FAQ, Privacy Policy, Terms and Conditions |
| Auth | Login, Sign Up |
| Members only (sign-in gate) | Dashboard, Likes, Messages, Settings, profile editing |

Every navigation item is a real `.html` page (static-host friendly on GitHub Pages), the current page is highlighted, a hamburger drawer lists every page on mobile, and browser back/forward works natively.

**Demo content** lives in `assets/js/data.js`: 9 fictional profiles with photos, bios, interests and locations, sample matches and conversations, 6 events, 8 partner stores, membership plans, premium features and FAQs. Every page that shows it carries a "Demo" banner. Photos are in `assets/images/`.

**Sign-in gate.** Account-specific actions call `requireAuth()` in `assets/js/app.js`. Guests see a modal — *"Create a free account or sign in to continue."* — with **Create free account**, **Sign in** (returning to the same page via `?next=`) and **Continue in demo mode**. Gated actions: liking, passing, Super Likes, messaging, saving favourites, matching, purchasing plans, claiming store perks, reserving event spots, editing the profile and opening personal dashboards.

**Demo mode** (`kindmeet_session` / `kindmeet_demo` in `localStorage`) simulates a signed-in member so the gate, dashboard, favourites, likes and plan selection can be tried end to end. Payments, messaging, reservations and the contact form are simulated; nothing is sent to a server.

## Language preferences and localization status

KindMeet defaults to English and stores an explicitly selected language in browser local storage. Settings includes a language selector even for visitors who are not signed in. The country suggestion uses a country-region hint from the device locale first, with a best-effort coarse IP-country lookup when that is unavailable; it never requests GPS permission, and a suggestion never changes the language without confirmation. Dismissed prompts are remembered per country, while a manually selected language takes precedence over country recommendations.

The locale catalog currently includes complete English fallback strings and a **limited Kiswahili preview** for the language UI/common labels. Most page content and workflows have not yet been translated; the preview is labeled accordingly and must not be presented as complete localization. `Intl.DateTimeFormat` and `Intl.NumberFormat` are available through the runtime for locale-aware formatting. Country metadata is an initial extensible dataset, not an exhaustive global language census.


## Expanded navigation and browser-local preferences

The slide-in navigation now groups existing routes into Main, Connect & Communicate, Explore, Premium, Marketplace, Safety, Account, Preferences and Support. It is a compact 360 px panel on desktop and a scrollable mobile drawer; items reuse existing page routes rather than adding duplicate screens. Feature-specific deep links show a preview notice for capabilities that are not connected. The menu does not display fabricated unread counters.

Country/region, currency preference, appearance, notification toggles and privacy toggles can be stored locally in demo mode. Currency selection does not convert prices (demo plan prices remain USD); notification toggles do not send push, email or SMS. Dark appearance is a local visual preference. Voice/video calling, AI matchmaking, stories/media, KYC and paid payment processing remain unavailable or preview-only; see the public API feature flags and `docs/PRODUCTION_AUDIT.md` before enabling them.

## Progressive Web App

- `manifest.webmanifest` — standalone display, theme colour, maskable icons, and app shortcuts to Browse, Discover, Events and Plans.
- `sw.js` — pre-caches the app shell and key pages, uses network-first for navigations (falling back to `offline.html`) and stale-while-revalidate for assets. All URLs are relative, so it works on GitHub Pages project paths.
- Icons in `assets/icons/` are generated by `python3 scripts/generate-icons.py`.
- An **Install app** button appears in the header and footer when the browser fires `beforeinstallprompt`; on iOS the app shows "Share → Add to Home Screen" guidance.

## Frontend files and scripts

```
assets/js/config.js   public API base URL
assets/js/data.js     demo content
assets/js/ui.js       navigation, drawer, footer, gate modal, toasts, skeletons, PWA install
assets/js/i18n.js     language persistence, country suggestion, locale formatting and English fallback
locales/*.json        English base strings and limited Kiswahili preview strings
assets/js/country-languages.json country ISO codes, flags, official and common languages
assets/js/app.js      page renderers, routing per page, gated actions
assets/css/styles.css base design tokens (pre-existing)
assets/css/site.css   new components (nav, drawer, gate, decks, cards, footer)
scripts/generate-pages.mjs  regenerates every HTML entry file with shared head/meta
scripts/generate-icons.py   regenerates PWA icons
tests/site.test.mjs   static checks (links, nav items, assets, PWA, gate and localization)
```

Commands:

```bash
python3 -m http.server 4173          # preview the static site at http://localhost:4173
node scripts/generate-pages.mjs      # after adding/renaming pages
python3 scripts/generate-icons.py    # after changing the logo
node --test tests/site.test.mjs      # run frontend checks (no dependencies needed)
```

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

Before calling KindMeet production-ready, configure and test: email and phone verification; private object storage and media scanning; provider-hosted KYC such as Sumsub; a merchant-eligible international payment provider with signed idempotent webhooks, refunds, and entitlement checks; transactional email/SMS/push; managed WebRTC calling; moderation queues and admin MFA/RBAC; data export/retention/deletion; bot/risk controls; observability; backups and restore drills; and country-by-country legal, payment, KYC, tax, and age-policy review. See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and [`docs/API.md`](docs/API.md).

## Advanced upgrade layer (2026)

`assets/css/upgrade.css` + `assets/js/upgrade.js` add a progressive-enhancement
layer on every page: Ctrl/Cmd+K command-palette search across pages, demo
profiles, events and stores; browse power tools (sort by verified/online/age,
verified-only and online-only toggles, persisted locally); a Discover progress
bar; profile sharing; reveal motion with reduced-motion support; and an
always-visible **Quick exit** safety button. The homepage gains Safety-first
and interest-entry sections. The API gains `X-Request-Id` correlation, a
database-independent `/api/health/live` liveness probe, and disables
`x-powered-by`. No new dependencies, and the upgrade layer makes no network
requests of its own.

## Premium redesign (2026)

`assets/css/redesign.css` + `assets/js/redesign.js` implement a complete
visual redesign with a fresh identity — **Iris & Rose on porcelain lavender**
(deep iris `#2a1b6b`, iris `#5a3df0`, rose `#d92b5c`, teal for trust cues) —
replacing the former cream/coral/plum palette across all 25 pages. It is a
design system layered last via `scripts/generate-pages.mjs`: floating glass
navigation, aurora-gradient hero with floating demo-labelled profile cards,
gradient buttons, premium profile/deck/dashboard/plan cards, restyled forms
with focus rings, validation states and password visibility toggles, glass
modals/toasts/command palette, skeleton shimmer, empty states, page
transitions, card tilt micro-interactions, dark-theme support, and
reduced-motion support. Manifest and meta theme colours match the new
identity, and the service worker cache is `kindmeet-v7`.

This is a visual/UX redesign only: all existing functionality, backend
integrations, authentication and application logic are preserved, demo
content remains clearly labelled (including a Demo badge on every profile
card), and payments/KYC/calls remain **not production-ready** as listed
above. No new dependencies or external fonts were added, and the redesign
layer makes no network requests of its own.

## Party Rooms & Multiplayer Games (demo)

`games.html` adds demo party rooms and playable games (Ludo, chess, trivia,
memory cards, word scramble, number challenge) integrated with the existing
demo wallet, profiles, matches and messaging. Rooms, voice controls,
participants, gifts and rewards are simulated in the browser
(`localStorage`); no audio is transmitted and no real money moves. See
[docs/PARTY_GAMES.md](docs/PARTY_GAMES.md) for the production architecture
(Supabase realtime, ZEGOCLOUD voice, Cloudinary media, server-side reward
verification) and the environment variables it requires.
