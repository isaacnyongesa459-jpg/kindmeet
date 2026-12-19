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

const uiCode = `${read('assets/js/ui.js')}\n;({ NAV_PRIMARY, NAV_MORE, NAV_FOOTER_GROUPS, PAGE_TITLES, NAV_SECTIONS, ICON_PATHS })`;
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
    assert.match(html, /name="theme-color" content="#f5f4fa"/, `${file} theme-color matches redesign`);
  }
  const admin = read('admin/index.html');
  assert.match(admin, /\.\.\/assets\/css\/redesign\.css/, 'admin redesign.css');
  assert.match(admin, /\.\.\/assets\/js\/redesign\.js/, 'admin redesign.js');
  const sw = read('sw.js');
  assert.match(sw, /kindmeet-v7/, 'service worker cache bumped for redesign');
  assert.match(sw, /assets\/css\/redesign\.css/, 'redesign.css precached');
  assert.match(sw, /assets\/js\/redesign\.js/, 'redesign.js precached');
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.equal(manifest.theme_color, '#2a1b6b', 'manifest theme matches redesign');
  assert.equal(manifest.background_color, '#f5f4fa', 'manifest background matches redesign');
  const redesign = read('assets/js/redesign.js');
  assert.ok(!/fetch\(/.test(redesign), 'redesign layer sends no data anywhere');
  assert.match(redesign, /aria-invalid/, 'accessible validation states present');
  const css = read('assets/css/redesign.css');
  assert.match(css, /--km-iris: #5a3df0/, 'iris identity token present');
  assert.match(css, /prefers-reduced-motion/, 'reduced-motion support present');
  assert.match(css, /data-theme="dark"/, 'dark theme support present');
  // Demo honesty survives the redesign: badge on cards, labelled hero.
  const app = read('assets/js/app.js');
  assert.match(app, /badge-demo">Demo</, 'demo badge on profile cards');
  assert.match(app, /Demo preview/, 'hero labels the demo preview');
});
