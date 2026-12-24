/*
 * Static site checks for the KindMeet frontend.
 * Run: node --test tests/site.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { PAGES } from '../scripts/generate-pages.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');

const uiCode = `${read('assets/js/ui.js')}\n;({ NAV_PRIMARY, NAV_MORE, NAV_FOOTER_GROUPS, PAGE_TITLES, NAV_SECTIONS, ICON_PATHS, NAV_BOTTOM })`;
const NAV = vm.runInNewContext(uiCode, { document: {}, window: {} });

const REQUIRED_NAV = [
  'Home', 'Discover', 'Browse Profiles', 'Matches', 'How It Works', 'Membership Plans',
  'Premium Features', 'Local Stores', 'Events', 'About Us', 'Contact Us', 'FAQ',
  'Privacy Policy', 'Terms and Conditions', 'Login', 'Sign Up',
];

test('every HTML page exists with correct metadata', () => {
  for (const [file, key] of PAGES) {
    const html = read(file);
    assert.match(html, new RegExp(`<body data-page="${key}"`), `${file} data-page`);
    assert.match(html, /rel="manifest" href="manifest\.webmanifest"/, `${file} manifest link`);
    assert.match(html, /assets\/css\/site\.css/, `${file} site.css`);
    assert.match(html, /assets\/js\/ui\.js/, `${file} ui.js`);
    assert.match(html, /assets\/js\/app\.js/, `${file} app.js`);
  }
});

test('pages show a branded loading screen with an inline boot watchdog', () => {
  for (const [file] of PAGES) {
    const html = read(file);
    assert.match(html, /data-km-loading/, `${file} loading screen`);
    assert.match(html, /km-boot-heart/, `${file} heart pulse`);
    assert.match(html, /__kmBootTimer=setTimeout\(fail,8000\)/, `${file} 8s watchdog`);
    assert.match(html, /km-boot-retry/, `${file} retry recovery`);
    assert.match(html, /sha256-rMRISdNHBNNznEFGFMOFG8Z\+YjtGSQD9ktBORmmfXME=/, `${file} CSP allows watchdog`);
    // Versioned assets: fresh HTML can never pair with stale cached JS/CSS.
    assert.match(html, /assets\/js\/app\.js\?v=35/, `${file} versioned app.js`);
    assert.match(html, /assets\/css\/aurora\.css\?v=35/, `${file} versioned aurora.css`);
  }
  const admin = read('admin/index.html');
  assert.match(admin, /\.\.\/assets\/js\/app\.js\?v=35/, 'admin versioned app.js');
  assert.match(admin, /sha256-dkldVgwZvaCgGk185DeAXTQmkBmt\/AhWegeVXKHkZAY=/, 'admin CSP allows watchdog');
  assert.doesNotMatch(read('assets/css/site.css'), /body:not\(\.page-ready\)\s+#app\s*\{[^}]*opacity:\s*0/s);
  assert.match(read('assets/js/app.js'), /KindMeet failed to initialize:/, 'boot failures are caught and reported');
  assert.doesNotMatch(read('assets/js/app.js'), /await Promise\.race\(\[restorePromise/, 'render never waits on session restore/API');
  const sw = read('sw.js');
  assert.match(sw, /networkFirstAsset/, 'JS/CSS network-first in SW');
  assert.match(sw, /cache: 'reload'/, 'precache bypasses HTTP cache');
  assert.match(sw, /assets\/js\/app\.js\?v=35/, 'versioned app.js precached');
});

test('navigation contains all 16 required public pages with real files', () => {
  const links = [...NAV.NAV_PRIMARY, ...NAV.NAV_MORE];
  const labels = links.map((l) => l.label);
  const auth = ['Log in', 'Sign up'];
  const covered = new Set([...labels, ...auth]);
  for (const label of REQUIRED_NAV) {
    if (label === 'Login') assert.ok(covered.has('Log in'), 'Login');
    else if (label === 'Sign Up') assert.ok(covered.has('Sign up'), 'Sign Up');
    else assert.ok(covered.has(label), `missing nav item ${label}`);
  }
  for (const l of links) assert.ok(existsSync(join(root, l.href)), `${l.label} -> ${l.href}`);
});

test('every internal .html link in ui.js and app.js resolves to a file', () => {
  const html = read('assets/js/ui.js') + read('assets/js/app.js') + read('assets/js/data.js');
  const hrefs = new Set([...html.matchAll(/href=\\?"([a-z0-9-]+\.html)/g)].map((m) => m[1]));
  for (const href of hrefs) assert.ok(existsSync(join(root, href)), `broken link ${href}`);
});

test('footer links on every page are real', () => {
  for (const group of NAV.NAV_FOOTER_GROUPS) for (const l of group.links) assert.ok(existsSync(join(root, l.href)), l.href);
});

test('render map covers every generated page key', () => {
  const app = read('assets/js/app.js');
  const block = app.slice(app.indexOf('const render = {'), app.indexOf('(async () => {'));
  for (const [, key] of PAGES) assert.ok(new RegExp(`\\b${key}\\b`).test(block), `render missing ${key}`);
});

test('no invented people, matches, conversations or local account data remain', () => {
  const frontend = ['assets/js/data.js', 'assets/js/app.js', 'assets/js/ui.js', 'assets/js/premium.js',
    'assets/js/party.js', 'assets/js/upgrade.js', 'assets/js/redesign.js', 'scripts/generate-pages.mjs',
    'sw.js', 'manifest.webmanifest'].map(read).join('\n');
  // Legacy local-storage keys may only appear in the cleanup list that deletes them.
  const withoutLegacyCleanup = frontend.replace(/const LEGACY_LOCAL_KEYS = \[[\s\S]*?\];/, '');
  assert.ok(!/demoProfiles|demoMatches|demoLikesYou|demoEvents|demoStores|DEMO_NOTICE/.test(frontend), 'no invented content collections');
  assert.ok(!/startDemoSession|demo-login|Continue in demo|simulated wallet|simulated balance/i.test(frontend), 'no local account or balance');
  assert.ok(!/kindmeet_wallet_v1|kindmeet_notifications_v1|kindmeet_security_v1|kindmeet_party_v1/.test(withoutLegacyCleanup), 'no local wallet/inbox/security/party state');
  assert.match(read('assets/js/ui.js'), /clearLegacyLocalData/, 'legacy local data is deleted on boot');
  assert.match(read('assets/js/app.js'), /clearLegacyLocalData\(\);/, 'cleanup runs before session restore');
  assert.ok(!existsSync(join(root, 'assets/images/profiles')), 'invented profile photos removed');
  for (const [file] of PAGES) assert.ok(!/demo|simulat/i.test(read(file)), `${file} has no such labelling`);
  // Guests get real empty states / sign-in prompts, never invented members.
  const app = read('assets/js/app.js');
  for (const copy of ['Sign in to discover members', 'Sign in to browse members', 'Sign in to see members', 'No new members to show yet']) {
    assert.ok(app.includes(copy), copy);
  }
});

test('service worker precache lists existing files', () => {
  const sw = read('sw.js');
  const core = sw.match(/const CORE = \[([\s\S]*?)\];/)[1];
  const prefetch = sw.match(/const PREFETCH = \[([\s\S]*?)\];/)[1];
  for (const [, path] of (core + ',' + prefetch).matchAll(/'([^']+)'/g)) {
    if (path === './') continue;
    assert.ok(existsSync(join(root, path.split('?')[0])), `sw cache missing ${path}`);
  }
});

test('manifest is valid and icons exist', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
  for (const icon of manifest.icons) assert.ok(existsSync(join(root, icon.src)), icon.src);
  for (const s of manifest.shortcuts) assert.ok(existsSync(join(root, s.url.replace('./', ''))), s.url);
});

test('guests are never auto-redirected to login', () => {
  const app = read('assets/js/app.js');
  assert.ok(!/location\.replace\([^)]*login/i.test(app) && !/location\.href = 'login/.test(app), 'no forced login redirect');
  assert.match(read('assets/js/ui.js'), /Create a free account or sign in to continue\./);
  assert.match(read('assets/js/ui.js'), /function requireAuth/, 'gate helper present');
});

test('localization runtime and locale assets are included in all generated pages and the PWA shell', () => {
  const runtime = read('assets/js/i18n.js');
  assert.match(runtime, /kindmeet_language/);
  assert.match(runtime, /Intl\.Locale/);
  assert.match(runtime, /Intl\.DateTimeFormat/);
  assert.match(runtime, /Intl\.NumberFormat/);
  assert.ok(!/ipapi\.co/.test(runtime), 'no third-party IP lookup leaks visitor IPs');
  for (const [file] of PAGES) assert.match(read(file), /assets\/js\/i18n\.js/);
  const en = JSON.parse(read('locales/en.json'));
  const sw = JSON.parse(read('locales/sw.json'));
  const countries = JSON.parse(read('assets/js/country-languages.json'));
  assert.ok(en['language.settingsTitle']);
  assert.ok(sw['language.preview']);
  assert.ok(countries.find((row) => row.code === 'KE' && row.flag && row.official.includes('sw')));
  assert.match(read('sw.js'), /locales\/en\.json/);
  assert.match(read('sw.js'), /locales\/sw\.json/);
});

test('language settings remain available without an account and disclose preview coverage', () => {
  const app = read('assets/js/app.js');
  assert.match(app, /<option value="sw">Kiswahili<\/option>/, 'Kiswahili selector option'); // Phase C: main UI translated
  assert.match(app, /some content may remain in English/);
  assert.match(app, /kindmeet:language/);
});


test('categorized sidebar uses existing routes, covers requested sections, and labels unavailable services', () => {
  const sectionNames = NAV.NAV_SECTIONS.map((section) => section.title);
  for (const title of ['Main', 'Connect & Communicate', 'Explore KindMeet', 'Premium Experience', 'KindMeet Marketplace', 'Safety & Trust', 'Account', 'Preferences', 'Support']) assert.ok(sectionNames.includes(title), title);
  for (const section of NAV.NAV_SECTIONS) for (const [label, href, glyph] of section.items) {
    assert.ok(label && glyph && NAV.ICON_PATHS[glyph], `${section.title}: icon ${glyph}`);
    const file = href.split('?')[0].split('#')[0];
    assert.ok(existsSync(join(root, file)), `${label} -> ${href}`);
  }
  // Phase C: voice/video calls are connected (matched-only WebRTC).
  assert.ok(!NAV.NAV_SECTIONS.some((section) => section.items.some((item) => item[3] === 'Not connected')), 'no Not connected badges');
  const ui = read('assets/js/ui.js');
  assert.match(ui, /data-drawer-link/);
  assert.match(ui, /aria-expanded/);
  assert.match(ui, /_closeTimer/);
});

test('country and appearance settings persist as local-only preferences with honest status copy', () => {
  const app = read('assets/js/app.js');
  assert.match(app, /kindmeet_region/);
  assert.match(app, /kindmeet_currency/);
  assert.match(app, /kindmeet_theme/);
  assert.match(app, /id="push-settings"/, 'push settings host (Phase C)');
  assert.match(app, /Preferred currency/);
  assert.match(read('assets/css/site.css'), /data-theme="dark"/);
});

test('upgrade layer is shipped on every page and precached', () => {
  for (const [file] of PAGES) {
    const html = read(file);
    assert.match(html, /assets\/css\/upgrade\.css/, `${file} upgrade.css`);
    assert.match(html, /assets\/js\/upgrade\.js/, `${file} upgrade.js`);
  }
  const sw = read('sw.js');
  assert.match(sw, /assets\/css\/upgrade\.css/);
  assert.match(sw, /assets\/js\/upgrade\.js/);
  const upgrade = read('assets/js/upgrade.js');
  assert.match(upgrade, /Quick exit/, 'quick-exit safety control present');
  assert.match(upgrade, /kindmeet_browse_tools/, 'browse power tools persist locally');
  assert.ok(!/fetch\(/.test(upgrade), 'upgrade layer sends no data anywhere');
});

test('premium redesign layer is shipped on every page and precached', () => {
  for (const [file] of PAGES) {
    const html = read(file);
    assert.match(html, /assets\/css\/redesign\.css/, `${file} redesign.css`);
    assert.match(html, /assets\/js\/redesign\.js/, `${file} redesign.js`);
    assert.ok(
      html.indexOf('assets/css/redesign.css') > html.indexOf('assets/css/upgrade.css'),
      `${file} redesign.css loads last so it defines the final identity`
    );
    assert.match(html, /name="theme-color" content="#faf6ef"/, `${file} theme-color matches refined layer`);
    assert.match(html, /assets\/css\/refined\.css/, `${file} refined.css`);
    assert.ok(html.indexOf('assets/css/refined.css') > html.indexOf('assets/css/premium.css'), `${file} refined.css loads last`);
  }
  const admin = read('admin/index.html');
  assert.match(admin, /\.\.\/assets\/css\/redesign\.css/, 'admin redesign.css');
  assert.match(admin, /\.\.\/assets\/js\/redesign\.js/, 'admin redesign.js');
  const sw = read('sw.js');
  assert.match(sw, /kindmeet-v35/, 'service worker cache bumped');
  assert.match(sw, /assets\/css\/aurora\.css/, 'aurora.css precached');
  assert.match(read('assets/js/app.js'), /delegatedForms/, 'auth form handler delegated so re-renders cannot orphan Sign Up');
  assert.match(read('assets/js/app.js'), /Please complete:/, 'validation errors shown in status area');
  assert.match(sw, /assets\/css\/refined\.css/, 'refined.css precached');
  assert.match(sw, /assets\/css\/redesign\.css/, 'redesign.css precached');
  assert.match(sw, /assets\/js\/redesign\.js/, 'redesign.js precached');
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.theme_color, '#2b1a2e', 'manifest theme matches refined layer');
  assert.equal(manifest.background_color, '#faf6ef', 'manifest background matches refined layer');
  const redesign = read('assets/js/redesign.js');
  assert.ok(!/fetch\(/.test(redesign), 'redesign layer sends no data anywhere');
  assert.match(redesign, /aria-invalid/, 'accessible validation states present');
  const css = read('assets/css/redesign.css');
  assert.match(css, /--km-iris: #5a3df0/, 'iris identity token present');
  const refined = read('assets/css/refined.css');
  assert.match(refined, /--km-bg: #fafafa/, 'neutral background token');
  assert.match(refined, /--km-gradient: #9f1239/, 'gradients replaced by flat accent');
  assert.match(refined, /animation: none !important/, 'decorative animation removed');
  assert.ok(!/linear-gradient\(120deg/.test(refined), 'no colourful gradient in refined layer');
  assert.ok(!/mountTilt/.test(redesign), 'card tilt removed');
  const aurora = read('assets/css/aurora.css');
  assert.match(aurora, /--km-bg: #faf6ef/, 'aurora warm ivory identity');
  assert.match(aurora, /Playfair Display/, 'aurora serif display type');
  assert.match(aurora, /data-theme="dark"/, 'aurora dark theme');
  assert.match(aurora, /prefers-reduced-motion/, 'aurora reduced motion');
  assert.match(aurora, /\.km-bottom-nav/, 'aurora bottom nav');
  assert.match(aurora, /\.hero-card/, 'aurora hero cards');
  assert.match(aurora, /\.auth-steps/, 'aurora auth steps');
  assert.match(aurora, /\.compare-table/, 'aurora plan comparison');
  for (const [file] of PAGES) {
    const html = read(file);
    assert.ok(html.indexOf('assets/css/aurora.css') > html.indexOf('assets/css/party.css'), `${file} aurora.css loads last`);
  }
  assert.match(css, /prefers-reduced-motion/, 'reduced-motion support present');
  assert.match(css, /data-theme="dark"/, 'dark theme support present');
  const app = read('assets/js/app.js');
  assert.match(app, /badge-member">Member</, 'member badge on profile cards');
  assert.ok(!/badge-demo|Demo preview/.test(app), 'no invented-profile labelling');
});

test('account layer ships wallet/earnings/referrals/notifications/security/help on the real API', () => {
  for (const [file] of PAGES) {
    const html = read(file);
    assert.match(html, /assets\/css\/premium\.css/, `${file} premium.css`);
    assert.match(html, /assets\/js\/premium\.js/, `${file} premium.js`);
    assert.ok(html.indexOf('assets/js/premium.js') > html.indexOf('assets/js/app.js'), `${file} premium.js loads after app.js`);
  }
  for (const file of ['wallet.html', 'earnings.html', 'referrals.html', 'notifications.html', 'security.html', 'help.html']) {
    assert.ok(PAGES.some(([f]) => f === file), `${file} generated`);
    assert.ok(existsSync(join(root, file)), file);
  }
  const sw = read('sw.js');
  assert.match(sw, /assets\/css\/premium\.css/, 'premium.css precached');
  assert.match(sw, /assets\/js\/premium\.js/, 'premium.js precached');
  for (const file of ['wallet.html', 'notifications.html', 'security.html', 'help.html']) {
    assert.match(sw, new RegExp(file.replace('.', '\\.')), `${file} prefetched`);
  }
  const premium = read('assets/js/premium.js');
  for (const path of ['/api/wallet', '/api/payments/paypal/orders', '/capture', '/api/wallet/buy-coins', '/api/wallet/buy-premium', '/api/wallet/recipient?q=', '/api/wallet/transfers',
    '/api/subscriptions/me', '/api/subscriptions/cancel', '/api/referrals/me', '/api/notifications',
    '/read', '/api/notifications/read-all', '/api/wallet/withdrawals',
    '/api/account/change-password', '/api/account']) {
    assert.ok(premium.includes(path), `wired ${path}`);
  }
  assert.match(premium, /balanceCoins/, 'wallet balance from API');
  assert.match(premium, /earningsCoins/, 'referral earnings from API');
  assert.match(premium, /paypal\.configured && !paypal\.clientId|!paypal\.configured \|\| !paypal\.clientId/, 'PayPal SDK gated on config');
  assert.match(premium, /www\.paypal\.com\/sdk\/js\?client-id=/, 'PayPal JS SDK');
  assert.match(premium, /Payment confirmed by KindMeet/, 'success only after backend capture');
  assert.match(premium, /PayPal checkout is not available yet\. Nothing will be charged\./, 'honest unconfigured checkout');
  assert.match(premium, /error\?\.status === 503/, '503 unavailable states');
  assert.match(premium, /\/api\/discover\/blocks/, 'blocked list reads the real endpoint');
  assert.match(premium, /Sign in to continue/, 'guest sign-in prompt');
  assert.ok(!/name="(card|pin|cvv)"/i.test(premium), 'no card/PIN fields');
  assert.ok(!/localStorage\.setItem/.test(premium), 'account layer persists nothing locally');
  const labels = [...NAV.NAV_PRIMARY, ...NAV.NAV_MORE].map((l) => l.label);
  for (const label of ['Wallet', 'Notifications', 'Security', 'Help']) assert.ok(labels.includes(label), `nav ${label}`);
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.ok(manifest.shortcuts.some((s) => s.url.includes('wallet.html') && !/demo/i.test(s.name)), 'wallet shortcut');
  assert.ok(manifest.shortcuts.some((s) => s.url.includes('notifications.html')), 'notifications shortcut');
});

test('tap game page: server-backed KindMeet Tap Game, honest coins, Party Rooms coming-soon', () => {
  for (const [file] of PAGES) {
    const html = read(file);
    assert.match(html, /assets\/css\/party\.css\?v=35/, `${file} party.css v35`);
    assert.match(html, /assets\/js\/party\.js\?v=35/, `${file} party.js v35`);
    assert.ok(html.indexOf('assets/js/party.js') > html.indexOf('assets/js/premium.js'), `${file} party.js loads after premium.js`);
  }
  const gamesPage = PAGES.find(([f]) => f === 'games.html');
  assert.ok(gamesPage && gamesPage[1] === 'games' && gamesPage[2] === 'Tap Game', 'games page generated as Tap Game');
  assert.match(read('games.html'), /<title>Tap Game — KindMeet<\/title>/, 'games.html title is Tap Game');
  assert.match(read('games.html'), /Meet Kind\. Love Kind\. Earn Rewards\./, 'games.html description carries the tagline');
  assert.equal(NAV.NAV_BOTTOM.map((i) => i.label).join(','), 'Discover,Likes,Messages,Wallet,Profile');
  for (const item of NAV.NAV_BOTTOM) {
    assert.ok(existsSync(join(root, item.href)), `${item.label} -> ${item.href}`);
    assert.ok(NAV.ICON_PATHS[item.glyph], `bottom nav icon ${item.glyph}`);
  }
  assert.match(read('assets/js/ui.js'), /km-bottom-nav/, 'bottom nav rendered in shell');
  const gamesNav = [...NAV.NAV_PRIMARY].find((l) => l.label === 'Games' && l.href === 'games.html');
  assert.ok(gamesNav, 'primary nav Games');
  assert.equal(gamesNav.badge, 'Play', 'Games badge is Play, not Soon');
  assert.match(read('assets/js/ui.js'), /\['Tap Game','games\.html','dice','Play'\]/, 'drawer Tap Game with Play badge');
  assert.equal(NAV.PAGE_TITLES.games, 'Tap Game', 'page title Tap Game');
  const sw = read('sw.js');
  assert.match(sw, /kindmeet-v35/, 'SW bumped to v35');
  assert.match(sw, /assets\/css\/party\.css\?v=35/, 'party.css v35 precached');
  assert.match(sw, /assets\/js\/party\.js\?v=35/, 'party.js v35 precached');
  assert.match(sw, /games\.html/, 'games.html prefetched');
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.ok(manifest.shortcuts.some((s) => s.url.includes('games.html') && s.name === 'Tap Game'), 'Tap Game shortcut');

  const party = read('assets/js/party.js');
  // Placeholder pattern with error isolation, shared API client and escaping.
  assert.match(read('assets/js/app.js'), /data-party-placeholder/, 'app.js renders the party placeholder');
  assert.match(party, /document\.body\?\.dataset\.page !== 'games'/, 'page check');
  assert.match(party, /new MutationObserver\(schedule\)\.observe\(appRoot, \{ childList: true \}\)/, 'MutationObserver mount');
  assert.match(party, /kindmeet:rendered/, 'rendered-event mount');
  assert.match(party, /KindMeet Tap Game module failed/, 'error isolation so the loading screen never regresses');
  assert.match(party, /window\.KindMeet\.api/, 'uses window.KindMeet.api');
  assert.match(party, /window\.KindMeet\?\.escapeHtml/, 'uses KindMeet escapeHtml');
  assert.match(party, /kindmeet_session/, 'session check reads kindmeet_session');
  assert.ok(!/localStorage\.setItem/.test(party), 'no local game balance or invented state persisted');
  // Undeployed backend (404 NOT_FOUND) is a friendly launching-soon state, not a generic error.
  assert.match(party, /Tap Game is launching very soon — check back shortly/, 'launching-soon copy on 404');
  assert.match(party, /isNotDeployed/, '404 NOT_FOUND detected as not-yet-deployed');
  assert.match(party, /S\.status = 'launching'/, 'launching status set on 404');
  assert.match(party, /coinPreviewHtml\(\)/, 'coin preview shown while launching');
  assert.match(party, /data-tg-action="retry-state">Retry</, 'Retry button on launching state');

  // Full API contract.
  for (const endpoint of [
    '/api/game/state', '/api/game/tap', '/api/game/auto/claim', '/api/game/upgrades/',
    '/api/game/tasks', '/submit', '/api/game/daily/claim', '/api/game/leaderboard', '/api/game/friends',
  ]) assert.ok(party.includes(endpoint), `endpoint ${endpoint}`);
  for (const code of [
    'GAME_DISABLED', 'GAME_SUSPENDED', 'DAILY_LIMIT_REACHED', 'INSUFFICIENT_GAME_COINS',
    'ALREADY_CLAIMED', 'TASK_ALREADY_SUBMITTED', 'NETWORK_ERROR', 'AUTH_REQUIRED',
  ]) assert.ok(party.includes(code), `error code ${code} handled`);

  // Tagline, honest coin copy and guest preview with no fake stats.
  assert.ok(party.includes('Meet Kind. Love Kind. Earn Rewards.'), 'exact tagline');
  assert.ok(party.includes('Game coins are for the game only — they cannot be withdrawn or converted to money. Your KindMeet wallet (USD/PayPal) is separate.'), 'exact honest coin copy');
  assert.match(party, /Log in to start tapping/, 'guest preview heading');
  assert.match(party, /href="login\.html\?next=games\.html">Log in/, 'guest log in CTA returns to games');
  assert.match(party, /href="register\.html\?next=games\.html">Sign up free/, 'guest sign up CTA returns to games');
  assert.match(party, /Party Rooms — coming soon/, 'party rooms coming-soon kept below the game');
  assert.match(party, /no coins are needed or charged/i, 'no charge claim for party rooms');

  // Header, stats and league progress.
  for (const label of ['PER TAP', 'NEXT LEAGUE', 'PROFIT/HOUR']) assert.ok(party.includes(label), `stat ${label}`);
  assert.match(party, /data-tg-balance/, 'total game coins in header');
  assert.match(party, /tg-league-badge/, 'league badge');
  assert.match(party, /progressPercent/, 'league progress from API');
  assert.match(party, /pendingAuto/, 'pending auto coins surfaced');
  assert.match(party, /claim-auto/, 'auto claim button');

  // Coin tapping: optimistic, batched, idempotent, reconciled.
  assert.match(party, /data-tg-coin/, 'big tappable gold coin');
  assert.match(party, /tg-coin-heart/, 'KindMeet heart on the coin');
  assert.match(party, /tg-float/, 'floating +N reward');
  assert.match(party, /tg-coin-pop/, 'coin pop animation');
  assert.match(party, /navigator\.vibrate\?\.\(10\)/, 'guarded vibration');
  assert.match(party, /Math\.min\(50, tapSync\.unsynced\)/, 'tap batches capped at 50');
  assert.match(party, /unsynced >= 20/, 'batch syncs at 20 taps');
  assert.match(party, /scheduleFlush\(2000\)/, 'batch syncs every 2 seconds');
  assert.match(party, /\{ count: batch\.count, idempotencyKey: batch\.key \}/, 'tap batch carries its idempotency key');
  assert.match(party, /Same batch, same idempotency key/, 'network retry reuses the same batch and key');
  assert.match(party, /crypto\?\.randomUUID/, 'UUID idempotency keys');
  assert.match(party, /result\?\.balance/, 'balance reconciled with the server');

  // Six bottom game tabs with working panels.
  for (const tab of ['tap', 'upgrades', 'tasks', 'friends', 'daily', 'league']) {
    assert.ok(party.includes(`['${tab}',`), `tab ${tab}`);
    assert.ok(party.includes(`${tab}:`), `panel renderer ${tab}`);
  }
  assert.match(party, /role="tablist"/, 'tablist semantics');
  assert.match(party, /data-tg-panel/, 'tab panels preserved in the DOM');

  // Upgrades.
  assert.match(party, /Not enough game coins yet/, 'unaffordable upgrade explained');
  assert.match(party, /Max level/, 'maxed upgrade state');
  assert.match(party, /ensureSynced/, 'taps sync before spending game coins');

  // Tasks: 100 follow / 20 daily (120 total), proof reviewed by an admin.
  assert.match(party, /follow\[0\]\?\.reward \?\? 100/, 'follow tasks pay 100 (server amount displayed)');
  assert.match(party, /daily\[0\]\?\.reward \?\? 20/, 'daily tasks pay 20 (server amount displayed)');
  assert.match(party, /dailyTotal/, 'daily total computed from task rewards (120 for six tasks)');
  assert.match(party, /dateKey/, 'daily tasks carry today\'s date key');
  assert.match(party, /Screenshot image URL or your username\/handle/, 'proof input guidance');
  assert.match(party, /never auto-awarded/, 'tasks are never auto-awarded');
  assert.match(party, /admin reviews every submission/i, 'admin review stated');
  assert.match(party, /target="_blank" rel="noopener noreferrer"/, 'task links open safely');
  assert.match(party, /platformBadge/, 'platform icons on task cards');
  for (const status of ['PENDING', 'APPROVED', 'REJECTED']) assert.ok(party.includes(status), `task status ${status}`);
  // Exact official social URLs as task-link fallbacks, matching ui.js.
  const ui = read('assets/js/ui.js');
  for (const url of [
    'https://www.instagram.com/kindmeet.love?lqvp=MWZwcDVraXoxcXl1dQ==',
    'https://www.facebook.com/share/1FTSiqbqwh/',
    'https://t.me/kindmeetlove',
    'https://whatsapp.com/channel/0029VbDz7PX05MUVtqxl6F3q',
    'https://www.tiktok.com/@kindmeet.love?_r=1&_t=ZS-9CTb6UzFzUn',
    'https://x.com/kindmeetlove',
  ]) {
    assert.ok(party.includes(url), `exact social URL in party.js ${url}`);
    assert.ok(ui.includes(url), `exact social URL in ui.js ${url}`);
  }

  // Friends, daily rewards and league.
  assert.match(party, /navigator\.share/, 'guarded native share');
  assert.match(party, /navigator\.clipboard\?\.writeText/, 'guarded clipboard copy');
  assert.match(party, /genuine referral/, 'referral bonus is for genuine referrals only');
  assert.match(party, /\[5, 10, 15, 20, 25, 35, 50\]/, '7-day rewards 5 to 50');
  assert.match(party, /claimedToday/, 'claimed-today state');
  assert.match(party, /Date\.UTC\(now\.getUTCFullYear\(\), now\.getUTCMonth\(\), now\.getUTCDate\(\) \+ 1\)/, 'countdown to UTC midnight');
  assert.match(party, /boardPeriod/, 'weekly/all-time leaderboard toggle');
  assert.match(party, /isMe/, 'own leaderboard row highlighted');
  assert.match(party, /All leagues/, 'all leagues listed');

  // Styles: dark purple/navy + gold, sticky tabs above the site bottom nav,
  // no horizontal overflow, reduced motion respected.
  const partyCss = read('assets/css/party.css');
  assert.match(partyCss, /--tg-bg:#120e24/, 'deep navy background');
  assert.match(partyCss, /--tg-gold:#f5c542/, 'gold coin accent');
  assert.match(partyCss, /\.tg-coin\{[^}]*touch-action:manipulation/, 'mobile touch-friendly coin');
  assert.match(partyCss, /\.tg-tabs\{[^}]*position:sticky;bottom:calc\(84px \+ env\(safe-area-inset-bottom\)\)/, 'game tabs sticky above site bottom nav');
  assert.match(partyCss, /\.tg-tabs\{[^}]*grid-template-columns:repeat\(6,minmax\(0,1fr\)\)/, 'six game tabs');
  assert.match(partyCss, /overflow-x:clip/, 'no horizontal overflow');
  assert.match(partyCss, /prefers-reduced-motion:reduce\)\{[\s\S]*?\.tg-coin-pop\{animation:none\}/, 'reduced motion respected');
  assert.match(read('assets/js/app.js'), /href="games\.html">\$\{icon\('heart', 20\)\}<b>Tap Game<\/b>/, 'dashboard links to Tap Game');
  assert.match(read('assets/js/christmas.js'), /'Christmas Games', 'games\.html'/, 'Christmas quick action opens games');
  assert.match(read('assets/js/app.js'), /games: \(\) => layout/, 'render map covers games');
});

test('frontend is connected to the Singapore API with secure token handling', () => {
  const config = read('assets/js/config.js');
  assert.match(config, /apiBase: 'https:\/\/kindmeet-api-sg\.onrender\.com'/, 'apiBase points at live Singapore API');
  const app = read('assets/js/app.js');
  // Real endpoints wired, matching backend response shapes.
  for (const path of ['/api/config/public', '/api/discover', '/api/discover/likes', '/api/discover/matches', '/api/discover/swipes', '/api/messages/conversations', '/api/profile/me', '/api/profile/photos', '/api/auth/refresh']) {
    assert.ok(app.includes(path), `wired ${path}`);
  }
  assert.match(app, /SUPERLIKE/, 'swipe enum matches backend zod schema');
  assert.ok(!/SUPER_LIKE/.test(app), 'no invalid swipe enum');
  // Access token memory-only; refresh via httpOnly cookie; one 401 retry.
  assert.ok(!/localStorage\.setItem\([^)]*accessToken/.test(app), 'access token never persisted');
  assert.match(app, /credentials: 'include'/, 'refresh cookie sent');
  assert.match(app, /error\.status === 401/, '401 refresh-retry present');
  assert.match(app, /Waking the KindMeet server/, 'cold-start notice present');
  assert.match(app, /\/api\/health\/live/, 'auth pages wake-ping health endpoint');
  assert.match(app, /\['login', 'register', 'forgot', 'reset', 'verify'\]\.includes\(page\)\) wakeServer\(\)/, 'wake ping fires on auth page load');
  assert.match(app, /withColdStartRetry\('sign-in'/, 'login/refresh retry network errors while waking');
  assert.match(app, /error\.status !== 0/, 'retry only on network errors, never HTTP 401');
  assert.match(app, /REGISTER_UNCERTAIN/, 'register never blindly retries; uncertain outcome messaged');
  assert.match(app, /SERVER_UNREACHABLE/, 'register pre-wake failure messaged before submit');
  // Socket.IO realtime with graceful fallback.
  assert.match(app, /window\.io\(API_BASE/, 'socket.io client connects with auth token');
  assert.match(app, /conversation:join/, 'joins conversation room');
  assert.match(app, /message:new/, 'listens for realtime messages');
  assert.match(app, /refresh automatically every 15 seconds/, 'polling fallback labelled');
  // Socket.IO loads lazily for chat only: a defer CDN tag on every page
  // would block the whole app boot if the CDN hung.
  for (const [file] of PAGES) {
    assert.ok(!/<script[^>]+cdn\.socket\.io/.test(read(file)), `${file} has no blocking socket.io CDN tag`);
  }
  assert.match(app, /loadSocketIo/, 'socket.io client loaded on demand for chat');
  assert.match(app, /cdn\.socket\.io\/4\.8\.1\/socket\.io\.min\.js/, 'socket.io CDN URL in lazy loader');
  assert.match(app, /getPublicConfig/, 'public config cached for plans/packages/PayPal');
  assert.match(app, /Photo uploads are not available yet/, 'honest photo-upload 503 state');
  assert.match(app, /badge-member">Member</, 'member badge on cards');
  const premium = read('assets/js/premium.js');
  for (const path of ['/api/admin/users', '/api/admin/reports', '/api/admin/transactions', '/api/admin/subscriptions', '/api/admin/withdrawals']) {
    assert.ok(premium.includes(path), `admin wired ${path}`);
  }
  assert.ok(read('assets/js/admin-analytics.js').includes('/api/admin/analytics/overview'),
    'admin wired /api/admin/analytics/overview');
  assert.match(premium, /Admin access required/, 'admin role gate is honest');
  assert.match(app, /data-admin-placeholder/, 'admin page renders through account layer');
  // render.yaml matches the live Singapore service.
  const yaml = read('render.yaml');
  assert.match(yaml, /name: kindmeet-api-sg/, 'service name');
  assert.match(yaml, /region: singapore/, 'same region as kindmeet-db');
  assert.match(yaml, /fromDatabase:/, 'database injected by Render');
});

test('audit fixes: CSP, referrer, admin base paths and honest safety copy', () => {
  for (const [file] of [...PAGES, ['admin/index.html']]) {
    const html = read(file);
    assert.match(html, /Content-Security-Policy/, `${file} CSP meta`);
    assert.match(html, /object-src 'none'/, `${file} CSP object-src`);
    assert.match(html, /name="referrer" content="strict-origin-when-cross-origin"/, `${file} referrer policy`);
    assert.ok(!/content="undefined"/.test(html), `${file} no undefined metadata`);
    assert.ok(!/onclick=/.test(html), `${file} no inline handlers (CSP)`);
  }
  assert.match(read('admin/index.html'), /rel="canonical" href="\.\.\/admin\/index\.html"/, 'admin canonical resolves');
  const ui = read('assets/js/ui.js');
  assert.match(ui, /const KM_BASE = document\.body\?\.dataset\.page === 'admin' \? '\.\.\/' : '';/, 'admin base prefix');
  assert.match(ui, /register\(`\$\{KM_BASE\}sw\.js`\)/, 'service worker registered from site root on admin');
  assert.match(ui, /\$\{KM_BASE\}\$\{l\.href\}/, 'footer links prefixed on admin');
  // Sign-out always revokes the refresh cookie, token or not.
  assert.ok(!/connected\(\) && typeof state !== 'undefined' && state\.accessToken/.test(ui), 'logout not gated on access token');
  assert.match(read('assets/js/upgrade.js'), /KM_BASE \+ i\.href/, 'command palette links prefixed on admin');
  assert.match(read('assets/js/i18n.js'), /\$\{KM_BASE\}locales\/en\.json/, 'locale fetch prefixed on admin');
  const app = read('assets/js/app.js');
  assert.match(app, /\(admin\\\/\)\?\[a-z0-9-\]\+\\\.html/, 'safeNext allows returning to admin, still no open redirect');
  assert.match(app, /data-deck-id="\$\{escapeHtml\(p\.id\)\}"/, 'deck id escaped');
  assert.match(app, /safePhotoPosition/, 'photo position allowlisted');
  assert.doesNotMatch(app, /await Promise\.race\(\[restorePromise/, 'boot not held hostage by a waking API');
  assert.match(app, /subscriptionResult\.status !== 'fulfilled' \? '—'/, 'dashboard does not claim Free plan on fetch failure');
  assert.match(app, /PHOTO_MAX_BYTES = 5 \* 1024 \* 1024/, 'photo upload size guard matches backend 5 MB');
  assert.ok(!/Block or report anyone instantly/.test(app), 'no fake instant block/report claim');
  assert.match(app, /Block or report any member from their profile/, 'safety page describes real block/report');
  assert.ok(!/In-app blocking and reporting are not available yet/.test(app), 'no stale safety copy');
  const premium = read('assets/js/premium.js');
  assert.match(premium, /km-blocked-list/, 'security centre lists blocked members');
  assert.ok(!/Blocking is not available yet/.test(premium), 'no stale blocking copy');
  assert.match(premium, /state\.accessToken = null; state\.user = null;/, 'account deletion clears in-memory session');
  const sw = read('sw.js');
  assert.match(sw, /shellUrl\.search = '';/, 'cached navigations strip query ids');
  for (const file of ['login.html', 'register.html', 'dashboard.html', 'messages.html', 'settings.html']) {
    assert.match(sw, new RegExp(file.replace('.', '\\.')), `${file} shell prefetched for offline`);
  }
  assert.match(read('assets/css/refined.css'), /\.input, \.select, textarea\.input \{ font-size: 16px; \}/, '16px inputs prevent iOS focus zoom');
  assert.match(read('assets/css/party.css'), /body\{padding-bottom:calc\(72px/, 'content clears mobile bottom nav');
  assert.ok(!/@import/.test(read('assets/css/styles.css')), 'fonts linked in head, no @import chain');
});

test('unified USD wallet: deposit, send, buy from balance and unified history contract', () => {
  const premium = read('assets/js/premium.js');
  const app = read('assets/js/app.js');
  // Balances are integer USD cents from GET /api/wallet, formatted /100.
  for (const field of ['balanceUsdCents', 'pendingUsdCents', 'balanceCoins', 'amountUsdCents', 'amountCoins', 'counterpartyUserId', 'reference']) {
    assert.ok(premium.includes(field), `wallet field ${field}`);
  }
  assert.match(premium, /money\(value \/ 100/, 'cents formatted as USD');
  assert.match(premium, /Available balance \(USD\)/, 'available USD balance shown');
  assert.match(premium, /not spendable until KindMeet confirms/, 'pending is honestly not spendable');
  // Deposit: typed amount within config limits, PayPal order kind deposit,
  // capture through the existing endpoint, honest states.
  assert.match(premium, /kind: 'deposit', amountUsdCents/, 'deposit order body');
  assert.match(premium, /walletLimits\(config\)/, 'limits read from public config');
  assert.match(premium, /minDepositUsdCents/, 'deposit minimum from config');
  assert.match(premium, /maxTransferUsdCents/, 'transfer maximum from config');
  assert.match(premium, /parseUsdToCents/, 'typed USD parsed to integer cents');
  assert.match(premium, /Checkout cancelled\. Nothing was charged/, 'cancelled state honest');
  assert.match(premium, /still confirming it/, 'pending capture state honest');
  assert.match(premium, /Deposit confirmed by KindMeet and added to your wallet/, 'success only after capture');
  // Send money: lookup, recipient identity, explicit confirm, idempotency.
  assert.match(premium, /\/api\/wallet\/recipient\?q=\$\{encodeURIComponent\(q\)\}/, 'recipient lookup by ID/referral/email');
  assert.match(premium, /Recipient member ID, referral code or email/, 'lookup accepts ID, referral code or email');
  assert.match(premium, /found\.displayName/, 'recipient name shown before sending');
  assert.match(premium, /found\.city/, 'recipient city shown before sending');
  assert.match(premium, /Confirm transfer/, 'explicit confirm step before transfer');
  assert.match(premium, /recipientId: recipient\.id,\s+amountUsdCents,\s+idempotencyKey:/, 'transfer body contract');
  assert.match(premium, /cannot send money to yourself/i, 'self-transfer blocked in UI');
  // Buy coins / premium from wallet balance with idempotency keys.
  assert.match(premium, /\/api\/wallet\/buy-coins/, 'buy coins endpoint');
  assert.match(premium, /\{ packageId: button\.dataset\.buyId, idempotencyKey:/, 'buy-coins body contract');
  assert.match(premium, /\/api\/wallet\/buy-premium/, 'buy premium endpoint');
  assert.match(premium, /\{ planId: button\.dataset\.buyId, idempotencyKey:/, 'buy-premium body contract');
  assert.match(premium, /Confirm purchase/, 'explicit confirm step before wallet purchase');
  assert.match(premium, /Insufficient wallet balance/, 'insufficient balance is honest, not a fake success');
  assert.match(premium, /priceUsdCents/, 'catalogue prices read as cents');
  // Direct PayPal remains only as a clearly labelled alternative.
  assert.match(premium, /Or pay directly with PayPal<\/b> — this does not use or top up your wallet balance/, 'direct PayPal alternative is clear');
  // Premium status/expiry and unified history with reference/time/status.
  assert.match(premium, /subscriptionExpiry/, 'premium expiry shown');
  assert.match(premium, /Wallet history/, 'unified history section');
  assert.match(premium, /Incoming/, 'incoming transfers labelled');
  assert.match(premium, /Outgoing/, 'outgoing transfers labelled');
  assert.match(premium, /Ref \$\{esc\(tx\.reference\)\}/, 'transaction reference shown');
  assert.match(premium, /statusChip\(tx\.status\)/, 'transaction status shown');
  // Guests get sign-in prompts; nothing is persisted locally.
  assert.match(premium, /Sign in to buy/, 'guest purchase prompt');
  assert.ok(!/localStorage\.setItem/.test(premium), 'no local wallet state');
  assert.ok(!/balanceUsdCents:\s*\d|pendingUsdCents:\s*\d/.test(premium), 'no invented balances');
  // Earnings/referrals/membership/dashboard stay consistent with the wallet.
  assert.match(premium, /walletBalanceCards\(wallet\)/, 'earnings shows the same balances');
  assert.match(premium, /send you wallet money using this referral code/, 'referral code receives money');
  assert.match(app, /Wallet \(USD\)/, 'dashboard shows USD wallet balance');
  assert.match(app, /balanceUsdCents\) \/ 100/, 'dashboard formats cents');
  assert.match(app, /Pay for a plan from your USD wallet balance, or directly with PayPal/, 'membership copy matches wallet flow');
  // Wallet styles ship; 35 public pages plus admin (Christmas + auth email pages).
  const css = read('assets/css/premium.css');
  for (const selector of ['.km-tx', '.km-confirm', '.km-recipient', '.km-direct-paypal']) {
    assert.ok(css.includes(selector), `wallet style ${selector}`);
  }
  assert.equal(PAGES.length, 35, '35 public pages including Christmas and email auth pages');
  assert.equal(PAGES.length + 1, 36, '36 generated files including admin');
});

test('official social media integration uses exact URLs safely', () => {
  const ui = read('assets/js/ui.js');
  const app = read('assets/js/app.js');
  const aurora = read('assets/css/aurora.css');
  const urls = [
    'https://www.instagram.com/kindmeet.love?lqvp=MWZwcDVraXoxcXl1dQ==',
    'https://www.facebook.com/share/1FTSiqbqwh/',
    'https://t.me/kindmeetlove',
    'https://whatsapp.com/channel/0029VbDz7PX05MUVtqxl6F3q',
    'https://www.tiktok.com/@kindmeet.love?_r=1&_t=ZS-9CTb6UzFzUn',
    'https://x.com/kindmeetlove',
    'mailto:Kindmeet.love@gmail.com',
  ];
  for (const url of urls) assert.ok(ui.includes(url), `exact social URL ${url}`);
  assert.match(ui, /const SOCIAL_LINKS = \[/, 'social links centralized in ui.js');
  assert.equal((ui.match(/\{ id: '(instagram|facebook|telegram|whatsapp|tiktok|x|gmail)',/g) || []).length, 7, 'seven official social/contact entries');
  assert.match(ui, /\{ id: 'x', name: 'X', action: 'Follow', url: 'https:\/\/x\.com\/kindmeetlove', description: 'Updates and conversation on X\.' \}/, 'X entry exact');
  assert.match(ui, /\n  x: '<path/, 'X logo icon');
  assert.match(ui, /\{ id: 'gmail', name: 'Gmail', action: 'Email us', url: 'mailto:Kindmeet\.love@gmail\.com', description: 'Questions, support and partnership enquiries\.' \}/, 'Gmail entry exact');
  assert.match(ui, /gmail: '<rect/, 'Gmail envelope icon');
  // mailto links must not open a blank tab; http links keep safe new-tab attrs.
  assert.match(ui, /function socialLinkAttrs\(l\) \{\s*return l\.url\.startsWith\('mailto:'\) \? '' : ' target="_blank" rel="noopener noreferrer"';/, 'mailto has no target/rel, http keeps noopener');
  assert.match(ui, /Email KindMeet at \$\{l\.url\.slice\(7\)\}/, 'Gmail footer icon labelled with exact address');
  // Official Gmail replaces the old support address everywhere it appeared.
  const premium = read('assets/js/premium.js');
  for (const [name, src] of [['ui.js', ui], ['app.js', app], ['premium.js', premium]]) {
    assert.ok(!src.includes('support@kindmeet.app'), `no old support address in ${name}`);
    assert.ok(src.includes('Kindmeet.love@gmail.com'), `official Gmail in ${name}`);
  }
  assert.match(ui, /Stay Connected with KindMeet/, 'stay connected heading');
  assert.match(ui, /Join our growing community, follow our latest updates, discover exciting opportunities and never miss what's happening at KindMeet\./, 'exact subtitle');
  assert.match(ui, /socialIconsMarkup\(\)/, 'footer social icons');
  assert.equal((app.match(/socialSectionMarkup\(\)/g) || []).length, 2, 'social section on landing and about');
  assert.match(app, /socialStripMarkup\(\)/, 'dashboard community strip');
  assert.equal((app.match(/socialPanelMarkup\(\)/g) || []).length, 2, 'settings social panel guest and member');
  for (const selector of ['.footer-social', '.social-grid', '.social-card', '.social-strip']) {
    assert.ok(aurora.includes(selector), `social style ${selector}`);
  }
});

test('persistent bottom navigation stays fixed at body level on every screen', () => {
  const aurora = read('assets/css/aurora.css');
  const ui = read('assets/js/ui.js');
  // Fixed to the viewport edges, above content and the drawer.
  assert.match(aurora, /\.km-bottom-nav \{[^}]*position: fixed; left: 0; right: 0; bottom: 0; z-index: 9999;/s, 'bottom nav fixed with z-index 9999');
  // Near-solid blurred background so content never shows through.
  assert.match(aurora, /\.km-bottom-nav \{[^}]*background: color-mix\(in srgb, var\(--km-surface\) 96%, transparent\);[^}]*backdrop-filter:/s, 'bottom nav solid blurred background');
  // Safe-area inset inside the bar and clear space below page content.
  assert.match(aurora, /\.km-bottom-nav \{[^}]*padding: 6px 4px calc\(6px \+ env\(safe-area-inset-bottom\)\);/s, 'bottom nav safe-area padding');
  assert.match(aurora, /body \{ padding-bottom: calc\(90px \+ env\(safe-area-inset-bottom\)\); \}/, 'content clears the fixed nav');
  assert.match(aurora, /\.drawer \{ padding-bottom: calc\(90px \+ env\(safe-area-inset-bottom\)\); \}/, 'drawer links clear the fixed nav');
  // Rounded active-tab indicator.
  assert.match(aurora, /\.km-bottom-nav a\.active \{\s*color: var\(--km-rose\); background: var\(--km-rose-soft\);/, 'active tab highlighted');
  assert.match(ui, /aria-current="page"/, 'active tab announced');
  // Single instance, relocated to <body> so no transformed/filtered ancestor
  // (the original #app fade bug) can trap position:fixed again.
  assert.match(ui, /function mountBottomNav\(\)/, 'mountBottomNav present');
  assert.match(ui, /document\.querySelectorAll\('\.km-bottom-nav'\)/, 'mount finds all navs');
  assert.match(ui, /duplicates\.forEach\(\(el\) => el\.remove\(\)\)/, 'duplicates removed');
  assert.match(ui, /document\.body\.appendChild\(nav\)/, 'nav mounted at body level');
  assert.match(ui, /addEventListener\('kindmeet:rendered', mountBottomNav\)/, 'nav re-mounted after re-renders');
  assert.equal((ui.match(/\$\{bottomNavMarkup\(active\)\}/g) || []).length, 1, 'nav rendered once in the shell layout');
  // #app animation must stay opacity-only; a transform there breaks fixed.
  assert.match(aurora, /body\.page-ready #app \{ animation: aurora-fade /, 'page fade is opacity-only');
  assert.ok(!/body\.page-ready #app \{ animation: aurora-fade-up/.test(aurora), 'no transform animation on #app');
  // Drawer locks background scroll without displacing the nav.
  assert.match(ui, /document\.body\.classList\.toggle\('no-scroll', open\)/, 'drawer toggles scroll lock');
  assert.match(aurora, /\.no-scroll \{ overflow: hidden; overscroll-behavior: none; \}/, 'scroll lock style');
});

test('christmas festival page, headline, quick actions and API contract', () => {
  assert.ok(PAGES.some(([file, key]) => file === 'christmas.html' && key === 'christmas'), 'christmas page generated');
  const html = read('christmas.html');
  assert.match(html, /<body data-page="christmas"/, 'christmas data-page');
  assert.match(html, /assets\/css\/christmas\.css/, 'christmas.css shipped');
  assert.match(html, /assets\/js\/christmas\.js/, 'christmas.js shipped');
  for (const [file] of PAGES) {
    assert.match(read(file), /assets\/css\/christmas\.css/, `${file} christmas.css`);
    assert.match(read(file), /assets\/js\/christmas\.js/, `${file} christmas.js`);
  }
  const app = read('assets/js/app.js');
  assert.match(app, /christmas: \(\) => layout\('<main class="page" id="main"><section data-christmas-placeholder/, 'christmas render map placeholder');
  assert.match(app, /data-christmas-home hidden/, 'homepage festival slot hidden until config confirms');
  assert.match(app, /data-christmas-profile-gifts hidden/, 'profile received-gifts slot hidden by default');

  const xmas = read('assets/js/christmas.js');
  assert.ok(xmas.includes('KindMeet Christmas Love Festival 2026 ❤️'), 'exact festival headline');
  assert.ok(xmas.includes('Celebrate love, create memories, share happiness and make meaningful connections this Christmas.'), 'exact festival description');
  assert.ok(xmas.includes('Merry Christmas, ${firstName} 🎄'), 'signed-in greeting uses real profile name');
  assert.ok(xmas.includes("'Merry Christmas 🎄'"), 'guest greeting');
  assert.ok(xmas.includes('Celebrate With Us'), 'homepage promo CTA');
  assert.match(xmas, /href="christmas\.html">Celebrate With Us/, 'promo links to festival page');
  // Eight quick actions, each to a real page or festival section.
  for (const [label, href] of [
    ['Send Christmas Gift', '#gifts'], ['Send Love Message', 'messages.html'],
    ['Find Christmas Matches', 'discover.html'], ['Invite Friends', 'referrals.html'],
    ['Christmas Community', '#wishes'], ['Christmas Rewards', '#rewards'],
    ['Christmas Games', 'games.html'], ['Explore Members', 'browse.html'],
  ]) {
    assert.ok(xmas.includes(`'${label}', '${href}'`), `quick action ${label} -> ${href}`);
    if (href.endsWith('.html')) assert.ok(existsSync(join(root, href)), `${href} exists`);
  }
  // Real API contract only — no local festival state or simulated success.
  for (const endpoint of [
    '/api/christmas/config', '/api/christmas/gifts/send', '/api/christmas/gifts/received',
    '/api/christmas/gifts/sent', '/api/christmas/rewards/daily', '/api/christmas/rewards/status',
    '/api/christmas/wishes', '/api/discover/matches',
  ]) assert.ok(xmas.includes(endpoint), `endpoint ${endpoint}`);
  assert.match(xmas, /api\(`\/api\/christmas\/wishes\/\$\{encodeURIComponent/, 'delete own wish endpoint');
  assert.match(xmas, /crypto\?\.randomUUID/, 'idempotency key from crypto.randomUUID');
  assert.match(xmas, /idempotencyKey: pending\.idempotencyKey/, 'send carries idempotency key');
  assert.match(xmas, /INSUFFICIENT_COINS/, 'insufficient coins handled');
  assert.match(xmas, /wallet\.html#buy-coins/, 'buy-coins link on insufficient coins');
  assert.ok(!/localStorage\.setItem/.test(xmas), 'no local festival/gift state');
  assert.match(xmas, /no pictures, comments or group chat/, 'community honestly described as wishes only');
  assert.match(xmas, /festival is not running right now/, 'disabled state is honest');
  assert.match(xmas, /festival has ended/, 'ended state is honest');
  assert.match(xmas, /Christmas festival is launching very soon — check back shortly/, 'christmas launching-soon copy on 404');
  assert.match(xmas, /isNotDeployed/, 'christmas 404 NOT_FOUND detected as not-yet-deployed');
  assert.match(xmas, /data-xmas-retry>Retry</, 'Retry button on christmas launching state');
  // Config gating: fetched once, cached in sessionStorage, hidden on error/disabled.
  assert.match(xmas, /sessionStorage\.getItem\(CONFIG_CACHE_KEY\)/, 'config read from sessionStorage cache');
  assert.match(xmas, /sessionStorage\.setItem\(CONFIG_CACHE_KEY/, 'config cached in sessionStorage');
  assert.match(xmas, /config\.enabled !== true/, 'festival gated on config.enabled');
  assert.match(xmas, /catch \{ host\.hidden = true; return; \}/, 'homepage promo hidden on config error');
  assert.match(xmas, /festivalState\(config\) !== 'active'\) \{ host\.hidden = true/, 'homepage promo hidden unless active');
  // Nav: drawer/footer/More carry Christmas; bottom nav stays the same 5 tabs.
  const ui = read('assets/js/ui.js');
  assert.ok(NAV.NAV_MORE.some((l) => l.page === 'christmas' && l.href === 'christmas.html'), 'desktop More nav Christmas link');
  assert.ok(NAV.NAV_SECTIONS.some((s) => s.items.some(([label, href]) => label === 'Christmas Festival' && href === 'christmas.html')), 'drawer Christmas link');
  assert.ok(NAV.NAV_FOOTER_GROUPS.some((g) => g.links.some((l) => l.href === 'christmas.html')), 'footer Christmas link');
  assert.equal(NAV.PAGE_TITLES.christmas, 'Christmas Love Festival');
  assert.equal(NAV.NAV_BOTTOM.length, 5, 'bottom nav still 5 tabs');
  assert.equal(NAV.NAV_BOTTOM.map((i) => i.label).join(','), 'Discover,Likes,Messages,Wallet,Profile', 'bottom nav unchanged');
  // Service worker precaches the festival and is bumped.
  const sw = read('sw.js');
  assert.match(sw, /kindmeet-v35/, 'SW bumped to v35');
  assert.match(sw, /assets\/css\/christmas\.css/, 'christmas.css precached');
  assert.match(sw, /assets\/js\/christmas\.js/, 'christmas.js precached');
  assert.match(sw, /'christmas\.html'/, 'christmas.html precached');
});

test('christmas lights and snowfall CSS are festive, subtle and motion-safe', () => {
  const css = read('assets/css/christmas.css');
  for (const token of ['--xmas-green:', '--xmas-red:', '--xmas-gold:', '--xmas-champagne:', '--xmas-warm-white:']) {
    assert.ok(css.includes(token), `palette token ${token}`);
  }
  assert.match(css, /\.xmas-lights \{/, 'string-lights strip');
  for (const bulb of ['.xmas-bulb-1', '.xmas-bulb-2', '.xmas-bulb-3', '.xmas-bulb-4']) {
    assert.ok(css.includes(bulb), `bulb colour ${bulb} (red/green/gold/warm white)`);
  }
  assert.match(css, /@keyframes xmas-twinkle/, 'subtle twinkle animation');
  assert.match(css, /\.xmas-snow \{[^}]*pointer-events: none;/s, 'snowfall never blocks taps');
  assert.match(css, /@keyframes xmas-snowfall/, 'snowfall animation');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.xmas-bulb[^{]*\{ animation: none; \}[^}]*\.xmas-snow \{ display: none; \}/s,
    'reduced motion disables twinkle and snowfall');
  assert.ok(!/\.km-bottom-nav/.test(css), 'christmas.css does not touch the fixed bottom nav');
  const xmas = read('assets/js/christmas.js');
  assert.match(xmas, /xmas-lights/, 'lights markup generated');
  assert.match(xmas, /mountSnow\(\)/, 'snow mounted by christmas.js');
  assert.equal((xmas.match(/mountSnow\(\);/g) || []).length, 2, 'snow only on home promo and festival page');
});

test('christmas bauble decorations are glossy, original and non-blocking', () => {
  const css = read('assets/css/christmas.css');
  const xmas = read('assets/js/christmas.js');
  for (const tone of ['-red', '-green', '-gold']) {
    assert.ok(xmas.includes('radialGradient id="${prefix}' + tone + '"'), `bauble gradient ${tone}`);
  }
  assert.match(xmas, /xmas-bauble/, 'bauble markup');
  assert.match(xmas, /pineCorner/, 'pine branch corners with cones and berries');
  assert.match(xmas, /xmas-gift-decor/, 'gift box decoration');
  assert.match(xmas, /santaHatMarkup/, 'Santa hat on greeting avatar');
  assert.match(xmas, /data-xmas-avatar/, 'greeting avatar slot');
  assert.match(xmas, /\/api\/profile\/photos/, 'real profile photo in greeting');
  assert.ok(!/safaricom|m-pesa|mpesa/i.test(xmas + css), 'no Safaricom branding copied');
  assert.match(css, /\.xmas-decor \{[^}]*pointer-events: none;/s, 'decorations never block taps');
  assert.match(css, /\.xmas-content \{ position: relative; z-index: 1; \}/, 'content above decorations');
  assert.match(css, /@keyframes xmas-sway/, 'gentle bauble sway');
  assert.match(css, /\.xmas-bauble \{[^}]*transform-origin: 50% 0;/s, 'baubles sway from their string');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[^}]*\.xmas-bauble \{ animation: none; \}/s,
    'reduced motion stops bauble sway');
  assert.match(css, /\.xmas-santa-hat \{[^}]*rotate\(-17deg\)/s, 'Santa hat tilted on avatar');
  assert.ok(!/\.km-bottom-nav/.test(css), 'decorations do not touch the fixed bottom nav');
});

test('money limits: deposit $1, withdraw $5, coins from $0.50', async () => {
  const premium = read('assets/js/premium.js');
  assert.match(premium, /Deposit from/, 'deposit minimum copy');
  assert.match(premium, /Withdraw from/, 'withdrawal minimum copy');
  assert.match(premium, /Coins from/, 'coin minimum copy');
  assert.match(premium, /WITHDRAWAL_BELOW_MINIMUM/, 'withdrawal error mapped');
  assert.match(premium, /withdrawalMinCoins/, 'withdrawal min coins from config');
  assert.match(premium, /data-min-coins/, 'client withdrawal validation');
});

test('wallet loading is bounded with wake-up status, retry and honest totals', () => {
  const premium = read('assets/js/premium.js');
  const aurora = read('assets/css/aurora.css');
  // Wallet fetch: 15s timeout through api options, 3 attempts, network/
  // timeout (status 0) only, 2s pause, live attempt status — never the
  // old unbounded Promise.all behind a generic loading card.
  assert.match(premium, /api\('\/api\/wallet', \{ timeoutMs: 15000 \}\)/, 'wallet fetch capped at 15s');
  assert.match(premium, /for \(let attempt = 1; attempt <= 3; attempt \+= 1\)/, 'three wallet attempts');
  assert.match(premium, /error\?\.status !== 0 \|\| attempt === 3/, 'only network/timeout failures retried, HTTP answers are not');
  assert.match(premium, /await pause\(2000\)/, '2s pause between attempts');
  assert.match(premium, /Waking secure server… attempt \$\{attempt\} of 3/, 'wake-up attempt status copy');
  assert.match(premium, /data-km-load-status/, 'loading card has a status element');
  assert.match(premium, /you will not be left loading forever/, 'bounded loading promised honestly');
  assert.ok(!/Promise\.all\(\[\s+api\('\/api\/wallet'\)/.test(premium), 'wallet no longer blocked in an unbounded Promise.all');
  // Config/subscription (and earnings support calls) cannot block the
  // wallet: 10s cap each with honest fallbacks.
  assert.match(premium, /boundedAttempt\(publicConfig\(10000\), 10000\)\.catch\(\(\) => \(\{\}\)\)/, 'config 10s cap with {} fallback');
  assert.match(premium, /api\('\/api\/subscriptions\/me', \{ timeoutMs: 10000 \}\)/, 'subscription 10s cap');
  assert.match(premium, /\.catch\(\(error\) => \(\{ error \}\)\)/, 'subscription {error} fallback');
  assert.match(premium, /api\('\/api\/referrals\/me', \{ timeoutMs: 10000 \}\)/, 'earnings referrals 10s cap');
  assert.match(premium, /api\('\/api\/wallet\/withdrawals', \{ timeoutMs: 10000 \}\)/, 'earnings withdrawals 10s cap');
  // Friendly bounded error with an in-place Retry that re-runs the render.
  assert.match(premium, /did not respond after 3 attempts/, 'bounded wallet error copy');
  assert.match(premium, /data-km-wallet-retry/, 'wallet Retry button');
  assert.match(premium, /bindWakeRetry\(host, 'data-km-wallet-retry', \(\) => renderWallet\(host\)\)/, 'wallet Retry re-runs renderWallet');
  assert.match(premium, /bindWakeRetry\(host, 'data-km-earnings-retry', \(\) => renderEarnings\(host\)\)/, 'earnings Retry re-runs renderEarnings');
  assert.match(premium, /addEventListener\('click'/, 'Retry click is bound, not a page reload');
  // Totals from the history shown (backend returns latest 50 only).
  assert.match(premium, /from your history shown \(latest 50 transactions\)/, 'totals labelled from history shown');
  assert.match(premium, /Total deposits/, 'total deposits shown');
  assert.match(premium, /Total earnings/, 'total earnings shown');
  assert.match(premium, /Total withdrawals/, 'total withdrawals shown');
  assert.match(premium, /type === 'DEPOSIT'/, 'deposits from DEPOSIT type');
  assert.match(premium, /if \(!\(usd > 0\)\) continue/, 'only positive deposits count');
  assert.match(premium, /\/REFERRAL\|REWARD\|EARN\|BONUS\//, 'earnings from referral/reward/earn types');
  assert.match(premium, /\/WITHDRAWAL\//, 'withdrawals from withdrawal types');
  assert.match(premium, /key === 'completed' \? 'Successful'/, 'completed status displays as Successful');
  assert.match(aurora, /\.km-status-completed/, 'Successful chip styled');
  // Premium fintech balance card with Deposit / Withdraw / Send actions.
  assert.match(premium, /km-balance-actions/, 'balance actions row');
  assert.match(premium, /#deposit">Deposit<\/a>/, 'Deposit action');
  assert.match(premium, /earnings\.html#withdraw">Withdraw<\/a>/, 'Withdraw action links to earnings');
  assert.match(premium, /#send-money">Send<\/a>/, 'Send action');
  assert.match(aurora, /\.km-balance \{[^}]*linear-gradient\(135deg, #3d1a33 0%, #6b2d52 55%, #b93d52/s, 'plum-to-rose balance gradient');
  assert.match(aurora, /\.km-totals-row/, 'totals row styled');
  assert.match(aurora, /\.km-wake-loading/, 'wake loading styled');
});

test('footer safety link replaces duplicate email; quick exit clears footer and nav', () => {
  const ui = read('assets/js/ui.js');
  const aurora = read('assets/css/aurora.css');
  const footer = ui.slice(ui.indexOf('function footerMarkup()'), ui.indexOf('function layout('));
  assert.match(footer, /icon\('shield', 15\)\} <a href="\$\{KM_BASE\}safety\.html">Your Safety &amp; Privacy<\/a>/, 'shield safety link to safety.html');
  assert.equal((footer.match(/Kindmeet\.love@gmail\.com/g) || []).length, 2, 'footer email appears once (mailto + label), not duplicated');
  assert.ok(!/icon\('shield'[^<]*<a href="mailto:/.test(footer), 'no shield email line in footer');
  assert.match(aurora, /\.footer \.footer-social \{[^}]*justify-content: flex-start; align-items: center;/s, 'footer social row aligned with brand column');
  // Quick exit: desktop bottom-left, mobile above bottom nav + safe area,
  // below the bottom nav in stacking order, footer clearance padding.
  assert.match(aurora, /\.km-quick-exit \{\s+left: 20px; bottom: 20px; z-index: 60;/, 'quick exit desktop 20px/20px below bottom nav z-index');
  assert.match(aurora, /\.km-quick-exit \{ left: 16px; bottom: calc\(96px \+ env\(safe-area-inset-bottom\)\); \}/, 'quick exit mobile above bottom nav + safe area');
  assert.match(aurora, /\.footer \{ padding-bottom: calc\(90px \+ env\(safe-area-inset-bottom\)\); \}/, 'footer mobile bottom clearance');
  assert.match(aurora, /calc\(84px \+ env\(safe-area-inset-bottom\)\)/, 'footer desktop bottom clearance');
  // Asset version and service worker bumped together.
  assert.match(read('scripts/generate-pages.mjs'), /ASSET_VERSION = '35'/, 'ASSET_VERSION 35');
  assert.match(read('sw.js'), /kindmeet-v35/, 'SW v35');
  assert.match(read('wallet.html'), /assets\/js\/premium\.js\?v=35/, 'wallet page versioned premium.js');
  assert.match(read('earnings.html'), /assets\/css\/aurora\.css\?v=35/, 'earnings page versioned aurora.css');
});

test('phase A: email auth pages, block/report UI, photo manager, admin review', () => {
  const app = read('assets/js/app.js');
  const premium = read('assets/js/premium.js');
  for (const file of ['forgot-password.html', 'reset-password.html', 'verify-email.html']) {
    assert.ok(PAGES.some(([f]) => f === file), `${file} generated`);
    assert.ok(existsSync(join(root, file)), `${file} exists`);
  }
  for (const path of ['/api/auth/forgot-password', '/api/auth/reset-password',
    '/api/auth/verify-email', '/api/auth/verify-email/request']) {
    assert.ok(app.includes(path) || premium.includes(path), `wired ${path}`);
  }
  assert.match(app, /href="forgot-password\.html">Forgot your password\?/, 'login links to forgot password');
  assert.ok(!/Self-service password reset is not available yet/.test(app), 'no stale reset copy');
  assert.match(app, /EMAIL_NOT_CONFIGURED: 'Email is not set up/, 'honest email 503 copy');
  assert.match(app, /tokenFromUrl/, 'emailed token read from fragment');
  assert.match(app, /history\.replaceState/, 'token stripped from address bar');
  // Block/report dialog with categories on profiles and chat.
  assert.match(app, /openSafetyDialog/, 'safety confirm dialog');
  for (const category of ['harassment', 'scam', 'fake', 'inappropriate', 'other']) {
    assert.ok(app.includes(`'${category}'`), `report category ${category}`);
  }
  assert.match(app, /data-action="report"/, 'report buttons wired');
  assert.match(app, /data-action="block"/, 'block buttons wired');
  assert.match(app, /chat-safety/, 'chat safety actions');
  assert.match(app, /chat-blocked-banner/, 'chat blocked banner');
  assert.match(app, /alsoBlock/, 'report can also block');
  // Photo manager: multiple upload with progress, manage/remove/primary.
  assert.match(app, /multiple>/, 'multiple photo picker');
  assert.match(app, /uploadPhotoWithProgress/, 'upload progress via XHR');
  assert.match(app, /xhr\.upload\.addEventListener\('progress'/, 'real upload progress events');
  assert.match(app, /data-photo-action="remove"/, 'photo remove');
  assert.match(app, /Make primary/, 'photo primary');
  assert.match(app, /\/api\/profile\/photos\/order/, 'photo reorder');
  assert.match(app, /Pending review/, 'photo moderation state shown');
  // Admin reports review + photo moderation.
  assert.match(premium, /Reports awaiting review/, 'admin reports section');
  assert.match(premium, /\/review/, 'admin report review endpoint');
  assert.match(premium, /Suspend member/, 'admin suspend action');
  assert.match(premium, /Ban member/, 'admin ban action');
  assert.match(premium, /Photos awaiting moderation/, 'admin photo queue');
  assert.match(premium, /\/api\/admin\/photos\?status=PENDING/, 'admin photo endpoint');
  // Security centre: blocked list + email verification.
  assert.match(premium, /hydrateBlockedList/, 'blocked members hydrate');
  assert.match(premium, /hydrateEmailVerification/, 'email verification hydrate');
});

test('phase B: premium gating UX, deposit methods, referral attribution', () => {
  const app = read('assets/js/app.js');
  const premium = read('assets/js/premium.js');
  const data = read('assets/js/data.js');
  const css = read('assets/css/premium.css');
  // Referral ?ref= captured, persisted, shown in register form, sent.
  assert.match(app, /kindmeet_referral_code/, 'referral code persisted on device');
  assert.match(app, /captureReferralCode/, 'ref param captured on landing');
  assert.match(app, /name="referralCode"/, 'register form referral field');
  assert.match(app, /data\.referralCode = referralCode/, 'referralCode sent on register');
  assert.match(app, /localStorage\.removeItem\(REFERRAL_STORAGE_KEY\)/, 'cleared after register');
  assert.match(app, /INVALID_REFERRAL_CODE/, 'honest invalid-code copy');
  // Premium badge + gating copy.
  assert.match(app, /badge-premium/, 'premium badge rendered');
  assert.match(css, /\.badge-premium/, 'premium badge styled');
  assert.match(app, /PREMIUM_REQUIRED: 'That is a Premium feature/, 'premium-required copy');
  assert.match(app, /DAILY_SWIPE_LIMIT_REACHED/, 'daily limit copy');
  assert.match(app, /See who liked you with Premium/, 'likes upsell for free accounts');
  assert.match(app, /\['Daily swipes', '30 per day', 'Unlimited'\]/, 'honest swipe comparison');
  assert.match(app, /\['See who liked your profile', '—', yes\]/, 'likes premium-only comparison');
  assert.match(data, /30 swipes a day/, 'premium features copy honest');
  // Deposit methods with honest unavailable + approximate KES.
  assert.match(premium, /km-deposit-method/, 'deposit method selector');
  assert.match(premium, /M-Pesa/, 'M-Pesa option shown');
  assert.match(premium, /PesaPal/, 'PesaPal option shown');
  assert.match(premium, /not available yet — it is not configured/, 'honest unavailable state');
  assert.match(premium, /approx\. KES/, 'KES labelled approximate');
  assert.match(premium, /\/api\/payments\/mpesa\/deposits/, 'M-Pesa initiation wired');
  assert.match(premium, /\/verify/, 'server verification polled');
  assert.match(premium, /\/api\/payments\/pesapal\/deposits/, 'PesaPal initiation wired');
  assert.match(premium, /settlePesapalReturn/, 'PesaPal return verified with server');
  assert.match(premium, /pesapal\\\.com/, 'redirect host checked');
  assert.match(css, /\.km-deposit-methods/, 'deposit methods styled');
  // Subscription free/expired handling + admin pricing + referral stats.
  assert.match(premium, /subscription\?\.isPremium/, 'paid state from server isPremium');
  assert.match(premium, /Your Premium has expired/, 'expired copy');
  assert.match(premium, /\/api\/admin\/premium\/config/, 'admin pricing endpoint wired');
  assert.match(premium, /Premium plan prices/, 'admin pricing editor');
  assert.match(premium, /gameCoinsEarned/, 'referral game coins shown');
  assert.match(premium, /Game coins are separate/, 'game/wallet separation copy');
  // Asset version untouched in Phase B.
  assert.match(read('scripts/generate-pages.mjs'), /ASSET_VERSION = '35'/, 'ASSET_VERSION 35');
});

test('Phase C: private admin panel, no admin links in member UI', () => {
  const premium = read('assets/js/premium.js');
  const ui = read('assets/js/ui.js');
  const app = read('assets/js/app.js');
  // Separate admin login route exists and is noindex.
  assert.ok(existsSync(join(root, 'admin/login.html')), 'admin/login.html exists');
  assert.match(read('admin/login.html'), /noindex/, 'admin login noindex');
  assert.match(read('admin/index.html'), /noindex/, 'admin index noindex');
  // No member-facing page or nav links to /admin.
  for (const [file] of PAGES) {
    assert.doesNotMatch(read(file), /href="[^"]*admin\//, `${file} must not link to admin`);
  }
  assert.doesNotMatch(ui, /href:\s*'admin|href=\"[^\"]*admin\//, 'nav has no admin link');
  // Admin login + RBAC-aware dashboard sections.
  assert.match(premium, /\/api\/admin\/login/, 'separate admin login wired');
  assert.match(premium, /\/api\/admin\/me/, 'admin role from server');
  const analyticsUi = read('assets/js/admin-analytics.js');
  assert.match(analyticsUi, /\/api\/admin\/analytics\/overview/, 'analytics wired');
  for (const section of ['Dashboard overview — users', 'Registration analytics',
    'Subscription monitoring', 'Financial analytics', 'Engagement',
    'Geographic analytics', 'Live activity']) {
    assert.ok(analyticsUi.includes(section), `analytics section ${section}`);
  }
  assert.match(premium, /KMAdminAnalytics/, 'analytics mounted from admin console');
  assert.match(premium, /Only the Super Admin can create administrators/, 'super-admin-only copy');
  assert.match(premium, /\/api\/admin\/admins/, 'admin management wired');
  assert.match(premium, /\/api\/admin\/audit-log/, 'audit log wired');
  assert.match(premium, /\/api\/admin\/verification-requests/, 'verification review wired');
  assert.match(premium, /\/api\/admin\/social-posts/, 'social scheduling wired');
  assert.match(premium, /stays queued and nothing was published/, 'honest unconfigured publishing');
  assert.doesNotMatch(app, /href="admin/, 'app has no admin link');
});

test('Phase C: web push settings + service worker push handler', () => {
  const phaseC = read('assets/js/phase-c.js');
  const app = read('assets/js/app.js');
  const sw = read('sw.js');
  assert.match(app, /id="push-settings"/, 'push settings host in Settings');
  assert.match(phaseC, /\/api\/push\/config/, 'push config wired');
  assert.match(phaseC, /pushManager\.subscribe/, 'browser subscribe');
  assert.match(phaseC, /\/api\/push\/subscribe/, 'subscription stored server-side');
  assert.match(phaseC, /\/api\/push\/preferences/, 'category preferences wired');
  assert.match(phaseC, /not available yet/, 'honest unavailable copy');
  assert.match(sw, /addEventListener\('push'/, 'SW push handler');
  assert.match(sw, /addEventListener\('notificationclick'/, 'SW notification click');
  assert.match(sw, /showNotification/, 'SW shows notification');
  for (const [file] of PAGES) {
    assert.match(read(file), /assets\/js\/phase-c\.js\?v=35/, `${file} phase-c.js at v35`);
  }
  assert.match(read('scripts/generate-pages.mjs'), /ASSET_VERSION = '35'/, 'asset version 34');
});

test('Phase C: WebRTC calls + verified badge UI', () => {
  const phaseC = read('assets/js/phase-c.js');
  const app = read('assets/js/app.js');
  assert.match(app, /data-call-kind="voice"/, 'voice call button in chat');
  assert.match(app, /data-call-kind="video"/, 'video call button in chat');
  assert.match(phaseC, /RTCPeerConnection/, 'WebRTC peer connection');
  assert.match(phaseC, /getUserMedia/, 'mic/camera capture');
  for (const event of ['call:offer', 'call:answer', 'call:ice', 'call:end', 'call:reject']) {
    assert.ok(phaseC.includes(event), `signalling ${event}`);
  }
  assert.match(phaseC, /data-call-accept/, 'incoming accept UI');
  assert.match(phaseC, /data-call-reject/, 'incoming reject UI');
  assert.match(phaseC, /\/api\/calls\/config/, 'ICE config from authenticated API');
  assert.doesNotMatch(phaseC, /TURN_CREDENTIAL|turn:[a-z]/, 'no TURN credentials in frontend');
  // Verified badge submission + badge rendering.
  assert.match(app, /id="verification-request"/, 'verification form host');
  assert.match(phaseC, /\/api\/verification/, 'verification submit wired');
  assert.match(app, /badge-verified/, 'verified badge rendered');
  assert.match(app, /record\.isVerified/, 'badge from API serializer');
});

test('Phase C: Kiswahili locale covers main UI, English default', () => {
  const en = JSON.parse(read('locales/en.json'));
  const swLocale = JSON.parse(read('locales/sw.json'));
  assert.deepEqual(Object.keys(swLocale).sort(), Object.keys(en).sort(), 'locale key parity');
  assert.ok(Object.keys(en).length >= 150, 'expanded locale');
  for (const prefix of ['nav.', 'auth.', 'profile.', 'chat.', 'wallet.', 'premium.',
    'notifications.', 'settings.', 'help.', 'safety.', 'call.', 'push.', 'verification.']) {
    assert.ok(Object.keys(swLocale).some((k) => k.startsWith(prefix)), `sw keys ${prefix}`);
  }
  assert.equal(swLocale['nav.messages'], 'Ujumbe');
  assert.equal(swLocale['nav.wallet'], 'Mkoba');
  const i18n = read('assets/js/i18n.js');
  assert.match(i18n, /supported\[stored\] \? stored : 'en'/, 'English default');
  assert.match(read('assets/js/ui.js'), /trLabel/, 'nav labels translate');
  assert.match(read('assets/js/app.js'), /id="language-select"/, 'language selector exists');
});

test('Phase C: game subdomain docs and redirect-ready page', () => {
  const docs = read('docs/GAME_SUBDOMAIN.md');
  assert.match(docs, /game\.kindmeet\.love/);
  assert.match(docs, /CNAME/);
  assert.match(docs, /isaacnyongesa459-jpg\.github\.io/);
  assert.match(docs, /kindmeet-game/);
  const redirect = read('docs/game-subdomain/index.html');
  assert.match(redirect, /https:\/\/kindmeet\.love\/games\.html/);
  assert.equal(read('docs/game-subdomain/CNAME').trim(), 'game.kindmeet.love');
});

test('Phase D: Super Admin analytics UI, exports, print, admin-only', () => {
  const analyticsUi = read('assets/js/admin-analytics.js');
  const analyticsCss = read('assets/css/admin-analytics.css');
  const premium = read('assets/js/premium.js');
  const sw = read('sw.js');
  // Admin-only: module self-gates and no member page links to /admin.
  assert.match(analyticsUi, /dataset\.page !== 'admin'/, 'analytics module admin-gated');
  for (const [file] of PAGES) {
    assert.doesNotMatch(read(file), /href="[^"]*admin\//, `${file} must not link to admin`);
  }
  // Every Phase D endpoint is wired.
  for (const path of ['/api/admin/analytics/overview', '/api/admin/analytics/registrations',
    '/api/admin/analytics/subscriptions', '/api/admin/analytics/financial',
    '/api/admin/analytics/engagement', '/api/admin/analytics/geography',
    '/api/admin/analytics/activity', '/api/admin/analytics/export/']) {
    assert.ok(analyticsUi.includes(path), `wired ${path}`);
  }
  // Honest definitions + date filters + CSV + print/PDF + auto-refresh.
  assert.match(analyticsUi, /seen in last 15 minutes/, 'online definition honest');
  assert.match(analyticsUi, /verified payments only/, 'revenue definition honest');
  assert.match(analyticsUi, /member liabilities, not earnings/, 'deposits not earnings');
  assert.match(analyticsUi, /Apply date filter/, 'date filters');
  assert.match(analyticsUi, /Export CSV/, 'CSV export');
  assert.match(analyticsUi, /Print \/ Save PDF/, 'print/PDF view');
  assert.match(analyticsUi, /Auto-refresh every 30 seconds/, 'activity auto-refresh');
  assert.match(analyticsUi, /setInterval\(refreshActivity, 30000\)/, '30s activity timer');
  assert.match(analyticsCss, /@media print/, 'print stylesheet');
  // Role-gated fetching mirrors server RBAC.
  assert.match(analyticsUi, /can\('SUPER_ADMIN', 'FINANCE'\)/, 'finance sections gated');
  assert.match(analyticsUi, /can\('SUPER_ADMIN', 'MODERATOR', 'SUPPORT'\)/, 'user sections gated');
  // Asset bump: v35 everywhere, new assets precached + versioned.
  assert.match(read('scripts/generate-pages.mjs'), /ASSET_VERSION = '35'/, 'ASSET_VERSION 35');
  assert.match(sw, /kindmeet-v35/, 'SW v35');
  assert.match(sw, /admin-analytics\.js\?v=35/, 'analytics js precached');
  assert.match(sw, /admin-analytics\.css\?v=35/, 'analytics css precached');
  for (const [file] of [...PAGES, ['admin/index.html'], ['admin/login.html']]) {
    assert.match(read(file), /admin-analytics\.js\?v=35/, `${file} analytics js v35`);
    assert.match(read(file), /admin-analytics\.css\?v=35/, `${file} analytics css v35`);
  }
  assert.match(premium, /id="admin-analytics"/, 'analytics host in admin console');
});

test('Chat completeness: unread, presence, typing, read receipts, emoji, images', () => {
  const app = read('assets/js/app.js');
  const ui = read('assets/js/ui.js');
  const css = read('assets/css/aurora.css');
  const premium = read('assets/js/premium.js');

  // Conversation list: per-conversation unread badge (99+ cap),
  // presence dot + Online/Last seen, photo preview, timestamp.
  assert.match(app, /c\.unreadCount/, 'unreadCount per conversation');
  assert.match(app, /otherPresence/, 'otherPresence consumed');
  assert.match(app, /'Online'/, 'Online presence text');
  assert.match(app, /Last seen \$\{seen\}/, 'Last seen presence text');
  assert.match(app, /presence-dot/, 'presence dot rendered');
  assert.match(app, /📷 Photo/, 'image preview in conversation list');
  assert.match(app, /unread-badge/, 'unread badge in conversation list');
  assert.match(app, /> 99 \? '99\+'/, 'unread badge capped at 99+');
  assert.match(app, /chat-timestamp/, 'conversation timestamp');
  assert.match(app, /totalUnread/, 'totalUnread consumed');

  // Thread: header presence, typing indicator + emit/listen,
  // presence/read socket events, mark-read on open + incoming.
  assert.match(app, /id="chat-presence"/, 'presence in chat header');
  assert.match(app, /id="chat-typing"/, 'typing indicator element');
  assert.match(app, /is typing…/, 'typing indicator copy');
  assert.match(app, /emitTyping\('typing:start'\)/, 'typing:start emitted');
  assert.match(app, /emitTyping\('typing:stop'\)/, 'typing:stop emitted');
  assert.match(app, /now - lastTypingEmitAt >= 2000/, 'typing:start throttled');
  assert.match(app, /addEventListener\('blur', stopTyping\)/, 'typing:stop on blur');
  assert.match(app, /chatSocket\.on\('typing:update'/, 'typing:update listened');
  assert.match(app, /chatSocket\.on\('presence:update'/, 'presence:update listened');
  assert.match(app, /chatSocket\.on\('message:read'/, 'message:read listened');
  assert.match(app, /chatSocket\.on\('message:new'/, 'message:new listened');
  assert.match(app, /\/api\/messages\/conversations\/\$\{encodeURIComponent\(conversationId\)\}\/read/, 'POST read endpoint');
  assert.match(app, /markConversationRead\(conversationId\);/, 'mark read on open/incoming');

  // Read receipts on own bubbles, updated live; date+time stamps.
  assert.match(app, /✓ Sent/, 'sent receipt');
  assert.match(app, /✓✓ Read/, 'read receipt');
  assert.match(app, /applyReadReceipts/, 'receipts update live on message:read');
  assert.match(app, /formatChatTimestamp/, 'date+time formatting helper');
  assert.match(app, /day: 'numeric', month: 'short', year: 'numeric'/, 'timestamp includes date');

  // Emoji picker inserts into the composer.
  assert.match(app, /data-chat-emoji-toggle/, 'emoji picker button');
  assert.match(app, /id="chat-emoji-panel"/, 'emoji panel');
  assert.match(app, /CHAT_EMOJIS/, 'common emoji set');
  assert.match(app, /data-emoji=/, 'emoji choices rendered');

  // Image sharing: https URL attach with caption; safe rendering;
  // honest note that device upload is unavailable in chat (profile
  // uploads are moderated, not reused).
  assert.match(app, /data-chat-image-toggle/, 'attach button');
  assert.match(app, /name="imageUrl"/, 'image URL field');
  assert.match(app, /Share a photo by image link/, 'image sharing labelled');
  assert.match(app, /safeChatImageUrl/, 'https-only image validation');
  assert.match(app, /parsed\.protocol === 'https:'/,'https protocol enforced');
  assert.match(app, /\{ body, imageUrl \}/, 'sends imageUrl with caption body');
  assert.match(app, /className = 'chat-image'/, 'image messages render as img');
  assert.match(app, /not available in chat yet/, 'honest upload limitation copy');

  // Bottom-nav Messages unread badge in ui.js.
  assert.match(ui, /data-messages-unread/, 'bottom nav badge element');
  assert.match(ui, /\/api\/messages\/unread-count/, 'unread-count fetched');
  assert.match(ui, /> 99 \? '99\+'/, 'bottom nav badge capped at 99+');
  assert.match(ui, /setInterval\(\(\) => \{\s*if \(!document\.hidden\) refreshMessagesUnreadBadge\(true\);/, 'periodic unread refresh');
  assert.match(ui, /window\.KindMeetUnread/, 'badge sync bridge for app.js');

  // Admin: view reported conversation, read-only.
  assert.match(premium, /View reported conversation/, 'admin conversation button');
  assert.match(premium, /\/api\/admin\/reports\/\$\{encodeURIComponent\(row\.dataset\.reportId\)\}\/conversation/, 'admin conversation endpoint');
  assert.match(premium, /read-only/, 'admin conversation read-only');

  // Styles + asset bump.
  for (const cls of ['.presence-dot', '.unread-badge', '.km-nav-badge', '.chat-typing',
    '.chat-emoji-panel', '.chat-image-panel', '.chat-image', '.chat-receipt',
    '.km-report-conversation']) {
    assert.ok(css.includes(cls), `css ${cls}`);
  }
  assert.match(read('scripts/generate-pages.mjs'), /ASSET_VERSION = '35'/, 'ASSET_VERSION 35');
  assert.match(read('sw.js'), /kindmeet-v35/, 'SW kindmeet-v35');
  assert.match(read('sw.js'), /assets\/js\/app\.js\?v=35/, 'app.js v35 precached');
  for (const [file] of [...PAGES, ['admin/index.html'], ['admin/login.html']]) {
    assert.match(read(file), /assets\/js\/app\.js\?v=35/, `${file} app.js v35`);
    assert.match(read(file), /assets\/js\/ui\.js\?v=35/, `${file} ui.js v35`);
  }
});

test('five languages: fr/ar/ur locales, RTL, timezone hint, selectors, preference sync', () => {
  const i18n = read('assets/js/i18n.js');
  const app = read('assets/js/app.js');
  const ui = read('assets/js/ui.js');
  const en = JSON.parse(read('locales/en.json'));
  const swLocale = JSON.parse(read('locales/sw.json'));
  assert.deepEqual(Object.keys(swLocale).sort(), Object.keys(en).sort(), 'en/sw key parity exact');
  for (const key of ['translate.seeTranslation', 'translate.seeOriginal', 'translate.translated',
    'translate.translating', 'translate.failed', 'translate.autoChat', 'translate.signIn',
    'language.french', 'language.arabic', 'language.urdu', 'language.selectorLabel']) {
    assert.ok(en[key] && swLocale[key], `${key} in en+sw`);
  }
  // Supported set with native labels; ar/ur are RTL.
  for (const label of ['English', 'Kiswahili', 'Français', 'العربية', 'اردو']) assert.ok(i18n.includes(label), label);
  assert.match(i18n, /const RTL = \['ar', 'ur'\]/, 'ar+ur RTL');
  assert.match(i18n, /document\.documentElement\.dir = RTL\.includes\(code\) \? 'rtl' : 'ltr'/, 'dir switching');
  for (const code of ['fr', 'ar', 'ur']) {
    assert.match(i18n, new RegExp(`locales/${code}\\.json`), `${code} locale file wired`);
    assert.match(read('sw.js'), new RegExp(`locales/${code}\\.json`), `${code} precached`);
    const locale = JSON.parse(read(`locales/${code}.json`));
    for (const prefix of ['nav.', 'language.', 'auth.', 'chat.', 'profile.', 'common.', 'translate.']) {
      assert.ok(Object.keys(locale).some((k) => k.startsWith(prefix)), `${code} keys ${prefix}`);
    }
    for (const key of ['settings.title', 'wallet.title', 'premium.title', 'notifications.title', 'help.title', 'safety.title']) {
      assert.ok(locale[key], `${code} ${key}`);
    }
    for (const key of Object.keys(locale)) assert.ok(key in en, `${code} key ${key} exists in en`);
  }
  // Regional detection: browser languages + timezone hint, no IP/GPS.
  assert.match(i18n, /navigator\.languages/, 'browser language list');
  assert.match(i18n, /Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone/, 'timezone hint');
  for (const zone of ['Africa/Nairobi', 'Africa/Dar_es_Salaam', 'Europe/Paris', 'Africa/Cairo', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Karachi']) {
    assert.ok(i18n.includes(`'${zone}'`), `timezone ${zone}`);
  }
  assert.ok(!/ipapi|geolocation\.getCurrentPosition/.test(i18n), 'no IP lookup or GPS prompt');
  assert.match(i18n, /EXPLICIT_KEY\) === '1' \|\| serverApplied/, 'never suggest over an explicit/server choice');
  assert.match(i18n, /DISMISSED_KEY\) === code/, 'dismissal respected');
  const countries = JSON.parse(read('assets/js/country-languages.json'));
  for (const code of ['EG', 'PK', 'MA', 'DZ', 'TN', 'SN', 'CI', 'CM', 'CD', 'AO', 'MZ']) {
    assert.ok(countries.find((row) => row.code === code), `country ${code}`);
  }
  assert.ok(countries.find((row) => row.code === 'PK').official.includes('ur'), 'PK -> ur');
  assert.ok(countries.find((row) => row.code === 'EG').official.includes('ar'), 'EG -> ar');
  assert.ok(countries.find((row) => row.code === 'SN').official.includes('fr'), 'SN -> fr');
  // Selectors: Settings (5 options) and nav drawer.
  for (const option of ['<option value="en">', '<option value="sw">Kiswahili</option>',
    '<option value="fr">Français</option>', '<option value="ar">العربية</option>', '<option value="ur">اردو</option>']) {
    assert.ok(app.includes(option), `settings option ${option}`);
  }
  assert.match(ui, /id="drawer-language-select"/, 'drawer language selector');
  assert.match(ui, /data-language-select/, 'drawer selector hook');
  assert.match(ui, /KINDMEET_I18N\?\.setLanguage\(select\.value\)/, 'drawer selector switches language');
  // Account preference sync both ways, defensive shapes, silent failure.
  assert.match(i18n, /\/api\/profile\/preferences/, 'preferences endpoint');
  assert.match(i18n, /method: 'PUT'/, 'preference PUT on explicit switch');
  assert.match(i18n, /preferredLanguage: code/, 'preference body');
  assert.match(i18n, /result\?\.preferences\?\.preferredLanguage/, 'nested preference shape');
  assert.match(i18n, /result\?\.preferredLanguage/, 'flat preference shape');
  assert.match(i18n, /kindmeet_language/, 'local persistence key kept');
});

test('See translation: bios, wishes, chat, auto-translate toggle, honest failure', () => {
  const i18n = read('assets/js/i18n.js');
  const app = read('assets/js/app.js');
  const xmas = read('assets/js/christmas.js');
  assert.match(i18n, /\/api\/translate/, 'translate endpoint');
  assert.match(i18n, /async function translateText\(text, target = active/, 'translateText helper, current language default');
  assert.match(i18n, /result\.translated !== true/, 'server fallback treated as failure');
  assert.match(i18n, /hasSessionHint\(\)\) return null/, 'guests get null');
  assert.match(i18n, /translate\.signIn/, 'guest sign-in hint');
  assert.match(i18n, /translate\.failed/, 'honest failure note, original kept');
  assert.match(i18n, /translate\.translating/, 'loading state');
  assert.match(i18n, /translate\.translated/, 'Translated label');
  assert.match(i18n, /data-km-translate/, 'reusable toggle control');
  assert.match(i18n, /textEl\.textContent = translatedText/, 'textContent rendering preserves emojis');
  // Profile card + detail bios and Christmas wishes are translatable.
  assert.ok((app.match(/data-km-translatable/g) || []).length >= 2, 'bio containers in app.js');
  assert.match(app, /class="muted bio" data-km-translate-text/, 'card bio translatable');
  assert.match(app, /class="detail-bio" data-km-translate-text/, 'detail bio translatable');
  assert.match(xmas, /data-km-translatable/, 'wish container translatable');
  assert.match(xmas, /xmas-wish-text" data-km-translate-text/, 'wish text translatable');
  // Chat: per-message control, auto-translate setting + in-memory cache.
  assert.match(app, /createTranslateControl/, 'chat message translate control');
  assert.match(app, /kindmeet_auto_translate_chat/, 'auto-translate storage key');
  assert.match(app, /data-auto-translate-chat/, 'auto-translate toggle rendered');
  assert.match(app, /chatTranslationCache = new Map\(\)/, 'chat translation cache');
  assert.match(app, /if \(!mine && message\.body && autoTranslateChatOn\(\)\) autoTranslateBubble/, 'incoming auto-translate');
  assert.match(app, /translate\.autoChat/, 'auto-translate label key');
  // Version 34 everywhere.
  assert.match(read('scripts/generate-pages.mjs'), /ASSET_VERSION = '35'/, 'ASSET_VERSION 35');
  assert.match(read('sw.js'), /kindmeet-v35/, 'SW kindmeet-v35');
  assert.match(read('index.html'), /assets\/js\/i18n\.js\?v=35/, 'generated pages v35');
});

test('community stats, discover members, notification bell', () => {
  const app = read('assets/js/app.js');
  const ui = read('assets/js/ui.js');
  const premium = read('assets/js/premium.js');
  // Real stats from the API, hidden on error — never fabricated.
  assert.match(app, /\/api\/community\/stats/, 'community stats endpoint');
  assert.match(app, /communityStatsMarkup/, 'stats section component');
  assert.match(app, /hydrateCommunityStats/, 'stats hydration');
  // Server-side member discovery with cursor pagination.
  assert.match(app, /\/api\/discover\/members/, 'members endpoint');
  assert.match(app, /IntersectionObserver/, 'infinite scroll');
  assert.match(app, /loading="lazy"/, 'lazy profile images');
  // Notification bell + unread badge + page filters/delete.
  assert.match(ui, /data-notifications-unread/, 'bell badge');
  assert.match(ui, /\/api\/notifications\/unread-count/, 'unread count endpoint');
  assert.match(ui, /KindMeetNotifications/, 'bell refresh API');
  assert.match(premium, /filter=/, 'notification filters');
  assert.match(premium, /method: 'DELETE'/, 'notification delete');
  // Hide online status preference.
  assert.match(app, /hideOnlineStatus/, 'hide online status toggle');
  // Locale parity for the new keys.
  const en = JSON.parse(read('locales/en.json'));
  const sw = JSON.parse(read('locales/sw.json'));
  assert.deepEqual(Object.keys(sw).sort(), Object.keys(en).sort(), 'en/sw key parity');
});

test('registration tracking: member counter + admin user management', () => {
  const app = read('assets/js/app.js');
  const premium = read('assets/js/premium.js');
  const analytics = read('assets/js/admin-analytics.js');
  assert.match(app, /memberCounterMarkup/, 'public member counter');
  assert.match(app, /stats\.joinPeople/, 'exact-count join wording');
  assert.match(app, /data-member-counter/, 'counter section');
  assert.doesNotMatch(app, /2,500/, 'no example/fake member number');
  assert.match(premium, /adminUsersSection/, 'user management section');
  assert.match(premium, /name, email or user ID/, 'search by name/email/ID');
  assert.match(premium, /Reported accounts/, 'reported view');
  assert.match(premium, /Blocked accounts/, 'blocked view');
  assert.match(premium, /data-user-status="SUSPENDED"/, 'suspend action');
  assert.match(premium, /data-user-status="ACTIVE"/, 'restore action');
  assert.match(analytics, /Total registered users/, 'registered card');
  assert.match(analytics, /Unverified/, 'unverified card');
  const en = JSON.parse(read('locales/en.json'));
  const sw = JSON.parse(read('locales/sw.json'));
  assert.deepEqual(Object.keys(sw).sort(), Object.keys(en).sort(), 'en/sw parity');
});
