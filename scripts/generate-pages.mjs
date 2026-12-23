#!/usr/bin/env node
/*
 * Generates the static HTML entry files for every KindMeet page.
 * Each page is a real, linkable .html file (works on GitHub Pages with no server
 * rewrites); the shared head keeps PWA, SEO and social metadata consistent.
 *
 * Usage: node scripts/generate-pages.mjs
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const PAGES = [
  ['index.html', 'home', 'Home', 'KindMeet — Meet with intention. Discover real members, match and message.'],
  ['discover.html', 'discover', 'Discover', 'Discover real KindMeet members. Profiles are private and shown only to signed-in members.'],
  ['browse.html', 'browse', 'Browse Profiles', 'Search and filter KindMeet members by interest, location and age.'],
  ['profile.html', 'profile', 'Profile', 'View a KindMeet member profile.'],
  ['matches.html', 'matches', 'Matches', 'Your KindMeet matches and conversations.'],
  ['how-it-works.html', 'how', 'How It Works', 'How KindMeet works: profile, intentions, matching and meeting in real life.'],
  ['membership.html', 'membership', 'Membership Plans', 'Compare KindMeet plans and pay from your USD wallet balance or directly with PayPal.'],
  ['premium.html', 'premium', 'Premium Features', 'More likes, Super Likes, see who liked you and advanced filters.'],
  ['stores.html', 'stores', 'Local Stores', 'Partner venues with KindMeet member perks — coming soon.'],
  ['events.html', 'events', 'Events', 'KindMeet hosted events — coming soon.'],
  ['about.html', 'about', 'About Us', 'The story, mission and values behind KindMeet.'],
  ['contact.html', 'contact', 'Contact Us', 'Contact the KindMeet team — support, safety, partnerships and press.'],
  ['faq.html', 'faq', 'FAQ', 'Frequently asked questions about using KindMeet as a guest or member.'],
  ['privacy.html', 'privacy', 'Privacy Policy', 'How KindMeet collects, uses and protects your data.'],
  ['terms.html', 'terms', 'Terms and Conditions', 'The terms that apply when you use KindMeet.'],
  ['login.html', 'login', 'Log in', 'Log in to KindMeet.'],
  ['register.html', 'register', 'Sign up', 'Create a free KindMeet profile.'],
  ['dashboard.html', 'dashboard', 'Dashboard', 'Your KindMeet dashboard (members only).'],
  ['likes.html', 'likes', 'Likes', 'People who liked you on KindMeet (members only).'],
  ['messages.html', 'messages', 'Messages', 'Your KindMeet conversations (members only).'],
  ['settings.html', 'settings', 'Settings', 'Edit your KindMeet profile, privacy and account (members only).'],
  ['safety.html', 'safety', 'Safety Centre', 'KindMeet safety tools, tips and reporting.'],
  ['verification.html', 'verification', 'Verification', 'How KindMeet profile verification works.'],
  ['community.html', 'community', 'Communities', 'Interest-based communities on KindMeet.'],
  ['wallet.html', 'wallet', 'Wallet', 'Your KindMeet wallet: USD balance, PayPal deposits, sending money, coins, premium and history.'],
  ['earnings.html', 'earnings', 'Earnings', 'Your KindMeet USD and coin balances, referral earnings and coin withdrawal history.'],
  ['referrals.html', 'referrals', 'Referrals', 'Invite friends with your KindMeet referral link, track earnings and receive wallet money with your referral code.'],
  ['notifications.html', 'notifications', 'Notifications', 'Your KindMeet notifications: matches, likes, messages, system and safety updates.'],
  ['security.html', 'security', 'Security Centre', 'KindMeet account security: change your password, blocked members and account deletion.'],
  ['help.html', 'help', 'Help Centre', 'Searchable KindMeet help, safety guidance and contact options.'],
  ['games.html', 'games', 'Party & Games', 'KindMeet Party & Games — voice rooms and multiplayer games, coming soon.'],
  ['christmas.html', 'christmas', 'Christmas Love Festival', 'KindMeet Christmas Love Festival 2026 — send Christmas gifts, claim daily rewards and share wishes with real members.'],
];

function page([file, key, title, description], { prefix = '', admin = false } = {}) {
  const p = (path) => `${prefix}${path}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' https://cdn.socket.io https://www.paypal.com https://www.paypalobjects.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data: blob:; connect-src 'self' https://kindmeet-api-sg.onrender.com wss://kindmeet-api-sg.onrender.com https://www.paypal.com https://www.paypalobjects.com; frame-src https://www.paypal.com https://www.paypalobjects.com; media-src 'self' https: blob:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <title>${admin ? 'Admin — KindMeet' : `${title} — KindMeet`}</title>
  <meta name="description" content="${description}">
  <meta name="theme-color" content="#faf6ef">
  <meta name="color-scheme" content="light dark">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&amp;family=Playfair+Display:wght@600;700&amp;display=swap">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="KindMeet">
  <meta property="og:title" content="${title} — KindMeet">
  <meta property="og:description" content="${description}">
  <meta name="twitter:card" content="summary">
  ${admin ? '<meta name="robots" content="noindex">' : ''}
  <link rel="canonical" href="${p(file)}">
  <link rel="manifest" href="${p('manifest.webmanifest')}">
  <link rel="icon" type="image/png" sizes="64x64" href="${p('assets/icons/favicon-64.png')}">
  <link rel="apple-touch-icon" href="${p('assets/icons/apple-touch-icon.png')}">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="default">
  <meta name="apple-mobile-web-app-title" content="KindMeet">
  <link rel="stylesheet" href="${p('assets/css/styles.css')}">
  <link rel="stylesheet" href="${p('assets/css/site.css')}">
  <link rel="stylesheet" href="${p('assets/css/upgrade.css')}">
  <link rel="stylesheet" href="${p('assets/css/redesign.css')}">
  <link rel="stylesheet" href="${p('assets/css/premium.css')}">
  <link rel="stylesheet" href="${p('assets/css/refined.css')}">
  <link rel="stylesheet" href="${p('assets/css/party.css')}">
  <link rel="stylesheet" href="${p('assets/css/aurora.css')}">
  <link rel="stylesheet" href="${p('assets/css/christmas.css')}">
</head>
<body data-page="${key}">
  <div id="app"><main class="page" role="status" style="max-width:720px;margin:12vh auto;padding:24px;font:16px/1.6 system-ui,sans-serif;color:#18181b"><h1 style="font-size:1.5rem">Loading KindMeet…</h1><p>If this message stays on screen, the app scripts did not start. Try refreshing, or <a href="${p('index.html')}" style="color:#9f1239">open the home page</a>.</p><noscript><p>JavaScript is disabled. Enable JavaScript in your browser to use KindMeet.</p></noscript></main></div>
  <script src="${p('assets/js/i18n.js')}" defer></script>
  <script src="${p('assets/js/config.js')}" defer></script>
  <script src="${p('assets/js/data.js')}" defer></script>
  <script src="${p('assets/js/ui.js')}" defer></script>
  <script src="${p('assets/js/app.js')}" defer></script>
  <script src="${p('assets/js/upgrade.js')}" defer></script>
  <script src="${p('assets/js/redesign.js')}" defer></script>
  <script src="${p('assets/js/premium.js')}" defer></script>
  <script src="${p('assets/js/party.js')}" defer></script>
  <script src="${p('assets/js/christmas.js')}" defer></script>
</body>
</html>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const entry of PAGES) writeFileSync(join(root, entry[0]), page(entry));
  const [adminFile, adminKey] = ['admin/index.html', 'admin'];
  mkdirSync(join(root, 'admin'), { recursive: true });
  writeFileSync(join(root, adminFile), page([adminFile, adminKey, 'Admin', 'KindMeet admin console for authorised staff.'], { prefix: '../', admin: true }));
  console.log(`Generated ${PAGES.length + 1} pages.`);
}
