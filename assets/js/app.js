/*
 * KindMeet frontend application.
 *
 * Public pages render for guests with demo content. Account-specific actions
 * (like, message, save, match, purchase, edit profile, dashboard) call
 * `requireAuth`, which opens the friendly sign-in gate for guests instead of
 * redirecting. Real API calls are used whenever `apiBase` is configured and a
 * member is signed in; otherwise demo mode keeps everything local.
 */

/* ------------------------------------------------------------------ */
/* Core: API client and session                                         */
/* ------------------------------------------------------------------ */

const API_BASE = (window.KINDMEET_CONFIG?.apiBase || '').replace(/\/$/, '');
const state = { accessToken: null, user: null };
const page = document.body.dataset.page || 'home';

const connected = () => Boolean(API_BASE);

let refreshPromise = null;
let slowNoticeShown = false;

async function rawApi(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 90000);
  // Render free tier sleeps: warn once instead of looking frozen.
  const slow = setTimeout(() => {
    if (!slowNoticeShown && typeof toast === 'function') {
      slowNoticeShown = true;
      toast('Waking the KindMeet server — the first request can take up to a minute.', 'info', 6000);
    }
  }, 4000);
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: 'include', signal: controller.signal });
  } catch {
    const error = new Error('NETWORK_ERROR');
    error.status = 0;
    throw error;
  } finally {
    clearTimeout(timeout);
    clearTimeout(slow);
  }
  const payload = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || 'REQUEST_FAILED');
    error.status = response.status;
    error.details = payload.details;
    throw error;
  }
  return payload;
}

function persistRealSession(user) {
  localStorage.setItem(SESSION_KEY, JSON.stringify({
    id: user.id || '',
    name: user.profile?.displayName || user.displayName || user.email,
    email: user.email,
    demo: false,
  }));
  localStorage.removeItem(DEMO_FLAG_KEY);
}

// Access token lives in memory only; refresh uses the httpOnly cookie.
function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = rawApi('/api/auth/refresh', { method: 'POST' })
      .then((result) => {
        state.accessToken = result.accessToken;
        state.user = result.user;
        persistRealSession(result.user);
        return result;
      })
      .finally(() => { refreshPromise = null; });
  }
  return refreshPromise;
}

const api = async (path, options = {}, retry = true) => {
  try {
    return await rawApi(path, options);
  } catch (error) {
    // One refresh-and-retry on an expired access token (never for auth calls).
    if (retry && error.status === 401 && !path.startsWith('/api/auth/')) {
      await refreshAccessToken();
      return api(path, options, false);
    }
    throw error;
  }
};

async function restoreSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const session = JSON.parse(raw);
      if (!session.demo) state.user = { id: session.id || '', email: session.email, profile: { displayName: session.name } };
    }
  } catch {}
  if (!connected() || state.accessToken || !state.user) return;
  try {
    await refreshAccessToken();
  } catch (error) {
    // Only a definite 401 ends the session; a sleeping server must not sign
    // the member out — later API calls retry the refresh.
    if (error.status === 401) {
      state.user = null;
      localStorage.removeItem(SESSION_KEY);
    }
  }
}

const messageFor = (error) => ({
  EMAIL_IN_USE: 'That email is already registered.',
  INVALID_CREDENTIALS: 'The email or password is incorrect.',
  ACCOUNT_UNAVAILABLE: 'This account is not available.',
  VALIDATION_ERROR: 'Please check the form fields.',
  AUTH_REQUIRED: 'Please sign in to continue.',
  PROFILE_NOT_FOUND: 'Create your profile before continuing.',
  NETWORK_ERROR: 'Could not reach the KindMeet server. It may be waking up — please try again in a moment.',
  FORBIDDEN: 'You do not have access to that conversation.',
  TARGET_NOT_FOUND: 'That member is no longer available.',
  CANNOT_SWIPE_SELF: 'You cannot swipe on your own profile.',
}[error.message] || (connected() ? 'Something went wrong. Please try again.' : 'The KindMeet API is not connected yet. Set apiBase in assets/js/config.js after deploying the backend.'));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

const query = (key) => new URLSearchParams(location.search).get(key);
const safeNext = (value, fallback = 'discover.html') => (value && /^[a-z0-9-]+\.html(\?.*)?$/i.test(value) ? value : fallback);
const store = {
  get: (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set: (key, value) => localStorage.setItem(key, JSON.stringify(value)),
};
const demoProfileById = (id) => demoProfiles.find((p) => p.id === id);

/* ------------------------------------------------------------------ */
/* Real API members (demo content stays separate and labelled)          */
/* ------------------------------------------------------------------ */

const isRealMember = () => connected() && Boolean(getSession()) && !getSession().demo;
const myUserId = () => state.user?.id || getSession()?.id || '';

function ageFromBirthDate(value) {
  if (!value) return null;
  const born = new Date(value);
  if (Number.isNaN(born.getTime())) return null;
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  if (now < new Date(now.getFullYear(), born.getMonth(), born.getDate())) age -= 1;
  return age >= 18 && age < 120 ? age : null;
}

// Only https photos (or bundled demo assets) are ever rendered.
const safePhotoUrl = (url) => (typeof url === 'string' && (/^https:\/\//.test(url) || url.startsWith('assets/')) ? url.replace(/["'\\()\s]/g, '') : '');

// Backend discovery/match records: { id, profile: {...}, photos: [{publicUrl}] }
function normalizeRealProfile(record) {
  const pr = record?.profile || {};
  const age = ageFromBirthDate(pr.birthDate);
  const name = pr.displayName || 'KindMeet member';
  return {
    id: record.id,
    real: true,
    profile: {
      displayName: age ? `${name}, ${age}` : name,
      name,
      age,
      city: pr.city || '',
      country: pr.country || '',
      intention: pr.intention || '',
      bio: pr.bio || '',
      interests: Array.isArray(pr.interests) ? pr.interests : [],
      photo: safePhotoUrl(record.photos?.[0]?.publicUrl),
      photoPosition: 'center',
      verified: false,
      online: false,
      lastActive: 'KindMeet member',
    },
    photos: record.photos || [],
  };
}

const loadingPanel = (text) => `<div class="card panel" role="status"><p class="muted">${escapeHtml(text)}</p><p class="muted small">The free server may take up to a minute to wake on the first request.</p></div>`;
const errorPanel = (error, action) => `<div class="card panel" role="alert"><p>${escapeHtml(messageFor(error))}</p><button class="btn btn-primary" type="button" data-action="${action}">Try again</button></div>`;
const avatarHtml = (profile, size = 64) => profile.profile.photo
  ? `<img class="match-avatar" src="${escapeHtml(profile.profile.photo)}" alt="" loading="lazy" width="${size}" height="${size}">`
  : `<span class="match-avatar dash-avatar" aria-hidden="true">${escapeHtml((profile.profile.name || 'K').charAt(0).toUpperCase())}</span>`;

/* ------------------------------------------------------------------ */
/* Reusable blocks                                                      */
/* ------------------------------------------------------------------ */

const demoBanner = (text = DEMO_NOTICE) => `<div class="demo-banner">${icon('info', 16)}<span>${escapeHtml(text)}</span></div>`;

const pageHero = (eyebrow, title, copy, extra = '') => `<section class="page-hero">
  <div class="eyebrow">${eyebrow}</div>
  <h1>${title}</h1>
  <p class="muted">${copy}</p>
  ${extra}
</section>`;

function profileCard(profile, { compact = false } = {}) {
  const p = profile.profile || {};
  const photo = safePhotoUrl(p.photo || profile.photos?.[0]?.publicUrl);
  const favs = store.get('kindmeet_demo_favs', []);
  const fav = favs.includes(profile.id);
  const style = photo ? `background-image:url('${photo}');background-position:${p.photoPosition || 'center'}` : '';
  const name = escapeHtml(p.displayName || 'KindMeet member');
  return `<article class="card profile-card" data-profile-id="${profile.id}">
    <a class="profile-image${photo ? '' : ' no-photo'}" href="profile.html?id=${encodeURIComponent(profile.id)}" style="${style}" aria-label="View profile of ${name}">
      ${photo ? '' : `<span class="photo-fallback">${icon('user', 40)}</span>`}
      <span class="photo-badges">${profile.real ? '<span class="badge-demo">Member</span>' : '<span class="badge-demo">Demo</span>'}${p.online ? '<span class="dot-online">Online</span>' : ''}${p.verified ? `<span class="badge-verified">${icon('shield', 12)} Verified</span>` : ''}</span>
      <div class="profile-info"><h3>${name}</h3><span>${icon('map', 13)} ${escapeHtml([p.city, p.country].filter(Boolean).join(', ') || 'Location hidden')}</span></div>
    </a>
    <button class="fav-btn${fav ? ' on' : ''}" type="button" data-action="favourite" data-id="${profile.id}" aria-pressed="${fav}" aria-label="Save to favourites">${icon('bookmark', 18)}</button>
    <div class="profile-body">
      <p class="intention">${escapeHtml(p.intention || 'This member has not added an intention yet.')}</p>
      ${compact ? '' : `<p class="muted bio">${escapeHtml(p.bio || 'No public bio yet.')}</p>`}
      <div class="tags">${(p.interests || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div>
      <div class="card-actions">
        <button class="btn btn-soft" type="button" data-action="pass" data-id="${profile.id}" data-name="${name}">Pass</button>
        <button class="btn btn-soft" type="button" data-action="message" data-id="${profile.id}" data-name="${name}">${icon('message', 16)} Message</button>
        <button class="btn btn-primary grow" type="button" data-action="like" data-id="${profile.id}" data-name="${name}">${icon('heart', 16)} Like</button>
      </div>
    </div>
  </article>`;
}

const artBlock = (art, label = '') => `<div class="art ${art}" role="img" aria-label="${escapeHtml(label)}"><span class="art-mark">${icon('heart', 34)}</span><span class="art-label">KindMeet</span></div>`;

/* ------------------------------------------------------------------ */
/* Home                                                                 */
/* ------------------------------------------------------------------ */

function home() {
  const featured = demoProfiles.slice(0, 6).map((p) => profileCard(p, { compact: true })).join('');
  return layout(`<main class="page" id="main">
  <section class="hero">
    <div class="hero-copy">
      <div class="eyebrow">KindMeet · Demo preview</div>
      <h1>Meet people who are<br>looking for the same thing.</h1>
      <p>Browse sample profiles, say what you are looking for, and start a conversation when there is a mutual match. You can look around free, without an account.</p>
      <div class="hero-actions">
        <a class="btn btn-primary btn-lg" href="browse.html">Browse profiles ${icon('arrow', 18)}</a>
        <a class="btn btn-outline btn-lg" href="how-it-works.html">How it works</a>
      </div>
      <div class="hero-note">${icon('info', 14)} Explore everything without an account. Sign in only when you want to connect.</div>
      <div class="hero-trust" aria-label="KindMeet commitments">
        <span>${icon('shield', 15)} Honestly labelled demo</span>
        <span>${icon('lock', 15)} Privacy by default</span>
        <span>${icon('heart', 15)} Real intentions first</span>
      </div>
    </div>
    <div class="hero-art" aria-hidden="false">
      <div class="portrait main"><img src="assets/images/hero.webp" alt="A couple laughing together at a rooftop café at sunset" width="900" height="1125" fetchpriority="high"></div>
      <div class="portrait small"><img src="assets/images/profiles/p1.webp" alt="Smiling woman in a yellow sweater (demo photo)" width="900" height="1200" loading="lazy"></div>
    </div>
  </section>

  <section class="trust-strip" aria-label="Why KindMeet">
    <div>${icon('shield', 20)}<span><b>Verified profiles</b>Photo and ID checks</span></div>
    <div>${icon('lock', 20)}<span><b>Privacy by default</b>You control visibility</span></div>
    <div>${icon('heart', 20)}<span><b>Real intentions</b>Say what you want early</span></div>
    <div>${icon('calendar', 20)}<span><b>Offline meetups</b>Events and partner venues</span></div>
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Demo profiles</div><h2>People you could meet</h2><p class="muted">${DEMO_NOTICE} Open any card to see the full profile.</p></div><a class="btn btn-outline" href="browse.html">Browse all ${icon('arrow', 16)}</a></div>
    <div class="grid">${featured}</div>
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Explore</div><h2>More than matching</h2></div></div>
    <div class="explore-grid">
      <a class="explore-tile tile-events" href="events.html">${icon('calendar', 22)}<h3>Events</h3><p>Mixers, hikes, live music and cooking classes.</p><span>Explore events ${icon('arrow', 15)}</span></a>
      <a class="explore-tile tile-stores" href="stores.html">${icon('coffee', 22)}<h3>Local Stores</h3><p>Partner cafés, bistros and venues with member perks.</p><span>Find perks ${icon('arrow', 15)}</span></a>
      <a class="explore-tile tile-plans" href="membership.html">${icon('crown', 22)}<h3>Membership Plans</h3><p>Free to start. Upgrade for unlimited likes and boosts.</p><span>Compare plans ${icon('arrow', 15)}</span></a>
      <a class="explore-tile tile-premium" href="premium.html">${icon('zap', 22)}<h3>Premium Features</h3><p>Boost, see who liked you, rewind and incognito mode.</p><span>See features ${icon('arrow', 15)}</span></a>
    </div>
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">How it works</div><h2>From hello to a real date</h2></div><a class="btn btn-outline" href="how-it-works.html">Full guide ${icon('arrow', 16)}</a></div>
    <ol class="steps">${howItWorksSteps.map((s) => `<li><span class="step-no">${s.step}</span><h3>${s.title}</h3><p class="muted">${s.text}</p></li>`).join('')}</ol>
  </section>


  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Safety first</div><h2>Date with confidence</h2><p class="muted">Kindness is the product. These commitments shape every KindMeet feature — and a Quick exit button is always on screen.</p></div><a class="btn btn-outline" href="safety.html">Visit the Safety Centre ${icon('arrow', 16)}</a></div>
    <div class="km-safety">
      <article>${icon('shield', 24)}<h3>Verification, honestly labelled</h3><p>Badges only appear where checks support them, and demo profiles are always marked as demo.</p><a href="verification.html">How verification works →</a></article>
      <article>${icon('lock', 24)}<h3>Privacy by default</h3><p>Browse as a guest, control your visibility, and share personal details only when you choose to.</p><a href="privacy.html">Read our privacy policy →</a></article>
      <article>${icon('calendar', 24)}<h3>Meet in the real world, safely</h3><p>First dates belong in public places — partner venues and group events make that easy.</p><a href="events.html">Explore events →</a></article>
    </div>
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Start with an interest</div><h2>What are you into?</h2><p class="muted">Jump straight into demo profiles who share your interests.</p></div></div>
    <div class="km-intentions">${ALL_INTERESTS.slice(0, 12).map((i) => `<a href="browse.html?interest=${encodeURIComponent(i)}">${escapeHtml(i)}</a>`).join('')}</div>
  </section>

  <section class="cta-band">
    <div><h2>Ready when you are.</h2><p>Keep browsing as a guest, or create a free profile and start connecting.</p></div>
    <div class="cta-actions"><a class="btn btn-light" href="register.html">Create free profile</a><a class="btn btn-ghost-light" href="login.html">Log in</a></div>
  </section>
  </main>`);
}

/* ------------------------------------------------------------------ */
/* Discover (swipe deck)                                                */
/* ------------------------------------------------------------------ */

function deckCard(p, depth) {
  const pr = p.profile;
  const photo = safePhotoUrl(pr.photo);
  const place = [pr.city, pr.country].filter(Boolean).join(', ');
  return `<article class="deck-card" data-deck-id="${p.id}" style="--depth:${depth}" ${depth > 0 ? 'aria-hidden="true"' : ''}>
    <div class="deck-photo"${photo ? ` style="background-image:url('${photo}');background-position:${pr.photoPosition || 'center'}"` : ''}>
      ${photo ? '' : `<span class="photo-fallback">${icon('user', 48)}</span>`}
      <div class="deck-shade"></div>
      <div class="deck-info"><h2>${escapeHtml(pr.displayName)}</h2><span>${icon('map', 14)} ${escapeHtml(place || 'Location hidden')} · ${escapeHtml(pr.lastActive || '')}</span><p>${escapeHtml(pr.intention || '')}</p></div>
      <span class="stamp like">LIKE</span><span class="stamp nope">PASS</span>
    </div>
  </article>`;
}

function deckHtml(list, { real = false } = {}) {
  const deck = list.slice(0, 3).map((p, i) => deckCard(p, i)).reverse().join('');
  const controls = `<div class="deck-controls">
    <button class="deck-btn rewind" type="button" data-action="rewind" aria-label="Rewind">${icon('undo', 22)}</button>
    <button class="deck-btn nope" type="button" data-action="pass" data-id="${list[0]?.id || ''}" aria-label="Pass">${icon('x', 28)}</button>
    <button class="deck-btn super" type="button" data-action="superlike" data-id="${list[0]?.id || ''}" aria-label="Super like">${icon('star', 22)}</button>
    <button class="deck-btn like" type="button" data-action="like" data-id="${list[0]?.id || ''}" aria-label="Like">${icon('heart', 28)}</button>
  </div>`;
  return `<div class="deck" id="deck" data-real="${real ? '1' : ''}">${deck}</div>${controls}<p class="deck-hint">Tip: use ← and → keys. ${list.length} ${real ? 'member' : 'demo profile'}${list.length === 1 ? '' : 's'} left.</p>`;
}

async function hydrateDiscover() {
  const host = document.getElementById('real-discover');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const { profiles } = await api('/api/discover');
    const list = (profiles || []).filter((r) => r.profile).map(normalizeRealProfile);
    host.innerHTML = list.length ? deckHtml(list, { real: true }) : emptyState({
      iconName: 'sparkles',
      title: 'No new members to show yet',
      text: 'You have seen everyone currently discoverable, or no other members have joined yet. Check back soon — demo profiles remain available in Browse, clearly labelled.',
      action: '<a class="btn btn-primary" href="browse.html">Browse demo profiles</a>',
    });
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-discover');
  } finally {
    delete host.dataset.loading;
  }
}

function discover() {
  if (isRealMember()) {
    setTimeout(hydrateDiscover, 0);
    return layout(`<main class="page discover-page" id="main">
    <div class="section-head"><div><div class="eyebrow">Discover</div><h1>Discover people</h1><p class="muted">Real KindMeet members. Swipe or use the buttons — a mutual like opens a conversation.</p></div>
      <div class="toolbar-inline"><a class="btn btn-outline" href="matches.html">${icon('heart', 16)} Your matches</a></div></div>
    <div class="deck-wrap" id="real-discover">${loadingPanel('Loading members near you…')}</div>
  </main>`, 'discover');
  }
  const remaining = demoProfiles.filter((p) => !store.get('kindmeet_demo_seen', []).includes(p.id));
  const empty = emptyState({
    iconName: 'sparkles',
    title: 'You have seen everyone for now',
    text: 'New demo profiles appear over time. Reset the deck to explore again.',
    action: '<button class="btn btn-primary" type="button" data-action="reset-deck">Reset demo deck</button>',
  });
  return layout(`<main class="page discover-page" id="main">
    <div class="section-head"><div><div class="eyebrow">Discover</div><h1>Discover people</h1><p class="muted">Swipe or use the buttons. Liking and passing need a free account — browsing never does.</p></div>
      <div class="toolbar-inline"><a class="btn btn-outline" href="browse.html">${icon('search', 16)} Browse all profiles</a></div></div>
    ${demoBanner()}
    <div class="deck-wrap">
      ${remaining.length ? deckHtml(remaining) : empty}
    </div>
    <aside class="deck-side card panel">
      <h3>${icon('lock', 18)} Member features</h3>
      <ul class="feature-list">
        <li>${icon('heart', 16)} Like or pass on profiles</li>
        <li>${icon('star', 16)} Send Super Likes</li>
        <li>${icon('message', 16)} Message your matches</li>
        <li>${icon('bookmark', 16)} Save favourites for later</li>
        <li>${icon('undo', 16)} Rewind your last swipe (Plus)</li>
      </ul>
      <a class="btn btn-primary full" href="register.html">Create free account</a>
    </aside>
  </main>`, 'discover');
}

/* ------------------------------------------------------------------ */
/* Browse profiles (search + filters + skeleton + empty)                */
/* ------------------------------------------------------------------ */

function filterProfiles() {
  const term = (query('q') || '').trim().toLowerCase();
  const interest = query('interest') || '';
  const city = query('city') || '';
  const age = query('age') || '';
  return demoProfiles.filter(({ profile: p }) => {
    if (term && !`${p.displayName} ${p.bio} ${p.city} ${p.country} ${p.interests.join(' ')}`.toLowerCase().includes(term)) return false;
    if (interest && !p.interests.includes(interest)) return false;
    if (city && `${p.city}, ${p.country}` !== city) return false;
    if (age === '18-25' && p.age > 25) return false;
    if (age === '26-30' && (p.age < 26 || p.age > 30)) return false;
    if (age === '31+' && p.age < 31) return false;
    return true;
  });
}

function browse() {
  const q = query('q') || '';
  const interest = query('interest') || '';
  const city = query('city') || '';
  const age = query('age') || '';
  const hasFilters = Boolean(q || interest || city || age);
  const select = (name, label, options, current) => `<label class="field"><span>${label}</span><select class="select" name="${name}" data-filter>${options.map((o) => `<option value="${escapeHtml(o.value)}"${o.value === current ? ' selected' : ''}>${escapeHtml(o.label)}</option>`).join('')}</select></label>`;
  return layout(`<main class="page" id="main">
    ${pageHero('Browse profiles', 'Find someone<br>worth your time.', `Explore ${demoProfiles.length} sample profiles by interest, city and age. No account needed to look.`, demoBanner())}
    <form class="filters card" id="browse-filters" role="search" autocomplete="off">
      <label class="field search-field"><span>Search</span><div class="search-wrap">${icon('search', 18)}<input class="input" type="search" name="q" data-filter value="${escapeHtml(q)}" placeholder="Name, bio or keyword" aria-label="Search profiles"></div></label>
      ${select('interest', 'Interest', [{ value: '', label: 'Any interest' }, ...ALL_INTERESTS.map((i) => ({ value: i, label: i }))], interest)}
      ${select('city', 'Location', [{ value: '', label: 'Anywhere' }, ...ALL_CITIES.map((c) => ({ value: c, label: c }))], city)}
      ${select('age', 'Age', [{ value: '', label: 'Any age' }, { value: '18-25', label: '18 – 25' }, { value: '26-30', label: '26 – 30' }, { value: '31+', label: '31+' }], age)}
      ${hasFilters ? '<a class="btn btn-soft clear-filters" href="browse.html">Clear</a>' : ''}
    </form>
    <div id="browse-results" aria-live="polite">${skeletonGrid(6)}</div>
  </main>`, 'browse');
}

function renderBrowseResults() {
  const host = document.getElementById('browse-results');
  if (!host) return;
  const list = filterProfiles();
  const count = `<div class="result-count">${list.length} profile${list.length === 1 ? '' : 's'} found</div>`;
  if (!list.length) {
    host.innerHTML = count + emptyState({
      title: 'No profiles match those filters',
      text: 'Try removing a filter or searching for something broader.',
      action: '<a class="btn btn-primary" href="browse.html">Reset filters</a>',
    });
    return;
  }
  host.innerHTML = count + `<div class="grid">${list.map((p) => profileCard(p)).join('')}</div>`;
}

/* ------------------------------------------------------------------ */
/* Profile detail                                                       */
/* ------------------------------------------------------------------ */

function profileDetail() {
  const id = query('id');
  const p = id ? demoProfileById(id) : null;
  if (!p) {
    return layout(`<main class="page" id="main">${pageHero('Profile', 'Profile not found', 'This demo profile does not exist or has been removed.')}
      ${emptyState({ iconName: 'user', title: 'We could not find that profile', text: 'It may have been removed from the demo set.', action: '<a class="btn btn-primary" href="browse.html">Browse profiles</a>' })}</main>`, 'browse');
  }
  const pr = p.profile;
  const favs = store.get('kindmeet_demo_favs', []);
  const fav = favs.includes(p.id);
  const facts = [
    ['Looking for', pr.lookingFor],
    ['Languages', pr.languages.join(', ')],
    ['Height', pr.height],
    ['Last active', pr.lastActive],
  ];
  const name = escapeHtml(pr.displayName);
  return layout(`<main class="page profile-detail" id="main">
    <a class="back-link" href="browse.html">${icon('arrow', 16)} Back to browse</a>
    ${demoBanner()}
    <div class="detail-grid">
      <figure class="detail-photo" style="background-image:url('${pr.photo}');background-position:${pr.photoPosition || 'center'}">
        <figcaption>${pr.online ? '<span class="dot-online">Online</span>' : ''}${pr.verified ? `<span class="badge-verified">${icon('shield', 12)} Verified</span>` : ''}</figcaption>
      </figure>
      <div class="detail-body">
        <div class="eyebrow">${escapeHtml(pr.intention)}</div>
        <h1>${name}</h1>
        <p class="detail-loc">${icon('map', 16)} ${escapeHtml(pr.city)}, ${escapeHtml(pr.country)} · ${escapeHtml(pr.lastActive)}</p>
        <p class="detail-bio">${escapeHtml(pr.bio)}</p>
        <blockquote class="prompt">“${escapeHtml(pr.prompt)}”</blockquote>
        <div class="tags">${pr.interests.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div>
        <dl class="facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('')}</dl>
        <div class="detail-actions">
          <button class="btn btn-primary grow" type="button" data-action="like" data-id="${p.id}" data-name="${name}">${icon('heart', 18)} Like</button>
          <button class="btn btn-soft" type="button" data-action="pass" data-id="${p.id}" data-name="${name}">Pass</button>
          <button class="btn btn-outline" type="button" data-action="message" data-id="${p.id}" data-name="${name}">${icon('message', 18)} Message</button>
          <button class="btn-icon fav-btn inline${fav ? ' on' : ''}" type="button" data-action="favourite" data-id="${p.id}" aria-pressed="${fav}" aria-label="Save to favourites">${icon('bookmark', 20)}</button>
        </div>
        <p class="muted small">${icon('lock', 14)} Liking, messaging and saving need a free account. Browsing is always open.</p>
      </div>
    </div>
  </main>`, 'browse');
}

/* ------------------------------------------------------------------ */
/* Matches (demo preview)                                               */
/* ------------------------------------------------------------------ */


/* Real matches / messages / profile hydration (backend shapes matched
 * exactly: {matches:[{userA,userB,conversation}]},
 * {conversations:[{members:[{user}],messages:[last]}]},
 * {messages:[{id,senderId,body,createdAt}]}, {profile:{...,user:{email}}}). */

async function hydrateMatches() {
  const host = document.getElementById('real-matches');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const { matches } = await api('/api/discover/matches');
    if (!matches?.length) {
      host.innerHTML = emptyState({ iconName: 'heart', title: 'No matches yet', text: 'When you and another member like each other, your match and conversation will appear here.', action: '<a class="btn btn-primary" href="discover.html">Go to Discover</a>' });
      return;
    }
    host.innerHTML = `<div class="match-list">${matches.map((m) => {
      const other = normalizeRealProfile(m.userA?.id === myUserId() ? m.userB : m.userA);
      const when = m.createdAt ? new Date(m.createdAt).toLocaleDateString() : '';
      const chat = m.conversation?.id
        ? `<a class="btn btn-soft btn-sm" href="messages.html?chat=${encodeURIComponent(m.conversation.id)}">${icon('message', 15)} Open conversation</a>`
        : '<span class="muted small">Conversation is being set up.</span>';
      return `<article class="card match-row">${avatarHtml(other)}<div class="match-main"><div class="match-top"><h3>${escapeHtml(other.profile.displayName)}</h3><span class="muted small">${escapeHtml(when)}</span></div><p class="muted chat-preview">${escapeHtml([other.profile.city, other.profile.country].filter(Boolean).join(', ') || other.profile.intention || 'KindMeet member')}</p>${chat}</div></article>`;
    }).join('')}</div>`;
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-matches');
  } finally { delete host.dataset.loading; }
}

async function hydrateConversations() {
  const host = document.getElementById('real-conversations');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const { conversations } = await api('/api/messages/conversations');
    if (!conversations?.length) {
      host.innerHTML = emptyState({ iconName: 'message', title: 'No conversations yet', text: 'Match with someone in Discover and your conversation will open here.', action: '<a class="btn btn-primary" href="discover.html">Go to Discover</a>' });
      return;
    }
    host.innerHTML = `<div class="match-list">${conversations.map((c) => {
      const otherMember = (c.members || []).find((member) => member.user?.id !== myUserId()) || c.members?.[0];
      const other = normalizeRealProfile(otherMember?.user || { id: '', profile: {} });
      const last = c.messages?.[0];
      const preview = last ? `${last.senderId === myUserId() ? 'You: ' : ''}${last.body}` : 'Say hello — you matched!';
      return `<a class="card match-row link-row" href="messages.html?chat=${encodeURIComponent(c.id)}">${avatarHtml(other)}<div class="match-main"><div class="match-top"><h3>${escapeHtml(other.profile.displayName)}</h3></div><p class="muted chat-preview">${escapeHtml(preview)}</p></div></a>`;
    }).join('')}</div>`;
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-messages');
  } finally { delete host.dataset.loading; }
}

let chatSocket = null;
let chatPollTimer = null;

function appendChatMessage(message) {
  const bubbles = document.getElementById('real-bubbles');
  document.getElementById('chat-empty')?.remove();
  if (!bubbles || !message?.id || bubbles.querySelector(`[data-message-id="${CSS.escape(message.id)}"]`)) return;
  const el = document.createElement('div');
  el.className = `bubble ${message.senderId === myUserId() ? 'you' : 'them'}`;
  el.dataset.messageId = message.id;
  const body = document.createElement('p');
  body.textContent = message.body || '';
  const time = document.createElement('span');
  time.textContent = message.createdAt ? new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'Now';
  el.append(body, time);
  bubbles.appendChild(el);
  bubbles.scrollTop = bubbles.scrollHeight;
}

async function loadChatHistory(conversationId) {
  const { messages } = await api(`/api/messages/conversations/${encodeURIComponent(conversationId)}/messages`);
  (messages || []).forEach(appendChatMessage);
  return messages || [];
}

function connectChatSocket(conversationId) {
  const note = document.getElementById('chat-live-note');
  const fallback = () => {
    if (note) note.textContent = 'Live updates unavailable — messages refresh automatically every 15 seconds.';
    clearInterval(chatPollTimer);
    chatPollTimer = setInterval(() => {
      if (!document.getElementById('real-bubbles')) { clearInterval(chatPollTimer); return; }
      loadChatHistory(conversationId).catch(() => {});
    }, 15000);
  };
  if (typeof window.io !== 'function' || !state.accessToken) { fallback(); return; }
  try {
    chatSocket?.disconnect();
    chatSocket = window.io(API_BASE, { auth: { token: state.accessToken }, reconnectionAttempts: 3, timeout: 20000 });
    chatSocket.on('connect', () => {
      chatSocket.emit('conversation:join', conversationId, (ack) => {
        if (note) note.textContent = ack?.ok ? 'Live — new messages appear instantly.' : 'Live updates unavailable — messages refresh automatically every 15 seconds.';
        if (!ack?.ok) fallback();
      });
    });
    chatSocket.on('message:new', appendChatMessage);
    chatSocket.on('connect_error', fallback);
  } catch { fallback(); }
}

async function hydrateChat(conversationId) {
  const host = document.getElementById('real-bubbles');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    host.innerHTML = '';
    const messages = await loadChatHistory(conversationId);
    if (!messages.length) host.innerHTML = '<p class="muted" id="chat-empty">No messages yet. Say hello!</p>';
    connectChatSocket(conversationId);
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-chat');
  } finally { delete host.dataset.loading; }
}

async function hydrateMyProfile() {
  const host = document.getElementById('real-profile');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const { profile } = await api('/api/profile/me');
    const place = [profile.city, profile.country].filter(Boolean).join(', ');
    host.innerHTML = `<div class="dash-avatar lg">${escapeHtml((profile.displayName || 'K').charAt(0).toUpperCase())}</div>
      <h2>${escapeHtml(profile.displayName || 'KindMeet member')}</h2>
      <p class="muted">${escapeHtml(place || 'Location not set')}${profile.intention ? ` · ${escapeHtml(profile.intention)}` : ''}</p>
      <p class="muted">${escapeHtml(profile.bio || 'Your bio will appear here once you add one in Settings.')}</p>
      ${(profile.interests || []).length ? `<div class="tags">${profile.interests.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
      <p class="muted small">${escapeHtml(profile.user?.email || '')}</p>
      <div class="inline-actions"><a class="btn btn-primary" href="settings.html">Edit profile</a><a class="btn btn-soft" href="discover.html">Discover members</a></div>`;
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-profile');
  } finally { delete host.dataset.loading; }
}

async function hydrateSettingsProfile() {
  const form = document.getElementById('profile-form');
  if (!form || form.dataset.loading) return;
  form.dataset.loading = '1';
  try {
    const { profile } = await api('/api/profile/me');
    for (const field of ['displayName', 'city', 'country', 'intention', 'bio']) {
      const input = form.elements[field];
      if (input && profile[field]) input.value = profile[field];
    }
  } catch { /* keep the form usable; saving surfaces any error */ }
  finally { delete form.dataset.loading; }
}

function matches() {
  if (isRealMember()) {
    setTimeout(hydrateMatches, 0);
    return layout(`<main class="page" id="main">
    ${pageHero('Matches', 'Your matches', 'People who liked you back. Open a conversation and say hello.')}
    <div id="real-matches">${loadingPanel('Loading your matches…')}</div>
    <div class="info-band">${icon('info', 18)} Wallet, games and party rooms remain clearly labelled demo features until their backend is built. <a href="games.html">Open Party &amp; Games (demo) →</a></div>
  </main>`, 'matches');
  }
  const chats = demoMatches.map((m) => {
    const p = demoProfileById(m.profileId).profile;
    const last = m.messages[m.messages.length - 1];
    return `<article class="card match-row">
      <img class="match-avatar" src="${p.photo}" alt="${escapeHtml(p.name)}" loading="lazy" width="64" height="64" style="object-position:${p.photoPosition}">
      <div class="match-main">
        <div class="match-top"><h3>${escapeHtml(p.name)}, ${p.age}</h3><span class="muted small">${m.matchedAt}</span></div>
        <p class="muted chat-preview"><b>${last.from === 'you' ? 'You: ' : ''}</b>${escapeHtml(last.text)}</p>
        <button class="btn btn-soft btn-sm" type="button" data-action="message" data-id="${m.profileId}" data-name="${escapeHtml(p.name)}" data-open-chat="${m.profileId}">${icon('message', 15)} Open conversation</button>
      </div>
    </article>`;
  }).join('');
  return layout(`<main class="page" id="main">
    ${pageHero('Matches', 'Your matches,<br>at a glance.', 'When two people like each other, KindMeet opens a conversation. Here is a preview of what your matches look like.', demoBanner('Demo preview — these matches and conversations are fictional and cannot be replied to.'))}
    <div class="matches-layout">
      <section class="card panel"><div class="panel-head"><h2>New matches</h2><span class="tag">${demoMatches.length} demo</span></div>
        <div class="match-list">${chats}</div></section>
      <aside class="card panel likes-panel">
        <div class="panel-head"><h2>${icon('heart', 18)} Liked you</h2><span class="tag">${demoLikesYou.length}</span></div>
        <div class="blur-grid">${demoLikesYou.map((id) => { const p = demoProfileById(id).profile; return `<div class="blur-tile" style="background-image:url('${p.photo}');background-position:${p.photoPosition}"></div>`; }).join('')}</div>
        <div class="blur-lock">${icon('lock', 18)}<p>See who liked you with <b>Plus</b> or <b>Premium</b>.</p><button class="btn btn-primary full" type="button" data-action="purchase" data-plan="plus">Unlock likes</button></div>
      </aside>
    </div>
    <div class="info-band">${icon('info', 18)} Matches are created only when both people like each other. <a href="how-it-works.html">How matching works →</a></div>
  </main>`, 'matches');
}

function chatThread(profileId) {
  if (!isSignedIn()) return lockedPage('Messages', 'Chat with people you have matched with.', 'messages');
  if (isRealMember() && !demoProfileById(profileId)) {
    setTimeout(() => hydrateChat(profileId), 0);
    return layout(`<main class="page" id="main">
    <a class="back-link" href="messages.html">${icon('arrow', 16)} Back to messages</a>
    <section class="card chat card-thread">
      <header class="chat-head"><div><h2>Conversation</h2><span class="muted small" id="chat-live-note">Connecting…</span></div>
      <button class="btn btn-soft btn-sm" type="button" data-action="retry-chat">Refresh</button></header>
      <div class="bubbles" id="real-bubbles">${loadingPanel('Loading messages…')}</div>
      <form class="chat-input" id="real-chat-form" data-conversation="${escapeHtml(profileId)}"><input class="input" name="message" placeholder="Write a message…" aria-label="Message" maxlength="4000" required><button class="btn btn-primary" type="submit">Send</button></form>
    </section>
  </main>`, 'messages');
  }
  const m = demoMatches.find((x) => x.profileId === profileId);
  if (!m) return messagesPage();
  const p = demoProfileById(profileId).profile;
  return layout(`<main class="page" id="main">
    <a class="back-link" href="messages.html">${icon('arrow', 16)} Back to messages</a>
    ${demoBanner('Demo conversation — replies are not sent anywhere.')}
    <section class="card chat card-thread">
      <header class="chat-head"><img src="${p.photo}" alt="" width="48" height="48" style="object-position:${p.photoPosition}"><div><h2>${escapeHtml(p.name)}</h2><span class="muted small">${escapeHtml(p.city)} · ${m.matchedAt}</span></div></header>
      <div class="bubbles">${m.messages.map((msg) => `<div class="bubble ${msg.from}"><p>${escapeHtml(msg.text)}</p><span>${msg.time}</span></div>`).join('')}</div>
      <form class="chat-input" id="chat-form"><input class="input" name="message" placeholder="Write a message…" aria-label="Message" maxlength="1000" required><button class="btn btn-primary" type="submit">Send</button></form>
    </section>
  </main>`, 'messages');
}

/* ------------------------------------------------------------------ */
/* Likes / Messages (account pages)                                     */
/* ------------------------------------------------------------------ */

function lockedPage(title, copy, active) {
  setTimeout(() => openGate(`Sign in to see your ${title.toLowerCase()}.`), 150);
  return layout(`<main class="page" id="main">${pageHero(active, title, copy)}
    ${emptyState({ iconName: 'lock', title: `Sign in to view your ${title.toLowerCase()}`, text: 'This page shows private account data, so it needs a free KindMeet account. Everything else stays open to browse.', action: `<div class="inline-actions"><a class="btn btn-primary" href="register.html?next=${encodeURIComponent(active + '.html')}">Create free account</a><a class="btn btn-outline" href="login.html?next=${encodeURIComponent(active + '.html')}">Sign in</a></div>` })}
  </main>`, active);
}

function likesPage() {
  if (!isSignedIn()) return lockedPage('Likes', 'See everyone who liked your profile and like them back.', 'likes');
  if (isRealMember()) {
    return layout(`<main class="page" id="main">${pageHero('Likes', 'People who liked you', 'Mutual likes become matches right away.')}
    ${emptyState({ iconName: 'heart', title: 'Likes list is not available yet', text: 'The backend does not expose a likes-received list yet, so we will not show demo people here. Anyone who likes you back appears in Matches.', action: '<a class="btn btn-primary" href="matches.html">See your matches</a>' })}
  </main>`, 'likes');
  }
  const list = store.get('kindmeet_demo_likes', []);
  const liked = demoProfiles.filter((p) => list.includes(p.id));
  return layout(`<main class="page" id="main">${pageHero('Likes', 'People who liked you', 'Like them back to start a conversation.')}
    ${liked.length ? `<div class="grid">${liked.map((p) => profileCard(p)).join('')}</div>` : emptyState({ iconName: 'heart', title: 'No likes yet', text: 'Start liking profiles in Discover. Likes you receive will appear here.', action: '<a class="btn btn-primary" href="discover.html">Go to Discover</a>' })}
  </main>`, 'likes');
}

function messagesPage() {
  if (!isSignedIn()) return lockedPage('Messages', 'Chat with people you have matched with.', 'messages');
  if (isRealMember()) {
    setTimeout(hydrateConversations, 0);
    return layout(`<main class="page" id="main">${pageHero('Messages', 'Your conversations', 'Messages are private to you and your matches.')}
    <div id="real-conversations">${loadingPanel('Loading your conversations…')}</div></main>`, 'messages');
  }
  return layout(`<main class="page" id="main">${pageHero('Messages', 'Your conversations', 'Messages are private to you and your matches.')}
    <div class="match-list">${demoMatches.map((m) => { const p = demoProfileById(m.profileId).profile; return `<a class="card match-row link-row" href="messages.html?chat=${m.profileId}"><img class="match-avatar" src="${p.photo}" alt="" width="64" height="64"><div class="match-main"><div class="match-top"><h3>${escapeHtml(p.name)}</h3><span class="muted small">${m.matchedAt}</span></div><p class="muted chat-preview">${escapeHtml(m.messages[m.messages.length - 1].text)}</p></div></a>`; }).join('')}</div>
  </main>`, 'messages');
}

/* ------------------------------------------------------------------ */
/* Dashboard / Settings / Profile                                       */
/* ------------------------------------------------------------------ */

function dashboard() {
  if (!isSignedIn()) return lockedPage('Dashboard', 'Your profile, matches, likes and plan in one place.', 'dashboard');
  const s = getSession();
  const likes = store.get('kindmeet_demo_likes', []);
  const favs = store.get('kindmeet_demo_favs', []);
  const plan = store.get('kindmeet_demo_plan', 'free');
  const stats = [['Likes sent', likes.length], ['Matches', likes.filter((id) => demoLikesYou.includes(id) || demoMatches.some((m) => m.profileId === id)).length], ['Favourites', favs.length], ['Plan', plan.charAt(0).toUpperCase() + plan.slice(1)]];
  return layout(`<main class="page" id="main">
    <section class="dash-hero"><div><div class="eyebrow">Welcome back</div><h1>Hi, ${escapeHtml(s.name.split(' ')[0])}.</h1><p class="muted">Here is what is happening on KindMeet today.</p></div>
      <div class="dash-avatar">${escapeHtml(s.name.charAt(0).toUpperCase())}</div></section>
    ${s.demo ? demoBanner('Demo account — likes, favourites and plan are saved in this browser only.') : demoBanner('Real account connected. Discover, Matches, Messages and your profile use the KindMeet API; wallet, games, favourites and plans below remain labelled demo features.')}
    <div class="stat-grid">${stats.map(([k, v]) => `<div class="card stat"><span>${k}</span><b>${v}</b></div>`).join('')}</div>
    <div class="dash-grid">
      <section class="card panel"><div class="panel-head"><h2>Profile completeness</h2><span class="tag">72%</span></div><div class="progress"><span style="width:72%"></span></div><p class="muted small">Add photos and prompts to reach 100% and get more matches.</p><div class="inline-actions"><a class="btn btn-soft" href="settings.html">${icon('settings', 16)} Edit profile</a><a class="btn btn-outline" href="profile.html">View public profile</a></div></section>
      <section class="card panel"><div class="panel-head"><h2>Recent matches</h2><a class="btn btn-soft btn-sm" href="matches.html">See all</a></div><div class="mini-matches">${demoMatches.map((m) => { const p = demoProfileById(m.profileId).profile; return `<a href="messages.html?chat=${m.profileId}"><img src="${p.photo}" alt="${escapeHtml(p.name)}" width="56" height="56"><span>${escapeHtml(p.name)}</span></a>`; }).join('')}</div></section>
      <section class="card panel"><div class="panel-head"><h2>Saved favourites</h2><a class="btn btn-soft btn-sm" href="browse.html">Find more</a></div>${favs.length ? `<div class="mini-matches">${favs.map((id) => demoProfileById(id)).filter(Boolean).map((p) => `<a href="profile.html?id=${p.id}"><img src="${p.profile.photo}" alt="${escapeHtml(p.profile.name)}" width="56" height="56"><span>${escapeHtml(p.profile.name)}</span></a>`).join('')}</div>` : '<p class="muted">No favourites yet. Tap the bookmark on any profile.</p>'}</section>
      <section class="card panel plan-card"><div class="panel-head"><h2>Your plan</h2><span class="tag">${escapeHtml(plan)}</span></div><p class="muted">Upgrade for unlimited likes, boosts and more.</p><a class="btn btn-primary" href="membership.html">View plans</a></section>
    </div>
  </main>`, 'dashboard');
}

function settingsPage() {
  const s = getSession();
  const languagePanel = `<section class="card panel language-panel" id="language" aria-labelledby="language-heading">
      <h2 id="language-heading" data-i18n="language.settingsTitle">Language</h2>
      <p class="muted" data-i18n="language.settingsDescription">Choose the language you prefer. English is the default; other translations are currently a preview and some content may remain in English.</p>
      <label class="form-label" for="language-select" data-i18n="language.selectLabel">Display language</label>
      <select class="select" id="language-select" aria-describedby="language-status"><option value="en">English — complete</option><option value="sw">Kiswahili — preview</option></select>
      <p class="muted small" id="language-status" data-i18n="language.preview">Preview — some screens remain in English</p>
    </section>`;
  const preferencesPanel = `<section class="card panel preferences-panel" aria-labelledby="preferences-heading">
      <h2 id="preferences-heading">Country, Currency &amp; Appearance</h2>
      <p class="muted">These preferences are saved in this browser for this demo. They do not change your device location or send notifications.</p>
      <div class="settings-grid">
        <label class="field" id="country-region"><span>Country &amp; region</span><select class="select" id="region-select"><option value="">Choose a region</option><option value="KE">Kenya</option><option value="NG">Nigeria</option><option value="ZA">South Africa</option><option value="FR">France</option><option value="CA">Canada</option><option value="IN">India</option><option value="TZ">Tanzania</option><option value="GB">United Kingdom</option><option value="US">United States</option></select></label>
        <label class="field" id="currency"><span>Preferred currency (demo prices stay in USD)</span><select class="select" id="currency-select"><option value="USD">USD — US Dollar</option><option value="KES">KES — Kenyan Shilling</option><option value="NGN">NGN — Nigerian Naira</option><option value="ZAR">ZAR — South African Rand</option><option value="EUR">EUR — Euro</option><option value="CAD">CAD — Canadian Dollar</option><option value="INR">INR — Indian Rupee</option><option value="TZS">TZS — Tanzanian Shilling</option><option value="GBP">GBP — British Pound</option></select></label>
        <label class="field" id="appearance"><span>Appearance</span><select class="select" id="theme-select"><option value="light">Light — KindMeet iris</option><option value="dark">Dark</option></select></label>
      </div>
      <p class="notice" role="status" id="settings-save-status">Preferences are stored on this device only.</p>
    </section>
    <section class="card panel preferences-panel" id="notifications" aria-labelledby="notification-heading"><h2 id="notification-heading">Notification preferences</h2><p class="muted">Demo preferences only; push, email and SMS notifications are not connected.</p>
      ${[['Email updates','email'],['Product tips','tips'],['Match alerts','matches']].map(([label,key]) => `<label class="toggle-row"><span>${label}</span><input type="checkbox" class="switch" data-local-setting="notify-${key}"></label>`).join('')}
    </section>`;
  if (!s) return layout(`<main class="page" id="main">${pageHero('Settings', 'Settings', 'Manage your preferences.')}${languagePanel}${preferencesPanel}<section class="card panel"><h2>Account settings</h2><p class="muted">Sign in or create an account to manage profile and privacy settings.</p><a class="btn btn-primary" href="login.html">Log in</a> <a class="btn btn-outline" href="register.html">Create account</a></section></main>`, 'settings');
  return layout(`<main class="page" id="main">${pageHero('Settings', 'Edit your profile', 'Update your details and choose how others see you.')}
    ${languagePanel}${preferencesPanel}
    ${s.demo ? demoBanner('Demo settings are stored in this browser only.') : ''}
    <div class="settings-grid">
      <form class="card panel" id="profile-form">
        <h2>Profile</h2>
        <label class="form-label" for="pf-name">Display name</label><input class="input" id="pf-name" name="displayName" value="${escapeHtml(s.name)}" required minlength="2" maxlength="80">
        <label class="form-label" for="pf-city">City</label><input class="input" id="pf-city" name="city" placeholder="Nairobi">
        <label class="form-label" for="pf-country">Country</label><input class="input" id="pf-country" name="country" placeholder="Kenya">
        <label class="form-label" for="pf-intent">What are you looking for?</label><input class="input" id="pf-intent" name="intention" placeholder="Looking for something real">
        <label class="form-label" for="pf-bio">Bio</label><textarea class="input" id="pf-bio" name="bio" rows="4" maxlength="500" placeholder="Tell people a little about yourself"></textarea>
        <button class="btn btn-primary" type="submit">Save changes</button>
        <div data-status class="notice" role="status"></div>
      </form>
      <div class="card panel" id="privacy-preferences">
        <h2>Privacy &amp; safety</h2>
        ${[['Show my location', 'show-location', true], ['Allow messages from non-matches', 'allow-nonmatches', false], ['Show me in Discover', 'discoverable', true]].map(([label, key, fallback]) => `<label class="toggle-row"><span>${label}</span><input type="checkbox" class="switch" ${store.get(`kindmeet_pref_${key}`, fallback) ? 'checked' : ''} data-pref="${key}"></label>`).join('')}
        <a class="btn btn-soft full" href="verification.html">${icon('shield', 16)} Verify my profile</a>
        <a class="btn btn-outline full" href="safety.html">Safety centre</a>
        <button class="btn btn-danger full" type="button" data-action="signout">Sign out</button>
      </div>
    </div>
  </main>`, 'settings');
}

function myProfile() {
  if (!isSignedIn()) {
    setTimeout(() => openGate('Sign in to view and edit your profile.'), 150);
    return layout(`<main class="page" id="main">${pageHero('Your profile', 'Your KindMeet profile', 'Your profile is visible to people who see you in Discover.')}
      ${emptyState({ iconName: 'user', title: 'Sign in to see your profile', text: 'Your profile, photos and prompts are private until you sign in.', action: '<a class="btn btn-primary" href="login.html?next=profile.html">Sign in</a>' })}</main>`, 'dashboard');
  }
  const s = getSession();
  if (isRealMember()) {
    setTimeout(hydrateMyProfile, 0);
    return layout(`<main class="page" id="main">${pageHero('Your profile', escapeHtml(s.name), 'This is how your profile appears to other members.')}
    <div class="card panel preview-profile" id="real-profile">${loadingPanel('Loading your profile…')}</div></main>`, 'dashboard');
  }
  return layout(`<main class="page" id="main">${pageHero('Your profile', escapeHtml(s.name), 'This is how your profile appears to other members.')}
    ${demoBanner('Demo profile — not visible to real members.')}
    <div class="card panel preview-profile"><div class="dash-avatar lg">${escapeHtml(s.name.charAt(0).toUpperCase())}</div><h2>${escapeHtml(s.name)}</h2><p class="muted">Nairobi, Kenya · Looking for something real</p><p class="muted">Your bio will appear here once you add one.</p><div class="inline-actions"><a class="btn btn-primary" href="settings.html">Edit profile</a><a class="btn btn-soft" href="browse.html">Browse profiles</a></div></div></main>`, 'dashboard');
}

/* ------------------------------------------------------------------ */
/* Informational pages                                                  */
/* ------------------------------------------------------------------ */

function howItWorks() {
  return layout(`<main class="page" id="main">
    ${pageHero('How it works', 'Four steps to<br>something real.', 'KindMeet keeps dating simple, honest and kind — from your first profile to your first date.')}
    <ol class="steps steps-lg">${howItWorksSteps.map((s) => `<li><span class="step-no">${s.step}</span><h3>${s.title}</h3><p class="muted">${s.text}</p></li>`).join('')}</ol>
    <section class="section two-col">
      <div class="card panel"><h2>${icon('heart', 20)} Matching</h2><p class="muted">When two people like each other, we create a match and open a private conversation. No one can message you unless you have matched — unless you allow it in Privacy settings.</p><ul class="check-list"><li>Like and pass on profiles in Discover</li><li>Super Like to stand out</li><li>Rewind if you change your mind (Plus)</li></ul></div>
      <div class="card panel"><h2>${icon('shield', 20)} Staying safe</h2><p class="muted">Meet in public for a first date, tell a friend where you are going, and use our partner venues. Block or report anyone instantly.</p><ul class="check-list"><li>Photo and ID verification</li><li>Block and report tools</li><li>24/7 Trust &amp; Safety team</li></ul><a class="btn btn-soft" href="safety.html">Visit Safety Centre</a></div>
    </section>
    <section class="section"><div class="section-head"><div><h2>Still have questions?</h2></div><a class="btn btn-outline" href="faq.html">Read the FAQ ${icon('arrow', 16)}</a></div></section>
  </main>`, 'how');
}

let billingCycle = 'monthly';

function planCards() {
  return membershipPlans.map((plan) => {
    const price = plan.id === 'lifetime' ? `$${plan.once}` : plan.monthly === 0 ? '$0' : `$${billingCycle === 'monthly' ? plan.monthly : plan.yearly}`;
    const period = plan.id === 'lifetime' ? 'one time' : plan.monthly === 0 ? 'forever' : billingCycle === 'monthly' ? 'per month' : 'per year';
    const yearlySave = billingCycle === 'yearly' && plan.monthly ? `<span class="save-pill">Save ${Math.round((1 - plan.yearly / (plan.monthly * 12)) * 100)}%</span>` : '';
    const selected = store.get('kindmeet_demo_plan', 'free') === plan.id;
    return `<article class="card plan${plan.popular ? ' popular' : ''}${selected ? ' selected' : ''}">
      ${plan.popular ? '<span class="plan-flag">Most popular</span>' : ''}
      <h3>${plan.name}</h3><p class="muted">${plan.tagline}</p>
      <div class="price"><b>${price}</b><span>${period}</span>${yearlySave}</div>
      <ul class="check-list">${plan.perks.map((perk) => `<li>${perk}</li>`).join('')}</ul>
      ${plan.id === 'free' ? `<a class="btn btn-outline full" href="register.html">Start for free</a>` : `<button class="btn ${plan.popular ? 'btn-primary' : 'btn-outline'} full" type="button" data-action="purchase" data-plan="${plan.id}">${selected ? 'Current plan' : `Choose ${plan.name}`}</button>`}
    </article>`;
  }).join('');
}

function membership() {
  return layout(`<main class="page" id="main">
    ${pageHero('Membership plans', 'Choose how<br>you want to date.', 'Start free and upgrade whenever you are ready. All prices are demo prices — no real payments are taken.')}
    <div class="cycle-toggle" role="tablist" aria-label="Billing period"><button type="button" role="tab" class="${billingCycle === 'monthly' ? 'on' : ''}" data-cycle="monthly" aria-selected="${billingCycle === 'monthly'}">Monthly</button><button type="button" role="tab" class="${billingCycle === 'yearly' ? 'on' : ''}" data-cycle="yearly" aria-selected="${billingCycle === 'yearly'}">Yearly <span class="save-pill">Save up to 33%</span></button></div>
    <div class="plans" id="plans">${planCards()}</div>
    <section class="section card panel faq-panel"><h2>Membership FAQ</h2>
      ${[['Can I cancel anytime?', 'Yes. Cancel from Settings; your plan stays active until the end of the period.'], ['Is my payment secure?', 'In this demo, no payment is processed. In production, payments run through a PCI-compliant provider.'], ['Can I switch plans?', 'Yes, you can upgrade or downgrade at any time.']].map(([q, a]) => `<details class="faq"><summary>${q}</summary><p class="muted">${a}</p></details>`).join('')}
    </section>
  </main>`, 'membership');
}

function premium() {
  return layout(`<main class="page" id="main">
    ${pageHero('Premium features', 'Stand out.<br>Find your person faster.', 'Premium tools give you more visibility, more control and more meaningful matches.')}
    <div class="feature-grid">${premiumFeatures.map((f) => `<article class="card feature"><div class="feature-icon">${icon(f.icon, 24)}</div><h3>${f.title}</h3><p class="muted">${f.text}</p><button class="linklike" type="button" data-action="purchase" data-plan="premium">Unlock with Premium →</button></article>`).join('')}</div>
    <section class="cta-band"><div><h2>Try Premium risk-free.</h2><p>Demo checkout — no card needed, nothing is charged.</p></div><div class="cta-actions"><button class="btn btn-light" type="button" data-action="purchase" data-plan="premium">Choose Premium</button><a class="btn btn-ghost-light" href="membership.html">Compare plans</a></div></section>
  </main>`, 'premium');
}

function stores() {
  const cat = query('cat') || 'All';
  const list = demoStores.filter((s) => cat === 'All' || s.category === cat);
  return layout(`<main class="page" id="main">
    ${pageHero('Local stores', 'Places worth<br>going together.', 'Partner cafés, restaurants, spas and activity venues offering perks to KindMeet members.', demoBanner('Demo directory — these are sample partner listings.'))}
    <div class="chips" role="tablist">${STORE_CATEGORIES.map((c) => `<a class="chip${c === cat ? ' on' : ''}" href="stores.html${c === 'All' ? '' : `?cat=${encodeURIComponent(c)}`}" ${c === cat ? 'aria-current="page"' : ''}>${c}</a>`).join('')}</div>
    <div class="store-grid">${list.length ? list.map((s) => `<article class="card store">
      ${artBlock(s.art, s.name)}
      <div class="store-body"><span class="tag">${s.category}</span><h3>${s.name}</h3><p class="muted">${icon('map', 14)} ${s.area}</p>
      <div class="offer">${icon('gift', 16)} ${s.offer}</div><p class="muted small">${icon('clock', 14)} ${s.hours}</p>
      <button class="btn btn-primary full" type="button" data-action="claim" data-name="${escapeHtml(s.name)}">Claim perk</button></div>
    </article>`).join('') : emptyState({ iconName: 'coffee', title: 'No stores in this category', text: 'Try another category.', action: '<a class="btn btn-primary" href="stores.html">All stores</a>' })}</div>
  </main>`, 'stores');
}

function events() {
  const cat = query('cat') || 'All';
  const list = demoEvents.filter((e) => cat === 'All' || e.category === cat);
  return layout(`<main class="page" id="main">
    ${pageHero('Events', 'Meet people<br>in the real world.', 'Relaxed, hosted gatherings for KindMeet members — from rooftop mixers to sunrise hikes.', demoBanner('Demo events — these listings are samples and reservations are not real.'))}
    <div class="chips">${EVENT_CATEGORIES.map((c) => `<a class="chip${c === cat ? ' on' : ''}" href="events.html${c === 'All' ? '' : `?cat=${encodeURIComponent(c)}`}" ${c === cat ? 'aria-current="page"' : ''}>${c}</a>`).join('')}</div>
    <div class="event-grid">${list.length ? list.map((e) => `<article class="card event">
      ${artBlock(e.art, e.title)}
      <div class="event-date"><b>${e.date.split(' ').slice(1).join(' ')}</b><span>${e.date.split(' ')[0]}</span></div>
      <div class="event-body"><span class="tag">${e.category}</span><h3>${e.title}</h3><p class="muted">${e.description}</p>
      <ul class="event-meta"><li>${icon('calendar', 14)} ${e.date} · ${e.time}</li><li>${icon('map', 14)} ${e.venue}, ${e.area}</li><li>${icon('users', 14)} ${e.spots}</li></ul>
      <div class="event-foot"><span class="price-tag">${e.price}</span><button class="btn btn-primary" type="button" data-action="reserve" data-name="${escapeHtml(e.title)}">Reserve spot</button></div></div>
    </article>`).join('') : emptyState({ iconName: 'calendar', title: 'No events in this category yet', text: 'Check back soon or browse all events.', action: '<a class="btn btn-primary" href="events.html">All events</a>' })}</div>
  </main>`, 'events');
}

function about() {
  return layout(`<main class="page" id="main">
    ${pageHero('About us', 'Dating, made<br>more human.', 'KindMeet was founded on a simple belief: finding love should feel safe, honest and joyful.')}
    <div class="about-grid">
      <section class="card panel"><h2>Our story</h2><p class="muted">We started KindMeet after years of swipe fatigue — endless profiles, unclear intentions and conversations that went nowhere. We wanted a place where people say what they want, respect each other’s time and meet in the real world. KindMeet pairs intentional matching with local events and partner venues, so connection does not stop at the screen.</p></section>
      <section class="card panel"><h2>Our mission</h2><p class="about-mission">To help adults find meaningful relationships through kindness, clarity and privacy.</p></section>
    </div>
    <section class="section"><div class="section-head"><div><h2>What we value</h2></div></div>
      <div class="value-grid">${coreValues.map((v) => `<div class="card value"><div class="feature-icon">${icon(v.icon === 'heart-handshake' ? 'handshake' : v.icon === 'shield-check' ? 'shield' : v.icon, 22)}</div><h3>${v.title}</h3><p class="muted">${v.text}</p></div>`).join('')}</div></section>
    <section class="section"><div class="section-head"><div><h2>The team</h2><p class="muted">People working to make dating kinder.</p></div></div>
      <div class="team-grid">${team.map((t) => `<div class="card team"><span class="team-avatar">${t.initials}</span><h3>${t.name}</h3><p class="muted">${t.role}</p></div>`).join('')}</div></section>
    <section class="cta-band"><div><h2>Want to partner with us?</h2><p>Venues, event hosts and brands — let’s build something kind together.</p></div><div class="cta-actions"><a class="btn btn-light" href="contact.html">Contact us</a></div></section>
  </main>`, 'about');
}

function contact() {
  return layout(`<main class="page" id="main">
    ${pageHero('Contact us', 'We would love<br>to hear from you.', 'Questions, feedback or press — send us a message and we will get back to you.')}
    <div class="contact-grid">
      <form class="card panel" id="contact-form">
        <label class="form-label" for="cf-name">Your name</label><input class="input" id="cf-name" name="name" required minlength="2" maxlength="80" autocomplete="name">
        <label class="form-label" for="cf-email">Email</label><input class="input" id="cf-email" name="email" type="email" required autocomplete="email">
        <label class="form-label" for="cf-topic">Topic</label><select class="select" id="cf-topic" name="topic"><option>General enquiry</option><option>Support</option><option>Report a safety issue</option><option>Partnerships</option><option>Press</option></select>
        <label class="form-label" for="cf-message">Message</label><textarea class="input" id="cf-message" name="message" rows="5" required minlength="10" maxlength="2000"></textarea>
        <button class="btn btn-primary" type="submit">Send message</button>
        <div data-status class="notice" role="status">Demo form — messages are not sent to a server.</div>
      </form>
      <aside class="contact-aside">
        <div class="card panel"><h3>${icon('mail', 18)} Email</h3><p><a class="strong-link" href="mailto:support@kindmeet.app">support@kindmeet.app</a></p><p class="muted small">Replies within 1 business day.</p></div>
        <div class="card panel"><h3>${icon('shield', 18)} Safety</h3><p><a class="strong-link" href="mailto:safety@kindmeet.app">safety@kindmeet.app</a></p><p class="muted small">Urgent reports are reviewed 24/7.</p></div>
        <div class="card panel"><h3>${icon('map', 18)} Office</h3><p>KindMeet Ltd<br>Nairobi, Kenya</p><p class="muted small">Visits by appointment only.</p></div>
      </aside>
    </div>
  </main>`, 'contact');
}

function faq() {
  return layout(`<main class="page" id="main">
    ${pageHero('FAQ', 'Questions,<br>answered.', 'Everything you need to know about using KindMeet as a guest or a member.')}
    <div class="card panel faq-panel">${faqs.map((f, i) => `<details class="faq"${i === 0 ? ' open' : ''}><summary>${escapeHtml(f.q)}</summary><p class="muted">${escapeHtml(f.a)}</p></details>`).join('')}</div>
    <div class="info-band">${icon('message', 18)} Still stuck? <a href="contact.html">Contact our team →</a></div>
  </main>`, 'faq');
}

function legalPage(active, title, updated, sections) {
  return layout(`<main class="page" id="main">
    ${pageHero('Legal', title, updated)}
    <div class="legal-layout">
      <nav class="legal-toc card panel" aria-label="On this page"><h3>On this page</h3><ol>${sections.map(([h], i) => `<li><a href="#s${i + 1}">${escapeHtml(h)}</a></li>`).join('')}</ol></nav>
      <article class="card panel legal">${sections.map(([h, body], i) => `<section id="s${i + 1}"><h2>${i + 1}. ${escapeHtml(h)}</h2><p class="muted">${escapeHtml(body)}</p></section>`).join('')}</article>
    </div>
  </main>`, active);
}

function privacy() {
  const sections = [
    ['Who we are', 'KindMeet Ltd (“KindMeet”, “we”) operates this website and app. This policy explains what personal data we collect, why, and the choices you have. This is a demo template and should be reviewed by a qualified legal advisor before production use.'],
    ['Browsing as a guest', 'You can browse public pages, sample profiles, events, stores and plans without an account. In guest mode we do not create a member profile for you. Basic technical data such as browser type and pages visited may be collected in aggregated analytics to keep the service secure and improve it.'],
    ['Data we collect from members', 'Account data (email, display name, date of birth to confirm you are 18+), profile data (photos, bio, interests, location you choose to share), activity data (likes, matches, messages) and payment data processed by our payment provider.'],
    ['How we use your data', 'To provide matching and messaging, keep the community safe, process subscriptions, send service notifications and improve the product. We do not sell your personal data.'],
    ['Who we share with', 'Only with service providers that help us operate (hosting, payments, verification) under strict contracts, or when required by law.'],
    ['Your rights', 'You can access, correct, export or delete your data, and object to processing. Use Settings or contact privacy@kindmeet.app. You may also lodge a complaint with your data protection authority.'],
    ['Retention', 'We keep account data while your account is active and for a limited period after deletion where we have a legal obligation.'],
    ['Cookies and local storage', 'We use cookies for sign-in sessions and local storage to remember preferences and demo mode on your device.'],
    ['Security', 'We use encryption in transit, hashed passwords, access controls and regular security reviews. No system is completely secure; please protect your login.'],
    ['Children', 'KindMeet is for adults aged 18 and over. We do not knowingly collect data from minors.'],
    ['Contact', 'Questions about privacy? Email privacy@kindmeet.app.'],
  ];
  return legalPage('privacy', 'Privacy Policy', 'Last updated 16 December 2026', sections);
}

function terms() {
  const sections = [
    ['Acceptance of terms', 'By using KindMeet you agree to these Terms and Conditions. If you do not agree, please do not use the service. These terms are a demo template and should be reviewed by a qualified legal advisor before production use.'],
    ['Eligibility', 'You must be at least 18 years old and legally able to enter a binding contract. You are responsible for the accuracy of the information you provide.'],
    ['Your account', 'Keep your login details secure and tell us immediately about unauthorised use. We may suspend or close accounts that violate these terms or our community guidelines.'],
    ['Community conduct', 'Be respectful. No harassment, hate speech, impersonation, spam, solicitation, or sharing of content involving minors. KindMeet may remove content and report illegal activity.'],
    ['Memberships and payments', 'Paid plans renew automatically until cancelled. You can cancel at any time in Settings. In this demo version, no real payments are processed and plan selection is simulated.'],
    ['Events and partner venues', 'Event and store listings are provided by KindMeet or partners. Participation is at your own risk; we recommend public venues and telling a friend your plans.'],
    ['Content you share', 'You keep ownership of your content and grant KindMeet a licence to host and display it on the service. You must have the rights to any photos you upload.'],
    ['Disclaimers', 'The service is provided “as is”. We do not guarantee matches, meetings or outcomes.'],
    ['Limitation of liability', 'To the extent permitted by law, KindMeet is not liable for indirect or consequential losses arising from use of the service.'],
    ['Changes', 'We may update these terms. We will notify you of significant changes. Continued use means you accept the updated terms.'],
    ['Contact', 'Questions about these terms? Email legal@kindmeet.app.'],
  ];
  return legalPage('terms', 'Terms and Conditions', 'Last updated 16 December 2026', sections);
}

function infoPage(active, title, eyebrow, copy, extra = '') {
  return layout(`<main class="page" id="main">${pageHero(eyebrow, title, copy)}
    <div class="card panel" style="max-width:760px"><p>${extra}</p>
    <div class="notice">This page describes product policy. The related production service is enabled only after its provider, webhook, and compliance configuration is complete.</div>
    <div class="inline-actions"><a class="btn btn-primary" href="browse.html">Browse profiles</a><a class="btn btn-outline" href="contact.html">Contact us</a></div></div></main>`, active);
}

/* ------------------------------------------------------------------ */
/* Auth pages                                                           */
/* ------------------------------------------------------------------ */

function auth(type) {
  const register = type === 'register';
  const next = safeNext(query('next'));
  const nextQuery = next !== 'discover.html' ? `?next=${encodeURIComponent(next)}` : '';
  return layout(`<main class="page auth-page" id="main">
    <section class="auth-card card">
      <div class="eyebrow">${register ? 'Your story starts here' : 'Welcome back'}</div>
      <h1>${register ? 'Make room for<br>something real.' : 'Good to see<br>you again.'}</h1>
      <p class="muted">${register ? 'Create a free account. Adults 18+ only. Your credentials are stored securely by the KindMeet backend.' : 'Sign in to like, message, save favourites and manage your plan.'}</p>
      <form id="auth-form" novalidate>
        <label class="form-label" for="auth-email">Email address</label><input class="input" id="auth-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required>
        <label class="form-label" for="auth-password">Password</label><input class="input" id="auth-password" name="password" type="password" minlength="12" autocomplete="${register ? 'new-password' : 'current-password'}" placeholder="Your password" required>${register ? '<span class="field-hint">At least 12 characters.</span>' : ''}
        ${register ? '<label class="form-label" for="auth-name">Display name</label><input class="input" id="auth-name" name="displayName" autocomplete="name" placeholder="How you would like to be known" minlength="2" maxlength="80" required><label class="form-label" for="auth-dob">Date of birth</label><input class="input" id="auth-dob" name="birthDate" type="date" autocomplete="bday" required><label class="form-label" for="auth-country">Country</label><input class="input" id="auth-country" name="country" autocomplete="country-name" placeholder="Kenya" required><label class="form-label" for="auth-city">City</label><input class="input" id="auth-city" name="city" autocomplete="address-level2" placeholder="Nairobi" required><label class="consent"><input type="checkbox" name="consentToTerms" required> I am 18 or older and agree to the <a href="terms.html">terms</a> and <a href="privacy.html">privacy policy</a>.</label>' : ''}
        <input type="hidden" name="next" value="${escapeHtml(next)}">
        <button class="btn btn-primary full btn-lg" type="submit" data-label="${register ? 'Create my profile →' : 'Sign in →'}">${register ? 'Create my profile →' : 'Sign in →'}</button>
        <button class="btn btn-outline full" type="button" id="demo-login">${icon('sparkles', 16)} Continue in demo mode</button>
        <div data-status class="notice" role="status">${connected() ? 'Connected to the KindMeet API.' : 'API connection is not configured — use demo mode to explore member features.'}</div>
      </form>
      <p class="muted auth-switch">${register ? 'Already a member?' : 'New to KindMeet?'} <a href="${register ? 'login' : 'register'}.html${nextQuery}">${register ? 'Sign in' : 'Create a free account'}</a></p>
      <p class="muted small">Not ready to sign up? <a href="browse.html">Keep browsing as a guest →</a></p>
    </section>
    <aside class="auth-side">
      <img src="assets/images/profiles/p5.webp" alt="Smiling woman in a rooftop garden" width="900" height="1200" loading="lazy">
      <div class="auth-side-copy"><h3>${register ? 'Join a community that dates with intention.' : 'Your matches are waiting.'}</h3><ul class="check-list"><li>Free plan, no card needed</li><li>Verified profiles</li><li>Events and local perks</li></ul></div>
    </aside>
  </main>`, register ? 'register' : 'login');
}

async function submitAuth(formData) {
  const data = Object.fromEntries(formData.entries());
  const next = safeNext(data.next);
  delete data.next;
  if (data.consentToTerms) data.consentToTerms = true;
  if (!connected()) throw new Error('API_NOT_CONNECTED');
  const result = await api(`/api/auth/${page}`, { method: 'POST', body: JSON.stringify(data) });
  state.accessToken = result.accessToken;
  state.user = result.user;
  persistRealSession(result.user);
  location.href = next;
}

/* ------------------------------------------------------------------ */
/* Guest-gated actions                                                  */
/* ------------------------------------------------------------------ */

const GATE_REASONS = {
  like: (name) => `Create a free account or sign in to like ${name || 'this profile'}.`,
  pass: (name) => `Create a free account or sign in to pass on ${name || 'this profile'}.`,
  superlike: (name) => `Create a free account or sign in to Super Like ${name || 'this profile'}.`,
  message: (name) => `Create a free account or sign in to message ${name || 'this member'}.`,
  favourite: () => 'Create a free account or sign in to save favourite profiles.',
  purchase: (plan) => `Create a free account or sign in to choose the ${plan} plan.`,
  claim: (name) => `Create a free account or sign in to claim the perk at ${name || 'this store'}.`,
  reserve: (name) => `Create a free account or sign in to reserve a spot at “${name || 'this event'}”.`,
  rewind: () => 'Create a free account or sign in to rewind your last swipe.',
};

function handleAction(action, el) {
  const id = el.dataset.id;
  const name = el.dataset.name;
  const profile = demoProfileById(id);
  switch (action) {
    case 'like':
    case 'superlike':
    case 'pass':
    case 'message':
    case 'favourite':
      return requireAuth(() => demoInteraction(action, el, profile), GATE_REASONS[action](name));
    case 'purchase':
      return requireAuth(() => choosePlan(el.dataset.plan), GATE_REASONS.purchase(el.dataset.plan));
    case 'claim':
      return requireAuth(() => toast(`Demo perk saved for ${name}. Show this screen at the counter.`, 'success'), GATE_REASONS.claim(name));
    case 'reserve':
      return requireAuth(() => toast(`Demo reservation for “${name}”. No payment was taken.`, 'success'), GATE_REASONS.reserve(name));
    case 'rewind':
      return requireAuth(() => rewindDeck(), GATE_REASONS.rewind());
    case 'retry-discover': return hydrateDiscover();
    case 'retry-matches': return hydrateMatches();
    case 'retry-messages': return hydrateConversations();
    case 'retry-profile': return hydrateMyProfile();
    case 'retry-chat': return hydrateChat(query('chat') || '');
    case 'reset-deck':
      store.set('kindmeet_demo_seen', []);
      location.reload();
      return;
    case 'signout':
      return signOut().then(() => location.reload());
    default:
  }
}

function demoInteraction(action, el, profile) {
  const pname = profile?.profile?.name || el.dataset.name || 'this member';
  const isDemoMember = Boolean(getSession()?.demo);
  const realId = profile && !profile.id.startsWith('demo-') ? profile.id : null;

  // Real API members act against the backend.
  if (!isDemoMember && connected()) {
    if (!realId) return toast(`${pname} is a demo profile — real likes apply to members shown by the KindMeet API.`, 'info');
    if (action === 'like' || action === 'superlike' || action === 'pass') {
      const type = action === 'pass' ? 'PASS' : action === 'superlike' ? 'SUPERLIKE' : 'LIKE';
      return api('/api/discover/swipes', { method: 'POST', body: JSON.stringify({ targetUserId: realId, type }) })
        .then((res) => {
          removeDeckCard(el);
          toast(res?.match ? `It’s a match with ${pname}! Open Messages to say hello.` : action === 'pass' ? `Passed on ${pname}.` : `Liked ${pname}.`, res?.match ? 'success' : 'default');
        })
        .catch((err) => toast(messageFor(err), 'error'));
    }
    if (action === 'message') { location.href = 'matches.html'; return; }
    if (action === 'favourite') return toast('Favourites are a demo feature for now — they are not saved to your real account yet.', 'info');
  }

  // Demo behaviour: keep state in localStorage so the dashboard reflects it.
  if (action === 'like' || action === 'superlike' || action === 'pass') {
    const seen = new Set(store.get('kindmeet_demo_seen', []));
    if (profile) seen.add(profile.id);
    store.set('kindmeet_demo_seen', [...seen]);
    if (action !== 'pass') {
      const likes = new Set(store.get('kindmeet_demo_likes', []));
      likes.add(profile.id);
      store.set('kindmeet_demo_likes', [...likes]);
    }
    const isMatch = action !== 'pass' && (demoLikesYou.includes(profile.id) || demoMatches.some((m) => m.profileId === profile.id));
    removeDeckCard(el);
    if (action === 'pass') toast(`Passed on ${pname}. (demo)`);
    else if (isMatch) toast(`It’s a match with ${pname}! Check your Matches page.`, 'success');
    else toast(`${action === 'superlike' ? 'Super Liked' : 'Liked'} ${pname}. (demo)`, 'success');
    return;
  }
  if (action === 'favourite') {
    const favs = new Set(store.get('kindmeet_demo_favs', []));
    const on = !favs.has(profile.id);
    if (on) favs.add(profile.id); else favs.delete(profile.id);
    store.set('kindmeet_demo_favs', [...favs]);
    document.querySelectorAll(`[data-action="favourite"][data-id="${profile.id}"]`).forEach((b) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    toast(on ? `${pname} saved to favourites. (demo)` : `${pname} removed from favourites.`, on ? 'success' : 'default');
    return;
  }
  if (action === 'message') {
    const target = el.dataset.openChat || profile?.id;
    if (target) { location.href = `messages.html?chat=${encodeURIComponent(target)}`; return; }
    toast(`Demo message to ${pname} — open your Matches to see conversations.`, 'info');
  }
}

function removeDeckCard(el) {
  const deck = document.getElementById('deck');
  if (!deck) return;
  const card = deck.querySelector('.deck-card[aria-hidden]') ? [...deck.querySelectorAll('.deck-card')].find((c) => !c.hasAttribute('aria-hidden')) : deck.querySelector('.deck-card');
  if (!card) return;
  card.classList.add(el.dataset.action === 'pass' ? 'fly-left' : 'fly-right');
  setTimeout(() => {
    card.remove();
    const rest = [...deck.querySelectorAll('.deck-card')];
    rest.reverse().forEach((c, i) => { c.style.setProperty('--depth', i); if (i > 0) c.setAttribute('aria-hidden', 'true'); else c.removeAttribute('aria-hidden'); });
    const next = rest[rest.length - 1];
    document.querySelectorAll('.deck-controls [data-id]').forEach((b) => { b.dataset.id = next?.dataset.deckId || ''; });
    const hint = document.querySelector('.deck-hint');
    if (hint) hint.textContent = `Tip: use ← and → keys. ${rest.length} ${deck.dataset.real ? 'member' : 'demo profile'}${rest.length === 1 ? '' : 's'} left.`;
    if (!rest.length) location.reload();
  }, 280);
}

function rewindDeck() {
  if (isRealMember()) return toast('Rewind is a demo/Plus feature — real swipes cannot be undone yet.', 'info');
  const seen = store.get('kindmeet_demo_seen', []);
  if (!seen.length) return toast('Nothing to rewind yet.', 'info');
  store.set('kindmeet_demo_seen', seen.slice(0, -1));
  toast('Rewound your last swipe. (demo)', 'success');
  setTimeout(() => location.reload(), 600);
}

function choosePlan(planId) {
  const plan = membershipPlans.find((p) => p.id === planId);
  store.set('kindmeet_demo_plan', planId);
  toast(`Demo checkout: ${plan?.name || planId} plan selected. No payment was made.`, 'success', 3600);
  document.querySelectorAll('.plan').forEach((c, i) => c.classList.toggle('selected', membershipPlans[i].id === planId));
  document.querySelectorAll('[data-action="purchase"]').forEach((b) => { if (b.dataset.plan === planId && b.classList.contains('btn-outline')) b.textContent = 'Current plan'; });
}

/* ------------------------------------------------------------------ */
/* Page setup helpers                                                   */
/* ------------------------------------------------------------------ */

function setupForm(id, handler) {
  const form = document.getElementById(id);
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const button = form.querySelector('button[type=submit]');
    const status = form.querySelector('[data-status]');
    button.disabled = true;
    button.textContent = 'Working…';
    try {
      await handler(new FormData(form));
    } catch (error) {
      const text = error.message === 'API_NOT_CONNECTED' ? 'Sign-in needs the KindMeet API. Use “Continue in demo mode” to explore member features now.' : messageFor(error);
      if (status) { status.textContent = text; status.className = 'notice error'; } else toast(text, 'error');
    } finally {
      button.disabled = false;
      button.textContent = button.dataset.label || 'Submit';
    }
  });
}

function setupAuthExtras() {
  document.getElementById('demo-login')?.addEventListener('click', () => {
    startDemoSession();
    location.href = safeNext(query('next'));
  });
}

function setupBrowse() {
  const host = document.getElementById('browse-results');
  if (!host) return;
  setTimeout(renderBrowseResults, 450); // brief skeleton state so the loading UI is visible
  const form = document.getElementById('browse-filters');
  form.addEventListener('submit', (e) => e.preventDefault());
  let timer;
  const apply = (e) => {
    if (!e.target.matches('[data-filter]')) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const data = Object.fromEntries([...new FormData(form).entries()].filter(([, v]) => v));
      const qs = new URLSearchParams(data).toString();
      history.replaceState(null, '', `browse.html${qs ? `?${qs}` : ''}`);
      host.innerHTML = skeletonGrid(6);
      setTimeout(renderBrowseResults, 260);
    }, e.type === 'input' ? 300 : 0);
  };
  form.addEventListener('change', apply);
  form.addEventListener('input', apply);
}

function setupDiscoveryKeys() {
  if (page !== 'discover') return;
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea, select') || !document.getElementById('gate-root')?.hidden) return;
    const likeBtn = document.querySelector('.deck-controls [data-action="like"]');
    if (!likeBtn?.dataset.id) return;
    if (e.key === 'ArrowRight') likeBtn.click();
    if (e.key === 'ArrowLeft') document.querySelector('.deck-controls [data-action="pass"]')?.click();
  });
}

function setupContact() {
  setupForm('contact-form', async () => {
    await new Promise((r) => setTimeout(r, 500));
    toast('Thanks! Your message was received (demo — nothing was sent).', 'success', 3600);
    document.getElementById('contact-form').reset();
  });
}

function setupProfileForm() {
  const form = document.getElementById('profile-form');
  if (!form) return;
  if (isRealMember()) hydrateSettingsProfile();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    const status = form.querySelector('[data-status]');
    try {
      const session = getSession();
      if (session.demo || !connected()) {
        const updated = { ...session, name: data.displayName || session.name };
        localStorage.setItem(SESSION_KEY, JSON.stringify(updated));
        store.set('kindmeet_profile', data);
        status.textContent = 'Profile saved locally (demo).';
        status.className = 'notice';
        refreshHeader();
        return;
      }
      const { profile } = await api('/api/profile/me', { method: 'PATCH', body: JSON.stringify(data) });
      if (state.user) { state.user.profile = { ...(state.user.profile || {}), ...profile }; persistRealSession(state.user); refreshHeader(); }
      status.textContent = 'Profile saved.';
      status.className = 'notice';
    } catch (error) {
      status.textContent = messageFor(error);
      status.className = 'notice error';
    }
  });
}

function setupMembershipToggle() {
  document.querySelectorAll('[data-cycle]').forEach((btn) => btn.addEventListener('click', () => {
    billingCycle = btn.dataset.cycle;
    document.querySelectorAll('[data-cycle]').forEach((b) => { const on = b === btn; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); });
    const host = document.getElementById('plans');
    if (host) host.innerHTML = planCards();
  }));
}

function setupChat() {
  setupForm('chat-form', async (formData) => {
    const text = String(formData.get('message') || '').trim();
    if (!text) return;
    const bubbles = document.querySelector('.bubbles');
    const el = document.createElement('div');
    el.className = 'bubble you';
    el.innerHTML = '<p></p><span>Now</span>';
    el.querySelector('p').textContent = text;
    bubbles.appendChild(el);
    bubbles.scrollTop = bubbles.scrollHeight;
    document.getElementById('chat-form').reset();
    toast('Message shown locally — demo conversations are not sent to a server.', 'info');
  });
}

/* ------------------------------------------------------------------ */
/* Render map and boot                                                  */
/* ------------------------------------------------------------------ */

const render = {
  admin: () => layout(`<section class="page-hero"><div class="eyebrow">Operations</div><h1>Admin access is protected</h1><p class="muted">The admin console is not exposed until authenticated RBAC, MFA, audit logging, and moderation workflows are configured.</p></section>
    <div class="card panel"><a class="btn btn-primary" href="../index.html">Back to KindMeet</a></div>`, 'admin', true),
  home,
  login: () => auth('login'),
  register: () => auth('register'),
  discover,
  browse,
  profile: () => (query('id') ? profileDetail() : myProfile()),
  matches,
  likes: likesPage,
  messages: () => (query('chat') ? chatThread(query('chat')) : messagesPage()),
  dashboard,
  settings: settingsPage,
  how: howItWorks,
  membership,
  premium,
  stores,
  events,
  about,
  contact,
  faq,
  privacy,
  terms,
  verification: () => infoPage('verification', 'Verification', 'Trust, thoughtfully', 'KYC is provider-hosted and will be enabled only after Sumsub or an equivalent provider is configured.', 'Verification gives profiles a trusted badge and protects members from impersonation.'),
  safety: () => infoPage('safety', 'Safety centre', 'Kindness first', 'Blocking and reporting are server-backed in the API. Human moderation workflows are required before launch.', 'Meet in public, tell a friend where you are going, and use our partner venues for first dates.'),
  community: () => infoPage('community', 'Communities', 'Find your people', 'Community features require persistent content models and moderation workflows before launch.', 'Communities help members with shared interests meet in groups — hobbies, parenting, faith and more.'),
  // Premium demo pages are rendered by assets/js/premium.js (loaded after this
  // file), which replaces this placeholder inside the shared shell.
  wallet: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Wallet</h1><p class="muted">Loading the KindMeet demo wallet…</p></section></main>', 'wallet'),
  earnings: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Earnings</h1><p class="muted">Loading demo earnings…</p></section></main>', 'earnings'),
  referrals: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Referrals</h1><p class="muted">Loading demo referrals…</p></section></main>', 'referrals'),
  notifications: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Notifications</h1><p class="muted">Loading notifications…</p></section></main>', 'notifications'),
  security: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Security Centre</h1><p class="muted">Loading security tools…</p></section></main>', 'security'),
  help: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Help Centre</h1><p class="muted">Loading help…</p></section></main>', 'help'),
  // Party Rooms & Games are rendered by assets/js/party.js (loaded after this
  // file), which replaces this placeholder inside the shared shell.
  games: () => layout('<main class="page" id="main"><section data-party-placeholder role="status"><h1>Party &amp; Games</h1><p class="muted">Loading demo party rooms and games…</p></section></main>', 'games'),
};

(async () => {
  await restoreSession();
  const renderCurrentPage = () => {
    document.getElementById('app').innerHTML = (render[page] || home)();
    const translator = window.KINDMEET_I18N;
    if (translator) document.querySelectorAll('[data-i18n]').forEach((node) => {
      const value = translator.t(node.dataset.i18n);
      const attribute = node.dataset.i18nAttr;
      if (attribute) node.setAttribute(attribute, value);
      else node.textContent = value;
    });
    const languageSelect = document.getElementById('language-select');
    if (languageSelect) languageSelect.value = window.KINDMEET_I18N?.current || 'en';
    const preferenceValue = (key, fallback) => { try { return localStorage.getItem(key) || fallback; } catch { return fallback; } };
    const regionSelect = document.getElementById('region-select');
    if (regionSelect) regionSelect.value = preferenceValue('kindmeet_region', '');
    const currencySelect = document.getElementById('currency-select');
    if (currencySelect) currencySelect.value = preferenceValue('kindmeet_currency', 'USD');
    const themeSelect = document.getElementById('theme-select');
    const theme = preferenceValue('kindmeet_theme', 'light');
    document.documentElement.dataset.theme = theme;
    if (themeSelect) themeSelect.value = theme;
    document.querySelectorAll('[data-local-setting]').forEach((input) => { input.checked = preferenceValue(`kindmeet_${input.dataset.localSetting}`, '0') === '1'; });
    document.querySelectorAll('[data-pref]').forEach((input) => { input.checked = preferenceValue(`kindmeet_pref_${input.dataset.pref}`, input.checked ? '1' : '0') === '1'; });
    const feature = query('feature');
    const featureNotes = {
      'smart-matches': ['Smart Matches', 'Compatibility scoring and AI-generated matchmaking are not connected yet. This link opens the existing matches preview.'],
      'recently-active': ['Recently Active', 'Activity ranking is not connected. Browse the current sample profiles; presence labels are sample data.'],
      'profile-views': ['Profile views', 'Profile-view tracking is not enabled. The list below is a clearly labeled demo preview, not a real view history.'],
      'voice-calls': ['Voice Calls', 'Voice calling is not connected. No call will be started from this preview.'],
      'video-calls': ['Video Calls', 'Video calling is not connected. No camera or microphone is accessed.'],
      'message-requests': ['Message Requests', 'A separate request inbox is not connected. Current conversations remain available in Messages.'],
      'interest-groups': ['Interest Groups', 'Group membership and posts are not connected. This is an informational preview.'],
      'travel-mode': ['Travel Mode', 'Travel destination selection and location-based search are not connected.'],
      'nearby-singles': ['Nearby Singles', 'Nearby ranking requires a location-aware backend. No device location is requested.'],
      'global-dating': ['Global Dating', 'International sample profiles are available; global preference matching is not connected.'],
      'stories': ['Stories', 'Stories and ephemeral media are not implemented. No media is uploaded or shared.'],
      'boost': ['Profile Boost', 'Profile boosting is a product preview. No ranking boost is applied.'],
      'super-likes': ['Super Likes', 'Super Likes are available in the local demo swipe experience; no paid entitlement is applied.'],
      'advanced-filters': ['Advanced Filters', 'The available demo filters are shown. Premium filter entitlements are not connected.'],
      'featured-businesses': ['Featured Businesses', 'This is the sample KindMeet store directory; paid placement is not enabled.'],
      'special-offers': ['Special Offers', 'Listings are samples. No voucher or merchant redemption is connected.'],
      'dating-gifts': ['Dating Gifts', 'Gift purchases are not available; no payment is taken.'],
      'report-user': ['Report a User', 'Reporting submission is not connected in this interface. For immediate safety concerns, contact the Safety Centre.'],
      'blocked-users': ['Blocked Users', 'A block-management list is not connected in this interface.'],
      'media': ['My Photos & Videos', 'Photo/video management and uploads are not connected in this interface.']
    };
    if (feature && featureNotes[feature]) {
      const [title, detail] = featureNotes[feature];
      const main = document.querySelector('#app main#main');
      if (main) main.insertAdjacentHTML('afterbegin', `<aside class="navigation-preview" role="status"><span class="tag">PREVIEW</span><b>${escapeHtml(title)}</b><span>${escapeHtml(detail)}</span></aside>`);
    }
    if (location.hash) setTimeout(() => { try { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch {} }, 0);
  };
  window.KINDMEET_RENDER_PAGE = renderCurrentPage;
  renderCurrentPage();
  window.addEventListener('kindmeet:language', renderCurrentPage);
  document.getElementById('app').addEventListener('change', async (event) => {
    const el = event.target;
    if (el.id === 'language-select') {
      const ok = await window.KINDMEET_I18N?.setLanguage(el.value);
      if (!ok) { el.value = 'en'; toast(window.KINDMEET_I18N?.t('language.notSupported') || 'Language unavailable.', 'info'); }
      else toast(el.value === 'en' ? 'English selected.' : 'Kiswahili preview selected. Some content remains in English.', 'success');
      return;
    }
    const keys = { 'region-select': 'kindmeet_region', 'currency-select': 'kindmeet_currency', 'theme-select': 'kindmeet_theme' };
    if (keys[el.id]) {
      try { localStorage.setItem(keys[el.id], el.value); } catch {}
      if (el.id === 'theme-select') document.documentElement.dataset.theme = el.value;
      const status = document.getElementById('settings-save-status');
      if (status) status.textContent = 'Saved on this device only. This demo does not change billing or send notifications.';
      return;
    }
    if (el.matches('[data-local-setting]')) {
      try { localStorage.setItem(`kindmeet_${el.dataset.localSetting}`, el.checked ? '1' : '0'); } catch {}
      return;
    }
    if (el.matches('[data-pref]')) {
      try { localStorage.setItem(`kindmeet_pref_${el.dataset.pref}`, el.checked ? '1' : '0'); } catch {}
    }
  });
  document.body.classList.add('page-ready');
  initShell(page === 'admin');
  refreshHeader();
  setupForm('auth-form', submitAuth);
  setupAuthExtras();
  setupBrowse();
  setupDiscoveryKeys();
  setupContact();
  setupProfileForm();
  setupMembershipToggle();
  setupChat();
  document.addEventListener('submit', async (event) => {
    if (event.target.id !== 'real-chat-form') return;
    event.preventDefault();
    const form = event.target;
    const input = form.elements.message;
    const body = input.value.trim();
    if (!body) return;
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const { message } = await api(`/api/messages/conversations/${encodeURIComponent(form.dataset.conversation)}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
      appendChatMessage(message);
      input.value = '';
    } catch (error) {
      toast(messageFor(error), 'error');
    } finally { button.disabled = false; }
  });
  window.addEventListener('kindmeet:session', refreshHeader);

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-action]');
    if (el) { event.preventDefault(); handleAction(el.dataset.action, el); }
  });
})().catch((error) => {
  console.error('KindMeet failed to initialize:', error);
  const app = document.getElementById('app');
  if (app) {
    app.innerHTML = `<main class="page" role="alert"><section class="page-hero"><div class="eyebrow">KindMeet</div><h1>We couldn’t load this page.</h1><p class="muted">Your browser reached the site, but something interrupted startup. Refresh to try again, or return to the home page.</p><div class="hero-actions"><button class="btn btn-primary" type="button" onclick="location.reload()">Refresh page</button><a class="btn btn-outline" href="index.html">Go to Home</a></div></section></main>`;
  }
  document.body.classList.add('page-ready');
});
