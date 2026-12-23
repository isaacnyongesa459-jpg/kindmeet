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

test('pages stay visible before JavaScript and show a fallback message', () => {
  for (const [file] of PAGES) {
    const html = read(file);
    assert.match(html, /If this message stays on screen, the app scripts did not start\./, `${file} startup fallback`);
  }
  assert.doesNotMatch(read('assets/css/site.css'), /body:not\(\.page-ready\)\s+#app\s*\{[^}]*opacity:\s*0/s);
  assert.match(read('assets/js/app.js'), /KindMeet failed to initialize:/, 'boot failures are caught and reported');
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

test('demo profile photos exist and ids are unique', () => {
  const data = `${read('assets/js/data.js')}\n;({ demoProfiles, demoMatches, demoLikesYou, demoEvents, demoStores, demoProfileById: (id) => demoProfiles.find((p) => p.id === id) })`;
  const D = vm.runInNewContext(data, {});
  const ids = new Set();
  for (const p of D.demoProfiles) {
    assert.ok(!ids.has(p.id), `duplicate ${p.id}`);
    ids.add(p.id);
    assert.ok(existsSync(join(root, p.profile.photo)), p.profile.photo);
    assert.ok(p.profile.bio && p.profile.interests.length && p.profile.city, `${p.id} demo fields`);
  }
  for (const id of [...D.demoMatches.map((m) => m.profileId), ...D.demoLikesYou]) assert.ok(D.demoProfileById(id), `unknown profile ${id}`);
  assert.ok(D.demoEvents.length >= 4 && D.demoStores.length >= 4);
});

test('service worker precache lists existing files', () => {
  const sw = read('sw.js');
  const core = sw.match(/const CORE = \[([\s\S]*?)\];/)[1];
  const prefetch = sw.match(/const PREFETCH = \[([\s\S]*?)\];/)[1];
  for (const [, path] of (core + ',' + prefetch).matchAll(/'([^']+)'/g)) {
    if (path === './') continue;
    assert.ok(existsSync(join(root, path)), `sw cache missing ${path}`);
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
  assert.match(runtime, /AbortController/);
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
  assert.match(app, /Kiswahili — preview/);
  assert.match(app, /some content may remain in English/);
  assert.match(app, /kindmeet:language/);
});


test('categorized sidebar uses existing routes, covers requested sections, and labels demo services', () => {
  const sectionNames = NAV.NAV_SECTIONS.map((section) => section.title);
  for (const title of ['Main', 'Connect & Communicate', 'Explore KindMeet', 'Premium Experience', 'KindMeet Marketplace', 'Safety & Trust', 'Account', 'Preferences', 'Support']) assert.ok(sectionNames.includes(title), title);
  for (const section of NAV.NAV_SECTIONS) for (const [label, href, glyph] of section.items) {
    assert.ok(label && glyph && NAV.ICON_PATHS[glyph], `${section.title}: icon ${glyph}`);
    const file = href.split('?')[0].split('#')[0];
    assert.ok(existsSync(join(root, file)), `${label} -> ${href}`);
  }
  assert.ok(NAV.NAV_SECTIONS.some((section) => section.items.some((item) => item[3] === 'Not connected')));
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
  assert.match(app, /notifications are not connected/i);
  assert.match(app, /currency \(demo prices stay in USD\)/i);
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
    assert.match(html, /name="theme-color" content="#fafafa"/, `${file} theme-color matches refined layer`);
    assert.match(html, /assets\/css\/refined\.css/, `${file} refined.css`);
    assert.ok(html.indexOf('assets/css/refined.css') > html.indexOf('assets/css/premium.css'), `${file} refined.css loads last`);
  }
  const admin = read('admin/index.html');
  assert.match(admin, /\.\.\/assets\/css\/redesign\.css/, 'admin redesign.css');
  assert.match(admin, /\.\.\/assets\/js\/redesign\.js/, 'admin redesign.js');
  const sw = read('sw.js');
  assert.match(sw, /kindmeet-v11/, 'service worker cache bumped for API integration');
  assert.match(sw, /assets\/css\/refined\.css/, 'refined.css precached');
  assert.match(sw, /assets\/css\/redesign\.css/, 'redesign.css precached');
  assert.match(sw, /assets\/js\/redesign\.js/, 'redesign.js precached');
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.theme_color, '#18181b', 'manifest theme matches refined layer');
  assert.equal(manifest.background_color, '#fafafa', 'manifest background matches refined layer');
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
  assert.match(css, /prefers-reduced-motion/, 'reduced-motion support present');
  assert.match(css, /data-theme="dark"/, 'dark theme support present');
  // Demo honesty survives the redesign: badge on cards, labelled hero.
  const app = read('assets/js/app.js');
  assert.match(app, /badge-demo">Demo</, 'demo badge on profile cards');
  assert.match(app, /Demo preview/, 'hero labels the demo preview');
});

test('premium demo layer ships wallet/earnings/referrals/notifications/security/help, honestly labelled', () => {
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
  assert.ok(!/fetch\(/.test(premium), 'premium layer sends no data anywhere');
  assert.match(premium, /kindmeet_wallet_v1/, 'demo wallet persists locally');
  assert.match(premium, /kindmeet_notifications_v1/, 'notifications persist locally');
  assert.match(premium, /kindmeet_security_v1/, 'security state persists locally');
  assert.match(premium, /Demo only|DEMO ONLY|demo only/, 'demo labelling present');
  for (const method of ['M-Pesa', 'Airtel Money', 'Visa', 'Mastercard']) assert.match(premium, new RegExp(method), method);
  assert.match(premium, /never ask for a phone number, card number, PIN/i, 'no real credential collection');
  assert.ok(!/name="(card|pin|cvv)"/i.test(premium), 'no card/PIN fields');
  assert.match(premium, /123456/, 'demo verification code labelled');
  assert.match(premium, /beforeinstallprompt/, 'install prompt handled');
  assert.match(premium, /Français/, 'French preview option');
  assert.match(premium, /العربية/, 'Arabic preview option');
  assert.match(premium, /km-compat-badge/, 'compatibility badges');
  assert.match(premium, /km-scam-banner/, 'scam-warning banner in messages');
  assert.match(premium, /Password strength/, 'password strength meter');
  assert.match(premium, /MutationObserver/, 'premium pages render after app boot');
  // Nav exposes the new pages and every nav target exists.
  const labels = [...NAV.NAV_PRIMARY, ...NAV.NAV_MORE].map((l) => l.label);
  for (const label of ['Wallet', 'Notifications', 'Security', 'Help']) assert.ok(labels.includes(label), `nav ${label}`);
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.ok(manifest.shortcuts.some((s) => s.url.includes('wallet.html')), 'wallet shortcut');
  assert.ok(manifest.shortcuts.some((s) => s.url.includes('notifications.html')), 'notifications shortcut');
});

test('party rooms and games layer ships, is demo-labelled and reuses the wallet', () => {
  for (const [file] of PAGES) {
    const html = read(file);
    assert.match(html, /assets\/css\/party\.css/, `${file} party.css`);
    assert.match(html, /assets\/js\/party\.js/, `${file} party.js`);
    assert.ok(html.indexOf('assets/js/party.js') > html.indexOf('assets/js/premium.js'), `${file} party.js loads after premium.js`);
  }
  assert.ok(PAGES.some(([f, k]) => f === 'games.html' && k === 'games'), 'games page generated');
  assert.ok(existsSync(join(root, 'games.html')), 'games.html exists');
  // Bottom navigation: Home, Discover, Games, Messages, Profile.
  assert.equal(NAV.NAV_BOTTOM.map((i) => i.label).join(','), 'Home,Discover,Games,Messages,Profile');
  for (const item of NAV.NAV_BOTTOM) {
    assert.ok(existsSync(join(root, item.href)), `${item.label} -> ${item.href}`);
    assert.ok(NAV.ICON_PATHS[item.glyph], `bottom nav icon ${item.glyph}`);
  }
  assert.match(read('assets/js/ui.js'), /km-bottom-nav/, 'bottom nav rendered in shell');
  assert.ok([...NAV.NAV_PRIMARY].some((l) => l.label === 'Games' && l.href === 'games.html'), 'primary nav Games');
  const sw = read('sw.js');
  assert.match(sw, /assets\/css\/party\.css/, 'party.css precached');
  assert.match(sw, /assets\/js\/party\.js/, 'party.js precached');
  assert.match(sw, /games\.html/, 'games.html prefetched');
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.ok(manifest.shortcuts.some((s) => s.url.includes('games.html')), 'games shortcut');
  const party = read('assets/js/party.js');
  assert.ok(!/fetch\(/.test(party), 'party layer sends no data anywhere');
  assert.match(party, /kindmeet_party_v1/, 'party state persists locally');
  assert.match(party, /kindmeet_wallet_v1/, 'reuses existing demo wallet, no duplicate wallet');
  assert.match(party, /Demo only|DEMO/, 'demo labelling present');
  assert.match(party, /no audio is sent or received/i, 'no fake real-voice claim');
  assert.match(party, /18\+ only/, 'age restriction notice');
  for (const game of ['ludo', 'chess', 'trivia', 'cards', 'word', 'number']) {
    assert.match(party, new RegExp(`id: "${game}"`), `game ${game}`);
  }
  assert.match(party, /chessLegal/, 'chess legal-move engine');
  assert.match(party, /ludoMovable/, 'ludo move rules');
  assert.match(party, /claimedRewards/, 'duplicate-reward protection');
  assert.match(party, /community guidelines/i, 'community guidelines');
  assert.ok(!/SUPABASE_SERVICE_ROLE|ZEGOCLOUD_SERVER_SECRET|CLOUDINARY_API_SECRET/.test(party), 'no secrets in frontend');
  const docs = read('docs/PARTY_GAMES.md');
  for (const term of ['Supabase', 'ZEGOCLOUD', 'Cloudinary', 'SUPABASE_SERVICE_ROLE_KEY', 'ZEGOCLOUD_SERVER_SECRET']) {
    assert.match(docs, new RegExp(term), `docs ${term}`);
  }
  const app = read('assets/js/app.js');
  assert.match(app, /games: \(\) => layout/, 'render map covers games');
});

test('frontend is connected to the Singapore API with secure token handling', () => {
  const config = read('assets/js/config.js');
  assert.match(config, /apiBase: 'https:\/\/kindmeet-api-sg\.onrender\.com'/, 'apiBase points at live Singapore API');
  const app = read('assets/js/app.js');
  // Real endpoints wired, matching backend response shapes.
  for (const path of ['/api/discover', '/api/discover/matches', '/api/discover/swipes', '/api/messages/conversations', '/api/profile/me', '/api/auth/refresh']) {
    assert.ok(app.includes(path), `wired ${path}`);
  }
  assert.match(app, /SUPERLIKE/, 'swipe enum matches backend zod schema');
  assert.ok(!/SUPER_LIKE/.test(app), 'no invalid swipe enum');
  // Access token memory-only; refresh via httpOnly cookie; one 401 retry.
  assert.ok(!/localStorage\.setItem\([^)]*accessToken/.test(app), 'access token never persisted');
  assert.match(app, /credentials: 'include'/, 'refresh cookie sent');
  assert.match(app, /error\.status === 401/, '401 refresh-retry present');
  assert.match(app, /Waking the KindMeet server/, 'cold-start notice present');
  // Socket.IO realtime with graceful fallback.
  assert.match(app, /window\.io\(API_BASE/, 'socket.io client connects with auth token');
  assert.match(app, /conversation:join/, 'joins conversation room');
  assert.match(app, /message:new/, 'listens for realtime messages');
  assert.match(app, /refresh automatically every 15 seconds/, 'polling fallback labelled');
  for (const [file] of PAGES) {
    assert.match(read(file), /cdn\.socket\.io\/4\.8\.1\/socket\.io\.min\.js/, `${file} socket.io client`);
  }
  // Demo separation: guests/demo keep labelled demo; real likes list honest.
  assert.match(app, /isRealMember/, 'real-member branch separate from demo');
  assert.match(app, /Likes list is not available yet/, 'no fake real likes list');
  assert.match(app, /badge-demo">Demo</, 'demo badge retained');
  // render.yaml matches the live Singapore service.
  const yaml = read('render.yaml');
  assert.match(yaml, /name: kindmeet-api-sg/, 'service name');
  assert.match(yaml, /region: singapore/, 'same region as kindmeet-db');
  assert.match(yaml, /fromDatabase:/, 'database injected by Render');
});
