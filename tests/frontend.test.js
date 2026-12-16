const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');
const loginHtml = fs.readFileSync(path.join(root, 'login.html'), 'utf8');
const storageKey = 'kindmeet_preview_state_v1';

function runPage(page, initial = {}, query = '') {
  const values = new Map([[storageKey, JSON.stringify(initial)]]);
  const listeners = {};
  const appRoot = { innerHTML: '' };
  const body = { dataset: { page }, appendChild() {} };
  const document = {
    body,
    documentElement: { dataset: {} },
    querySelector(selector) { return selector === '#app' ? appRoot : null; },
    querySelectorAll() { return []; },
    addEventListener(type, handler) { listeners[type] = handler; },
    createElement() { return { className: '', textContent: '', setAttribute() {}, remove() {} }; },
  };
  const localStorage = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
  const location = { href: '', search: query };
  const window = { setTimeout() { return 1; } };
  vm.runInNewContext(app, { document, localStorage, window, location, URLSearchParams });
  function click(action, dataset = {}) {
    const button = {
      dataset: { action, ...dataset },
      textContent: '',
      classList: { add() {} },
      closest(selector) { return selector === '.profile-card' ? { classList: { add() {} }, remove() {} } : null; },
    };
    listeners.click({ target: { closest(selector) { return selector === '[data-action]' ? button : null; } } });
    return button;
  }
  return { appRoot, values, localStorage, listeners, location, click };
}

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
  assert.doesNotMatch(authForms, /required|minlength|maxlength|Registration is limited|consentToTerms|birthDate/);
});

test('login page loads the static app and not an API configuration script', () => {
  assert.match(loginHtml, /assets\/js\/app\.js/);
  assert.doesNotMatch(loginHtml, /config\.js|apiBase/);
});

test('plan simulation has no card fields, payment gateway or real charge', () => {
  assert.match(app, /no payment is taken/i);
  assert.match(app, /No payment details required/i);
  assert.doesNotMatch(app, /cardNumber|paymentMethod|stripe|checkout\.com|name=["'](?:card|cvv|cvc)["']/i);
});

test('local login session is restored from localStorage after a page refresh', () => {
  const account = { id: 'local-test', profile: { displayName: 'Saved Preview member', age: 30, city: 'Local', country: '', bio: '', intention: '', interests: [], isDiscoverable: true } };
  const page = runPage('profile', { account });
  assert.match(page.appRoot.innerHTML, /My profile/);
  assert.match(page.appRoot.innerHTML, /Saved Preview member/);
  assert.match(app, /preview\.account = state\.user; localStorage\.setItem\(STORAGE_KEY, JSON\.stringify\(preview\)\)/);
});

test('all requested feature areas have connected local routes and demo surfaces', () => {
  const required = [
    'onboarding', 'discover', 'likes', 'matches', 'messages', 'profile: profilePage', 'settings', 'community', 'events', 'premium', 'admin', 'verification',
    'Rewind last swipe', 'Recommended for you', 'compatibility-line', 'Favorites', 'Travel mode', 'Incognito',
    'typing', 'Read · simulated', 'Voice note demo', 'Photo/video preview', 'Audio call demo', 'Video call demo',
    '24-hour stories', 'Dating polls', 'Music preferences', 'Double dating', 'Conversation starters',
    'Profile improvement tips', 'Free', 'Premium', 'VIP', 'Subscription & revenue examples', 'Notification examples', 'Platform settings',
  ];
  for (const phrase of required) assert.ok(app.includes(phrase), `Expected demo feature text or route: ${phrase}`);
  const onboarding = fs.readFileSync(path.join(root, 'onboarding.html'), 'utf8');
  assert.match(onboarding, /data-page="onboarding"/);
});

test('fictional sample portraits are bundled as local static assets', () => {
  for (const name of ['sample-maya.jpg', 'sample-eli.jpg', 'sample-amina.jpg', 'sample-noah.jpg']) {
    const file = path.join(root, 'assets', 'images', name);
    assert.ok(fs.existsSync(file), `Missing portrait asset ${name}`);
    assert.ok(fs.statSync(file).size > 50_000, `Portrait asset ${name} is unexpectedly small`);
    assert.equal(fs.readFileSync(file).subarray(0, 2).toString('hex'), 'ffd8', `Portrait asset ${name} must contain JPEG data`);
  }
  assert.doesNotMatch(app, /navigator\.(?:mediaDevices|getUserMedia|webkitGetUserMedia|mozGetUserMedia|geolocation)|new\s+MediaRecorder|showOpenFilePicker/);
});

test('filter state applies to sample cards and recommendation cards', () => {
  const account = { id: 'local-test', profile: { displayName: 'Filter tester', age: 30, city: 'Local', country: '', bio: '', intention: '', interests: ['Music'], isDiscoverable: true } };
  const page = runPage('discover', { account, preferences: { minAge: 30, maxAge: 40, countries: ['Ghana'], sampleCity: 'Accra', intention: '', interests: [] } });
  assert.match(page.appRoot.innerHTML, /data-profile-id="sample-eli"/);
  assert.doesNotMatch(page.appRoot.innerHTML, /data-profile-id="sample-maya"|data-profile-id="sample-amina"|data-profile-id="sample-noah"/);
  assert.match(page.appRoot.innerHTML, /fictional profile locations, not your device location/i);
});

test('local swipe creates a simulated mutual match and rewind removes that exact action', () => {
  const account = { id: 'local-test', profile: { displayName: 'Swipe tester', age: 30, city: 'Local', country: '', bio: '', intention: '', interests: [], isDiscoverable: true } };
  const page = runPage('discover', { account, incoming: ['sample-maya'] });
  page.click('swipe', { id: 'sample-maya', type: 'LIKE' });
  let saved = JSON.parse(page.values.get(storageKey));
  assert.equal(saved.swipes['sample-maya'], 'LIKE');
  assert.ok(saved.matches.includes('sample-maya'));
  assert.equal(saved.datingControls.lastSwipe.id, 'sample-maya');
  page.click('rewind');
  saved = JSON.parse(page.values.get(storageKey));
  assert.equal(saved.swipes['sample-maya'], undefined);
  assert.ok(!saved.matches.includes('sample-maya'));
  assert.equal(saved.datingControls.lastSwipe, null);
});

test('community poll, event RSVP and sample-user admin actions persist locally', () => {
  const account = { id: 'local-test', profile: { displayName: 'Tester', age: 30, city: 'Local', country: '', bio: '', intention: '', interests: [], isDiscoverable: true } };
  const community = runPage('community', { account });
  community.click('poll-vote', { poll: 'poll-weekend', option: '1' });
  assert.equal(JSON.parse(community.values.get(storageKey)).pollVotes['poll-weekend'], '1');
  const events = runPage('events', { account });
  events.click('event-rsvp', { id: 'event-books' });
  assert.equal(JSON.parse(events.values.get(storageKey)).eventRsvps['event-books'], 'going');
  const admin = runPage('admin', { account });
  admin.click('admin-user', { id: 'sample-eli' });
  assert.ok(JSON.parse(admin.values.get(storageKey)).adminDemo.hiddenSampleIds.includes('sample-eli'));
  admin.click('admin-user', { id: 'sample-eli' });
  assert.ok(!JSON.parse(admin.values.get(storageKey)).adminDemo.hiddenSampleIds.includes('sample-eli'));
});

test('malformed or legacy preview state is normalized without breaking admin rendering', () => {
  const account = { id: 'local-old', profile: { displayName: 'Old member', interests: 'Books, Music' } };
  const page = runPage('admin', {
    account,
    plan: 'KindMeet Plus',
    preferences: { countries: 'Ghana', interests: 'Music' },
    joined: ['Slow mornings club', 'Sample garden stroll'],
    messages: { 'preview-sample-maya': { broken: true } },
    adminDemo: { hiddenSampleIds: null, reportStatus: [], settings: 'bad' },
  });
  assert.match(page.appRoot.innerHTML, /Operations dashboard/);
  assert.match(page.appRoot.innerHTML, /Premium · sample/);
  page.click('admin-setting', { setting: 'communityGuidelines' });
  const normalized = JSON.parse(page.values.get(storageKey));
  assert.equal(normalized.plan, 'premium');
  assert.ok(normalized.communityMemberships.includes('group-books'));
  assert.ok(normalized.savedEvents.includes('event-garden'));
  assert.deepEqual(normalized.messages['preview-sample-maya'], []);
  assert.deepEqual(normalized.account.profile.interests, ['Books', 'Music']);
});


test('sample directory contains 32 fictional profiles with local avatar data', () => {
  const account = { id: 'local-demo', profile: { displayName: 'Directory tester', age: 30, city: 'Local', interests: [] } };
  const page = runPage('discover', { account });
  assert.equal((page.appRoot.innerHTML.match(/class="profile-card card"/g) || []).length, 32);
  assert.match(page.appRoot.innerHTML, /illustrated sample avatar/);
  assert.match(app, /data:image\/svg\+xml/);
});

test('notification center seeds local notices and supports read-all and clear-all', () => {
  const page = runPage('notifications');
  assert.match(page.appRoot.innerHTML, /Your notification centre/);
  assert.equal((page.appRoot.innerHTML.match(/class="notification-card card is-unread"/g) || []).length, 4);
  page.click('notifications-read-all');
  let saved = JSON.parse(page.values.get(storageKey));
  assert.ok(saved.notifications.every((item) => item.read));
  page.click('notifications-clear');
  saved = JSON.parse(page.values.get(storageKey));
  assert.deepEqual(saved.notifications, []);
});
