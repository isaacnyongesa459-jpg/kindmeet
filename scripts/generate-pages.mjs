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
  ['forgot-password.html', 'forgot', 'Forgot password', 'Reset your KindMeet password by email.'],
  ['reset-password.html', 'reset', 'Reset password', 'Choose a new KindMeet password.'],
  ['verify-email.html', 'verify', 'Verify email', 'Verify your KindMeet email address.'],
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
  ['games.html', 'games', 'Tap Game', 'KindMeet Tap Game — tap the gold coin, earn game coins, complete tasks and climb the leagues. Meet Kind. Love Kind. Earn Rewards.'],
  ['christmas.html', 'christmas', 'Christmas Love Festival', 'KindMeet Christmas Love Festival 2026 — send Christmas gifts, claim daily rewards and share wishes with real members.'],
];

/* Bump together with sw.js VERSION on every frontend release. Versioned
 * asset URLs guarantee a page never pairs fresh HTML with stale cached
 * JS/CSS (GitHub Pages serves max-age=600 and the old SW served JS
 * stale-while-revalidate — that mismatch left users on the loading
 * fallback after rapid deploys). */
export const ASSET_VERSION = '32';

/* Inline boot watchdog: runs even if every external script fails. After
 * 8s without a render it swaps the loading screen for a friendly error
 * with Retry (clears SW caches, then reloads) and Home. Allowed by CSP
 * via the sha256 hashes below — if you edit the script, recompute them. */
const BOOT_SCRIPT = (home) => `(function(){var HOME='__HOME__';function loading(){return document.querySelector('[data-km-loading]');}
function fail(){var el=loading();if(!el)return;el.innerHTML='<div class="km-boot-heart" aria-hidden="true">\\u2764</div><h1>We couldn\\u2019t load this page</h1><p>Something interrupted startup \\u2014 often an out-of-date cached copy after an update. Retry clears the app cache and reloads.</p><div class="km-boot-actions"><button type="button" id="km-boot-retry">Retry</button><a href="'+HOME+'">Go to Home</a></div>';
var b=document.getElementById('km-boot-retry');if(b)b.addEventListener('click',function(){b.disabled=true;b.textContent='Retrying\\u2026';var done=function(){location.reload();};try{var jobs=[];if('caches'in window)jobs.push(caches.keys().then(function(k){return Promise.all(k.map(function(x){return caches.delete(x);}));}));if('serviceWorker'in navigator)jobs.push(navigator.serviceWorker.getRegistrations().then(function(r){return Promise.all(r.map(function(x){return x.unregister();}));}));Promise.race([Promise.all(jobs),new Promise(function(r){setTimeout(r,2500);})]).then(done,done);}catch(e){done();}});}
window.__kmBootTimer=setTimeout(fail,8000);
window.addEventListener('kindmeet:rendered',function(){clearTimeout(window.__kmBootTimer);});
if('serviceWorker'in navigator){navigator.serviceWorker.addEventListener('controllerchange',function(){setTimeout(function(){if(loading()){try{if(sessionStorage.getItem('km-sw-reloaded'))return;sessionStorage.setItem('km-sw-reloaded','1');}catch(e){}location.reload();}},1500);});}})();`.replace('__HOME__', home);
const BOOT_CSP_HASHES = "'sha256-rMRISdNHBNNznEFGFMOFG8Z+YjtGSQD9ktBORmmfXME=' 'sha256-dkldVgwZvaCgGk185DeAXTQmkBmt/AhWegeVXKHkZAY='";

/* Loading screen styles are inline so the screen is styled before any
 * external CSS arrives. */
const BOOT_STYLE = `<style>
.km-boot{min-height:70vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;font:16px/1.6 system-ui,-apple-system,sans-serif;color:#2b1a2e;background:#faf6ef}
@media(prefers-color-scheme:dark){.km-boot{color:#f5ecec;background:#17101a}}
.km-boot-heart{font-size:54px;line-height:1;color:#b93d52;animation:km-boot-pulse 1.1s ease-in-out infinite}
@keyframes km-boot-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.18)}}
@media(prefers-reduced-motion:reduce){.km-boot-heart{animation:none}.km-boot-bar i{animation:none}}
.km-boot h1{font-size:1.45rem;margin:14px 0 6px}
.km-boot p{margin:0;opacity:.75;max-width:420px}
.km-boot-bar{width:180px;height:5px;border-radius:99px;background:rgba(185,61,82,.18);overflow:hidden;margin-top:20px}
.km-boot-bar i{display:block;height:100%;width:40%;border-radius:99px;background:#b93d52;animation:km-boot-slide 1.2s ease-in-out infinite}
@keyframes km-boot-slide{0%{transform:translateX(-110%)}100%{transform:translateX(280%)}}
.km-boot-actions{display:flex;gap:12px;margin-top:22px;flex-wrap:wrap;justify-content:center}
.km-boot-actions button,.km-boot-actions a{font:inherit;font-weight:600;padding:11px 22px;border-radius:99px;cursor:pointer;text-decoration:none}
.km-boot-actions button{border:0;background:#b93d52;color:#fff}
.km-boot-actions a{border:1.5px solid #b93d52;color:#b93d52}
</style>`;

function page([file, key, title, description], { prefix = '', admin = false } = {}) {
  const p = (path) => `${prefix}${path}`;
  const v = (path) => `${prefix}${path}?v=${ASSET_VERSION}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' ${BOOT_CSP_HASHES} https://cdn.socket.io https://www.paypal.com https://www.paypalobjects.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data: blob:; connect-src 'self' https://kindmeet-api-sg.onrender.com wss://kindmeet-api-sg.onrender.com https://www.paypal.com https://www.paypalobjects.com; frame-src https://www.paypal.com https://www.paypalobjects.com; media-src 'self' https: blob:; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'">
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
  <link rel="stylesheet" href="${v('assets/css/styles.css')}">
  <link rel="stylesheet" href="${v('assets/css/site.css')}">
  <link rel="stylesheet" href="${v('assets/css/upgrade.css')}">
  <link rel="stylesheet" href="${v('assets/css/redesign.css')}">
  <link rel="stylesheet" href="${v('assets/css/premium.css')}">
  <link rel="stylesheet" href="${v('assets/css/refined.css')}">
  <link rel="stylesheet" href="${v('assets/css/party.css')}">
  <link rel="stylesheet" href="${v('assets/css/aurora.css')}">
  <link rel="stylesheet" href="${v('assets/css/christmas.css')}">
  <link rel="stylesheet" href="${v('assets/css/admin-analytics.css')}">
  ${BOOT_STYLE}
</head>
<body data-page="${key}">
  <div id="app"><main class="km-boot" data-km-loading role="status" aria-label="Loading KindMeet"><div class="km-boot-heart" aria-hidden="true">❤</div><h1>KindMeet</h1><p>Loading KindMeet…</p><div class="km-boot-bar" aria-hidden="true"><i></i></div><noscript><p>JavaScript is disabled. Enable JavaScript in your browser to use KindMeet.</p></noscript></main></div>
  <script>${BOOT_SCRIPT(p('index.html'))}</script>
  <script src="${v('assets/js/i18n.js')}" defer></script>
  <script src="${v('assets/js/config.js')}" defer></script>
  <script src="${v('assets/js/data.js')}" defer></script>
  <script src="${v('assets/js/ui.js')}" defer></script>
  <script src="${v('assets/js/app.js')}" defer></script>
  <script src="${v('assets/js/upgrade.js')}" defer></script>
  <script src="${v('assets/js/redesign.js')}" defer></script>
  <script src="${v('assets/js/premium.js')}" defer></script>
  <script src="${v('assets/js/party.js')}" defer></script>
  <script src="${v('assets/js/christmas.js')}" defer></script>
  <script src="${v('assets/js/phase-c.js')}" defer></script>
  <script src="${v('assets/js/admin-analytics.js')}" defer></script>
</body>
</html>
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const entry of PAGES) writeFileSync(join(root, entry[0]), page(entry));
  const [adminFile, adminKey] = ['admin/index.html', 'admin'];
  mkdirSync(join(root, 'admin'), { recursive: true });
  writeFileSync(join(root, adminFile), page([adminFile, adminKey, 'Admin', 'KindMeet admin console for authorised staff.'], { prefix: '../', admin: true }));
  // Separate admin login route (/admin/login.html). Not linked from
  // any member page; noindex via the admin flag.
  writeFileSync(join(root, 'admin/login.html'), page(['admin/login.html', adminKey, 'Admin sign in', 'KindMeet admin sign in for authorised staff.'], { prefix: '../', admin: true }));
  console.log(`Generated ${PAGES.length + 2} pages.`);
}
