const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
const worker = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');

test('PWA manifest has standalone display and local relative scope/start URL', () => {
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.start_url, './index.html');
  assert.ok(manifest.name.includes('KindMeet'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512'));
  assert.ok(manifest.icons.some((icon) => icon.purpose === 'maskable'));
  for (const icon of manifest.icons) {
    assert.ok(!/^https?:/i.test(icon.src));
    assert.ok(fs.existsSync(path.join(root, icon.src.replace(/^\.\//, ''))), `Missing ${icon.src}`);
  }
});

test('service worker caches local app routes and scopes fetches to its registration', () => {
  assert.match(worker, /self\.registration\.scope/);
  assert.match(worker, /request\.mode === 'navigate'/);
  assert.match(worker, /ignoreSearch:\s*true/);
  assert.match(worker, /offline\.html/);
  assert.match(worker, /clients\.claim/);
  assert.doesNotMatch(worker, /https?:\/\/|\/api\/|pushManager|PushManager/);
  assert.match(worker, /notifications\.html/);
});

test('every website page has local manifest, Apple touch icon and mobile web-app metadata', () => {
  const htmlFiles = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '.git') continue;
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.name.endsWith('.html') && entry.name !== 'offline.html') htmlFiles.push(target);
    }
  }
  visit(root);
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /rel=["']manifest["']/i, `${file} has no manifest link`);
    assert.match(html, /apple-touch-icon/i, `${file} has no Apple touch icon`);
    assert.match(html, /apple-mobile-web-app-capable/i, `${file} has no Apple web-app metadata`);
  }
});

test('offline page clearly describes cached local activity without implying message delivery', () => {
  const offline = fs.readFileSync(path.join(root, 'offline.html'), 'utf8');
  assert.match(offline, /Offline preview/i);
  assert.match(offline, /not delivered to another person/i);
});


test('local PWA icon files match their declared pixel dimensions', () => {
  const expected = new Map([
    ['assets/images/kindmeet-192.png', [192, 192]],
    ['assets/images/kindmeet-512.png', [512, 512]],
    ['assets/images/kindmeet-maskable-512.png', [512, 512]],
    ['assets/images/apple-touch-icon.png', [180, 180]],
  ]);
  for (const [name, [width, height]] of expected) {
    const image = fs.readFileSync(path.join(root, name));
    assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${name} is a PNG`);
    assert.equal(image.readUInt32BE(16), width, `${name} width`);
    assert.equal(image.readUInt32BE(20), height, `${name} height`);
  }
});

test('service worker precache entries are unique and resolve to repository files', () => {
  const section = worker.match(/const APP_SHELL = \[([\s\S]*?)\];/);
  assert.ok(section, 'APP_SHELL is declared');
  const urls = [...section[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.equal(new Set(urls).size, urls.length, 'no duplicate cache requests');
  for (const url of urls) {
    assert.ok(url.startsWith('./'), `Expected repository-relative URL: ${url}`);
    assert.ok(fs.existsSync(path.join(root, url.replace(/^\.\//, ''))), `Missing service-worker precache target: ${url}`);
  }
});
