const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'login.html'), 'utf8');

test('frontend contains no backend routes or network clients', () => {
  assert.doesNotMatch(app, /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|\/api\/|apiBase|KINDMEET_CONFIG/);
  assert.doesNotMatch(app, /The KindMeet API is not connected|API connection needed|NETWORK_UNAVAILABLE/);
});

test('local sign-in accepts arbitrary non-empty text without retaining credentials', () => {
  assert.match(app, /id="email" name="email" type="text"[^>]*required/);
  assert.match(app, /id="password" name="password" type="password"[^>]*required/);
  assert.match(app, /if \(!email \|\| !password\) throw new Error/);
  assert.match(app, /Credential values are used only for required-field checks and are never retained/);
  const start = app.indexOf('function submitAuth(form) {');
  const end = app.indexOf('\n  function profileCard', start);
  const authHandler = app.slice(start, end);
  assert.doesNotMatch(authHandler, /\b(?:email|password)\s*:\s*(?:email|password)\b|localStorage\.setItem\([^,]+,\s*JSON\.stringify\((?:email|password)/i);
});

test('login page loads the static app and not an API configuration script', () => {
  assert.match(html, /assets\/js\/app\.js/);
  assert.doesNotMatch(html, /config\.js|apiBase/);
});

test('Preview checkout has no card fields or payment gateway integration', () => {
  assert.match(app, /no payment is taken/i);
  assert.doesNotMatch(app, /cardNumber|paymentMethod|stripe|checkout\.com|name=["'](?:card|cvv|cvc)["']/i);
});
