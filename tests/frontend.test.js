const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'login.html'), 'utf8');

test('frontend contains no backend routes or network clients', () => {
  assert.doesNotMatch(app, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|\/api\/|apiBase|KINDMEET_CONFIG/);
  assert.doesNotMatch(app, /The KindMeet API is not connected|API connection needed|NETWORK_UNAVAILABLE/);
});

test('sign-in and account creation accept arbitrary input without retaining credentials', () => {
  assert.match(app, /id="email" name="email" type="text" autocomplete="off"/);
  assert.match(app, /id="password" name="password" type="password" autocomplete="off"/);
  assert.match(app, /any input, including blank fields, is accepted/i);
  const start = app.indexOf('function submitAuth(form) {');
  const end = app.indexOf('  function profileCard', start);
  const authHandler = app.slice(start, end);
  assert.match(authHandler, /state\.user = \{ id: `local-/);
  assert.match(authHandler, /Sign-in text and password are intentionally ignored/);
  assert.doesNotMatch(authHandler, /form\.reportValidity|email\s*:\s*email|password\s*:\s*password|localStorage\.setItem/);
  const formStart = app.indexOf('function authForm(type) {');
  const formEnd = app.indexOf('function submitAuth(form)', formStart);
  const authForms = app.slice(formStart, formEnd);
  assert.doesNotMatch(authForms, /required|minlength|maxlength|Registration is limited|consentToTerms|birthDate|18 and over/);
});

test('login page loads the static app and not an API configuration script', () => {
  assert.match(html, /assets\/js\/app\.js/);
  assert.doesNotMatch(html, /config\.js|apiBase/);
});

test('Preview checkout has no card fields or payment gateway integration', () => {
  assert.match(app, /no payment is taken/i);
  assert.doesNotMatch(app, /cardNumber|paymentMethod|stripe|checkout\.com|name=["'](?:card|cvv|cvc)["']/i);
});

test('local login session is restored from localStorage after a page refresh', () => {
  const storageKey = 'kindmeet_preview_state_v1';
  const account = { id: 'local-test', profile: { displayName: 'Saved Preview member', age: 30, city: 'Local', country: '', bio: '', intention: '', interests: [], isDiscoverable: true } };
  const persisted = JSON.stringify({ account });
  const values = new Map([[storageKey, persisted]]);
  const appRoot = { innerHTML: '' };
  const document = {
    body: { dataset: { page: 'profile' } },
    documentElement: { dataset: {} },
    querySelector(selector) { return selector === '#app' ? appRoot : null; },
    addEventListener() {},
  };
  const localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
  };
  vm.runInNewContext(app, { document, localStorage, window: {}, location: { href: '' } });
  assert.match(appRoot.innerHTML, /My profile/);
  assert.match(appRoot.innerHTML, /Saved Preview member/);
  const start = app.indexOf('function submitAuth(form) {');
  const end = app.indexOf('  function profileCard', start);
  assert.match(app.slice(start, end), /savePreview\(\)/);
  assert.match(app, /preview\.account = state\.user; localStorage\.setItem\(STORAGE_KEY, JSON\.stringify\(preview\)\)/);
});
