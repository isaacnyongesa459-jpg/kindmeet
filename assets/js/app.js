/*
 * KindMeet frontend application.
 *
 * Public pages render for guests with honest empty states and sign-in prompts.
 * Member profiles, likes, matches, messages and account data come only from
 * the KindMeet API; guests never see invented people or conversations.
 */

/* ------------------------------------------------------------------ */
/* Core: API client and session                                         */
/* ------------------------------------------------------------------ */

const API_BASE = (window.KINDMEET_CONFIG?.apiBase || '').replace(/\/$/, '');
const state = { accessToken: null, user: null };
const page = document.body.dataset.page || 'home';

const connected = () => Boolean(API_BASE);

/* Referral attribution: a ?ref=CODE link (from Referrals / Tap Game
 * friends) is captured on whatever page it lands on and persisted on
 * this device until registration completes, so navigating around the
 * site first does not lose the inviter. The register form shows the
 * code (editable) and sends it as referralCode; the server validates
 * it and credits rewards — the browser never awards anything. */
const REFERRAL_STORAGE_KEY = 'kindmeet_referral_code';
const cleanReferralCode = (value) => {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-Z0-9-]{3,40}$/.test(code) ? code : '';
};
function captureReferralCode() {
  try {
    const fromUrl = cleanReferralCode(new URLSearchParams(location.search).get('ref'));
    if (fromUrl) localStorage.setItem(REFERRAL_STORAGE_KEY, fromUrl);
    return fromUrl || cleanReferralCode(localStorage.getItem(REFERRAL_STORAGE_KEY));
  } catch { return ''; }
}
const storedReferralCode = captureReferralCode();

let refreshPromise = null;
let slowNoticeShown = false;
let serverAwake = false;
let wakePromise = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function setAuthStatus(text, className = 'notice') {
  const status = document.querySelector('#auth-form [data-status]');
  if (status) { status.textContent = text; status.className = className; }
}

// Render free tier sleeps after inactivity; first request can take ~30-60s.
// Ping health on auth pages so the wake starts before the user submits.
function wakeServer() {
  if (!connected() || serverAwake) return Promise.resolve(serverAwake);
  if (!wakePromise) {
    const runWake = async () => {
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 20000);
          const response = await fetch(`${API_BASE}/api/health/live`, { credentials: 'include', signal: controller.signal });
          clearTimeout(timer);
          if (response.ok) { serverAwake = true; return true; }
          console.error('[KindMeet API] health check HTTP', response.status);
        } catch (cause) {
          console.error('[KindMeet API] health check network error:', cause?.name || 'Error');
        }
        if (Date.now() + 3000 >= deadline) break;
        await sleep(3000);
      }
      return false;
    };
    wakePromise = runWake().finally(() => { wakePromise = null; });
  }
  return wakePromise;
}

// Retry only network/timeout failures (status 0) — never HTTP responses
// such as 401, which are real answers from an awake server.
async function withColdStartRetry(label, attempt) {
  const deadline = Date.now() + 90000;
  let tries = 0;
  for (;;) {
    tries += 1;
    try {
      return await attempt();
    } catch (error) {
      if (error.status !== 0 || Date.now() + 3000 >= deadline) throw error;
      setAuthStatus(`Waking the KindMeet server… retrying ${label} (attempt ${tries + 1}). This can take up to a minute.`);
      await sleep(3000);
    }
  }
}

async function rawApi(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 90000);
  // Render free tier sleeps: warn once instead of looking frozen.
  const slow = setTimeout(() => {
    if (!slowNoticeShown && typeof toast === 'function') {
      slowNoticeShown = true;
      toast('Waking the KindMeet server — the first request can take up to a minute.', 'info', 6000);
    }
  }, 4000);
  let response;
  try {
    const { timeoutMs, ...fetchOptions } = options;
    response = await fetch(`${API_BASE}${path}`, { ...fetchOptions, headers, credentials: 'include', signal: controller.signal });
    serverAwake = true;
  } catch (cause) {
    console.error('[KindMeet API]', path, 'network/timeout error:', cause?.name || 'Error');
    const error = new Error('NETWORK_ERROR');
    error.status = 0;
    throw error;
  } finally {
    clearTimeout(timeout);
    clearTimeout(slow);
  }
  const payload = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('[KindMeet API]', path, 'HTTP', response.status, payload.error || '');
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
    role: user.role || '',
    adminRole: user.adminRole || '',
  }));
}

// Access token lives in memory only; refresh uses the httpOnly cookie.
function refreshAccessToken() {
  if (!refreshPromise) {
    refreshPromise = withColdStartRetry('sign-in', () => rawApi('/api/auth/refresh', { method: 'POST', timeoutMs: 20000 }))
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
      if (session.email && !session.demo) state.user = { id: session.id || '', email: session.email, role: session.role || '', profile: { displayName: session.name } };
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
  NETWORK_ERROR: 'The KindMeet server is still not responding after retrying for a minute. Please check your connection and try again shortly.',
  SERVER_UNREACHABLE: 'The KindMeet server could not be woken up. Please try again in a moment — your details were not submitted.',
  REGISTER_UNCERTAIN: 'The connection dropped while creating your account, so it may already exist. Please try signing in first; if that fails, register again.',
  FORBIDDEN: 'You do not have access to that conversation.',
  TARGET_NOT_FOUND: 'That member is no longer available.',
  CANNOT_SWIPE_SELF: 'You cannot swipe on your own profile.',
  PAYPAL_NOT_CONFIGURED: 'PayPal checkout is not available yet. Nothing was charged.',
  PAYMENTS_NOT_CONFIGURED: 'Payments are not available yet. Nothing was charged.',
  CLOUDINARY_NOT_CONFIGURED: 'Photo uploads are not available yet.',
  UPLOADS_NOT_CONFIGURED: 'Photo uploads are not available yet.',
  SERVICE_UNAVAILABLE: 'This service is not available yet.',
  INSUFFICIENT_BALANCE: 'Your wallet balance is not enough for this. Deposit more USD first — nothing was charged.',
  INSUFFICIENT_FUNDS: 'Your wallet balance is not enough for this. Deposit more USD first — nothing was charged.',
  RECIPIENT_NOT_FOUND: 'No member was found for that ID, referral code or email.',
  SELF_TRANSFER: 'You cannot send money to yourself.',
  EMAIL_NOT_CONFIGURED: 'Email is not set up on KindMeet yet, so no email was sent. Please contact Kindmeet.love@gmail.com for help with your account.',
  EMAIL_SEND_FAILED: 'KindMeet could not send that email just now. Nothing was sent — please try again shortly.',
  INVALID_OR_EXPIRED_TOKEN: 'That link is invalid or has expired. Request a new one and try again.',
  RATE_LIMITED: 'Too many attempts. Please wait a few minutes and try again.',
  BLOCKED: 'You cannot contact this member because one of you has blocked the other.',
  CANNOT_BLOCK_SELF: 'You cannot block yourself.',
  CANNOT_REPORT_SELF: 'You cannot report yourself.',
  PHOTOS_NOT_CONFIGURED: 'Photo uploads are not available yet. Your profile has not changed.',
  PHOTO_LIMIT_REACHED: 'You have reached the photo limit. Remove a photo before adding another.',
  PHOTO_UPLOAD_FAILED: 'That photo could not be uploaded. Your profile has not changed.',
  PHOTO_DELETE_FAILED: 'That photo could not be removed just now. It is still on your profile.',
  PHOTO_NOT_FOUND: 'That photo is no longer on your profile.',
  PREMIUM_REQUIRED: 'That is a Premium feature. Upgrade on the Membership page to unlock it.',
  DAILY_SWIPE_LIMIT_REACHED: 'You have reached today’s free swipe limit. Premium members swipe without a daily limit — or come back tomorrow.',
  INVALID_REFERRAL_CODE: 'That referral code is not valid. Check it, or clear it to register without one.',
  MPESA_NOT_CONFIGURED: 'M-Pesa deposits are not available yet. Nothing was charged.',
  PESAPAL_NOT_CONFIGURED: 'PesaPal deposits are not available yet. Nothing was charged.',
  PUSH_NOT_CONFIGURED: 'Push notifications are not available yet.',
  SOCIAL_NOT_CONFIGURED: 'Social publishing is not configured yet — nothing was published.',
  ALREADY_VERIFIED: 'Your profile is already verified.',
  VERIFICATION_PENDING: 'Your verification request is already being reviewed.',
  MPESA_ERROR: 'M-Pesa could not start that deposit. Nothing was charged — please try again.',
  PESAPAL_ERROR: 'PesaPal could not start that deposit. Nothing was charged — please try again.',
  INVALID_PHONE_NUMBER: 'Enter a valid Kenyan M-Pesa phone number, for example 0712 345 678.',
}[error.message] || (connected() ? 'Something went wrong. Please try again.' : 'The KindMeet API is not connected yet. Set apiBase in assets/js/config.js after deploying the backend.'));

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));
}

const query = (key) => new URLSearchParams(location.search).get(key);

/* Localized label with English fallback (same pattern as phase-c.js):
 * locales/en.json + sw.json carry the keys; other locales fall back. */
const tr = (key, fallback, params) => {
  const value = window.KINDMEET_I18N?.t(key, params);
  if (value && value !== key) return value;
  return String(fallback).replace(/\{(\w+)\}/g, (_, name) => params?.[name] ?? `{${name}}`);
};
const safeNext = (value, fallback = 'discover.html') => (value && /^(admin\/)?[a-z0-9-]+\.html(\?[^\s"'<>]*)?$/i.test(value) ? value : fallback);

/* ------------------------------------------------------------------ */
/* Real API members                                                     */
/* ------------------------------------------------------------------ */

const isMember = () => connected() && isSignedIn();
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

// Only https member photos are ever rendered.
const safePhotoUrl = (url) => (typeof url === 'string' && /^https:\/\//.test(url) ? url.replace(/["'\\()\s<>`;]/g, '') : '');
const safePhotoPosition = (value) => (['center', 'top', 'bottom', 'left', 'right'].includes(value) ? value : 'center');

// Backend discovery/match/member records:
// { id, isPremium, isVerified, profile: {...}, photos: [{publicUrl,isPrimary}],
//   presence: {online,lastSeenAt,hidden}, memberSince }
function normalizeRealProfile(record) {
  const pr = record?.profile || {};
  const age = Number.isFinite(pr.age) ? pr.age : ageFromBirthDate(pr.birthDate);
  const name = pr.displayName || 'KindMeet member';
  const photos = Array.isArray(record.photos) ? record.photos : [];
  const primaryPhoto = photos.find((photo) => photo?.isPrimary) || photos[0];
  // Presence is only ever shown when the member has not hidden it.
  const rawPresence = record.presence || pr.presence || null;
  const presence = rawPresence && !rawPresence.hidden
    ? { online: Boolean(rawPresence.online), lastSeenAt: rawPresence.lastSeenAt || rawPresence.lastActiveAt || '' }
    : null;
  return {
    id: record.id,
    real: true,
    presence,
    memberSince: record.memberSince || record.createdAt || '',
    profile: {
      displayName: age ? `${name}, ${age}` : name,
      name,
      age,
      city: pr.city || '',
      country: pr.country || '',
      intention: pr.intention || '',
      bio: pr.bio || '',
      interests: Array.isArray(pr.interests) ? pr.interests : [],
      photo: safePhotoUrl(primaryPhoto?.publicUrl),
      photoPosition: 'center',
      verified: Boolean(pr.verified || pr.isVerified || record.isVerified || record.verifiedBadge),
      isPremium: Boolean(record.isPremium || pr.isPremium || record.premiumBadge),
      online: Boolean(presence?.online),
      lastActive: presence?.online ? tr('browse.online', 'Online') : 'KindMeet member',
    },
    photos,
  };
}

const loadingPanel = (text) => `<div class="card panel" role="status"><p class="muted">${escapeHtml(text)}</p><p class="muted small">The free server may take up to a minute to wake on the first request.</p></div>`;
const errorPanel = (error, action) => `<div class="card panel" role="alert"><p>${escapeHtml(messageFor(error))}</p><button class="btn btn-primary" type="button" data-action="${action}">Try again</button></div>`;
const avatarHtml = (profile, size = 64) => profile.profile.photo
  ? `<img class="match-avatar" src="${escapeHtml(profile.profile.photo)}" alt="" loading="lazy" width="${size}" height="${size}">`
  : `<span class="match-avatar dash-avatar" aria-hidden="true">${escapeHtml((profile.profile.name || 'K').charAt(0).toUpperCase())}</span>`;

/* Public config (features, PayPal, coin packages, plans), cached per page. */
let publicConfigPromise = null;
function getPublicConfig(timeoutMs) {
  if (!publicConfigPromise) {
    publicConfigPromise = api('/api/config/public', timeoutMs ? { timeoutMs } : {})
      .catch((error) => { publicConfigPromise = null; throw error; });
  }
  return publicConfigPromise;
}
window.KindMeet = { api, getPublicConfig, messageFor, escapeHtml, openSafetyDialog };

/* ------------------------------------------------------------------ */
/* Reusable blocks                                                      */
/* ------------------------------------------------------------------ */

const noticeBanner = (text) => `<div class="notice-banner">${icon('info', 16)}<span>${escapeHtml(text)}</span></div>`;

const pageHero = (eyebrow, title, copy, extra = '') => `<section class="page-hero">
  <div class="eyebrow">${eyebrow}</div>
  <h1>${title}</h1>
  <p class="muted">${copy}</p>
  ${extra}
</section>`;

/* See-translation control (i18n.js owns the toggle behaviour): shown for
 * member text such as bios, wishes and chat messages. Guests who tap it
 * get a sign-in hint; signed-in members translate into their current
 * language (English included — the source language is auto-detected). */
const translateControl = () => window.KINDMEET_I18N?.translateControlHtml?.() || '';
const AUTO_TRANSLATE_CHAT_KEY = 'kindmeet_auto_translate_chat';
const autoTranslateChatOn = () => { try { return localStorage.getItem(AUTO_TRANSLATE_CHAT_KEY) === '1'; } catch { return false; } };
const chatTranslationCache = new Map();
async function autoTranslateBubble(el, body) {
  const i18n = window.KINDMEET_I18N;
  if (!el || !body || !i18n?.translateText || el.dataset.kmTranslated === '1') return;
  const target = i18n.current || 'en';
  const cacheKey = `${target}\n${body}`;
  let translatedText = chatTranslationCache.get(cacheKey);
  if (!translatedText) {
    const result = await i18n.translateText(body, target);
    if (!result) return; // keep the original; manual See translation still offered
    translatedText = result.translatedText;
    chatTranslationCache.set(cacheKey, translatedText);
  }
  if (translatedText !== body) i18n.applyTranslation(el, translatedText);
}

/* ------------------------------------------------------------------ */
/* Community stats (GET /api/community/stats, public)                   */
/* Real counts only: skeleton while loading, and the whole section      */
/* hides gracefully if the endpoint is unavailable — never fake numbers */
/* ------------------------------------------------------------------ */

const COMMUNITY_STAT_FIELDS = [
  ['totalUsers', 'stats.members', 'Members'],
  ['onlineUsers', 'stats.onlineNow', 'Online now'],
  ['verifiedUsers', 'stats.verified', 'Verified'],
  ['totalMatches', 'stats.matches', 'Matches'],
  ['totalMessages', 'stats.messages', 'Messages'],
  ['countries', 'stats.countries', 'Countries'],
  ['joinedToday', 'stats.joinedToday', 'Joined today'],
  ['joinedThisWeek', 'stats.joinedThisWeek', 'Joined this week'],
];
let communityStatsCache = null;
let communityStatsPromise = null;

function communityStatsMarkup() {
  setTimeout(hydrateCommunityStats, 0);
  return `<section class="section community-stats" data-community-stats aria-busy="true" aria-label="${escapeHtml(tr('stats.title', 'KindMeet in numbers'))}">
    <div class="section-head"><div><div class="eyebrow">${escapeHtml(tr('stats.eyebrow', 'Community'))}</div><h2>${escapeHtml(tr('stats.title', 'KindMeet in numbers'))}</h2><p class="muted">${escapeHtml(tr('stats.subtitle', 'Real counts from the KindMeet community, updated as members join and connect.'))}</p></div></div>
    <div class="community-stats-grid" data-community-stats-grid aria-hidden="true">${COMMUNITY_STAT_FIELDS.map(() => '<div class="card community-stat"><span class="sk sk-line w60"></span><span class="sk sk-line w40"></span></div>').join('')}</div>
  </section>`;
}

function fetchCommunityStats() {
  if (communityStatsCache && Date.now() - communityStatsCache.at < 60000) {
    return Promise.resolve(communityStatsCache.stats);
  }
  if (!communityStatsPromise) {
    communityStatsPromise = api('/api/community/stats')
      .then((result) => {
        const stats = result?.stats || null;
        if (!stats || typeof stats !== 'object') throw new Error('STATS_UNAVAILABLE');
        communityStatsCache = { stats, at: Date.now() };
        return stats;
      })
      .finally(() => { communityStatsPromise = null; });
  }
  return communityStatsPromise;
}

async function hydrateCommunityStats() {
  const sections = document.querySelectorAll('[data-community-stats]:not([data-community-stats-done])');
  if (!sections.length) return;
  sections.forEach((section) => { section.dataset.communityStatsDone = '1'; });
  if (!connected()) {
    sections.forEach((section) => { section.hidden = true; section.removeAttribute('aria-busy'); });
    return;
  }
  try {
    const stats = await fetchCommunityStats();
    const formatter = new Intl.NumberFormat(window.KINDMEET_I18N?.current || undefined);
    const tiles = COMMUNITY_STAT_FIELDS
      .filter(([field]) => Number.isFinite(Number(stats[field])) && stats[field] != null)
      .map(([field, key, fallback]) => `<div class="card community-stat"><b>${escapeHtml(formatter.format(Number(stats[field])))}</b><span>${escapeHtml(tr(key, fallback))}</span></div>`)
      .join('');
    if (!tiles) throw new Error('STATS_UNAVAILABLE');
    sections.forEach((section) => {
      if (!section.isConnected) return;
      const grid = section.querySelector('[data-community-stats-grid]');
      if (grid) { grid.innerHTML = tiles; grid.removeAttribute('aria-hidden'); }
      section.removeAttribute('aria-busy');
    });
  } catch {
    // Endpoint absent/unavailable: hide the section rather than show
    // invented numbers. A later page load retries.
    sections.forEach((section) => { section.hidden = true; section.removeAttribute('aria-busy'); });
  }
}

/* Public member counter (Discover): exact real counts from
 * /api/community/stats — total joined, active now, joined this week.
 * No rounding, no "+" unless the number itself is exact; hides on error. */
function memberCounterMarkup() {
  setTimeout(hydrateMemberCounter, 0);
  return `<section class="member-counter" data-member-counter aria-busy="true" aria-label="${escapeHtml(tr('stats.memberCounter', 'KindMeet members'))}">
    <p class="member-counter-headline" data-member-counter-headline><span class="sk sk-line w60"></span></p>
    <div class="member-counter-row" data-member-counter-row aria-hidden="true"></div>
  </section>`;
}
async function hydrateMemberCounter() {
  const sections = document.querySelectorAll('[data-member-counter]:not([data-member-counter-done])');
  if (!sections.length) return;
  sections.forEach((section) => { section.dataset.memberCounterDone = '1'; });
  if (!connected()) { sections.forEach((x) => { x.hidden = true; }); return; }
  try {
    const stats = await fetchCommunityStats();
    const fmt = new Intl.NumberFormat(window.KINDMEET_I18N?.current || undefined);
    const total = Number(stats.totalUsers);
    if (!Number.isFinite(total)) throw new Error('STATS_UNAVAILABLE');
    sections.forEach((section) => {
      if (!section.isConnected) return;
      const headline = section.querySelector('[data-member-counter-headline]');
      const row = section.querySelector('[data-member-counter-row]');
      if (headline) headline.textContent = tr('stats.joinPeople', 'Join {count} people already discovering meaningful connections on KindMeet.', { count: fmt.format(total) });
      if (row) {
        row.removeAttribute('aria-hidden');
        row.innerHTML = [
          [stats.onlineUsers, tr('stats.activeNow', 'active now')],
          [stats.joinedThisWeek, tr('stats.newThisWeek', 'joined this week')],
          [stats.countries, tr('stats.countries', 'Countries')],
        ].filter(([v]) => Number.isFinite(Number(v)) && v != null)
          .map(([v, label]) => `<span class="member-counter-chip"><b>${escapeHtml(fmt.format(Number(v)))}</b> ${escapeHtml(label)}</span>`).join('');
      }
      section.removeAttribute('aria-busy');
    });
  } catch { sections.forEach((x) => { x.hidden = true; x.removeAttribute('aria-busy'); }); }
}

/* Presence + member-since line for member cards. Hidden presence
 * (presence.hidden, normalized to null) shows nothing at all. */
function memberPresenceHtml(profile) {
  const presence = profile.presence || null;
  const parts = [];
  if (presence?.online) {
    parts.push(`<span class="member-presence is-online"><span class="presence-dot online" aria-hidden="true"></span>${escapeHtml(tr('browse.online', 'Online'))}</span>`);
  } else if (presence?.lastSeenAt) {
    const seen = new Date(presence.lastSeenAt);
    if (!Number.isNaN(seen.getTime())) {
      const when = seen.toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      parts.push(`<span class="member-presence"><span class="presence-dot" aria-hidden="true"></span>${escapeHtml(tr('browse.lastSeen', 'Last seen {time}', { time: when }))}</span>`);
    }
  }
  if (profile.memberSince) {
    const since = new Date(profile.memberSince);
    if (!Number.isNaN(since.getTime())) {
      const when = since.toLocaleDateString([], { month: 'short', year: 'numeric' });
      parts.push(`<span class="member-since">${escapeHtml(tr('browse.memberSince', 'Member since {date}', { date: when }))}</span>`);
    }
  }
  return parts.length ? `<p class="member-meta">${parts.join('')}</p>` : '';
}

function profileCard(profile, { compact = false } = {}) {
  const p = profile.profile || {};
  const photo = safePhotoUrl(p.photo || profile.photos?.find((item) => item?.isPrimary)?.publicUrl || profile.photos?.[0]?.publicUrl);
  const name = escapeHtml(p.displayName || 'KindMeet member');
  return `<article class="card profile-card" data-profile-id="${escapeHtml(profile.id)}" data-age="${p.age || ''}" data-name="${name}">
    <a class="profile-image${photo ? '' : ' no-photo'}" href="profile.html?id=${encodeURIComponent(profile.id)}" aria-label="View profile of ${name}">
      ${photo ? `<img class="profile-photo-img" src="${escapeHtml(photo)}" alt="" loading="lazy" decoding="async" style="object-position:${safePhotoPosition(p.photoPosition)}">` : `<span class="photo-fallback">${icon('user', 40)}</span>`}
      <span class="photo-badges"><span class="badge-member">Member</span>${p.isPremium ? `<span class="badge-premium">${icon('crown', 12)} Premium</span>` : ''}${p.verified ? `<span class="badge-verified">${icon('shield', 12)} Verified</span>` : ''}</span>
      <div class="profile-info"><h3>${name}</h3><span>${icon('map', 13)} ${escapeHtml([p.city, p.country].filter(Boolean).join(', ') || 'Location hidden')}</span></div>
    </a>
    <div class="profile-body">
      ${memberPresenceHtml(profile)}
      <p class="intention">${escapeHtml(p.intention || 'This member has not added an intention yet.')}</p>
      ${compact ? '' : (p.bio ? `<div data-km-translatable><p class="muted bio" data-km-translate-text>${escapeHtml(p.bio)}</p>${translateControl()}</div>` : '<p class="muted bio">No public bio yet.</p>')}
      <div class="tags">${(p.interests || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div>
      <div class="card-actions">
        <button class="btn btn-soft" type="button" data-action="pass" data-id="${escapeHtml(profile.id)}" data-name="${name}">Pass</button>
        <button class="btn btn-soft" type="button" data-action="message" data-id="${escapeHtml(profile.id)}" data-name="${name}">${icon('message', 16)} Message</button>
        <button class="btn btn-primary grow" type="button" data-action="like" data-id="${escapeHtml(profile.id)}" data-name="${name}">${icon('heart', 16)} Like</button>
      </div>
      ${safetyButtons(profile.id, p.name || 'this member')}
    </div>
  </article>`;
}


/* ------------------------------------------------------------------ */
/* Safety: block / report                                               */
/* ------------------------------------------------------------------ */

const REPORT_CATEGORIES = [
  ['harassment', 'Harassment or abuse'],
  ['scam', 'Scam or asking for money'],
  ['fake', 'Fake profile or impersonation'],
  ['inappropriate', 'Inappropriate content or behaviour'],
  ['other', 'Something else'],
];

// Small Block / Report buttons shown on member cards and profiles.
const safetyButtons = (id, name, conversationId = '') => `
  <span class="safety-actions">
    <button class="btn btn-soft btn-sm" type="button" data-action="report" data-id="${escapeHtml(id)}" data-name="${escapeHtml(name)}" data-conversation="${escapeHtml(conversationId)}">${icon('shield', 14)} Report</button>
    <button class="btn btn-soft btn-sm" type="button" data-action="block" data-id="${escapeHtml(id)}" data-name="${escapeHtml(name)}" data-conversation="${escapeHtml(conversationId)}">Block</button>
  </span>`;

function closeSafetyDialog() {
  document.getElementById('safety-dialog-root')?.remove();
  document.body.classList.remove('no-scroll');
}

// Accessible confirm dialog for blocking and reporting. Nothing is
// sent until the member confirms; the API result decides the toast.
function openSafetyDialog({ targetId, name = 'this member', mode = 'block', conversationId = '', onDone } = {}) {
  if (!targetId) return;
  closeSafetyDialog();
  const root = document.createElement('div');
  root.id = 'safety-dialog-root';
  const isReport = mode === 'report';
  root.innerHTML = `
    <div class="modal-backdrop" data-safety-close></div>
    <div class="modal-card safety-dialog" role="dialog" aria-modal="true" aria-labelledby="safety-dialog-title" tabindex="-1">
      <button class="modal-x" type="button" data-safety-close aria-label="Close">${icon('close', 20)}</button>
      <h2 id="safety-dialog-title">${isReport ? `Report ${escapeHtml(name)}` : `Block ${escapeHtml(name)}?`}</h2>
      ${isReport ? `
      <form id="safety-report-form">
        <p class="muted">Tell the KindMeet team what happened. ${escapeHtml(name)} will not be told who reported them.</p>
        <fieldset class="safety-categories">
          <legend>Reason</legend>
          ${REPORT_CATEGORIES.map(([value, label], i) => `
            <label class="consent"><input type="radio" name="reason" value="${value}"${i === 0 ? ' required' : ''}> ${label}</label>`).join('')}
        </fieldset>
        <label class="form-label" for="safety-details">Details (optional)</label>
        <textarea class="input" id="safety-details" name="details" rows="3" maxlength="1000" placeholder="Anything the team should know"></textarea>
        <label class="consent"><input type="checkbox" name="alsoBlock" checked> Also block ${escapeHtml(name)} so they cannot contact me</label>
        <div data-status class="notice" role="status"></div>
        <div class="gate-actions">
          <button class="btn btn-danger full" type="submit">Send report</button>
          <button class="btn btn-outline full" type="button" data-safety-close>Cancel</button>
        </div>
      </form>` : `
      <p class="muted">${escapeHtml(name)} will no longer see your profile, like you, match with you or message you. You can unblock them later in the Security Centre.</p>
      <div data-status class="notice" role="status"></div>
      <div class="gate-actions">
        <button class="btn btn-danger full" type="button" data-safety-confirm-block>Block ${escapeHtml(name)}</button>
        <button class="btn btn-outline full" type="button" data-safety-close>Cancel</button>
      </div>`}
    </div>`;
  document.body.appendChild(root);
  document.body.classList.add('no-scroll');
  root.querySelector('.modal-card')?.focus();
  const status = root.querySelector('[data-status]');
  const finish = (message) => {
    closeSafetyDialog();
    toast(message, 'success', 4200);
    if (typeof onDone === 'function') onDone();
    else {
      document.querySelectorAll(`.profile-card[data-profile-id="${CSS.escape(targetId)}"]`)
        .forEach((card) => card.remove());
    }
  };
  root.addEventListener('click', async (event) => {
    if (event.target.closest('[data-safety-close]')) { closeSafetyDialog(); return; }
    const confirm = event.target.closest('[data-safety-confirm-block]');
    if (!confirm) return;
    confirm.disabled = true;
    try {
      await api('/api/discover/blocks', { method: 'POST', body: JSON.stringify({ targetUserId: targetId }) });
      finish(`${name} has been blocked. They can no longer contact you.`);
    } catch (error) {
      status.textContent = messageFor(error);
      status.className = 'notice error';
      confirm.disabled = false;
    }
  });
  root.querySelector('#safety-report-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form).entries());
    if (!data.reason) {
      status.textContent = 'Please choose a reason for your report.';
      status.className = 'notice error';
      return;
    }
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const result = await api('/api/discover/reports', {
        method: 'POST',
        body: JSON.stringify({
          targetUserId: targetId,
          reason: data.reason,
          details: (data.details || '').trim() || undefined,
          conversationId: conversationId || undefined,
          alsoBlock: Boolean(data.alsoBlock),
        }),
      });
      finish(result.duplicate
        ? 'You already reported this member recently — the team has your earlier report.'
        : `Thank you. Your report about ${name} has been sent to the KindMeet team${result.blocked ? ' and they have been blocked' : ''}.`);
    } catch (error) {
      status.textContent = messageFor(error);
      status.className = 'notice error';
      button.disabled = false;
    }
  });
  const onKey = (event) => {
    if (event.key === 'Escape') { closeSafetyDialog(); document.removeEventListener('keydown', onKey); }
  };
  document.addEventListener('keydown', onKey);
}

async function unblockMember(targetId, name = 'this member', onDone) {
  try {
    await api(`/api/discover/blocks/${encodeURIComponent(targetId)}`, { method: 'DELETE' });
    toast(`${name} has been unblocked.`, 'success');
    if (typeof onDone === 'function') onDone();
  } catch (error) {
    toast(messageFor(error), 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Home                                                                 */
/* ------------------------------------------------------------------ */

function home() {
  const interests = ['Music', 'Travel', 'Cooking', 'Fitness', 'Books', 'Film', 'Art', 'Outdoors', 'Coffee', 'Dancing', 'Photography', 'Faith'];
  return layout(`<main class="page" id="main">
  <div data-christmas-home hidden></div>
  <section class="hero">
    <div class="hero-copy">
      <div class="eyebrow">KindMeet · Dating with intention</div>
      <h1>Meet people who are<br>looking for the same thing.</h1>
      <p class="hero-lede">Say what you are looking for, discover real members, and start a conversation only when the interest is mutual. No public profiles, no pressure — just a calmer way to meet someone.</p>
      <div class="hero-actions">
        <a class="btn btn-primary btn-lg" href="${isSignedIn() ? 'discover.html' : 'register.html'}">${isSignedIn() ? 'Discover members' : 'Create free profile'} ${icon('arrow', 18)}</a>
        <a class="btn btn-outline btn-lg" href="how-it-works.html">How it works</a>
      </div>
      <div class="hero-note">${icon('info', 14)} Member profiles are private — sign in to see who is on KindMeet.</div>
      <div class="hero-trust" aria-label="KindMeet commitments">
        <span>${icon('shield', 15)} Safety tools built in</span>
        <span>${icon('lock', 15)} Privacy by default</span>
        <span>${icon('heart', 15)} Real intentions first</span>
      </div>
    </div>
    <div class="hero-art">
      <div class="portrait main"><img src="assets/images/hero.webp" alt="A couple laughing together at a rooftop café at sunset" width="900" height="1125" fetchpriority="high"></div>
      <div class="hero-card" aria-label="How KindMeet keeps dating kind">
        <span class="hero-card-icon">${icon('shield', 20)}</span>
        <span class="hero-card-copy"><b>Private by default</b><small>Profiles are visible only to signed-in members, and chat opens only on a mutual match.</small></span>
      </div>
      <div class="hero-card hero-card-alt" aria-label="KindMeet intentions">
        <span class="hero-card-icon">${icon('heart', 20)}</span>
        <span class="hero-card-copy"><b>Intentions up front</b><small>Everyone says what they are looking for, so you meet people on the same page.</small></span>
      </div>
    </div>
  </section>

  <section class="trust-strip" aria-label="Why KindMeet">
    <div>${icon('shield', 20)}<span><b>Safety first</b>Meet in public, tell a friend</span></div>
    <div>${icon('lock', 20)}<span><b>Privacy by default</b>Profiles are members-only</span></div>
    <div>${icon('heart', 20)}<span><b>Real intentions</b>Say what you want early</span></div>
    <div>${icon('message', 20)}<span><b>Mutual matches</b>Chat opens when you both like</span></div>
  </section>

  ${communityStatsMarkup()}

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Discover</div><h2>People you could meet</h2><p class="muted">Profiles are shown only to signed-in members, so nobody is displayed publicly without joining KindMeet.</p></div></div>
    ${isSignedIn()
      ? `<div class="card panel"><p class="muted">Your next matches are waiting in Discover.</p><div class="inline-actions"><a class="btn btn-primary" href="discover.html">Open Discover</a><a class="btn btn-outline" href="browse.html">Browse members</a></div></div>`
      : emptyState({ iconName: 'lock', title: 'Sign in to see members', text: 'Create a free account to discover real KindMeet members near you. Browsing information about KindMeet stays open to everyone.', action: '<div class="inline-actions"><a class="btn btn-primary" href="register.html">Create free account</a><a class="btn btn-outline" href="login.html">Sign in</a></div>' })}
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Explore</div><h2>More than matching</h2></div></div>
    <div class="explore-grid">
      <a class="explore-tile tile-events" href="events.html">${icon('calendar', 22)}<h3>Events</h3><p>Hosted meetups are coming soon.</p><span>About events ${icon('arrow', 15)}</span></a>
      <a class="explore-tile tile-stores" href="stores.html">${icon('coffee', 22)}<h3>Local Stores</h3><p>Partner venues and member perks are coming soon.</p><span>About local stores ${icon('arrow', 15)}</span></a>
      <a class="explore-tile tile-plans" href="membership.html">${icon('crown', 22)}<h3>Membership Plans</h3><p>Free to start. Upgrade when you are ready.</p><span>Compare plans ${icon('arrow', 15)}</span></a>
      <a class="explore-tile tile-premium" href="premium.html">${icon('zap', 22)}<h3>Premium Features</h3><p>More likes, Super Likes and advanced filters.</p><span>See features ${icon('arrow', 15)}</span></a>
    </div>
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">How it works</div><h2>From hello to a real date</h2></div><a class="btn btn-outline" href="how-it-works.html">Full guide ${icon('arrow', 16)}</a></div>
    <ol class="steps">${howItWorksSteps.map((step) => `<li><span class="step-no">${step.step}</span><h3>${step.title}</h3><p class="muted">${step.text}</p></li>`).join('')}</ol>
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Safety first</div><h2>Date with confidence</h2><p class="muted">Kindness is the product. These commitments shape every KindMeet feature — and a Quick exit button is always on screen.</p></div><a class="btn btn-outline" href="safety.html">Visit the Safety Centre ${icon('arrow', 16)}</a></div>
    <div class="km-safety">
      <article>${icon('shield', 24)}<h3>Verification, honestly labelled</h3><p>Badges only appear where checks support them.</p><a href="verification.html">How verification works →</a></article>
      <article>${icon('lock', 24)}<h3>Privacy by default</h3><p>Member profiles are private, and you share personal details only when you choose to.</p><a href="privacy.html">Read our privacy policy →</a></article>
      <article>${icon('calendar', 24)}<h3>Meet in the real world, safely</h3><p>First dates belong in public places. Tell a friend where you are going.</p><a href="safety.html">Safety tips →</a></article>
    </div>
  </section>

  <section class="section">
    <div class="section-head"><div><div class="eyebrow">Start with an interest</div><h2>What are you into?</h2><p class="muted">Find members who share your interests.</p></div></div>
    <div class="km-intentions">${interests.map((i) => `<a href="browse.html?interest=${encodeURIComponent(i)}">${escapeHtml(i)}</a>`).join('')}</div>
  </section>

  ${socialSectionMarkup()}

  <section class="cta-band">
    <div><h2>Ready when you are.</h2><p>Create a free profile and start connecting with real members.</p></div>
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
  return `<article class="deck-card" data-deck-id="${escapeHtml(p.id)}" style="--depth:${depth}" ${depth > 0 ? 'aria-hidden="true"' : ''}>
    <div class="deck-photo"${photo ? ` style="background-image:url('${photo}');background-position:${safePhotoPosition(pr.photoPosition)}"` : ''}>
      ${photo ? '' : `<span class="photo-fallback">${icon('user', 48)}</span>`}
      <div class="deck-shade"></div>
      ${pr.isPremium ? `<span class="badge-premium deck-premium">${icon('crown', 12)} Premium</span>` : ''}
      <div class="deck-info"><h2>${escapeHtml(pr.displayName)}</h2><span>${icon('map', 14)} ${escapeHtml(place || 'Location hidden')} · ${escapeHtml(pr.lastActive || '')}</span><p>${escapeHtml(pr.intention || '')}</p></div>
      <span class="stamp like">LIKE</span><span class="stamp nope">PASS</span>
    </div>
  </article>`;
}

let discoverPremium = null;
function deckHtml(list) {
  const deck = list.slice(0, 3).map((profile, i) => deckCard(profile, i)).reverse().join('');
  const controls = `<div class="deck-controls">
    <button class="deck-btn rewind" type="button" data-action="rewind" aria-label="Rewind">${icon('undo', 22)}</button>
    <button class="deck-btn nope" type="button" data-action="pass" data-id="${escapeHtml(list[0]?.id || '')}" data-name="${escapeHtml(list[0]?.profile?.name || '')}" aria-label="Pass">${icon('x', 28)}</button>
    <button class="deck-btn super" type="button" data-action="superlike" data-id="${escapeHtml(list[0]?.id || '')}" data-name="${escapeHtml(list[0]?.profile?.name || '')}" aria-label="Super like">${icon('star', 22)}</button>
    <button class="deck-btn like" type="button" data-action="like" data-id="${escapeHtml(list[0]?.id || '')}" data-name="${escapeHtml(list[0]?.profile?.name || '')}" aria-label="Like">${icon('heart', 28)}</button>
  </div>`;
  const top = list[0];
  const safety = top ? `<div class="deck-safety">${safetyButtons(top.id, top.profile?.name || 'this member')}</div>` : '';
  const swipeHint = discoverPremium && !discoverPremium.isPremium
    && discoverPremium.swipesRemainingToday != null
    ? ` ${discoverPremium.swipesRemainingToday} free swipe${discoverPremium.swipesRemainingToday === 1 ? '' : 's'} left today (Premium is unlimited).`
    : '';
  return `<div class="deck" id="deck">${deck}</div>${controls}${safety}<p class="deck-hint">Tip: use ← and → keys. ${list.length} member${list.length === 1 ? '' : 's'} left.${swipeHint}</p>`;
}

async function hydrateDiscover() {
  const host = document.getElementById('real-discover');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const { profiles, premium } = await api('/api/discover');
    discoverPremium = premium || null;
    const list = (profiles || []).filter((r) => r.profile).map(normalizeRealProfile);
    host.innerHTML = list.length ? deckHtml(list) : emptyState({
      iconName: 'sparkles',
      title: 'No new members to show yet',
      text: 'You have seen everyone currently discoverable, or no other members have joined yet. Check back soon.',
      action: '<a class="btn btn-primary" href="matches.html">See your matches</a>',
    });
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-discover');
  } finally {
    delete host.dataset.loading;
  }
}

function discover() {
  if (!isSignedIn()) {
    return layout(`<main class="page discover-page" id="main">
    <div class="section-head"><div><div class="eyebrow">Discover</div><h1>Discover people</h1><p class="muted">Member profiles are private, so Discover needs a free account.</p></div></div>
    ${memberCounterMarkup()}
    ${emptyState({ iconName: 'lock', title: 'Sign in to discover members', text: 'Create a free account to see real KindMeet members, like profiles and match. Nothing is shown to guests.', action: '<div class="inline-actions"><a class="btn btn-primary" href="register.html?next=discover.html">Create free account</a><a class="btn btn-outline" href="login.html?next=discover.html">Sign in</a></div>' })}
    ${communityStatsMarkup()}
  </main>`, 'discover');
  }
  setTimeout(hydrateDiscover, 0);
  return layout(`<main class="page discover-page" id="main">
    <div class="section-head"><div><div class="eyebrow">Discover</div><h1>Discover people</h1><p class="muted">Real KindMeet members. Swipe or use the buttons — a mutual like opens a conversation.</p></div>
      <div class="toolbar-inline"><a class="btn btn-outline" href="browse.html">${icon('search', 16)} ${escapeHtml(tr('browse.browseMembers', 'Browse members'))}</a><a class="btn btn-outline" href="matches.html">${icon('heart', 16)} Your matches</a></div></div>
    ${memberCounterMarkup()}
    <div class="deck-wrap" id="real-discover">${loadingPanel('Loading members near you…')}</div>
    ${communityStatsMarkup()}
  </main>`, 'discover');
}

/* ------------------------------------------------------------------ */
/* Browse profiles (search + filters + skeleton + empty)                */
/* ------------------------------------------------------------------ */

let browseProfiles = [];
const browseState = {
  cursor: null, hasMore: false, loading: false, loaded: 0,
  requestSeq: 0, observer: null,
};
const BROWSE_AGE_RANGES = { '18-25': [18, 25], '26-30': [26, 30], '31+': [31, null] };

/* Filters live in the URL (q/interest/country/age/online/recent) so a
 * filtered view is shareable; the legacy city param still maps to
 * country for old links. Filtering itself is server-side via
 * GET /api/discover/members. */
function browseFilters() {
  return {
    q: (query('q') || '').trim(),
    interest: (query('interest') || '').trim(),
    country: (query('country') || query('city') || '').trim(),
    age: BROWSE_AGE_RANGES[query('age')] ? query('age') : '',
    online: ['1', 'true'].includes(query('online') || ''),
    recent: ['1', 'true'].includes(query('recent') || ''),
  };
}

function browseMembersUrl(filters, cursor) {
  const params = new URLSearchParams({ limit: '20' });
  if (filters.q) params.set('q', filters.q);
  if (filters.country) params.set('country', filters.country);
  if (filters.interest) params.set('interest', filters.interest);
  const range = BROWSE_AGE_RANGES[filters.age];
  if (range) {
    params.set('minAge', String(range[0]));
    if (range[1] != null) params.set('maxAge', String(range[1]));
  }
  if (filters.online) params.set('online', '1');
  if (filters.recent) params.set('recent', '1');
  if (cursor) params.set('cursor', cursor);
  return `/api/discover/members?${params.toString()}`;
}

function browse() {
  if (!isSignedIn()) {
    return layout(`<main class="page" id="main">
    ${pageHero('Browse profiles', 'Find someone<br>worth your time.', 'Member profiles are private, so browsing needs a free account.')}
    ${memberCounterMarkup()}
    ${emptyState({ iconName: 'lock', title: 'Sign in to browse members', text: 'Create a free account to search and filter real KindMeet members by interest, location and age.', action: '<div class="inline-actions"><a class="btn btn-primary" href="register.html?next=browse.html">Create free account</a><a class="btn btn-outline" href="login.html?next=browse.html">Sign in</a></div>' })}
  </main>`, 'browse');
  }
  const filters = browseFilters();
  const hasFilters = Boolean(filters.q || filters.interest || filters.country || filters.age || filters.online || filters.recent);
  setTimeout(() => { setupBrowse(); hydrateBrowse(); }, 0);
  return layout(`<main class="page" id="main">
    ${pageHero('Browse profiles', 'Find someone<br>worth your time.', 'Search and filter real KindMeet members by interest, country and age.')}
    <form class="filters card" id="browse-filters" role="search" autocomplete="off">
      <label class="field search-field"><span>Search</span><div class="search-wrap">${icon('search', 18)}<input class="input" type="search" name="q" data-filter value="${escapeHtml(filters.q)}" placeholder="Name, bio or keyword" aria-label="Search profiles"></div></label>
      <label class="field"><span>Interest</span><input class="input" type="text" name="interest" data-filter value="${escapeHtml(filters.interest)}" placeholder="e.g. Music" aria-label="Filter by interest"></label>
      <label class="field"><span>${escapeHtml(tr('browse.country', 'Country'))}</span><input class="input" type="text" name="country" data-filter value="${escapeHtml(filters.country)}" placeholder="${escapeHtml(tr('browse.countryPlaceholder', 'e.g. Kenya'))}" aria-label="Filter by country"></label>
      <label class="field"><span>Age</span><select class="select" name="age" data-filter>
        <option value=""${filters.age === '' ? ' selected' : ''}>Any age</option>
        <option value="18-25"${filters.age === '18-25' ? ' selected' : ''}>18 – 25</option>
        <option value="26-30"${filters.age === '26-30' ? ' selected' : ''}>26 – 30</option>
        <option value="31+"${filters.age === '31+' ? ' selected' : ''}>31+</option></select></label>
      <div class="browse-toggles">
        <label class="km-toggle"><input type="checkbox" name="online" value="1" data-filter${filters.online ? ' checked' : ''}> ${escapeHtml(tr('browse.onlineNow', 'Online now'))}</label>
        <label class="km-toggle"><input type="checkbox" name="recent" value="1" data-filter${filters.recent ? ' checked' : ''}> ${escapeHtml(tr('browse.recentlyJoined', 'Recently joined'))}</label>
      </div>
      <a class="btn btn-soft clear-filters" href="browse.html"${hasFilters ? '' : ' hidden'}>Clear</a>
    </form>
    <div id="browse-results" aria-live="polite">${skeletonGrid(6)}</div>
  </main>`, 'browse');
}

function browseCountText() {
  const count = browseState.loaded;
  const base = `${count} profile${count === 1 ? '' : 's'} shown`;
  return browseState.hasMore ? `${base} · ${tr('browse.moreAvailable', 'more members available')}` : base;
}

function browseFooterHtml() {
  if (!browseState.hasMore) {
    return browseState.loaded
      ? `<p class="muted small browse-end">${escapeHtml(tr('browse.endOfResults', "You've seen everyone who matches."))}</p>`
      : '';
  }
  return `<div class="browse-more">
    <div data-browse-sentinel aria-hidden="true"></div>
    <button class="btn btn-outline" type="button" data-browse-load-more>${escapeHtml(tr('browse.loadMore', 'Load more members'))}</button>
    <p class="muted small" data-browse-more-status role="status"></p>
  </div>`;
}

function updateBrowseChrome(host) {
  const count = host.querySelector('[data-browse-count]');
  if (count) count.textContent = browseCountText();
  const footer = host.querySelector('[data-browse-footer]');
  if (footer) footer.innerHTML = browseFooterHtml();
  observeBrowseSentinel(host);
}

function observeBrowseSentinel(host) {
  browseState.observer?.disconnect();
  browseState.observer = null;
  const sentinel = host.querySelector('[data-browse-sentinel]');
  if (!sentinel || !browseState.hasMore || !('IntersectionObserver' in window)) return;
  browseState.observer = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting) && sentinel.isConnected) {
      loadBrowsePage({ append: true });
    }
  }, { rootMargin: '400px 0px' });
  browseState.observer.observe(sentinel);
}

/* First page (reset) or next cursor page (append). A request sequence
 * number drops stale responses when filters change mid-flight. */
async function loadBrowsePage({ append = false } = {}) {
  const host = document.getElementById('browse-results');
  if (!host) return;
  // A reset (filter change) supersedes an in-flight page via requestSeq;
  // only appends are blocked while a page is loading.
  if (append && (browseState.loading || !browseState.hasMore)) return;
  const seq = append ? browseState.requestSeq : ++browseState.requestSeq;
  browseState.loading = true;
  const filters = browseFilters();
  const hasFilters = Boolean(filters.q || filters.interest || filters.country || filters.age || filters.online || filters.recent);
  if (!append) {
    browseState.cursor = null;
    browseState.hasMore = false;
    browseState.loaded = 0;
    browseProfiles = [];
    browseState.observer?.disconnect();
    host.innerHTML = skeletonGrid(6);
  } else {
    const button = host.querySelector('[data-browse-load-more]');
    if (button) { button.disabled = true; button.textContent = tr('browse.loadingMore', 'Loading more members…'); }
  }
  try {
    const result = await api(browseMembersUrl(filters, append ? browseState.cursor : null));
    if (seq !== browseState.requestSeq || !host.isConnected) return;
    const members = (result?.members || []).filter((record) => record?.profile).map(normalizeRealProfile);
    browseProfiles = append ? browseProfiles.concat(members) : members;
    browseState.loaded = browseProfiles.length;
    browseState.cursor = result?.nextCursor || null;
    // An empty page ends pagination (also stops the sentinel looping).
    browseState.hasMore = Boolean(result?.hasMore && browseState.cursor && members.length);
    if (!append) {
      if (!members.length) {
        host.innerHTML = `<div class="result-count" data-browse-count>${escapeHtml(browseCountText())}</div>` + (hasFilters
          ? emptyState({
            title: 'No profiles match those filters',
            text: 'Try removing a filter or searching for something broader.',
            action: '<a class="btn btn-primary" href="browse.html">Reset filters</a>',
          })
          : emptyState({
            iconName: 'sparkles',
            title: 'No members to show yet',
            text: 'No other members are discoverable right now. Check back soon — new members join over time.',
            action: '<a class="btn btn-primary" href="discover.html">Open Discover</a>',
          }));
        return;
      }
      host.innerHTML = `<div class="result-count" data-browse-count></div><div class="grid" data-browse-grid>${members.map((profile) => profileCard(profile)).join('')}</div><div data-browse-footer></div>`;
    } else if (members.length) {
      host.querySelector('[data-browse-grid]')?.insertAdjacentHTML('beforeend', members.map((profile) => profileCard(profile)).join(''));
    }
    updateBrowseChrome(host);
  } catch (error) {
    if (seq !== browseState.requestSeq || !host.isConnected) return;
    if (!append) {
      host.innerHTML = errorPanel(error, 'retry-browse');
    } else {
      // Keep the members already shown; offer an honest retry for the rest.
      const footer = host.querySelector('[data-browse-footer]');
      if (footer) {
        footer.innerHTML = `<div class="browse-more"><p class="notice error" role="alert">${escapeHtml(messageFor(error))}</p><button class="btn btn-outline" type="button" data-browse-load-more>${escapeHtml(tr('common.retry', 'Try again'))}</button></div>`;
      }
    }
  } finally {
    if (seq === browseState.requestSeq) browseState.loading = false;
  }
}

function hydrateBrowse() {
  return loadBrowsePage();
}

/* ------------------------------------------------------------------ */
/* Profile detail                                                       */
/* ------------------------------------------------------------------ */

async function hydrateProfileDetail(id) {
  const host = document.getElementById('profile-detail');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const [discoverResult, likesResult, matchesResult] = await Promise.allSettled([
      api('/api/discover'), api('/api/discover/likes'), api('/api/discover/matches'),
    ]);
    const records = [];
    if (discoverResult.status === 'fulfilled') records.push(...(discoverResult.value.profiles || []));
    if (likesResult.status === 'fulfilled') records.push(...likesRecords(likesResult.value));
    if (matchesResult.status === 'fulfilled') {
      for (const match of matchesResult.value.matches || []) {
        records.push(match.userA?.id === myUserId() ? match.userB : match.userA);
      }
    }
    if ([discoverResult, likesResult, matchesResult].every((r) => r.status === 'rejected')) {
      host.innerHTML = errorPanel(discoverResult.reason, 'retry-profile-detail');
      return;
    }
    const record = records.find((r) => r && String(r.id) === String(id));
    if (!record?.profile) {
      host.innerHTML = emptyState({ iconName: 'user', title: 'We could not find that profile', text: 'This member may no longer be discoverable, or the link is out of date.', action: '<a class="btn btn-primary" href="browse.html">Browse members</a>' });
      return;
    }
    const profile = normalizeRealProfile(record);
    const p = profile.profile;
    const name = escapeHtml(p.displayName);
    host.innerHTML = `<div class="detail-grid">
      <figure class="detail-photo"${p.photo ? ` style="background-image:url('${p.photo}');background-position:center"` : ''}>
        ${p.photo ? '' : `<span class="photo-fallback">${icon('user', 48)}</span>`}
        <figcaption>${p.isPremium ? `<span class="badge-premium">${icon('crown', 12)} Premium</span>` : ''}${p.verified ? `<span class="badge-verified">${icon('shield', 12)} Verified</span>` : ''}</figcaption>
      </figure>
      <div class="detail-body">
        <div class="eyebrow">${escapeHtml(p.intention || 'KindMeet member')}</div>
        <h1>${name}</h1>
        <p class="detail-loc">${icon('map', 16)} ${escapeHtml([p.city, p.country].filter(Boolean).join(', ') || 'Location hidden')}</p>
        ${p.bio ? `<div data-km-translatable><p class="detail-bio" data-km-translate-text>${escapeHtml(p.bio)}</p>${translateControl()}</div>` : '<p class="detail-bio">This member has not added a bio yet.</p>'}
        <div class="tags">${(p.interests || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join('')}</div>
        <div class="detail-actions">
          <button class="btn btn-primary grow" type="button" data-action="like" data-id="${escapeHtml(profile.id)}" data-name="${name}">${icon('heart', 18)} Like</button>
          <button class="btn btn-soft" type="button" data-action="pass" data-id="${escapeHtml(profile.id)}" data-name="${name}">Pass</button>
          <button class="btn btn-outline" type="button" data-action="message" data-id="${escapeHtml(profile.id)}" data-name="${name}">${icon('message', 18)} Message</button>
        </div>
        <p class="muted small">${icon('lock', 14)} Messaging opens when you match.</p>
        <div class="detail-safety"><h2>Safety</h2><p class="muted small">If this member makes you uncomfortable, report or block them. Blocking stops likes, matches and messages in both directions.</p>${safetyButtons(profile.id, p.name || 'this member')}</div>
      </div>
    </div>`;
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-profile-detail');
  } finally { delete host.dataset.loading; }
}

function likesRecords(payload) {
  const rows = payload?.likes || payload?.profiles || payload?.users || (Array.isArray(payload) ? payload : []);
  return rows.map((row) => row?.user || row?.profile?.user || row).filter((row) => row?.profile || row?.id);
}

function profileDetail() {
  const id = query('id');
  if (!isSignedIn()) {
    return layout(`<main class="page" id="main">${pageHero('Profile', 'Member profile', 'Member profiles are private.')}
      ${memberCounterMarkup()}
    ${emptyState({ iconName: 'lock', title: 'Sign in to view this profile', text: 'Profiles are shown only to signed-in KindMeet members.', action: `<div class="inline-actions"><a class="btn btn-primary" href="register.html?next=${encodeURIComponent(`profile.html${id ? `?id=${id}` : ''}`)}">Create free account</a><a class="btn btn-outline" href="login.html?next=${encodeURIComponent(`profile.html${id ? `?id=${id}` : ''}`)}">Sign in</a></div>` })}</main>`, 'browse');
  }
  setTimeout(() => hydrateProfileDetail(id), 0);
  return layout(`<main class="page profile-detail" id="main">
    <a class="back-link" href="browse.html">${icon('arrow', 16)} Back to browse</a>
    <div id="profile-detail">${loadingPanel('Loading profile…')}</div>
  </main>`, 'browse');
}

/* ------------------------------------------------------------------ */
/* Matches                                                              */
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
      return `<article class="card match-row">${avatarHtml(other)}<div class="match-main"><div class="match-top"><h3>${escapeHtml(other.profile.displayName)}</h3><span class="muted small">${escapeHtml(when)}</span></div><p class="muted chat-preview">${escapeHtml([other.profile.city, other.profile.country].filter(Boolean).join(', ') || other.profile.intention || 'KindMeet member')}</p><div class="inline-actions">${chat}${safetyButtons(other.id, other.profile.name || 'this member', m.conversation?.id || '')}</div></div></article>`;
    }).join('')}</div>`;
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-matches');
  } finally { delete host.dataset.loading; }
}

/* Chat completeness helpers: presence, unread, timestamps, images.
 * Backend contract: conversations carry unreadCount + otherPresence
 * {online,lastActiveAt} (and totalUnread on the list response);
 * messages may carry imageUrl and readAt. Unknown/absent presence is
 * shown as nothing — never invented. */
const formatChatTimestamp = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const presenceOf = (conversation, otherMember) => conversation?.otherPresence
  || otherMember?.presence || otherMember?.user?.presence || null;
const presenceText = (presence) => {
  if (!presence) return '';
  if (presence.online) return 'Online';
  const seen = formatChatTimestamp(presence.lastActiveAt);
  return seen ? `Last seen ${seen}` : '';
};
const presenceHtml = (presence) => {
  const text = presenceText(presence);
  if (!text) return '';
  return `<span class="presence-dot${presence.online ? ' online' : ''}" aria-hidden="true"></span><span class="presence-text">${escapeHtml(text)}</span>`;
};
const unreadBadgeHtml = (count) => {
  const n = Number(count) || 0;
  return n > 0 ? `<span class="unread-badge" aria-label="${n} unread message${n === 1 ? '' : 's'}">${n > 99 ? '99+' : n}</span>` : '';
};
/* Only a clean https URL is ever rendered/sent as a chat image. */
const safeChatImageUrl = (value) => {
  const url = String(value || '').trim();
  if (!url || /[\s"'<>\\]/.test(url)) return '';
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname ? url : '';
  } catch { return ''; }
};
const CHAT_EMOJIS = ['😊', '😂', '🥰', '😍', '😘', '🤗', '😉', '😎', '🥳', '😅', '🙏', '👍', '👏', '🔥', '❤️', '💕', '🌹', '☕', '🎉', '✨', '😢', '😮', '🤔', '👋'];
/* Keep the bottom-nav Messages badge (ui.js) in sync when the API
 * tells us the total; otherwise ask ui.js to refetch unread-count. */
function syncUnreadBadge(totalUnread) {
  if (Number.isFinite(Number(totalUnread)) && totalUnread != null) window.KindMeetUnread?.set(Number(totalUnread));
  else window.KindMeetUnread?.refresh?.(true);
}

async function hydrateConversations() {
  const host = document.getElementById('real-conversations');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const { conversations, totalUnread } = await api('/api/messages/conversations');
    syncUnreadBadge(totalUnread);
    if (!conversations?.length) {
      host.innerHTML = emptyState({ iconName: 'message', title: 'No conversations yet', text: 'Match with someone in Discover and your conversation will open here.', action: '<a class="btn btn-primary" href="discover.html">Go to Discover</a>' });
      return;
    }
    host.innerHTML = `<div class="match-list">${conversations.map((c) => {
      const otherMember = (c.members || []).find((member) => member.user?.id !== myUserId()) || c.members?.[0];
      const other = normalizeRealProfile(otherMember?.user || { id: '', profile: {} });
      const last = c.messages?.[0] || c.lastMessage;
      const preview = last
        ? `${last.senderId === myUserId() ? 'You: ' : ''}${last.imageUrl ? `📷 Photo${last.body ? ` · ${last.body}` : ''}` : (last.body || '')}`
        : 'Say hello — you matched!';
      const presence = presenceOf(c, otherMember);
      const unread = Number(c.unreadCount) || 0;
      const when = formatChatTimestamp(last?.createdAt || c.updatedAt);
      return `<article class="card match-row${unread ? ' has-unread' : ''}"><span class="avatar-presence-wrap">${avatarHtml(other)}${presence ? `<span class="presence-dot avatar-presence-dot${presence.online ? ' online' : ''}" aria-hidden="true"></span>` : ''}</span><div class="match-main"><div class="match-top"><h3>${escapeHtml(other.profile.displayName)}</h3><span class="chat-row-meta">${when ? `<span class="muted small chat-timestamp">${escapeHtml(when)}</span>` : ''}${unreadBadgeHtml(unread)}</span></div>${presenceText(presence) ? `<p class="chat-presence-line">${presenceHtml(presence)}</p>` : ''}<p class="muted chat-preview">${escapeHtml(preview)}</p><div class="inline-actions"><a class="btn btn-soft btn-sm" href="messages.html?chat=${encodeURIComponent(c.id)}">${icon('message', 15)} Open conversation</a>${c.blocked ? '<span class="tag">Blocked</span>' : ''}${other.id ? safetyButtons(other.id, other.profile.name || 'this member', c.id) : ''}</div></div></article>`;
    }).join('')}</div>`;
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-messages');
  } finally { delete host.dataset.loading; }
}

let chatSocket = null;
let chatPollTimer = null;
let activeChat = { conversationId: '', otherId: '', otherName: '' };
let typingStopTimer = null;
let typingHideTimer = null;
let lastTypingEmitAt = 0;
let typingIsActive = false;

const receiptText = (message) => (message?.readAt
  ? `✓✓ Read ${formatChatTimestamp(message.readAt)}`.trim()
  : '✓ Sent');

function setBubbleReceipt(bubble, readAt) {
  const receipt = bubble?.querySelector('[data-chat-receipt]');
  if (receipt) receipt.textContent = receiptText({ readAt });
}

/* message:read payloads may name specific messages or just the
 * conversation + readAt; handle both. */
function applyReadReceipts(payload = {}) {
  const bubbles = document.getElementById('real-bubbles');
  if (!bubbles) return;
  const readAt = payload.readAt || new Date().toISOString();
  const ids = payload.messageIds || payload.ids || (payload.messageId ? [payload.messageId] : null);
  bubbles.querySelectorAll('.bubble.you').forEach((bubble) => {
    if (!ids || ids.map(String).includes(String(bubble.dataset.messageId))) setBubbleReceipt(bubble, readAt);
  });
}

/* Returns true only when a new bubble was appended. Re-delivered
 * messages (poll/socket overlap) just refresh the read receipt. */
function appendChatMessage(rawMessage) {
  const message = rawMessage?.message || rawMessage;
  const bubbles = document.getElementById('real-bubbles');
  if (!bubbles || !message?.id) return false;
  const existing = bubbles.querySelector(`[data-message-id="${CSS.escape(String(message.id))}"]`);
  if (existing) {
    if (message.readAt) setBubbleReceipt(existing, message.readAt);
    return false;
  }
  document.getElementById('chat-empty')?.remove();
  const mine = message.senderId === myUserId();
  const el = document.createElement('div');
  el.className = `bubble ${mine ? 'you' : 'them'}`;
  el.dataset.messageId = message.id;
  const imageUrl = safeChatImageUrl(message.imageUrl);
  if (imageUrl) {
    const link = document.createElement('a');
    link.href = imageUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    const img = document.createElement('img');
    img.className = 'chat-image';
    img.src = imageUrl;
    img.alt = 'Shared photo';
    img.loading = 'lazy';
    link.appendChild(img);
    el.appendChild(link);
  }
  if (message.body) {
    const body = document.createElement('p');
    body.textContent = message.body; // textContent keeps emojis and markup inert
    body.setAttribute('data-km-translate-text', '');
    el.setAttribute('data-km-translatable', '');
    el.appendChild(body);
    const control = window.KINDMEET_I18N?.createTranslateControl?.();
    if (control) el.appendChild(control);
  }
  const meta = document.createElement('span');
  meta.className = 'chat-meta';
  const time = document.createElement('span');
  time.className = 'chat-time';
  time.textContent = formatChatTimestamp(message.createdAt) || 'Now';
  meta.appendChild(time);
  if (mine) {
    const receipt = document.createElement('span');
    receipt.className = 'chat-receipt';
    receipt.dataset.chatReceipt = '1';
    receipt.textContent = receiptText(message);
    meta.appendChild(receipt);
  }
  el.appendChild(meta);
  bubbles.appendChild(el);
  bubbles.scrollTop = bubbles.scrollHeight;
  if (!mine && message.body && autoTranslateChatOn()) autoTranslateBubble(el, message.body);
  return true;
}

/* POST .../read on open and whenever a new incoming message lands
 * while the thread is open. Overlapping calls queue one re-run so a
 * message arriving mid-request is still marked read. */
let markReadInFlight = null;
let markReadQueuedFor = '';
function markConversationRead(conversationId) {
  if (!conversationId) return Promise.resolve();
  if (markReadInFlight) { markReadQueuedFor = String(conversationId); return markReadInFlight; }
  markReadInFlight = api(`/api/messages/conversations/${encodeURIComponent(conversationId)}/read`, { method: 'POST' })
    .then((result) => syncUnreadBadge(result?.totalUnread ?? result?.unreadCount))
    .catch(() => { /* badge stays until the next successful sync */ })
    .finally(() => {
      markReadInFlight = null;
      if (markReadQueuedFor) { const next = markReadQueuedFor; markReadQueuedFor = ''; markConversationRead(next); }
    });
  return markReadInFlight;
}

async function loadChatHistory(conversationId) {
  const { messages } = await api(`/api/messages/conversations/${encodeURIComponent(conversationId)}/messages`);
  let newIncoming = false;
  (messages || []).forEach((message) => {
    if (appendChatMessage(message) && message.senderId !== myUserId()) newIncoming = true;
  });
  // Poll fallback path: a new incoming message while open is read.
  if (newIncoming && document.getElementById('real-bubbles')) markConversationRead(conversationId);
  return messages || [];
}

function showTypingIndicator(isTyping) {
  const host = document.getElementById('chat-typing');
  if (!host) return;
  clearTimeout(typingHideTimer);
  if (!isTyping) { host.hidden = true; host.textContent = ''; return; }
  host.textContent = `${activeChat.otherName || 'Your match'} is typing…`;
  host.hidden = false;
  typingHideTimer = setTimeout(() => showTypingIndicator(false), 5000);
}

function updateChatPresence(presence) {
  const host = document.getElementById('chat-presence');
  if (host) host.innerHTML = presenceHtml(presence);
}

function emitTyping(eventName) {
  if (!chatSocket?.connected || !activeChat.conversationId) return;
  chatSocket.emit(eventName, { conversationId: activeChat.conversationId });
}
function stopTyping() {
  clearTimeout(typingStopTimer);
  if (typingIsActive) { typingIsActive = false; emitTyping('typing:stop'); }
}
function handleComposerTyping(value) {
  if (!String(value || '').trim()) { stopTyping(); return; }
  const now = Date.now();
  if (!typingIsActive || now - lastTypingEmitAt >= 2000) {
    typingIsActive = true;
    lastTypingEmitAt = now;
    emitTyping('typing:start');
  }
  clearTimeout(typingStopTimer);
  typingStopTimer = setTimeout(stopTyping, 3000);
}

/* Emoji picker + image-by-URL attach. Device photo upload is NOT
 * reused here: profile uploads (uploadPhotoWithProgress) enter photo
 * moderation as PENDING and are not public chat images, so chat
 * sharing is an honest https image-link field instead. */
function bindChatComposer(conversationId) {
  const form = document.getElementById('real-chat-form');
  if (!form || form.dataset.chatBound) return;
  form.dataset.chatBound = '1';
  const input = form.elements.message;
  const emojiPanel = document.getElementById('chat-emoji-panel');
  const imagePanel = document.getElementById('chat-image-panel');
  const emojiToggle = form.querySelector('[data-chat-emoji-toggle]');
  const imageToggle = form.querySelector('[data-chat-image-toggle]');
  const togglePanel = (panel, toggle, other, otherToggle) => {
    const opening = panel?.hidden;
    if (panel) panel.hidden = !opening;
    toggle?.setAttribute('aria-expanded', String(Boolean(opening)));
    if (other) other.hidden = true;
    otherToggle?.setAttribute('aria-expanded', 'false');
    if (opening && panel === imagePanel) form.elements.imageUrl?.focus();
    if (opening && panel === emojiPanel) panel.querySelector('[data-emoji]')?.focus();
  };
  emojiToggle?.addEventListener('click', () => togglePanel(emojiPanel, emojiToggle, imagePanel, imageToggle));
  imageToggle?.addEventListener('click', () => togglePanel(imagePanel, imageToggle, emojiPanel, emojiToggle));
  emojiPanel?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-emoji]');
    if (!button || !input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.value = `${input.value.slice(0, start)}${button.dataset.emoji}${input.value.slice(end)}`;
    input.focus();
    const caret = start + button.dataset.emoji.length;
    input.setSelectionRange(caret, caret);
    handleComposerTyping(input.value);
  });
  input?.addEventListener('input', () => handleComposerTyping(input.value));
  input?.addEventListener('blur', stopTyping);
  form.dataset.conversation = conversationId;
}

let socketIoPromise = null;
function loadSocketIo() {
  if (typeof window.io === 'function') return Promise.resolve(window.io);
  if (!socketIoPromise) {
    socketIoPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdn.socket.io/4.8.1/socket.io.min.js';
      const timer = setTimeout(() => reject(new Error('SOCKET_IO_TIMEOUT')), 10000);
      script.onload = () => { clearTimeout(timer); resolve(window.io); };
      script.onerror = () => { clearTimeout(timer); socketIoPromise = null; reject(new Error('SOCKET_IO_FAILED')); };
      document.head.appendChild(script);
    });
  }
  return socketIoPromise;
}

async function connectChatSocket(conversationId) {
  const note = document.getElementById('chat-live-note');
  const fallback = () => {
    if (note) note.textContent = 'Live updates unavailable — messages refresh automatically every 15 seconds.';
    clearInterval(chatPollTimer);
    chatPollTimer = setInterval(() => {
      if (!document.getElementById('real-bubbles')) { clearInterval(chatPollTimer); return; }
      loadChatHistory(conversationId).catch(() => {});
    }, 15000);
  };
  if (!state.accessToken) { fallback(); return; }
  try { await loadSocketIo(); } catch { fallback(); return; }
  if (!document.getElementById('real-bubbles')) return;
  try {
    chatSocket?.disconnect();
    chatSocket = window.io(API_BASE, { auth: { token: state.accessToken }, reconnectionAttempts: 3, timeout: 20000 });
    chatSocket.on('connect', () => {
      chatSocket.emit('conversation:join', conversationId, (ack) => {
        if (note) note.textContent = ack?.ok ? 'Live — new messages appear instantly.' : 'Live updates unavailable — messages refresh automatically every 15 seconds.';
        if (!ack?.ok) fallback();
      });
    });
    chatSocket.on('message:new', (payload) => {
      const message = payload?.message || payload;
      if (message?.conversationId && String(message.conversationId) !== String(conversationId)) {
        syncUnreadBadge();
        return;
      }
      const appended = appendChatMessage(message);
      if (appended && message.senderId !== myUserId()) {
        showTypingIndicator(false);
        markConversationRead(conversationId);
      }
    });
    chatSocket.on('typing:update', (payload = {}) => {
      if (payload.conversationId && String(payload.conversationId) !== String(conversationId)) return;
      if (payload.userId && String(payload.userId) === String(myUserId())) return;
      showTypingIndicator(Boolean(payload.typing ?? payload.isTyping));
    });
    chatSocket.on('presence:update', (payload = {}) => {
      const presence = payload.presence || payload;
      const userId = payload.userId || presence.userId;
      if (userId && activeChat.otherId && String(userId) !== String(activeChat.otherId)) return;
      updateChatPresence(presence);
    });
    chatSocket.on('message:read', (payload = {}) => {
      if (payload.conversationId && String(payload.conversationId) !== String(conversationId)) return;
      const readerId = payload.readerId || payload.userId || payload.readBy;
      if (readerId && String(readerId) === String(myUserId())) { syncUnreadBadge(payload.totalUnread); return; }
      applyReadReceipts(payload);
    });
    // The backend does not emit this yet (the bell polls instead); if it
    // ever does, refresh the badge immediately.
    chatSocket.on('notification:new', () => window.KindMeetNotifications?.refresh(true));
    chatSocket.on('connect_error', fallback);
  } catch { fallback(); }
}

async function hydrateChatMeta(conversationId) {
  const safetyHost = document.getElementById('chat-safety');
  const banner = document.getElementById('chat-blocked-banner');
  if (!safetyHost && !banner && !document.getElementById('chat-presence')) return;
  try {
    const { conversations, totalUnread } = await api('/api/messages/conversations');
    syncUnreadBadge(totalUnread);
    const conversation = (conversations || []).find((c) => String(c.id) === String(conversationId));
    if (!conversation) return;
    const otherMember = (conversation.members || []).find((m) => m.user?.id !== myUserId());
    const other = normalizeRealProfile(otherMember?.user || { id: '', profile: {} });
    activeChat = { conversationId: String(conversationId), otherId: other.id || '', otherName: other.profile.name || '' };
    updateChatPresence(presenceOf(conversation, otherMember));
    const title = document.getElementById('chat-title');
    if (title && other.profile.name) title.textContent = other.profile.name;
    if (safetyHost && other.id) {
      safetyHost.innerHTML = conversation.blockedByMe
        ? `<button class="btn btn-soft btn-sm" type="button" data-action="unblock" data-id="${escapeHtml(other.id)}" data-name="${escapeHtml(other.profile.name || 'this member')}">Unblock</button>
           <button class="btn btn-soft btn-sm" type="button" data-action="report" data-id="${escapeHtml(other.id)}" data-name="${escapeHtml(other.profile.name || 'this member')}" data-conversation="${escapeHtml(conversationId)}">${icon('shield', 14)} Report</button>`
        : safetyButtons(other.id, other.profile.name || 'this member', conversationId);
    }
    if (banner) {
      banner.innerHTML = conversation.blocked
        ? `<div class="notice error" role="status">${conversation.blockedByMe
          ? `You blocked ${escapeHtml(other.profile.name || 'this member')}. Messages cannot be sent in this conversation.`
          : 'Messages cannot be sent in this conversation because one of you has blocked the other.'}</div>`
        : '';
    }
    document.querySelectorAll('[data-call-kind]').forEach((button) => {
      if (other.id) { button.dataset.peerId = other.id; button.dataset.peerName = other.profile.name || 'your match'; }
      button.disabled = Boolean(conversation.blocked);
    });
    const form = document.getElementById('real-chat-form');
    if (form && conversation.blocked) {
      form.querySelectorAll('input, button').forEach((control) => { control.disabled = true; });
    }
  } catch { /* meta is best-effort; sending still enforces blocks server-side */ }
}

async function hydrateChat(conversationId) {
  const host = document.getElementById('real-bubbles');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  activeChat = { conversationId: String(conversationId), otherId: '', otherName: '' };
  bindChatComposer(conversationId);
  hydrateChatMeta(conversationId);
  try {
    host.innerHTML = '';
    const messages = await loadChatHistory(conversationId);
    if (!messages.length) host.innerHTML = '<p class="muted" id="chat-empty">No messages yet. Say hello!</p>';
    markConversationRead(conversationId);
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
      <h2>${escapeHtml(profile.displayName || 'KindMeet member')}${profile.isPremium ? ` <span class="badge-premium">${icon('crown', 12)} Premium</span>` : ''}</h2>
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
  if (!isSignedIn()) return lockedPage('Matches', 'People who liked you back.', 'matches');
  setTimeout(hydrateMatches, 0);
  return layout(`<main class="page" id="main">
    ${pageHero('Matches', 'Your matches', 'People who liked you back. Open a conversation and say hello.')}
    <div id="real-matches">${loadingPanel('Loading your matches…')}</div>
  </main>`, 'matches');
}

function chatThread(conversationId) {
  if (!isSignedIn()) return lockedPage('Messages', 'Chat with people you have matched with.', 'messages');
  setTimeout(() => hydrateChat(conversationId), 0);
  return layout(`<main class="page" id="main">
    <a class="back-link" href="messages.html">${icon('arrow', 16)} Back to messages</a>
    <section class="card chat card-thread">
      <header class="chat-head"><div><h2 id="chat-title">Conversation</h2><div class="chat-head-meta"><span class="chat-presence" id="chat-presence"></span><span class="muted small" id="chat-live-note">Connecting…</span></div></div>
      <div class="inline-actions"><span id="chat-safety"></span>
      <button class="btn btn-soft btn-sm" type="button" data-call-kind="voice" aria-label="Voice call" title="Voice call">${icon('phone', 15)} <span data-i18n="call.voice">Voice</span></button>
      <button class="btn btn-soft btn-sm" type="button" data-call-kind="video" aria-label="Video call" title="Video call">${icon('video', 15)} <span data-i18n="call.video">Video</span></button>
      <label class="chat-auto-translate"><input type="checkbox" data-auto-translate-chat> <span data-i18n="translate.autoChat">Auto-translate chat messages</span></label>
      <button class="btn btn-soft btn-sm" type="button" data-action="retry-chat">Refresh</button></div></header>
      <div id="chat-blocked-banner"></div>
      <div class="bubbles" id="real-bubbles">${loadingPanel('Loading messages…')}</div>
      <div class="chat-typing" id="chat-typing" aria-live="polite" hidden></div>
      <form class="chat-input" id="real-chat-form" data-conversation="${escapeHtml(conversationId)}">
        <div class="chat-emoji-panel" id="chat-emoji-panel" hidden role="group" aria-label="Emoji picker">${CHAT_EMOJIS.map((emoji) => `<button class="chat-emoji-btn" type="button" data-emoji="${emoji}" aria-label="Insert ${emoji}">${emoji}</button>`).join('')}</div>
        <div class="chat-image-panel" id="chat-image-panel" hidden>
          <label class="form-label" for="chat-image-url">Share a photo by image link</label>
          <input class="input" id="chat-image-url" name="imageUrl" type="url" inputmode="url" placeholder="https://example.com/photo.jpg" aria-label="Image link (https)">
          <p class="muted small">Paste a direct https image link, add a caption in the message box if you like, then press Send. Uploading a photo from your device is not available in chat yet — profile photo uploads go through moderation and cannot be reused here.</p>
        </div>
        <button class="btn btn-soft chat-tool-btn" type="button" data-chat-emoji-toggle aria-label="Add emoji" aria-expanded="false" title="Add emoji">😊</button>
        <button class="btn btn-soft chat-tool-btn" type="button" data-chat-image-toggle aria-label="Share a photo by image link" aria-expanded="false" title="Share a photo by image link">📷</button>
        <input class="input" name="message" placeholder="Write a message…" aria-label="Message" maxlength="4000">
        <button class="btn btn-primary" type="submit">Send</button>
      </form>
    </section>
  </main>`, 'messages');
}

/* ------------------------------------------------------------------ */
/* Likes / Messages (account pages)                                     */
/* ------------------------------------------------------------------ */

function lockedPage(title, copy, active) {
  setTimeout(() => openGate(`Sign in to see your ${title.toLowerCase()}.`), 150);
  return layout(`<main class="page" id="main">${pageHero(active, title, copy)}
    ${memberCounterMarkup()}
    ${emptyState({ iconName: 'lock', title: `Sign in to view your ${title.toLowerCase()}`, text: 'This page shows private account data, so it needs a free KindMeet account. Everything else stays open to browse.', action: `<div class="inline-actions"><a class="btn btn-primary" href="register.html?next=${encodeURIComponent(active + '.html')}">Create free account</a><a class="btn btn-outline" href="login.html?next=${encodeURIComponent(active + '.html')}">Sign in</a></div>` })}
  </main>`, active);
}

async function hydrateLikes() {
  const host = document.getElementById('real-likes');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const records = likesRecords(await api('/api/discover/likes')).filter((r) => r.profile);
    const list = records.map(normalizeRealProfile);
    host.innerHTML = list.length
      ? `<div class="grid">${list.map((profile) => profileCard(profile)).join('')}</div>`
      : emptyState({ iconName: 'heart', title: 'No likes yet', text: 'When another member likes your profile, they will appear here. Like them back to match.', action: '<a class="btn btn-primary" href="discover.html">Go to Discover</a>' });
  } catch (error) {
    host.innerHTML = error.message === 'PREMIUM_REQUIRED'
      ? emptyState({
        iconName: 'crown', title: 'See who liked you with Premium',
        text: 'Likes received is a Premium feature. Upgrade to see everyone who liked your profile and like them back. Your matches and messages stay available on the free plan.',
        action: '<a class="btn btn-primary" href="membership.html">View Premium plans</a>',
      })
      : errorPanel(error, 'retry-likes');
  } finally { delete host.dataset.loading; }
}

function likesPage() {
  if (!isSignedIn()) return lockedPage('Likes', 'Premium members can see everyone who liked their profile and like them back.', 'likes');
  setTimeout(hydrateLikes, 0);
  return layout(`<main class="page" id="main">${pageHero('Likes', 'People who liked you', 'Like them back to start a conversation.')}
    <div id="real-likes">${loadingPanel('Loading your likes…')}</div></main>`, 'likes');
}

function messagesPage() {
  if (!isSignedIn()) return lockedPage('Messages', 'Chat with people you have matched with.', 'messages');
  setTimeout(hydrateConversations, 0);
  return layout(`<main class="page" id="main">${pageHero('Messages', 'Your conversations', 'Messages are private to you and your matches.')}
    <div id="real-conversations">${loadingPanel('Loading your conversations…')}</div></main>`, 'messages');
}

/* ------------------------------------------------------------------ */
/* Dashboard / Settings / Profile                                       */
/* ------------------------------------------------------------------ */

async function hydrateDashboard() {
  const host = document.getElementById('dashboard-data');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  const [matchesResult, likesResult, conversationsResult, subscriptionResult, walletResult, profileResult] = await Promise.allSettled([
    api('/api/discover/matches'), api('/api/discover/likes'), api('/api/messages/conversations'),
    api('/api/subscriptions/me'), api('/api/wallet'), api('/api/profile/me'),
  ]);
  const count = (result, key) => (result.status === 'fulfilled' ? (result.value[key]?.length ?? null) : null);
  const subscription = subscriptionResult.status === 'fulfilled' ? (subscriptionResult.value.subscription ?? subscriptionResult.value) : null;
  const planName = subscriptionResult.status !== 'fulfilled' ? '—'
    : subscription?.isPremium
      ? (subscription?.plan?.name || subscription?.planName || subscription?.planId || subscription?.plan || 'Premium')
      : subscription?.status === 'expired' ? 'Free (Premium expired)' : 'Free';
  const stats = [
    ['Matches', count(matchesResult, 'matches')],
    ['Likes received', likesResult.status === 'fulfilled'
      ? likesRecords(likesResult.value).length
      : likesResult.reason?.message === 'PREMIUM_REQUIRED' ? 'Premium' : null],
    ['Conversations', count(conversationsResult, 'conversations')],
    ['Plan', planName],
    ['Wallet (USD)', walletResult.status === 'fulfilled' && walletResult.value.balanceUsdCents != null
      ? new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(Number(walletResult.value.balanceUsdCents) / 100) : null],
    ['Coin balance', walletResult.status === 'fulfilled' && walletResult.value.balanceCoins != null ? Number(walletResult.value.balanceCoins).toLocaleString() : null],
  ];
  const profile = profileResult.status === 'fulfilled' ? profileResult.value.profile : null;
  const completeness = profile
    ? Math.round(['displayName', 'city', 'country', 'intention', 'bio'].filter((field) => profile[field]).length / 5 * 100)
    : null;
  const recentMatches = matchesResult.status === 'fulfilled' ? (matchesResult.value.matches || []).slice(0, 6) : [];
  host.innerHTML = `
    <div class="stat-grid">${stats.map(([label, value]) => `<div class="card stat"><span>${label}</span><b>${escapeHtml(value ?? '—')}</b></div>`).join('')}</div>
    <div class="dash-grid">
      <section class="card panel profile-completion"><div class="panel-head"><h2>Your profile</h2>${completeness != null ? `<span class="tag">${completeness}% complete</span>` : ''}</div>
        ${completeness != null ? `<div class="progress" role="progressbar" aria-label="Profile completion" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${completeness}"><span style="width:${completeness}%"></span></div><p class="muted small">${completeness === 100 ? 'Your profile is complete. A complete profile helps the right people find you.' : `Still to add: ${[['displayName', 'display name'], ['city', 'city'], ['country', 'country'], ['intention', 'what you are looking for'], ['bio', 'bio']].filter(([field]) => !profile[field]).map(([, label]) => label).join(', ')}. A complete profile helps the right people find you.`}</p>` : '<p class="muted">Profile details could not be loaded right now.</p>'}
        <div class="inline-actions"><a class="btn btn-soft" href="settings.html">${icon('settings', 16)} Edit profile</a><a class="btn btn-outline" href="profile.html">View profile</a></div></section>
      <section class="card panel"><div class="panel-head"><h2>Recent matches</h2><a class="btn btn-soft btn-sm" href="matches.html">See all</a></div>
        ${recentMatches.length ? `<div class="mini-matches">${recentMatches.map((match) => {
          const other = normalizeRealProfile(match.userA?.id === myUserId() ? match.userB : match.userA);
          return `<a href="${match.conversation?.id ? `messages.html?chat=${encodeURIComponent(match.conversation.id)}` : 'matches.html'}">${avatarHtml(other, 56)}<span>${escapeHtml(other.profile.name)}</span></a>`;
        }).join('')}</div>` : '<p class="muted">No matches yet. Open Discover to meet people.</p>'}</section>
      <section class="card panel"><div class="panel-head"><h2>Wallet &amp; referrals</h2></div>
        <p class="muted">Deposit USD, send money, buy coins or premium from your wallet, invite friends and track earnings.</p>
        <div class="inline-actions"><a class="btn btn-soft" href="wallet.html">Wallet</a><a class="btn btn-outline" href="referrals.html">Referrals</a></div></section>
      <section class="card panel plan-card"><div class="panel-head"><h2>Your plan</h2><span class="tag">${escapeHtml(planName)}</span></div>
        <p class="muted">Upgrade to see who liked you, swipe without a daily limit and send Super Likes.</p><a class="btn btn-primary" href="membership.html">View plans</a></section>
    </div>`;
  delete host.dataset.loading;
}

function dashboard() {
  if (!isSignedIn()) return lockedPage('Dashboard', 'Your profile, matches, likes and plan in one place.', 'dashboard');
  const session = getSession();
  setTimeout(hydrateDashboard, 0);
  return layout(`<main class="page" id="main">
    <section class="dash-hero"><div><div class="eyebrow">Welcome back</div><h1>Hi, ${escapeHtml((session.name || 'there').split(' ')[0])}.</h1><p class="muted">Here is what is happening on KindMeet today.</p></div>
      <div class="dash-avatar">${escapeHtml((session.name || 'M').charAt(0).toUpperCase())}</div></section>
    <nav class="km-quick-links dash-quick-links" aria-label="Dashboard quick links">
      <a href="discover.html">${icon('sparkles', 20)}<b>Discover</b><small>Meet new members</small></a>
      <a href="likes.html">${icon('heart', 20)}<b>Likes</b><small>See who liked you</small></a>
      <a href="messages.html">${icon('message', 20)}<b>Messages</b><small>Chat with your matches</small></a>
      <a href="wallet.html">${icon('wallet', 20)}<b>Wallet</b><small>Balance, coins and plans</small></a>
      <a href="games.html">${icon('heart', 20)}<b>Tap Game</b><small>Tap, earn game coins and climb the leagues</small></a>
    </nav>
    <div id="dashboard-data">${loadingPanel('Loading your dashboard…')}</div>
    ${communityStatsMarkup()}
    ${socialStripMarkup()}
  </main>`, 'dashboard');
}

/* Hide-online-status privacy toggle: server preference
 * (GET/PUT /api/profile/preferences {hideOnlineStatus}). The switch
 * stays disabled until the real value loads, and a failed save reverts
 * it — the UI never claims a privacy state the server did not store. */
async function hydrateHideOnlineStatus() {
  const input = document.querySelector('[data-hide-online-status]');
  if (!input) return;
  const note = document.querySelector('[data-hide-online-status-note]');
  if (!input.dataset.kmBound) {
    input.dataset.kmBound = '1';
    input.addEventListener('change', async () => {
      const wanted = input.checked;
      input.disabled = true;
      try {
        const result = await api('/api/profile/preferences', {
          method: 'PUT',
          body: JSON.stringify({ hideOnlineStatus: wanted }),
        });
        const saved = result?.preferences?.hideOnlineStatus ?? result?.hideOnlineStatus;
        input.checked = typeof saved === 'boolean' ? saved : wanted;
        if (note) note.textContent = tr('settings.hideOnlineSaved', 'Online-status privacy saved.');
        toast(tr('settings.hideOnlineSaved', 'Online-status privacy saved.'), 'success');
      } catch (error) {
        input.checked = !wanted;
        if (note) note.textContent = messageFor(error);
        toast(messageFor(error), 'error');
      } finally {
        input.disabled = false;
      }
    });
  }
  try {
    const result = await api('/api/profile/preferences');
    const preferences = result?.preferences || result || {};
    input.checked = Boolean(preferences.hideOnlineStatus);
    input.disabled = false;
    if (note) note.textContent = '';
  } catch (error) {
    input.disabled = true;
    if (note) note.textContent = tr('settings.hideOnlineUnavailable', 'Your online-status setting could not be loaded right now, so it cannot be changed here yet.');
  }
}

function settingsPage() {
  const session = getSession();
  const languagePanel = `<section class="card panel language-panel" id="language" aria-labelledby="language-heading">
      <h2 id="language-heading" data-i18n="language.settingsTitle">Language</h2>
      <p class="muted" data-i18n="language.settingsDescription">Choose the language you prefer. English is the default and complete; Kiswahili, Français, العربية and اردو cover the main screens and some content may remain in English.</p>
      <label class="form-label" for="language-select" data-i18n="language.selectLabel">Display language</label>
      <select class="select" id="language-select" aria-describedby="language-status"><option value="en">English — complete</option><option value="sw">Kiswahili</option><option value="fr">Français</option><option value="ar">العربية</option><option value="ur">اردو</option></select>
      <p class="muted small" id="language-status" data-i18n="language.preview">Kiswahili, Français, العربية and اردو cover the main screens — some content may remain in English</p>
      <label class="consent"><input type="checkbox" data-auto-translate-chat> <span data-i18n="translate.autoChat">Auto-translate chat messages</span></label>
    </section>`;
  const preferencesPanel = `<section class="card panel preferences-panel" aria-labelledby="preferences-heading">
      <h2 id="preferences-heading">Country, Currency &amp; Appearance</h2>
      <p class="muted">These display preferences are saved on this device only. Plan and coin prices are shown in the currency set by KindMeet.</p>
      <div class="settings-grid">
        <label class="field" id="country-region"><span>Country &amp; region</span><select class="select" id="region-select"><option value="">Choose a region</option><option value="KE">Kenya</option><option value="NG">Nigeria</option><option value="ZA">South Africa</option><option value="FR">France</option><option value="CA">Canada</option><option value="IN">India</option><option value="TZ">Tanzania</option><option value="GB">United Kingdom</option><option value="US">United States</option></select></label>
        <label class="field" id="currency"><span>Preferred currency</span><select class="select" id="currency-select"><option value="USD">USD — US Dollar</option><option value="KES">KES — Kenyan Shilling</option><option value="NGN">NGN — Nigerian Naira</option><option value="ZAR">ZAR — South African Rand</option><option value="EUR">EUR — Euro</option><option value="CAD">CAD — Canadian Dollar</option><option value="INR">INR — Indian Rupee</option><option value="TZS">TZS — Tanzanian Shilling</option><option value="GBP">GBP — British Pound</option></select></label>
        <label class="field" id="appearance"><span>Appearance</span><select class="select" id="theme-select"><option value="light">Light</option><option value="dark">Dark</option></select></label>
      </div>
      <p class="notice" role="status" id="settings-save-status">Preferences are stored on this device only.</p>
    </section>
    <section class="card panel preferences-panel" id="notifications" aria-labelledby="notification-heading"><h2 id="notification-heading" data-i18n="notifications.title">Notifications</h2>
      <p class="muted" data-i18n="notifications.intro">Your matches, likes and messages appear in your KindMeet notifications.</p>
      <div id="push-settings"><p class="muted">Loading push notification settings…</p></div>
      <a class="btn btn-soft" href="notifications.html" data-i18n="notifications.open">Open notifications</a>
    </section>`;
  if (!session) return layout(`<main class="page" id="main">${pageHero('Settings', 'Settings', 'Manage your preferences.')}${languagePanel}${preferencesPanel}${socialPanelMarkup()}<section class="card panel"><h2>Account settings</h2><p class="muted">Sign in or create an account to manage your profile and privacy settings.</p><a class="btn btn-primary" href="login.html">Log in</a> <a class="btn btn-outline" href="register.html">Create account</a></section></main>`, 'settings');
  setTimeout(hydrateSettingsProfile, 0);
  setTimeout(hydratePhotoManager, 0);
  setTimeout(hydrateHideOnlineStatus, 0);
  return layout(`<main class="page" id="main">${pageHero('Settings', 'Edit your profile', 'Update your details and choose how others see you.')}
    ${languagePanel}${preferencesPanel}${socialPanelMarkup()}
    <div class="settings-grid">
      <form class="card panel" id="profile-form">
        <h2>Profile</h2>
        <label class="form-label" for="pf-name">Display name</label><input class="input" id="pf-name" name="displayName" value="${escapeHtml(session.name || '')}" required minlength="2" maxlength="80">
        <label class="form-label" for="pf-city">City</label><input class="input" id="pf-city" name="city" placeholder="Nairobi">
        <label class="form-label" for="pf-country">Country</label><input class="input" id="pf-country" name="country" placeholder="Kenya">
        <label class="form-label" for="pf-intent">What are you looking for?</label><input class="input" id="pf-intent" name="intention" placeholder="Looking for something real">
        <label class="form-label" for="pf-bio">Bio</label><textarea class="input" id="pf-bio" name="bio" rows="4" maxlength="500" placeholder="Tell people a little about yourself"></textarea>
        <button class="btn btn-primary" type="submit">Save changes</button>
        <div data-status class="notice" role="status"></div>
      </form>
      <div>
        <form class="card panel" id="photo-form">
          <h2>Your photos</h2>
          <p class="muted">Add up to 10 clear photos of yourself (JPEG, PNG, WebP or GIF, 5 MB each). New photos are reviewed before other members can see them.</p>
          <div id="photo-manager">${loadingPanel('Loading your photos…')}</div>
          <div id="photo-uploads" aria-live="polite"></div>
          <label class="form-label" for="pf-photo">Choose photos</label>
          <input class="input" id="pf-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple>
          <button class="btn btn-primary" type="submit">Upload photos</button>
          <div data-status class="notice" role="status"></div>
        </form>
        <div class="card panel" id="privacy-preferences">
          <h2>Privacy &amp; safety</h2>
          <p class="muted">Your profile is visible only to signed-in members. Manage your password and account deletion in the Security Centre.</p>
          <div class="toggle-row">
            <span><b>${escapeHtml(tr('settings.hideOnlineStatus', 'Hide my online status'))}</b><br><span class="muted small">${escapeHtml(tr('settings.hideOnlineStatusHelp', 'Other members will not see when you are online or when you were last active.'))}</span></span>
            <input class="switch" type="checkbox" data-hide-online-status disabled aria-label="${escapeHtml(tr('settings.hideOnlineStatus', 'Hide my online status'))}">
          </div>
          <p class="muted small" data-hide-online-status-note role="status">${escapeHtml(tr('common.loading', 'Loading…'))}</p>
          <a class="btn btn-soft full" href="security.html">${icon('shield', 16)} Security Centre</a>
          <a class="btn btn-outline full" href="safety.html">Safety centre</a>
          <button class="btn btn-danger full" type="button" data-action="signout">Sign out</button>
        </div>
      </div>
    </div>
  </main>`, 'settings');
}

function myProfile() {
  if (!isSignedIn()) {
    return layout(`<main class="page" id="main">${pageHero('Your profile', 'Your KindMeet profile', 'Your profile is visible to signed-in members who see you in Discover.')}
      ${emptyState({ iconName: 'user', title: 'Sign in to see your profile', text: 'Your profile and photos are private until you sign in.', action: '<a class="btn btn-primary" href="login.html?next=profile.html">Sign in</a>' })}</main>`, 'dashboard');
  }
  const session = getSession();
  setTimeout(hydrateMyProfile, 0);
  return layout(`<main class="page" id="main">${pageHero('Your profile', escapeHtml(session.name || 'Your profile'), 'This is how your profile appears to other members.')}
    <div class="card panel preview-profile" id="real-profile">${loadingPanel('Loading your profile…')}</div>
    <section data-christmas-profile-gifts hidden aria-label="Christmas gifts received"></section></main>`, 'dashboard');
}

/* ------------------------------------------------------------------ */
/* Informational pages                                                  */
/* ------------------------------------------------------------------ */

function howItWorks() {
  return layout(`<main class="page" id="main">
    ${pageHero('How it works', 'Four steps to<br>something real.', 'KindMeet keeps dating simple, honest and kind — from your first profile to your first date.')}
    <ol class="steps steps-lg">${howItWorksSteps.map((s) => `<li><span class="step-no">${s.step}</span><h3>${s.title}</h3><p class="muted">${s.text}</p></li>`).join('')}</ol>
    <section class="section two-col">
      <div class="card panel"><h2>${icon('heart', 20)} Matching</h2><p class="muted">When two people like each other, we create a match and open a private conversation. No one can message you unless you have matched — .</p><ul class="check-list"><li>Like and pass on profiles in Discover (30 free swipes a day)</li><li>Premium: unlimited swipes and Super Likes</li><li>Premium: see who liked your profile</li></ul></div>
      <div class="card panel"><h2>${icon('shield', 20)} Staying safe</h2><p class="muted">Meet in public for a first date, tell a friend where you are going, and choose a busy public place. If someone makes you uncomfortable, stop replying and email our safety team.</p><ul class="check-list"><li>Safety team contact in the Safety Centre</li><li>Meet in public for a first date</li><li>Quick exit on every page</li></ul><a class="btn btn-soft" href="safety.html">Visit Safety Centre</a></div>
    </section>
    <section class="section"><div class="section-head"><div><h2>Still have questions?</h2></div><a class="btn btn-outline" href="faq.html">Read the FAQ ${icon('arrow', 16)}</a></div></section>
  </main>`, 'how');
}

/* Honest Free vs Premium comparison. Exact prices and limits come from the
 * live plan cards above (server config, rendered by premium.js); this table
 * only summarises what each tier includes, with no invented limits. */
function planComparison() {
  const yes = `<span class="compare-yes">${icon('check', 16)} Included</span>`;
  const rows = [
    ['Discover and browse member profiles', yes, yes],
    ['Match and message when interest is mutual', yes, yes],
    ['See who liked your profile', '—', yes],
    ['Daily swipes', '30 per day', 'Unlimited'],
    ['Super Likes to stand out', '—', yes],
    ['Premium badge on your profile', '—', yes],
    ['Advanced filters in Browse', yes, yes],
    ['Profile Boost', '—', 'When enabled for your plan'],
    ['Pay from your USD wallet or with PayPal', '—', yes],
    ['Cancel anytime, active until period end', '—', yes],
  ];
  return `<section class="section card panel plan-compare" aria-labelledby="plan-compare-title">
    <div class="panel-head"><h2 id="plan-compare-title">Free vs Premium</h2><span class="tag">No card needed to start</span></div>
    <div class="compare-table-wrap"><table class="compare-table">
      <thead><tr><th scope="col">Feature</th><th scope="col">Free</th><th scope="col">Premium</th></tr></thead>
      <tbody>${rows.map(([feature, free, premium]) => `<tr><th scope="row">${feature}</th><td>${free}</td><td>${premium}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="muted small">Exact prices, durations and limits are shown on the plan cards above and confirmed on the server before any charge. If checkout is unavailable, nothing is charged and the free plan keeps working.</p>
  </section>`;
}

function membership() {
  return layout(`<main class="page" id="main">
    ${pageHero('Membership plans', 'Choose how<br>you want to date.', 'Start free and upgrade whenever you are ready. Pay for a plan from your USD wallet balance, or directly with PayPal.')}
    <section class="card panel" id="subscription-panel"><h2>Your subscription</h2><p class="muted">Loading your subscription…</p></section>
    <div class="plans" id="plans">${loadingPanel('Loading membership plans…')}</div>
    ${planComparison()}
    <section class="section card panel faq-panel"><h2>Membership FAQ</h2>
      ${[['Can I cancel anytime?', 'Yes. Cancel above; your plan stays active until the end of the current period.'], ['How does paying from my wallet work?', 'Deposit USD into your KindMeet wallet with PayPal, M-Pesa or PesaPal (when available), then pay for plans and coins from that balance. You confirm every purchase before your wallet is charged, and KindMeet confirms it on the server.'], ['Is my payment secure?', 'Deposits and direct purchases run through PayPal, M-Pesa or PesaPal. KindMeet confirms every payment on the server after the provider completes — never from the browser alone.'], ['What if checkout is unavailable?', 'If a payment method is not configured yet, it is shown as unavailable and nothing is charged. The free plan keeps working.']].map(([q, a]) => `<details class="faq"><summary>${q}</summary><p class="muted">${a}</p></details>`).join('')}
    </section>
  </main>`, 'membership');
}

function premium() {
  return layout(`<main class="page" id="main">
    ${pageHero('Premium features', 'Stand out.<br>Find your person faster.', 'Premium tools give you more visibility, more control and more meaningful matches.')}
    <div class="feature-grid">${premiumFeatures.map((f) => `<article class="card feature"><div class="feature-icon">${icon(f.icon, 24)}</div><h3>${f.title}</h3><p class="muted">${f.text}</p><a class="linklike" href="membership.html">See plans →</a></article>`).join('')}</div>
    <section class="card panel" id="subscription-panel"><h2>Your subscription</h2><p class="muted">Loading your subscription…</p></section>
    <div class="plans" id="plans">${loadingPanel('Loading membership plans…')}</div>
    ${planComparison()}
  </main>`, 'premium');
}

function stores() {
  return layout(`<main class="page" id="main">
    ${pageHero('Local stores', 'Places worth<br>going together.', 'Partner cafés, restaurants and venues with KindMeet member perks.')}
    ${emptyState({ iconName: 'coffee', title: 'Local stores are coming soon', text: 'We are signing up partner venues now. There are no listings or perks to claim yet — for a first date, choose a busy public place you both like.', action: '<div class="inline-actions"><a class="btn btn-primary" href="safety.html">First-date safety tips</a><a class="btn btn-outline" href="contact.html">Partner with KindMeet</a></div>' })}
  </main>`, 'stores');
}

function events() {
  return layout(`<main class="page" id="main">
    ${pageHero('Events', 'Meet people<br>in the real world.', 'Relaxed, hosted gatherings for KindMeet members.')}
    ${emptyState({ iconName: 'calendar', title: 'Events are coming soon', text: 'No KindMeet events are scheduled yet, so there is nothing to reserve. When events open, they will be listed here and announced in Notifications.', action: '<div class="inline-actions"><a class="btn btn-primary" href="discover.html">Discover members</a><a class="btn btn-outline" href="notifications.html">Notifications</a></div>' })}
  </main>`, 'events');
}

function about() {
  return layout(`<main class="page" id="main">
    ${pageHero('About us', 'Dating, made<br>more human.', 'KindMeet was founded on a simple belief: finding love should feel safe, honest and joyful.')}
    <div class="about-grid">
      <section class="card panel"><h2>Our story</h2><p class="muted">We started KindMeet after years of swipe fatigue — endless profiles, unclear intentions and conversations that went nowhere. We wanted a place where people say what they want, respect each other’s time and meet in the real world. KindMeet pairs intentional matching with safety tools and real-world dating guidance, so connection does not stop at the screen.</p></section>
      <section class="card panel"><h2>Our mission</h2><p class="about-mission">To help adults find meaningful relationships through kindness, clarity and privacy.</p></section>
    </div>
    <section class="section"><div class="section-head"><div><h2>What we value</h2></div></div>
      <div class="value-grid">${coreValues.map((v) => `<div class="card value"><div class="feature-icon">${icon(v.icon === 'heart-handshake' ? 'handshake' : v.icon === 'shield-check' ? 'shield' : v.icon, 22)}</div><h3>${v.title}</h3><p class="muted">${v.text}</p></div>`).join('')}</div></section>
    ${socialSectionMarkup()}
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
        <button class="btn btn-primary" type="submit">Write email</button>
        <div data-status class="notice" role="status">Sending opens your email app addressed to KindMeet support.</div>
      </form>
      <aside class="contact-aside">
        <div class="card panel"><h3>${icon('mail', 18)} Email</h3><p><a class="strong-link" href="mailto:Kindmeet.love@gmail.com">Kindmeet.love@gmail.com</a></p><p class="muted small">Replies within 1 business day.</p></div>
        <div class="card panel"><h3>${icon('shield', 18)} Safety</h3><p><a class="strong-link" href="mailto:Kindmeet.love@gmail.com">Kindmeet.love@gmail.com</a></p><p class="muted small">Urgent reports are reviewed 24/7.</p></div>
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
    ['Who we are', 'KindMeet Ltd (“KindMeet”, “we”) operates this website and app. This policy explains what personal data we collect, why, and the choices you have.'],
    ['Browsing as a guest', 'You can read public pages about KindMeet, membership and safety without an account. Member profiles are shown only to signed-in members, and we do not create a member profile for guests.'],
    ['Data we collect from members', 'Account data (email, display name, date of birth to confirm you are 18+), profile data (photos, bio, interests, location you choose to share), activity data (likes, matches, messages) and payment data processed by our payment provider.'],
    ['How we use your data', 'To provide matching and messaging, keep the community safe, process subscriptions, send service notifications and improve the product. We do not sell your personal data.'],
    ['Who we share with', 'Only with service providers that help us operate (hosting, payments, verification) under strict contracts, or when required by law.'],
    ['Your rights', 'You can access, correct, export or delete your data, and object to processing. Use Settings or contact Kindmeet.love@gmail.com. You may also lodge a complaint with your data protection authority.'],
    ['Retention', 'We keep account data while your account is active and for a limited period after deletion where we have a legal obligation.'],
    ['Cookies and local storage', 'We use a secure cookie for your sign-in session and local storage on your device to remember display preferences such as language and appearance.'],
    ['Security', 'We use encryption in transit, hashed passwords, access controls and regular security reviews. No system is completely secure; please protect your login.'],
    ['Children', 'KindMeet is for adults aged 18 and over. We do not knowingly collect data from minors.'],
    ['Contact', 'Questions about privacy? Email Kindmeet.love@gmail.com.'],
  ];
  return legalPage('privacy', 'Privacy Policy', 'Last updated 16 December 2026', sections);
}

function terms() {
  const sections = [
    ['Acceptance of terms', 'By using KindMeet you agree to these Terms and Conditions. If you do not agree, please do not use the service.'],
    ['Eligibility', 'You must be at least 18 years old and legally able to enter a binding contract. You are responsible for the accuracy of the information you provide.'],
    ['Your account', 'Keep your login details secure and tell us immediately about unauthorised use. We may suspend or close accounts that violate these terms or our community guidelines.'],
    ['Community conduct', 'Be respectful. No harassment, hate speech, impersonation, spam, solicitation, or sharing of content involving minors. KindMeet may remove content and report illegal activity.'],
    ['Memberships and payments', 'Paid plans and coin packages are billed through PayPal when checkout is enabled, and are confirmed by KindMeet on the server. You can cancel a subscription at any time from the Membership page; it stays active until the end of the current period. If checkout is unavailable, nothing is charged.'],
    ['Meeting in person', 'Meeting another member in person is at your own risk. We recommend public places and telling a friend your plans.'],
    ['Content you share', 'You keep ownership of your content and grant KindMeet a licence to host and display it on the service. You must have the rights to any photos you upload.'],
    ['Disclaimers', 'The service is provided “as is”. We do not guarantee matches, meetings or outcomes.'],
    ['Limitation of liability', 'To the extent permitted by law, KindMeet is not liable for indirect or consequential losses arising from use of the service.'],
    ['Changes', 'We may update these terms. We will notify you of significant changes. Continued use means you accept the updated terms.'],
    ['Contact', 'Questions about these terms? Email Kindmeet.love@gmail.com.'],
  ];
  return legalPage('terms', 'Terms and Conditions', 'Last updated 16 December 2026', sections);
}

function infoPage(active, title, eyebrow, copy, extra = '') {
  return layout(`<main class="page" id="main">${pageHero(eyebrow, title, copy)}
    <div class="card panel" style="max-width:760px"><p>${extra}</p>
    <div class="notice">This page describes product policy. Where a feature is not available yet, this page says so plainly and nothing is charged or shared.</div>
    <div class="inline-actions"><a class="btn btn-primary" href="browse.html">Browse profiles</a><a class="btn btn-outline" href="contact.html">Contact us</a></div></div></main>`, active);
}

function verificationPage() {
  if (isSignedIn()) setTimeout(hydrateVerificationStatus, 0);
  return layout(`<main class="page" id="main">${pageHero('Verification', 'Verification', 'Email verification protects your account. Request a verified badge and the KindMeet team will review your document privately.')}
    <div class="card panel" style="max-width:760px">
      <h2>Email verification</h2>
      <div id="verification-status">${isSignedIn()
        ? loadingPanel('Checking your email verification…')
        : '<p class="muted">Sign in to see whether your email address is verified and to resend a verification link.</p><div class="inline-actions"><a class="btn btn-primary" href="login.html?next=verification.html">Sign in</a><a class="btn btn-outline" href="register.html">Create free account</a></div>'}</div>
      <h2 data-i18n="verification.title">Verified badge</h2>
      <div id="verification-request"><p class="muted">Loading verification status…</p></div>
      <div class="inline-actions"><a class="btn btn-primary" href="safety.html">Visit the Safety Centre</a><a class="btn btn-outline" href="security.html">Security Centre</a></div>
    </div></main>`, 'verification');
}

async function hydrateVerificationStatus() {
  const host = document.getElementById('verification-status');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const { user } = await api('/api/auth/me');
    host.innerHTML = user.emailVerifiedAt
      ? `<p>${icon('shield', 16)} <b>${escapeHtml(user.email)}</b> is verified.</p>`
      : `<p class="muted"><b>${escapeHtml(user.email)}</b> is not verified yet. We will email you a link that works once and expires after 24 hours.</p>
         <form id="resend-verify-form" novalidate>
           <button class="btn btn-primary" type="submit">Send verification email</button>
           <div data-status class="notice" role="status"></div>
         </form>`;
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-verification');
  } finally { delete host.dataset.loading; }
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
      <p class="muted">${register ? 'Create a free account. Adults 18+ only. Your credentials are stored securely by the KindMeet backend.' : 'Sign in to discover members, match, message and manage your plan.'}</p>
      ${register
        ? `<ol class="auth-steps" aria-label="Getting started">
        <li class="is-active" aria-current="step"><span class="auth-step-no">1</span><span>Account</span></li>
        <li><span class="auth-step-no">2</span><span>Profile</span></li>
        <li><span class="auth-step-no">3</span><span>Discover</span></li>
      </ol>`
        : `<p class="auth-welcome">${icon('heart', 16)} Welcome back — your matches, likes and messages are right where you left them.</p>`}
      <form id="auth-form" novalidate>
        <label class="form-label" for="auth-email">Email address</label><input class="input" id="auth-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required>
        <label class="form-label" for="auth-password">Password</label><input class="input" id="auth-password" name="password" type="password" minlength="12" autocomplete="${register ? 'new-password' : 'current-password'}" placeholder="Your password" required>${register ? '<span class="field-hint">At least 12 characters.</span>' : ''}
        ${register ? '<label class="form-label" for="auth-name">Display name</label><input class="input" id="auth-name" name="displayName" autocomplete="name" placeholder="How you would like to be known" minlength="2" maxlength="80" required><label class="form-label" for="auth-dob">Date of birth</label><input class="input" id="auth-dob" name="birthDate" type="date" autocomplete="bday" required><label class="form-label" for="auth-country">Country</label><input class="input" id="auth-country" name="country" autocomplete="country-name" placeholder="Kenya" required><label class="form-label" for="auth-city">City</label><input class="input" id="auth-city" name="city" autocomplete="address-level2" placeholder="Nairobi" required><label class="form-label" for="auth-referral">Referral code (optional)</label><input class="input" id="auth-referral" name="referralCode" autocomplete="off" placeholder="KM-XXXXXXXX" maxlength="40" value="' + escapeHtml(storedReferralCode) + '"><span class="field-hint">If a friend invited you, their code rewards them when you join.</span><label class="consent"><input type="checkbox" name="consentToTerms" required> I am 18 or older and agree to the <a href="terms.html">terms</a> and <a href="privacy.html">privacy policy</a>.</label>' : ''}
        <input type="hidden" name="next" value="${escapeHtml(next)}">
        <button class="btn btn-primary full btn-lg" type="submit" data-label="${register ? 'Create my profile →' : 'Sign in →'}">${register ? 'Create my profile →' : 'Sign in →'}</button>
        <div data-status class="notice" role="status">${connected() ? 'Connected to the KindMeet API.' : 'The KindMeet API is not configured, so sign-in is unavailable right now.'}</div>
      </form>
      ${register ? '' : '<p class="muted small auth-forgot"><a href="forgot-password.html">Forgot your password?</a></p>'}
      <p class="muted auth-switch">${register ? 'Already a member?' : 'New to KindMeet?'} <a href="${register ? 'login' : 'register'}.html${nextQuery}">${register ? 'Sign in' : 'Create a free account'}</a></p>
      <p class="muted small">Not ready to sign up? <a href="browse.html">Keep browsing as a guest →</a></p>
    </section>
    <aside class="auth-side">
      <img src="assets/images/hero.webp" alt="A couple laughing together at a rooftop café at sunset" width="900" height="1125" loading="lazy">
      <div class="auth-side-copy"><h3>${register ? 'Join a community that dates with intention.' : 'Your matches are waiting.'}</h3><ul class="check-list"><li>Free plan, no card needed</li><li>Private member profiles</li><li>Safety tools built in</li></ul></div>
    </aside>
  </main>`, register ? 'register' : 'login');
}

/* Forgot / reset password and email verification pages. Tokens arrive
 * in the URL fragment (#token=…) so they are not sent to the static
 * host; they are stripped from the address bar after reading. */
function tokenFromUrl() {
  const fromHash = new URLSearchParams(location.hash.replace(/^#/, '')).get('token');
  const token = fromHash || query('token') || '';
  if (token) {
    try { history.replaceState(null, '', location.pathname); } catch {}
  }
  return token;
}

function authShell(title, copy, inner, active) {
  return layout(`<main class="page auth-page" id="main">
    <section class="auth-card card">
      <div class="eyebrow">KindMeet account</div>
      <h1>${title}</h1>
      <p class="muted">${copy}</p>
      ${inner}
    </section>
    <aside class="auth-side">
      <img src="assets/images/hero.webp" alt="A couple laughing together at a rooftop café at sunset" width="900" height="1125" loading="lazy">
      <div class="auth-side-copy"><h3>Your account, protected.</h3><ul class="check-list"><li>Reset links expire after 1 hour</li><li>Links work once only</li><li>Resetting signs out every session</li></ul></div>
    </aside>
  </main>`, active);
}

function forgotPasswordPage() {
  if (page === 'forgot') setTimeout(() => wakeServer(), 0);
  return authShell('Forgot your password?',
    'Enter the email you registered with and we will send you a link to choose a new password.',
    `<form id="forgot-form" novalidate>
       <label class="form-label" for="forgot-email">Email address</label>
       <input class="input" id="forgot-email" name="email" type="email" autocomplete="email" placeholder="you@example.com" required>
       <button class="btn btn-primary full btn-lg" type="submit">Send reset link</button>
       <div data-status class="notice" role="status"></div>
     </form>
     <p class="muted auth-switch">Remembered it? <a href="login.html">Sign in</a></p>`, 'login');
}

function resetPasswordPage() {
  const token = tokenFromUrl();
  return authShell('Choose a new password',
    token ? 'This link works once and expires 1 hour after it was sent. Resetting signs you out everywhere.'
      : 'This page needs the reset link from your email. Request a new link below.',
    token ? `<form id="reset-form" novalidate>
       <input type="hidden" name="token" value="${escapeHtml(token)}">
       <label class="form-label" for="reset-password">New password</label>
       <input class="input" id="reset-password" name="password" type="password" autocomplete="new-password" minlength="12" required>
       <span class="field-hint">At least 12 characters.</span>
       <label class="form-label" for="reset-confirm">Confirm new password</label>
       <input class="input" id="reset-confirm" name="confirm" type="password" autocomplete="new-password" minlength="12" required>
       <button class="btn btn-primary full btn-lg" type="submit">Reset my password</button>
       <div data-status class="notice" role="status"></div>
     </form>`
      : `<p><a class="btn btn-primary full" href="forgot-password.html">Request a reset link</a></p>`,
    'login');
}

function verifyEmailPage() {
  const token = tokenFromUrl();
  const pending = query('pending');
  let notice = '';
  try {
    const flash = sessionStorage.getItem('km_email_verification');
    if (flash === 'sent') notice = 'We sent a verification link to your email address. Open it within 24 hours to verify.';
    else if (flash === 'unavailable') notice = 'Email verification is not available yet because email is not set up on KindMeet. Your account works normally — you can verify later from the Security Centre once email is enabled.';
    else if (flash === 'failed') notice = 'We could not send your verification email just now. You can resend it below or later from the Security Centre.';
    if (flash) sessionStorage.removeItem('km_email_verification');
  } catch {}
  const next = safeNext(query('next'));
  return authShell('Verify your email',
    token ? 'Tap the button below to verify this email address for your KindMeet account.'
      : 'Verifying your email helps you recover your account if you forget your password.',
    `${notice ? `<div class="notice" role="status">${escapeHtml(notice)}</div>` : ''}
     ${token ? `<form id="verify-form" novalidate>
       <input type="hidden" name="token" value="${escapeHtml(token)}">
       <button class="btn btn-primary full btn-lg" type="submit">Verify my email</button>
       <div data-status class="notice" role="status"></div>
     </form>` : ''}
     ${isSignedIn() ? `<form id="resend-verify-form" novalidate>
       <button class="btn btn-outline full" type="submit">Resend verification email</button>
       <div data-status class="notice" role="status"></div>
     </form>
     <p class="muted auth-switch"><a href="${escapeHtml(next)}">Continue to KindMeet</a></p>`
      : `<p class="muted auth-switch">Already verified? <a href="login.html">Sign in</a></p>`}
     ${pending && !isSignedIn() ? '<p class="muted small">Sign in to resend your verification email.</p>' : ''}`,
    'login');
}

async function submitForgot(formData) {
  const email = String(formData.get('email') || '').trim();
  const status = document.querySelector('#forgot-form [data-status]');
  try {
    const result = await withColdStartRetry('password reset', () =>
      api('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }), timeoutMs: 20000 }));
    if (status) {
      status.textContent = result.message || 'If an account exists for that email, a password reset link has been sent.';
      status.className = 'notice';
    }
  } catch (error) {
    if (status) { status.textContent = messageFor(error); status.className = 'notice error'; }
    else throw error;
  }
}

async function submitReset(formData) {
  const status = document.querySelector('#reset-form [data-status]');
  const password = String(formData.get('password') || '');
  if (password !== String(formData.get('confirm') || '')) {
    if (status) { status.textContent = 'The new passwords do not match.'; status.className = 'notice error'; }
    return;
  }
  try {
    await api('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token: String(formData.get('token') || ''), password }),
    });
    if (status) {
      status.innerHTML = 'Your password has been reset. <a href="login.html">Sign in with your new password</a>.';
      status.className = 'notice';
    }
    toast('Password reset. Sign in with your new password.', 'success', 4200);
  } catch (error) {
    if (status) {
      status.innerHTML = error.message === 'INVALID_OR_EXPIRED_TOKEN'
        ? 'That link is invalid or has expired. <a href="forgot-password.html">Request a new reset link</a>.'
        : escapeHtml(messageFor(error));
      status.className = 'notice error';
    }
  }
}

async function submitVerify(formData) {
  const status = document.querySelector('#verify-form [data-status]');
  try {
    await api('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token: String(formData.get('token') || '') }),
    });
    if (status) {
      status.innerHTML = 'Your email address is verified. <a href="discover.html">Continue to KindMeet</a>.';
      status.className = 'notice';
    }
    toast('Email verified.', 'success');
  } catch (error) {
    if (status) {
      status.innerHTML = error.message === 'INVALID_OR_EXPIRED_TOKEN'
        ? 'That link is invalid or has expired. Sign in and resend a verification email from the Security Centre.'
        : escapeHtml(messageFor(error));
      status.className = 'notice error';
    }
  }
}

async function submitResendVerify() {
  const status = document.querySelector('#resend-verify-form [data-status]');
  try {
    const result = await api('/api/auth/verify-email/request', { method: 'POST' });
    if (status) {
      status.textContent = result.alreadyVerified
        ? 'Your email address is already verified.'
        : 'Verification email sent. Open the link within 24 hours.';
      status.className = 'notice';
    }
  } catch (error) {
    if (status) { status.textContent = messageFor(error); status.className = 'notice error'; }
  }
}


async function submitAuth(formData) {
  const data = Object.fromEntries(formData.entries());
  const next = safeNext(data.next);
  delete data.next;
  if (data.consentToTerms) data.consentToTerms = true;
  if (page === 'register') {
    const referralCode = cleanReferralCode(data.referralCode) || storedReferralCode;
    if (referralCode) data.referralCode = referralCode;
    else delete data.referralCode;
  } else {
    delete data.referralCode;
  }
  if (!connected()) throw new Error('API_NOT_CONNECTED');
  let result;
  if (page === 'register') {
    // Never blindly retry registration: the account may have been created
    // before the connection dropped. Wake the server first, then submit once.
    if (!serverAwake) {
      setAuthStatus('Waking the KindMeet server… this can take up to a minute.');
      if (!(await wakeServer())) throw new Error('SERVER_UNREACHABLE');
    }
    try {
      result = await api('/api/auth/register', { method: 'POST', body: JSON.stringify(data) });
    } catch (error) {
      if (error.status === 0) throw new Error('REGISTER_UNCERTAIN');
      throw error;
    }
  } else {
    result = await withColdStartRetry('sign-in', () => api('/api/auth/login', { method: 'POST', body: JSON.stringify(data), timeoutMs: 20000 }));
  }
  state.accessToken = result.accessToken;
  state.user = result.user;
  persistRealSession(result.user);
  const status = document.querySelector('#auth-form [data-status]');
  if (status) { status.textContent = page === 'register' ? 'Account created. Welcome to KindMeet — taking you in…' : 'Signed in. Taking you in…'; status.className = 'notice'; }
  if (page === 'register') {
    try {
      sessionStorage.setItem('km_email_verification', result.emailVerification || 'unavailable');
      localStorage.removeItem(REFERRAL_STORAGE_KEY);
    } catch {}
    location.href = `verify-email.html?pending=1&next=${encodeURIComponent(next)}`;
    return;
  }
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
  rewind: () => 'Create a free account or sign in to use Discover.',
};

function handleAction(action, el) {
  const id = el.dataset.id;
  const name = el.dataset.name;
  switch (action) {
    case 'like':
    case 'superlike':
    case 'pass':
    case 'message':
      return requireAuth(() => memberInteraction(action, el, id), GATE_REASONS[action](name));
    case 'block':
    case 'report':
      return requireAuth(() => openSafetyDialog({
        targetId: id, name: name || 'this member', mode: action,
        conversationId: el.dataset.conversation || '',
        onDone: () => {
          if (page === 'messages' && query('chat')) hydrateChat(query('chat'));
          else if (page === 'messages') hydrateConversations();
          else if (page === 'matches') hydrateMatches();
          else if (page === 'discover') hydrateDiscover();
          else if (page === 'profile' && query('id')) location.href = 'browse.html';
          else document.querySelectorAll(`.profile-card[data-profile-id="${CSS.escape(id)}"]`).forEach((card) => card.remove());
        },
      }), 'Create a free account or sign in to use safety tools.');
    case 'unblock':
      return requireAuth(() => unblockMember(id, name || 'this member', () => {
        if (page === 'messages' && query('chat')) location.reload();
        else if (page === 'messages') hydrateConversations();
      }), 'Create a free account or sign in to use safety tools.');
    case 'rewind':
      return requireAuth(() => toast('Rewind is not available yet — swipes cannot be undone.', 'info'), GATE_REASONS.rewind());
    case 'retry-discover': return hydrateDiscover();
    case 'retry-browse': return hydrateBrowse();
    case 'retry-matches': return hydrateMatches();
    case 'retry-likes': return hydrateLikes();
    case 'retry-messages': return hydrateConversations();
    case 'retry-profile': return hydrateMyProfile();
    case 'retry-profile-detail': return hydrateProfileDetail(query('id'));
    case 'retry-chat': return hydrateChat(query('chat') || '');
    case 'retry-verification': return hydrateVerificationStatus();
    case 'retry-photos': return hydratePhotoManager();
    case 'signout':
      return signOut().then(() => location.reload());
    default:
  }
}

function memberInteraction(action, el, id) {
  const name = el.dataset.name || 'this member';
  if (!id) return toast('This member is no longer available.', 'info');
  if (action === 'message') {
    toast('Messaging opens when you match. Like this profile, and check Matches if they like you back.', 'info', 4200);
    return;
  }
  const type = action === 'pass' ? 'PASS' : action === 'superlike' ? 'SUPERLIKE' : 'LIKE';
  return api('/api/discover/swipes', { method: 'POST', body: JSON.stringify({ targetUserId: id, type }) })
    .then((res) => {
      removeDeckCard(el);
      document.querySelectorAll(`.profile-card[data-profile-id="${CSS.escape(id)}"]`).forEach((card) => card.remove());
      toast(res?.match ? `It’s a match with ${name}! Open Messages to say hello.` : action === 'pass' ? `Passed on ${name}.` : `Liked ${name}.`, res?.match ? 'success' : 'default');
    })
    .catch((err) => toast(messageFor(err), 'error'));
}

function removeDeckCard(el) {
  const deck = document.getElementById('deck');
  if (!deck) return;
  const card = [...deck.querySelectorAll('.deck-card')].find((c) => !c.hasAttribute('aria-hidden')) || deck.querySelector('.deck-card');
  if (!card) return;
  card.classList.add(el.dataset.action === 'pass' ? 'fly-left' : 'fly-right');
  setTimeout(() => {
    card.remove();
    const rest = [...deck.querySelectorAll('.deck-card')];
    rest.reverse().forEach((c, i) => { c.style.setProperty('--depth', i); if (i > 0) c.setAttribute('aria-hidden', 'true'); else c.removeAttribute('aria-hidden'); });
    const next = rest[rest.length - 1];
    document.querySelectorAll('.deck-controls [data-id]').forEach((b) => { b.dataset.id = next?.dataset.deckId || ''; b.dataset.name = next?.querySelector('h2')?.textContent || ''; });
    const hint = document.querySelector('.deck-hint');
    if (hint) hint.textContent = `Tip: use ← and → keys. ${rest.length} member${rest.length === 1 ? '' : 's'} left.`;
    if (!rest.length) hydrateDiscover();
  }, 280);
}

/* ------------------------------------------------------------------ */
/* Page setup helpers                                                   */
/* ------------------------------------------------------------------ */

const delegatedForms = new Set();
function setupForm(id, handler) {
  // Delegated on document so the handler survives page re-renders
  // (e.g. language change) that replace the form element. Binding to the
  // form node directly left re-rendered forms with no handler, so Sign Up
  // silently did a native reload and autofilled fields were asked again.
  if (delegatedForms.has(id)) return;
  delegatedForms.add(id);
  document.addEventListener('submit', async (event) => {
    if (event.target.id !== id) return;
    const form = event.target;
    event.preventDefault();
    if (!form.checkValidity()) {
      const invalid = form.querySelector(':invalid');
      const status = form.querySelector('[data-status]');
      const label = invalid?.closest('label')?.textContent?.trim()
        || form.querySelector(`label[for="${invalid?.id}"]`)?.textContent?.trim()
        || invalid?.name || 'a required field';
      const hint = invalid?.name === 'password' ? ' Password must be at least 12 characters.'
        : invalid?.name === 'consentToTerms' ? ' Please tick the box to confirm you are 18+ and agree to the terms.'
        : invalid?.name === 'birthDate' ? ' Please enter your date of birth (18+ only).' : '';
      if (status) { status.textContent = `Please complete: ${label}.${hint}`; status.className = 'notice error'; status.scrollIntoView({ block: 'nearest' }); }
      invalid?.focus({ preventScroll: false });
      form.reportValidity();
      return;
    }
    const button = form.querySelector('button[type=submit]');
    const status = form.querySelector('[data-status]');
    const originalLabel = button.textContent;
    button.disabled = true;
    button.textContent = 'Working…';
    try {
      await handler(new FormData(form));
    } catch (error) {
      const text = error.message === 'API_NOT_CONNECTED' ? 'Sign-in is unavailable because the KindMeet API is not configured.' : messageFor(error);
      if (status) { status.textContent = text; status.className = 'notice error'; } else toast(text, 'error');
    } finally {
      button.disabled = false;
      button.textContent = button.dataset.label || originalLabel;
    }
  });
}

function setupBrowse() {
  const host = document.getElementById('browse-results');
  const form = document.getElementById('browse-filters');
  if (!host || !form) return;
  // Idempotent: browse() re-runs this after every render (e.g. language
  // change replaces the form), boot calls it once too.
  if (form.dataset.kmBrowseBound) return;
  form.dataset.kmBrowseBound = '1';
  form.dataset.kmBrowseQs = new URLSearchParams(
    [...new FormData(form).entries()].filter(([, v]) => v),
  ).toString();
  form.addEventListener('submit', (e) => e.preventDefault());
  host.addEventListener('click', (e) => {
    if (e.target.closest('[data-browse-load-more]')) loadBrowsePage({ append: true });
  });
  let timer;
  const apply = (e) => {
    if (!e.target.matches('[data-filter]')) return;
    clearTimeout(timer);
    // Text inputs debounce 300ms; selects/checkboxes apply immediately.
    // Either way results refresh in place — no full page reload.
    timer = setTimeout(() => {
      const data = Object.fromEntries([...new FormData(form).entries()].filter(([, v]) => v));
      const qs = new URLSearchParams(data).toString();
      if (form.dataset.kmBrowseQs === qs) return;
      form.dataset.kmBrowseQs = qs;
      history.replaceState(null, '', `browse.html${qs ? `?${qs}` : ''}`);
      const clear = form.querySelector('.clear-filters');
      if (clear) clear.hidden = !qs;
      hydrateBrowse();
    }, e.type === 'input' && e.target.type !== 'checkbox' ? 300 : 0);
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
  const form = document.getElementById('contact-form');
  if (!form) return;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const data = Object.fromEntries(new FormData(form).entries());
    const subject = encodeURIComponent(`KindMeet ${data.topic || 'enquiry'} — ${data.name || ''}`);
    const body = encodeURIComponent(`${data.message || ''}\n\nFrom: ${data.name || ''} <${data.email || ''}>`);
    const status = form.querySelector('[data-status]');
    if (status) status.textContent = 'Opening your email app addressed to Kindmeet.love@gmail.com…';
    location.href = `mailto:Kindmeet.love@gmail.com?subject=${subject}&body=${body}`;
  });
}

/* ------------------------------------------------------------------ */
/* Photo manager (multiple photos, progress, primary/reorder/remove)    */
/* ------------------------------------------------------------------ */

const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
let myPhotos = [];
let photosUploadsConfigured = null;

function photoStatusLabel(photo) {
  if (photo.moderationStatus === 'APPROVED') return 'Visible to members';
  if (photo.moderationStatus === 'REJECTED') return 'Not approved';
  return 'Pending review';
}

function renderPhotoManager() {
  const host = document.getElementById('photo-manager');
  if (!host) return;
  const unavailable = photosUploadsConfigured === false
    ? `<div class="notice error" role="status">Photo uploads are not available yet — KindMeet's image provider is not configured, so new photos cannot be added right now. Your existing photos are unchanged, and you can still reorder or remove them.</div>`
    : '';
  const grid = myPhotos.length ? `<div class="photo-grid">${myPhotos.map((photo, index) => {
    const url = safePhotoUrl(photo.publicUrl);
    return `<figure class="photo-tile" data-photo-id="${escapeHtml(photo.id)}">
      ${url ? `<img src="${escapeHtml(url)}" alt="Your profile photo ${index + 1}" loading="lazy">` : `<span class="photo-fallback">${icon('user', 32)}</span>`}
      <figcaption>
        <span class="tag">${photo.isPrimary ? 'Primary · ' : ''}${escapeHtml(photoStatusLabel(photo))}</span>
        <span class="photo-tile-actions">
          ${photo.isPrimary ? '' : `<button class="btn btn-soft btn-sm" type="button" data-photo-action="primary" data-id="${escapeHtml(photo.id)}">Make primary</button>`}
          <button class="btn btn-soft btn-sm" type="button" data-photo-action="up" data-id="${escapeHtml(photo.id)}" ${index === 0 ? 'disabled' : ''} aria-label="Move photo ${index + 1} earlier">↑</button>
          <button class="btn btn-soft btn-sm" type="button" data-photo-action="down" data-id="${escapeHtml(photo.id)}" ${index === myPhotos.length - 1 ? 'disabled' : ''} aria-label="Move photo ${index + 1} later">↓</button>
          <button class="btn btn-soft btn-sm" type="button" data-photo-action="remove" data-id="${escapeHtml(photo.id)}">Remove</button>
        </span>
      </figcaption>
    </figure>`;
  }).join('')}</div>`
    : '<p class="muted">You have no photos yet. Add one so members can see who they are meeting.</p>';
  host.innerHTML = unavailable + grid
    + `<p class="muted small">${myPhotos.length} of 10 photos used.</p>`;
  const input = document.getElementById('pf-photo');
  const button = document.querySelector('#photo-form button[type=submit]');
  const disabled = photosUploadsConfigured === false || myPhotos.length >= 10;
  if (input) input.disabled = disabled;
  if (button) button.disabled = disabled;
}

async function hydratePhotoManager() {
  const host = document.getElementById('photo-manager');
  if (!host || host.dataset.loading) return;
  host.dataset.loading = '1';
  try {
    const result = await api('/api/profile/photos');
    myPhotos = result.photos || [];
    photosUploadsConfigured = result.uploadsConfigured !== false;
    if (result.uploadsConfigured === undefined) {
      const config = await getPublicConfig().catch(() => null);
      photosUploadsConfigured = config?.features?.photos !== false;
    }
    renderPhotoManager();
  } catch (error) {
    host.innerHTML = errorPanel(error, 'retry-photos');
  } finally { delete host.dataset.loading; }
}

// XHR (not fetch) so each upload reports real progress.
function uploadPhotoWithProgress(imageDataUrl, onProgress, retry = true) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_BASE}/api/profile/photos`);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (state.accessToken) xhr.setRequestHeader('Authorization', `Bearer ${state.accessToken}`);
    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener('load', async () => {
      let payload = {};
      try { payload = JSON.parse(xhr.responseText || '{}'); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) { onProgress(100); resolve(payload); return; }
      if (xhr.status === 401 && retry) {
        try {
          await refreshAccessToken();
          resolve(await uploadPhotoWithProgress(imageDataUrl, onProgress, false));
          return;
        } catch {}
      }
      const error = new Error(payload.error || 'PHOTO_UPLOAD_FAILED');
      error.status = xhr.status;
      reject(error);
    });
    xhr.addEventListener('error', () => {
      const error = new Error('NETWORK_ERROR');
      error.status = 0;
      reject(error);
    });
    xhr.send(JSON.stringify({ imageDataUrl }));
  });
}

const readFileAsDataUrl = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

async function handlePhotoUpload(form) {
  const status = form.querySelector('[data-status]');
  const uploadsHost = document.getElementById('photo-uploads');
  const files = [...(form.elements.photo?.files || [])];
  if (!files.length) {
    status.textContent = 'Choose at least one JPEG, PNG, WebP or GIF photo (5 MB each).';
    status.className = 'notice error';
    return;
  }
  if (photosUploadsConfigured === false) {
    status.textContent = 'Photo uploads are not available yet. Your profile has not changed.';
    status.className = 'notice error';
    return;
  }
  const room = 10 - myPhotos.length;
  if (files.length > room) {
    status.textContent = `You can add ${room} more photo${room === 1 ? '' : 's'} (10 maximum). Please choose fewer.`;
    status.className = 'notice error';
    return;
  }
  let uploaded = 0;
  const failures = [];
  for (const file of files) {
    const row = document.createElement('div');
    row.className = 'photo-upload-row';
    row.innerHTML = `<span></span><progress max="100" value="0" aria-label="Upload progress"></progress><span class="photo-upload-pct">0%</span>`;
    row.querySelector('span').textContent = file.name;
    uploadsHost?.appendChild(row);
    const bar = row.querySelector('progress');
    const pct = row.querySelector('.photo-upload-pct');
    if (!PHOTO_TYPES.includes(file.type) || file.size > PHOTO_MAX_BYTES || file.size === 0) {
      failures.push(`${file.name}: choose a JPEG, PNG, WebP or GIF photo no larger than 5 MB.`);
      pct.textContent = 'Skipped';
      continue;
    }
    try {
      const imageDataUrl = await readFileAsDataUrl(file);
      await uploadPhotoWithProgress(imageDataUrl, (value) => {
        bar.value = value;
        pct.textContent = `${value}%`;
      });
      uploaded += 1;
      pct.textContent = 'Uploaded — pending review';
    } catch (error) {
      failures.push(`${file.name}: ${messageFor(error)}`);
      pct.textContent = 'Failed';
      if (error.status === 503) photosUploadsConfigured = false;
    }
  }
  form.reset();
  await hydratePhotoManager();
  if (uploaded && !failures.length) {
    status.textContent = `${uploaded} photo${uploaded === 1 ? '' : 's'} uploaded. New photos appear to members after review.`;
    status.className = 'notice';
    toast('Photos uploaded.', 'success');
  } else {
    status.textContent = [uploaded ? `${uploaded} uploaded.` : '', ...failures].filter(Boolean).join(' ');
    status.className = 'notice error';
  }
}

async function handlePhotoAction(action, id, button) {
  const index = myPhotos.findIndex((photo) => String(photo.id) === String(id));
  if (index < 0) return;
  button.disabled = true;
  try {
    if (action === 'primary') {
      await api(`/api/profile/photos/${encodeURIComponent(id)}`, {
        method: 'PATCH', body: JSON.stringify({ isPrimary: true }),
      });
      toast('Primary photo updated.', 'success');
    } else if (action === 'remove') {
      if (!window.confirm('Remove this photo from your profile? This cannot be undone.')) {
        button.disabled = false;
        return;
      }
      const result = await api(`/api/profile/photos/${encodeURIComponent(id)}`, { method: 'DELETE' });
      toast(result.cloudDeleted === false && photosUploadsConfigured === false
        ? 'Photo removed from your profile.'
        : 'Photo removed.', 'success');
    } else if (action === 'up' || action === 'down') {
      const order = myPhotos.map((photo) => photo.id);
      const swap = action === 'up' ? index - 1 : index + 1;
      [order[index], order[swap]] = [order[swap], order[index]];
      const result = await api('/api/profile/photos/order', {
        method: 'PUT', body: JSON.stringify({ photoIds: order }),
      });
      myPhotos = result.photos || myPhotos;
      renderPhotoManager();
      return;
    }
    await hydratePhotoManager();
  } catch (error) {
    toast(messageFor(error), 'error');
    button.disabled = false;
  }
}


function setupProfileForm() {
  const form = document.getElementById('profile-form');
  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      const status = form.querySelector('[data-status]');
      try {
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
  const photoForm = document.getElementById('photo-form');
  if (photoForm) {
    photoForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const button = photoForm.querySelector('button[type=submit]');
      button.disabled = true;
      try { await handlePhotoUpload(photoForm); }
      finally { button.disabled = photosUploadsConfigured === false || myPhotos.length >= 10; }
    });
    photoForm.addEventListener('click', (event) => {
      const button = event.target.closest('[data-photo-action]');
      if (button) handlePhotoAction(button.dataset.photoAction, button.dataset.id, button);
    });
  }
}

/* ------------------------------------------------------------------ */
/* Render map and boot                                                  */
/* ------------------------------------------------------------------ */

const render = {
  admin: () => layout('<section data-admin-placeholder role="status"><h1>Admin</h1><p class="muted">Loading the KindMeet admin console…</p></section>', 'admin', true),
  home,
  login: () => auth('login'),
  register: () => auth('register'),
  forgot: forgotPasswordPage,
  reset: resetPasswordPage,
  verify: verifyEmailPage,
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
  verification: verificationPage,
  safety: () => infoPage('safety', 'Safety centre', 'Kindness first', 'Block or report any member from their profile, a match, or a conversation. Blocking stops likes, matches and messages in both directions, and reports go to the KindMeet team for review. You can manage blocked members in the Security Centre.', 'Meet in public, tell a friend where you are going, and choose a busy public place for first dates. For urgent concerns, email Kindmeet.love@gmail.com.'),
  community: () => infoPage('community', 'Communities', 'Find your people', 'Communities are coming soon. There are no groups to join yet.', 'Communities will help members with shared interests meet in groups. In the meantime, find people who share your interests in Browse.'),
  // Account pages are rendered by assets/js/premium.js (loaded after this
  // file), which replaces this placeholder inside the shared shell.
  wallet: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Wallet</h1><p class="muted">Loading your wallet…</p></section></main>', 'wallet'),
  earnings: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Earnings</h1><p class="muted">Loading your earnings…</p></section></main>', 'earnings'),
  referrals: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Referrals</h1><p class="muted">Loading your referrals…</p></section></main>', 'referrals'),
  notifications: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Notifications</h1><p class="muted">Loading notifications…</p></section></main>', 'notifications'),
  security: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Security Centre</h1><p class="muted">Loading security tools…</p></section></main>', 'security'),
  help: () => layout('<main class="page" id="main"><section data-premium-placeholder role="status"><h1>Help Centre</h1><p class="muted">Loading help…</p></section></main>', 'help'),
  // The Tap Game (and Party Rooms coming-soon) is rendered by assets/js/party.js (loaded after this
  // file), which replaces this placeholder inside the shared shell.
  games: () => layout('<main class="page" id="main"><section data-party-placeholder role="status"><h1>KindMeet Tap Game</h1><p class="muted">Loading the Tap Game…</p></section></main>', 'games'),
  // Christmas Love Festival is rendered by assets/js/christmas.js (loaded
  // after this file), which replaces this placeholder inside the shell.
  christmas: () => layout('<main class="page" id="main"><section data-christmas-placeholder role="status"><h1>KindMeet Christmas Love Festival 2026 ❤️</h1><p class="muted">Loading the Christmas festival…</p></section></main>', 'christmas'),
};

(async () => {
  clearLegacyLocalData();
  const hadSessionHint = Boolean(getSession());
  const restorePromise = restoreSession();
  // Render immediately: restoreSession() has already applied the local
  // session hint synchronously, and the token refresh continues in the
  // background (API calls share it via the 401 retry path). Waiting on
  // a sleeping free-tier API before first paint left users staring at
  // the loading screen; the shell must never block on the network.
  const safe = (label, fn) => { try { fn(); } catch (error) { console.error(`KindMeet ${label} failed:`, error); } };
  const renderCurrentPage = () => {
   try {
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
    document.querySelectorAll('[data-auto-translate-chat]').forEach((input) => { input.checked = autoTranslateChatOn(); });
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
      'voice-calls': ['Voice Calls', 'Open a conversation with a match and tap Voice to call them. Calls are only available between matched members.'],
      'video-calls': ['Video Calls', 'Open a conversation with a match and tap Video to call them. Calls are only available between matched members.'],
      'boost': ['Profile Boost', 'Profile boosting is not available yet, so no ranking boost is applied or charged.'],
      'media': ['My Photos', 'Manage your profile photo in Settings.'],
    };
    if (feature && featureNotes[feature]) {
      const [title, detail] = featureNotes[feature];
      const main = document.querySelector('#app main#main');
      if (main) main.insertAdjacentHTML('afterbegin', `<aside class="navigation-preview" role="status"><span class="tag">NOT AVAILABLE YET</span><b>${escapeHtml(title)}</b><span>${escapeHtml(detail)}</span></aside>`);
    }
    if (location.hash) setTimeout(() => { try { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch {} }, 0);
   } catch (error) {
    // One broken page renderer must not strand the user on the loader.
    console.error('KindMeet page render failed:', error);
    const homeHref = page === 'admin' ? '../index.html' : 'index.html';
    document.getElementById('app').innerHTML = `<main class="page" role="alert"><section class="page-hero"><div class="eyebrow">KindMeet</div><h1>We couldn’t load this page.</h1><p class="muted">Something interrupted this page. Retry, or return to the home page.</p><div class="hero-actions"><button class="btn btn-primary" type="button" id="render-retry">Retry</button><a class="btn btn-outline" href="${homeHref}">Go to Home</a></div></section></main>`;
   }
    document.getElementById('render-retry')?.addEventListener('click', () => location.reload());
    window.__kmRendered = true;
    window.dispatchEvent(new CustomEvent('kindmeet:rendered'));
  };
  window.KINDMEET_RENDER_PAGE = renderCurrentPage;
  renderCurrentPage();
  window.addEventListener('kindmeet:language', renderCurrentPage);
  document.getElementById('app').addEventListener('change', async (event) => {
    const el = event.target;
    if (el.id === 'language-select') {
      const ok = await window.KINDMEET_I18N?.setLanguage(el.value);
      if (!ok) { el.value = 'en'; toast(window.KINDMEET_I18N?.t('language.notSupported') || 'Language unavailable.', 'info'); }
      else toast(el.value === 'en' ? 'English selected.' : `${window.KINDMEET_I18N?.supported?.[el.value]?.label || el.value} selected. Some content may remain in English.`, 'success');
      return;
    }
    if (el.matches('[data-auto-translate-chat]')) {
      try { localStorage.setItem(AUTO_TRANSLATE_CHAT_KEY, el.checked ? '1' : '0'); } catch {}
      document.querySelectorAll('[data-auto-translate-chat]').forEach((input) => { input.checked = el.checked; });
      if (el.checked) {
        document.querySelectorAll('.bubble.them[data-km-translatable]').forEach((bubble) => {
          autoTranslateBubble(bubble, bubble.dataset.kmOriginal || bubble.querySelector('[data-km-translate-text]')?.textContent || '');
        });
      }
      return;
    }
    const keys = { 'region-select': 'kindmeet_region', 'currency-select': 'kindmeet_currency', 'theme-select': 'kindmeet_theme' };
    if (keys[el.id]) {
      try { localStorage.setItem(keys[el.id], el.value); } catch {}
      if (el.id === 'theme-select') document.documentElement.dataset.theme = el.value;
      const status = document.getElementById('settings-save-status');
      if (status) status.textContent = 'Saved on this device only. Display preferences do not change billing or send notifications.';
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
  safe('shell init', () => initShell(page === 'admin'));
  safe('header refresh', refreshHeader);
  safe('auth form setup', () => setupForm('auth-form', submitAuth));
  safe('forgot form setup', () => setupForm('forgot-form', submitForgot));
  safe('reset form setup', () => setupForm('reset-form', submitReset));
  safe('verify form setup', () => setupForm('verify-form', submitVerify));
  safe('resend verify setup', () => setupForm('resend-verify-form', submitResendVerify));
  if (['login', 'register', 'forgot', 'reset', 'verify'].includes(page)) wakeServer();
  safe('browse setup', setupBrowse);
  safe('discovery keys setup', setupDiscoveryKeys);
  safe('contact setup', setupContact);
  safe('profile form setup', setupProfileForm);
  document.addEventListener('submit', async (event) => {
    if (event.target.id !== 'real-chat-form') return;
    event.preventDefault();
    const form = event.target;
    const input = form.elements.message;
    const body = input.value.trim();
    const rawImageUrl = form.elements.imageUrl?.value.trim() || '';
    const imageUrl = rawImageUrl ? safeChatImageUrl(rawImageUrl) : '';
    if (rawImageUrl && !imageUrl) {
      toast('That image link is not valid. Paste a direct https image link, for example https://example.com/photo.jpg — nothing was sent.', 'error');
      form.elements.imageUrl?.focus();
      return;
    }
    if (!body && !imageUrl) return;
    stopTyping();
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    try {
      const { message } = await api(`/api/messages/conversations/${encodeURIComponent(form.dataset.conversation)}/messages`, {
        method: 'POST',
        body: JSON.stringify(imageUrl ? { body, imageUrl } : { body }),
      });
      appendChatMessage(message);
      input.value = '';
      if (form.elements.imageUrl) form.elements.imageUrl.value = '';
      document.getElementById('chat-image-panel')?.setAttribute('hidden', '');
      document.getElementById('chat-emoji-panel')?.setAttribute('hidden', '');
      form.querySelector('[data-chat-image-toggle]')?.setAttribute('aria-expanded', 'false');
      form.querySelector('[data-chat-emoji-toggle]')?.setAttribute('aria-expanded', 'false');
    } catch (error) {
      toast(messageFor(error), 'error');
    } finally { button.disabled = false; }
  });
  restorePromise.then(() => {
    refreshHeader();
    // Session turned out to be invalid after we already rendered: swap any
    // protected page for its signed-out state instead of leaving it up.
    const protectedPages = ['discover', 'browse', 'profile', 'matches', 'likes', 'messages', 'dashboard', 'settings', 'wallet', 'earnings', 'referrals', 'notifications', 'security', 'admin'];
    if (hadSessionHint && !getSession() && protectedPages.includes(page)) renderCurrentPage();
  }).catch(() => {});
  window.addEventListener('kindmeet:session', refreshHeader);

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-action]');
    if (el) { event.preventDefault(); handleAction(el.dataset.action, el); }
  });
})().catch((error) => {
  console.error('KindMeet failed to initialize:', error);
  const app = document.getElementById('app');
  if (app) {
    const homeHref = document.body?.dataset.page === 'admin' ? '../index.html' : 'index.html';
    app.innerHTML = `<main class="page" role="alert"><section class="page-hero"><div class="eyebrow">KindMeet</div><h1>We couldn’t load this page.</h1><p class="muted">Your browser reached the site, but something interrupted startup. Refresh to try again, or return to the home page.</p><div class="hero-actions"><button class="btn btn-primary" type="button" id="boot-reload">Refresh page</button><a class="btn btn-outline" href="${homeHref}">Go to Home</a></div></section></main>`;
    document.getElementById('boot-reload')?.addEventListener('click', () => location.reload());
  }
  document.body.classList.add('page-ready');
});
