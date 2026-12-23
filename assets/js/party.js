/*
 * KindMeet Tap Game — frontend (games.html).
 *
 * A real, server-backed tap game. Every coin balance, upgrade, task,
 * daily reward, referral and leaderboard row comes from the KindMeet API:
 *   GET  /api/game/state             profile, league, upgrades, daily rewards
 *   POST /api/game/tap               batched taps { count, idempotencyKey }
 *   POST /api/game/auto/claim        claim accrued profit-per-hour coins
 *   POST /api/game/upgrades/:id      buy an upgrade with game coins
 *   GET  /api/game/tasks             follow + daily social tasks
 *   POST /api/game/tasks/:id/submit  submit proof for admin review
 *   POST /api/game/daily/claim       claim today's daily reward
 *   GET  /api/game/leaderboard       weekly + all-time leagues table
 *   GET  /api/game/friends           referral code, link and earnings
 *
 * Game coins are for the game only — they cannot be withdrawn or converted
 * to money. Your KindMeet wallet (USD/PayPal) is separate. Taps are shown
 * optimistically, then reconciled with the server balance on every batch;
 * nothing here invents a balance, a player or a reward. Guests see a
 * preview with sign-in calls to action and no fake stats.
 *
 * Party Rooms are still coming soon and are labelled as such below the game.
 */
(() => {
  'use strict';
  if (document.body?.dataset.page !== 'games') return;

  const TAGLINE = 'Meet Kind. Love Kind. Earn Rewards.';
  const HONEST = 'Game coins are for the game only — they cannot be withdrawn or converted to money. Your KindMeet wallet (USD/PayPal) is separate.';
  const SESSION_KEY = 'kindmeet_session';
  const TABS = [
    ['tap', 'Tap'], ['upgrades', 'Upgrades'], ['tasks', 'Tasks'],
    ['friends', 'Friends'], ['daily', 'Daily'], ['league', 'League'],
  ];
  const DEFAULT_DAILY_REWARDS = [5, 10, 15, 20, 25, 35, 50];

  /* Official KindMeet social links (same exact URLs as ui.js SOCIAL_LINKS),
   * used only as a fallback if a task arrives without its own URL. */
  const OFFICIAL_TASK_URLS = {
    instagram: 'https://www.instagram.com/kindmeet.love?lqvp=MWZwcDVraXoxcXl1dQ==',
    facebook: 'https://www.facebook.com/share/1FTSiqbqwh/',
    telegram: 'https://t.me/kindmeetlove',
    whatsapp: 'https://whatsapp.com/channel/0029VbDz7PX05MUVtqxl6F3q',
    whatsappchannel: 'https://whatsapp.com/channel/0029VbDz7PX05MUVtqxl6F3q',
    tiktok: 'https://www.tiktok.com/@kindmeet.love?_r=1&_t=ZS-9CTb6UzFzUn',
    x: 'https://x.com/kindmeetlove',
    twitter: 'https://x.com/kindmeetlove',
  };

  const esc = (value) => (window.KindMeet?.escapeHtml
    ? window.KindMeet.escapeHtml(value ?? '')
    : String(value ?? '').replace(/[&<>'"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[c])));
  const api = (path, options) => {
    if (!window.KindMeet?.api) {
      const error = new Error('NETWORK_ERROR');
      error.status = 0;
      throw error;
    }
    return window.KindMeet.api(path, options);
  };
  const post = (path, body) => api(path, body === undefined
    ? { method: 'POST' }
    : { method: 'POST', body: JSON.stringify(body) });
  const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
  const fmt = (value) => Math.round(num(value)).toLocaleString('en-US');
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const idempotencyKey = () => (window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `tg-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
  const safeHttpsUrl = (url) => (typeof url === 'string' && /^https:\/\//i.test(url) ? url : '');
  const when = (value) => {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      : '';
  };

  function session() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.demo || !(parsed.email || parsed.id)) return null;
      return parsed;
    } catch { return null; }
  }

  const ERRORS = {
    GAME_DISABLED: 'The Tap Game is not available right now. Please check back soon.',
    GAME_SUSPENDED: 'Your account is suspended from the Tap Game. If you think this is a mistake, contact KindMeet support from the Help Centre.',
    DAILY_LIMIT_REACHED: 'You have reached today’s tap limit. Come back tomorrow (UTC) to keep tapping — upgrades can raise your daily limit.',
    INSUFFICIENT_GAME_COINS: 'You do not have enough game coins for that upgrade yet. Keep tapping to earn more.',
    ALREADY_CLAIMED: 'You have already claimed that reward.',
    TASK_ALREADY_SUBMITTED: 'That task has already been submitted and is awaiting review.',
    NETWORK_ERROR: 'The KindMeet server could not be reached. Check your connection and try again — the free server can take up to a minute to wake.',
    AUTH_REQUIRED: 'Please sign in to play the Tap Game.',
    VALIDATION_ERROR: 'Please check what you entered and try again.',
  };
  /* A bare 404 / NOT_FOUND from /api/game/* means the game backend has
   * not been deployed to the server yet — that is a launch state, not a
   * user error, so it gets a friendly "launching soon" screen instead of
   * a generic failure. Specific *_NOT_FOUND codes keep their own copy. */
  const LAUNCHING_SOON = 'Tap Game is launching very soon — check back shortly.';
  const isNotDeployed = (error) => error?.status === 404
    && (!error?.message || error.message === 'NOT_FOUND' || error.message === 'REQUEST_FAILED');
  const errorText = (error) => (isNotDeployed(error) ? LAUNCHING_SOON
    : ERRORS[error?.message]
    || (error?.status === 401 ? ERRORS.AUTH_REQUIRED
      : error?.status === 0 ? ERRORS.NETWORK_ERROR
        : 'Something went wrong. Please try again.'));

  /* ---------------------------------------------------------------- */
  /* State                                                             */
  /* ---------------------------------------------------------------- */

  const S = {
    status: 'idle', // idle | loading | guest | ready | disabled | suspended | launching | error
    data: null,
    error: null,
    activeTab: 'tap',
    notice: null, // { type: 'ok'|'error'|'info', text, panel }
    tasks: null, tasksLoading: false, tasksError: null,
    friends: null, friendsLoading: false, friendsError: null,
    board: null, boardLoading: false, boardError: null, boardPeriod: 'weekly',
    proofDrafts: {},
    busy: {}, // action key -> true while a request is in flight
    purchaseKeys: {}, // upgrade id -> idempotency key kept across network retries
    autoKey: null,
    dailyLimitReached: false,
    syncText: '',
  };

  /* Tap batching: optimistic locally, authoritative on the server. */
  const tapSync = {
    unsynced: 0, // taps not yet put into a batch
    inFlight: null, // { count, key, attempts } — retried with the same key
    timer: null,
    retryTimer: null,
    waiters: [],
  };
  const pendingTapCount = () => tapSync.unsynced + (tapSync.inFlight ? tapSync.inFlight.count : 0);

  let host = null;
  let countdownTimer = null;
  let lastPointerTapAt = 0;
  let lastKeyboardTapAt = 0;
  const escId = (id) => (window.CSS?.escape ? window.CSS.escape(String(id)) : String(id).replace(/["\\]/g, '\\$&'));

  const profile = () => S.data?.profile || {};
  const coinsPerTap = () => Math.max(1, num(profile().coinsPerTap, 1));
  const displayBalance = () => num(profile().balance) + pendingTapCount() * coinsPerTap();
  const displayTotalEarned = () => num(profile().totalEarned) + pendingTapCount() * coinsPerTap();
  const displayDailyEarned = () => num(profile().dailyEarned) + pendingTapCount() * coinsPerTap();

  /* ---------------------------------------------------------------- */
  /* Icons (inline SVG, no external assets)                            */
  /* ---------------------------------------------------------------- */

  const svg = (body, size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
  const heartPath = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';
  const heartSvg = (size = 20) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${heartPath}" fill="currentColor"/></svg>`;
  const coinSvg = (size = 18) => `<span class="tg-coin-icon" aria-hidden="true"><svg width="${size}" height="${size}" viewBox="0 0 24 24" focusable="false"><circle cx="12" cy="12" r="10" fill="#f5c542"/><circle cx="12" cy="12" r="7.6" fill="none" stroke="#b8860b" stroke-width="1.4"/><path d="${heartPath}" fill="#7c2d12" transform="translate(5.4 5.2) scale(0.55)"/></svg></span>`;

  const TAB_ICONS = {
    tap: '<circle cx="12" cy="12" r="8.5"/><path d="M12 16.2s-3.4-2-3.4-4.2c0-1.1.9-2 2-2 .6 0 1.1.3 1.4.7.3-.4.8-.7 1.4-.7 1.1 0 2 .9 2 2 0 2.2-3.4 4.2-3.4 4.2z" fill="currentColor" stroke="none"/>',
    upgrades: '<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2z"/>',
    tasks: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="m8.5 12.5 2.4 2.4 4.6-5"/>',
    friends: '<circle cx="9" cy="8" r="3.4"/><path d="M3.5 20c.6-3.2 2.8-5 5.5-5s4.9 1.8 5.5 5"/><path d="M16 5.2a3.4 3.4 0 0 1 0 5.9M17.8 15.3c1.5.7 2.4 2.2 2.7 4.2"/>',
    daily: '<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    league: '<path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M7 5H4a3 3 0 0 0 3.2 4M17 5h3a3 3 0 0 1-3.2 4M12 14v3M8.5 21h7M10 17h4l.7 4H9.3L10 17z"/>',
  };

  const PLATFORM_ICONS = {
    instagram: '<rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1.1" fill="currentColor" stroke="none"/>',
    facebook: '<path d="M15.5 3H13a4 4 0 0 0-4 4v2.5H6.5V13H9v8h3.6v-8h2.7l.5-3.5h-3.2V7.2c0-.7.5-1.2 1.2-1.2h1.7z" fill="currentColor" stroke="none"/>',
    telegram: '<path d="M21.9 4.6 19 19.3c-.2 1-.8 1.2-1.6.8l-4.5-3.3-2.2 2.1c-.2.2-.4.4-.9.4l.3-4.6L18.5 7c.4-.3-.1-.5-.6-.2L7.6 13.3 3.2 11.9c-1-.3-1-1 .2-1.4l17.2-6.6c.8-.3 1.5.2 1.3.7z" fill="currentColor" stroke="none"/>',
    whatsapp: '<path d="M12 3.5a8.5 8.5 0 0 0-7.3 12.8L3.5 20.5l4.3-1.1A8.5 8.5 0 1 0 12 3.5z"/><path d="M9.2 8.6c.2-.5.5-.5.8-.5h.6c.2 0 .4 0 .6.5l.7 1.7c.1.2 0 .4-.1.6l-.5.6c.7 1.3 1.6 2.2 2.9 2.9l.6-.5c.2-.1.4-.2.6-.1l1.7.7c.5.2.5.4.5.6v.6c0 .3 0 .6-.5.8-3.9 1.6-9.4-3.9-7.9-7.9z" fill="currentColor" stroke="none"/>',
    tiktok: '<path d="M16.6 3c.4 2.2 1.8 3.6 4.1 3.8v3c-1.6 0-3-.5-4.1-1.3v6.3a5.9 5.9 0 1 1-5.9-5.9c.3 0 .7 0 1 .1v3.1a2.9 2.9 0 1 0 2 2.7V3h2.9z" fill="currentColor" stroke="none"/>',
    x: '<path d="M4 3h3.4l4.3 5.9L16.9 3H20l-6.6 8.4L20.5 21h-3.4l-4.7-6.4L6.9 21H3.8l7.1-9L4 3z" fill="currentColor" stroke="none"/>',
    twitter: '<path d="M4 3h3.4l4.3 5.9L16.9 3H20l-6.6 8.4L20.5 21h-3.4l-4.7-6.4L6.9 21H3.8l7.1-9L4 3z" fill="currentColor" stroke="none"/>',
    youtube: '<rect x="2.5" y="5.5" width="19" height="13" rx="3.5"/><path d="m10.5 9.5 5 2.5-5 2.5z" fill="currentColor" stroke="none"/>',
    gmail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6 8.5-6"/>',
    email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6.5 8.5 6 8.5-6"/>',
  };
  const platformKey = (platform) => String(platform || '').toLowerCase().replace(/[^a-z]/g, '');
  function platformBadge(platform) {
    const key = platformKey(platform);
    const iconKey = key.startsWith('whatsapp') ? 'whatsapp' : key;
    const label = String(platform || 'KindMeet');
    if (PLATFORM_ICONS[iconKey]) {
      return `<span class="tg-platform tg-platform-${esc(iconKey)}" aria-hidden="true">${svg(PLATFORM_ICONS[iconKey], 22)}</span>`;
    }
    return `<span class="tg-platform" aria-hidden="true"><b>${esc(label.slice(0, 2).toUpperCase())}</b></span>`;
  }

  function upgradeIcon(id) {
    const key = String(id || '').toLowerCase();
    if (/auto|hour|profit|idle/.test(key)) return svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>', 24);
    if (/daily|limit|cap/.test(key)) return svg(TAB_ICONS.daily, 24);
    if (/multi|boost|combo/.test(key)) return svg('<path d="M6 5l12 14M18 5L6 19"/>', 24);
    if (/tap|finger|click/.test(key)) return svg(TAB_ICONS.upgrades, 24);
    return svg('<path d="m12 3 2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16l-5.1 2.7L8 13 3.7 9l5.8-.7L12 3z"/>', 24);
  }

  function avatarHtml(user, sizeClass = '') {
    const name = user?.displayName || 'KindMeet member';
    const url = safeHttpsUrl(user?.avatarUrl);
    if (url) return `<img class="tg-avatar ${sizeClass}" src="${esc(url)}" alt="" loading="lazy" width="48" height="48">`;
    return `<span class="tg-avatar tg-avatar-initial ${sizeClass}" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase() || 'K')}</span>`;
  }

  /* ---------------------------------------------------------------- */
  /* Shared markup                                                     */
  /* ---------------------------------------------------------------- */

  const noticeHtml = (panel) => (S.notice && S.notice.panel === panel
    ? `<p class="tg-notice tg-notice-${esc(S.notice.type)}" role="${S.notice.type === 'error' ? 'alert' : 'status'}">${esc(S.notice.text)}</p>`
    : '');
  const setNotice = (panel, type, text) => { S.notice = text ? { panel, type, text } : null; };

  function partyRoomsHtml() {
    return `
      <section class="tg-party" aria-labelledby="tg-party-title">
        <span class="tg-eyebrow">Party Rooms</span>
        <h2 id="tg-party-title">Party Rooms — coming soon</h2>
        <p>Voice party rooms and multiplayer games with your matches are still on the way.
        There are no live rooms today, and no coins are needed or charged here.</p>
        <div class="tg-actions">
          <a class="tg-btn tg-btn-gold" href="discover.html">Go to Discover</a>
          <a class="tg-btn tg-btn-ghost" href="matches.html">Your matches</a>
        </div>
      </section>`;
  }

  function heroHtml() {
    return `
      <header class="tg-hero">
        <span class="tg-eyebrow">KindMeet Tap Game</span>
        <h1>Tap. Earn. Climb the league.</h1>
        <p class="tg-tagline">${esc(TAGLINE)}</p>
        <p class="tg-honest">${esc(HONEST)}</p>
      </header>`;
  }

  function leagueProgress() {
    const league = S.data?.league || {};
    const total = displayTotalEarned();
    let percent = num(league.progressPercent, NaN);
    if (!Number.isFinite(percent)) {
      const from = num(league.threshold);
      const to = num(league.nextThreshold, NaN);
      percent = Number.isFinite(to) && to > from ? ((total - from) / (to - from)) * 100 : 100;
    }
    return Math.min(100, Math.max(0, percent));
  }

  function headerHtml() {
    const user = S.data?.user || {};
    const league = S.data?.league || {};
    const p = profile();
    const nextLeague = league.nextName
      ? `${esc(league.nextName)}<small>${fmt(league.nextThreshold)} total coins</small>`
      : `Top league<small>You are at the top</small>`;
    return `
      <section class="tg-profile" aria-label="Your Tap Game profile">
        ${avatarHtml(user)}
        <div class="tg-profile-main">
          <b>${esc(user.displayName || 'KindMeet member')}</b>
          <span>${esc([user.city, league.name ? `${league.name} League` : ''].filter(Boolean).join(' · ') || 'KindMeet member')}</span>
        </div>
        <span class="tg-league-badge">${svg(TAB_ICONS.league, 15)} ${esc(league.name || 'League')}</span>
        <span class="tg-balance" aria-label="Game coin balance">${coinSvg(20)} <b data-tg-balance>${fmt(displayBalance())}</b></span>
      </section>
      <section class="tg-stats" aria-label="Game stats">
        <div class="tg-stat"><span>PER TAP</span><b data-tg-per-tap data-tg-plus="1">+${fmt(coinsPerTap())}</b><small>game coins</small></div>
        <div class="tg-stat"><span>NEXT LEAGUE</span><b class="tg-stat-league">${nextLeague}</b></div>
        <div class="tg-stat"><span>PROFIT/HOUR</span><b data-tg-profit>+${fmt(p.profitPerHour)}</b><small>game coins</small></div>
      </section>
      <section class="tg-league-progress" aria-label="League progress">
        <div class="tg-progress-head">
          <span><b>${esc(league.name || 'League')}</b> League</span>
          <span><b data-tg-total>${fmt(displayTotalEarned())}</b> total coins${league.nextName ? ` · next: ${esc(league.nextName)} at ${fmt(league.nextThreshold)}` : ''}</span>
        </div>
        <div class="tg-bar" role="progressbar" aria-label="Progress to next league" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(leagueProgress())}" data-tg-league-bar-wrap>
          <span data-tg-league-bar style="width:${leagueProgress()}%"></span>
        </div>
      </section>`;
  }

  /* ---------------------------------------------------------------- */
  /* Tap panel                                                         */
  /* ---------------------------------------------------------------- */

  function tapPanelHtml() {
    const p = profile();
    const dailyLimit = num(p.dailyLimit);
    const dailyPercent = dailyLimit > 0 ? Math.min(100, (displayDailyEarned() / dailyLimit) * 100) : 0;
    return `
      ${noticeHtml('tap')}
      <div class="tg-coin-stage">
        <button type="button" class="tg-coin" data-tg-coin aria-label="Tap the gold coin to earn ${fmt(coinsPerTap())} game coins">
          <span class="tg-coin-face" aria-hidden="true">
            <span class="tg-coin-ring"></span>
            <span class="tg-coin-heart">${heartSvg(92)}</span>
            <span class="tg-coin-word">KindMeet</span>
          </span>
        </button>
        <div class="tg-float-layer" data-tg-float-layer aria-hidden="true"></div>
      </div>
      <p class="tg-tap-caption">Tap the coin to earn <b>+<span data-tg-per-tap>${fmt(coinsPerTap())}</span></b> game coins per tap.</p>
      <div class="tg-daily-progress">
        <div class="tg-progress-head">
          <span>Today’s taps</span>
          <span data-tg-daily-text>${fmt(displayDailyEarned())}${dailyLimit > 0 ? ` / ${fmt(dailyLimit)}` : ''} game coins</span>
        </div>
        <div class="tg-bar tg-bar-daily" role="progressbar" aria-label="Daily tap progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(dailyPercent)}" data-tg-daily-bar-wrap>
          <span data-tg-daily-bar style="width:${dailyPercent}%"></span>
        </div>
      </div>
      <div data-tg-auto>${autoClaimHtml()}</div>
      <p class="tg-sync" role="status" data-tg-sync>${esc(S.syncText)}</p>`;
  }

  function autoClaimHtml() {
    const pending = num(profile().pendingAuto);
    if (pending <= 0) return '';
    const busy = Boolean(S.busy.auto);
    return `
      <div class="tg-auto">
        <div>
          <b>${coinSvg(18)} +${fmt(pending)} auto coins ready</b>
          <span>Your profit-per-hour kept earning while you were away.</span>
        </div>
        <button type="button" class="tg-btn tg-btn-gold" data-tg-action="claim-auto" ${busy ? 'disabled' : ''}>${busy ? 'Claiming…' : 'Claim'}</button>
      </div>`;
  }

  /* ---------------------------------------------------------------- */
  /* Upgrades panel                                                    */
  /* ---------------------------------------------------------------- */

  function upgradesPanelHtml() {
    const upgrades = Array.isArray(S.data?.upgrades) ? S.data.upgrades : [];
    if (!upgrades.length) {
      return `${noticeHtml('upgrades')}<p class="tg-empty">No upgrades are available right now. Check back soon.</p>`;
    }
    return `
      ${noticeHtml('upgrades')}
      <p class="tg-panel-intro">Spend game coins to tap harder, earn while you are away, and raise your daily limit.
      Your balance: <b>${coinSvg(16)} <span data-tg-balance>${fmt(displayBalance())}</span></b></p>
      <div class="tg-grid">
        ${upgrades.map((upgrade) => {
          const level = num(upgrade.level);
          const maxLevel = num(upgrade.maxLevel);
          const price = num(upgrade.price);
          const maxed = maxLevel > 0 && level >= maxLevel;
          const affordable = displayBalance() >= price;
          const busy = Boolean(S.busy[`buy:${upgrade.id}`]);
          const disabled = maxed || !affordable || busy;
          return `
          <article class="tg-card tg-upgrade">
            <span class="tg-card-icon" aria-hidden="true">${upgradeIcon(upgrade.id)}</span>
            <div class="tg-card-main">
              <h3>${esc(upgrade.name || 'Upgrade')}</h3>
              <p>${esc(upgrade.description || 'Improve your Tap Game earnings.')}</p>
              <span class="tg-level">Level ${fmt(level)}${maxLevel > 0 ? ` / ${fmt(maxLevel)}` : ''}</span>
              ${maxLevel > 0 ? `<span class="tg-pips" aria-hidden="true">${Array.from({ length: Math.min(maxLevel, 12) }, (_, i) => `<i class="${i < level ? 'on' : ''}"></i>`).join('')}</span>` : ''}
            </div>
            <button type="button" class="tg-btn ${maxed ? 'tg-btn-ghost' : 'tg-btn-gold'} tg-buy"
              data-tg-action="buy" data-tg-id="${esc(upgrade.id)}" data-tg-price="${price}" data-tg-maxed="${maxed ? '1' : ''}"
              ${disabled ? 'disabled' : ''} aria-label="${maxed ? `${esc(upgrade.name || 'Upgrade')} is at maximum level` : `Buy ${esc(upgrade.name || 'upgrade')} for ${fmt(price)} game coins`}">
              ${busy ? 'Buying…' : maxed ? 'Max level' : `${coinSvg(16)} ${fmt(price)}`}
            </button>
            ${!maxed && !affordable ? '<span class="tg-card-note">Not enough game coins yet</span>' : ''}
          </article>`;
        }).join('')}
      </div>`;
  }

  /* ---------------------------------------------------------------- */
  /* Tasks panel                                                       */
  /* ---------------------------------------------------------------- */

  function taskStatusChip(task) {
    const status = String(task.status || '').toUpperCase();
    if (status === 'PENDING') return '<span class="tg-chip tg-chip-pending">Pending review</span>';
    if (status === 'APPROVED') return '<span class="tg-chip tg-chip-approved">Approved</span>';
    if (status === 'REJECTED') return '<span class="tg-chip tg-chip-rejected">Rejected — you can resubmit</span>';
    return '';
  }

  function taskCardHtml(task) {
    const status = String(task.status || '').toUpperCase();
    const canSubmit = status !== 'PENDING' && status !== 'APPROVED';
    const url = safeHttpsUrl(task.url) || OFFICIAL_TASK_URLS[platformKey(task.platform)] || '';
    const busy = Boolean(S.busy[`task:${task.id}`]);
    const draft = S.proofDrafts[task.id] || '';
    return `
      <article class="tg-card tg-task">
        ${platformBadge(task.platform)}
        <div class="tg-card-main">
          <h3>${esc(task.title || `Follow KindMeet on ${task.platform || 'social media'}`)}</h3>
          ${task.description ? `<p>${esc(task.description)}</p>` : ''}
          <span class="tg-reward">${coinSvg(16)} +${fmt(task.reward)} game coins</span>
          ${taskStatusChip(task)}
        </div>
        <div class="tg-task-actions">
          ${url
            ? `<a class="tg-btn tg-btn-ghost" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open ${esc(task.platform || 'link')}</a>`
            : '<span class="tg-card-note">Link unavailable</span>'}
          ${canSubmit ? `
            <label class="tg-proof-label" for="tg-proof-${esc(task.id)}">Your proof</label>
            <input class="tg-input" id="tg-proof-${esc(task.id)}" type="text" inputmode="url" autocomplete="off"
              placeholder="Screenshot image URL or your username/handle"
              value="${esc(draft)}" data-tg-proof="${esc(task.id)}" ${busy ? 'disabled' : ''}>
            <button type="button" class="tg-btn tg-btn-gold" data-tg-action="submit-task" data-tg-id="${esc(task.id)}" ${busy ? 'disabled' : ''}>
              ${busy ? 'Submitting…' : 'Submit proof'}
            </button>` : ''}
        </div>
      </article>`;
  }

  function tasksPanelHtml() {
    if (S.tasksLoading && !S.tasks) return '<p class="tg-empty" role="status">Loading tasks…</p>';
    if (S.tasksError && !S.tasks) {
      return `<div class="tg-state" role="alert"><p>${esc(errorText(S.tasksError))}</p>
        <button type="button" class="tg-btn tg-btn-gold" data-tg-action="retry-tasks">Try again</button></div>`;
    }
    const follow = Array.isArray(S.tasks?.follow) ? S.tasks.follow : [];
    const daily = Array.isArray(S.tasks?.daily) ? S.tasks.daily : [];
    const dailyTotal = daily.reduce((sum, task) => sum + num(task.reward), 0);
    const dateKey = S.tasks?.dateKey || '';
    const dateLabel = dateKey ? when(`${dateKey}T00:00:00Z`) || dateKey : '';
    return `
      ${noticeHtml('tasks')}
      <p class="tg-panel-intro">Complete a task, then submit proof. There is no upload here — paste a
      screenshot image URL or your username/handle. An admin reviews every submission and coins are
      never auto-awarded, so please only submit tasks you have genuinely completed.</p>
      <h2 class="tg-section-title">Follow KindMeet</h2>
      <p class="tg-section-sub">${fmt(follow[0]?.reward ?? 100)} game coins per approved follow task.</p>
      <div class="tg-grid">${follow.length ? follow.map(taskCardHtml).join('') : '<p class="tg-empty">No follow tasks right now.</p>'}</div>
      <h2 class="tg-section-title">Daily tasks${dateLabel ? ` — ${esc(dateLabel)}` : ''}</h2>
      <p class="tg-section-sub">${fmt(daily[0]?.reward ?? 20)} game coins per approved daily task${dailyTotal > 0 ? ` — up to ${fmt(dailyTotal)} game coins today` : ''}. New daily tasks arrive each day (UTC).</p>
      <div class="tg-grid">${daily.length ? daily.map(taskCardHtml).join('') : '<p class="tg-empty">No daily tasks today. Check back tomorrow.</p>'}</div>`;
  }

  /* ---------------------------------------------------------------- */
  /* Friends panel                                                     */
  /* ---------------------------------------------------------------- */

  function friendsPanelHtml() {
    if (S.friendsLoading && !S.friends) return '<p class="tg-empty" role="status">Loading your referral link…</p>';
    if (S.friendsError && !S.friends) {
      return `<div class="tg-state" role="alert"><p>${esc(errorText(S.friendsError))}</p>
        <button type="button" class="tg-btn tg-btn-gold" data-tg-action="retry-friends">Try again</button></div>`;
    }
    const friends = S.friends || {};
    const link = typeof friends.link === 'string' ? friends.link : '';
    const referrals = Array.isArray(friends.referrals) ? friends.referrals : [];
    const bonus = num(friends.referralBonus);
    return `
      ${noticeHtml('friends')}
      <p class="tg-panel-intro">Invite friends to KindMeet and earn game coins when they join with your link${bonus > 0 ? ` — <b>+${fmt(bonus)} game coins</b> per genuine referral` : ''}.
      Only genuine referrals count: fake, duplicate or self-referrals do not earn the bonus.</p>
      <div class="tg-friend-stats">
        <div class="tg-stat"><span>INVITED</span><b>${fmt(friends.invited)}</b><small>friends joined</small></div>
        <div class="tg-stat"><span>EARNED</span><b>${coinSvg(16)} ${fmt(friends.earningsCoins)}</b><small>game coins</small></div>
        <div class="tg-stat"><span>BONUS</span><b>${bonus > 0 ? `+${fmt(bonus)}` : '—'}</b><small>per genuine referral</small></div>
      </div>
      <label class="tg-proof-label" for="tg-referral-link">Your referral link</label>
      <div class="tg-copy-row">
        <input class="tg-input" id="tg-referral-link" type="text" readonly value="${esc(link)}" data-tg-referral-link>
        <button type="button" class="tg-btn tg-btn-gold" data-tg-action="copy-link" ${link ? '' : 'disabled'}>Copy</button>
        <button type="button" class="tg-btn tg-btn-ghost" data-tg-action="share-link" ${link ? '' : 'disabled'}>Share</button>
      </div>
      ${friends.code ? `<p class="tg-code">Your referral code: <b>${esc(friends.code)}</b></p>` : ''}
      <h2 class="tg-section-title">Friends who joined</h2>
      ${referrals.length ? `
        <ul class="tg-list">
          ${referrals.map((referral) => `
            <li class="tg-row">
              ${avatarHtml(referral, 'tg-avatar-sm')}
              <span class="tg-row-main"><b>${esc(referral.displayName || 'KindMeet member')}</b>
              ${referral.joinedAt ? `<small>Joined ${esc(when(referral.joinedAt))}</small>` : ''}</span>
            </li>`).join('')}
        </ul>`
        : '<p class="tg-empty">No friends have joined with your link yet. Share it to earn your first referral bonus.</p>'}`;
  }

  /* ---------------------------------------------------------------- */
  /* Daily panel                                                       */
  /* ---------------------------------------------------------------- */

  function dailyRewards() {
    const rewards = Array.isArray(S.data?.dailyRewards) && S.data.dailyRewards.length
      ? S.data.dailyRewards
      : DEFAULT_DAILY_REWARDS;
    return rewards.slice(0, 7).map((value) => num(value));
  }

  function msToUtcMidnight() {
    const now = new Date();
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return Math.max(0, midnight - now.getTime());
  }
  function countdownText() {
    const totalSeconds = Math.floor(msToUtcMidnight() / 1000);
    const pad = (value) => String(value).padStart(2, '0');
    return `${pad(Math.floor(totalSeconds / 3600))}:${pad(Math.floor((totalSeconds % 3600) / 60))}:${pad(totalSeconds % 60)}`;
  }

  function dailyPanelHtml() {
    const rewards = dailyRewards();
    const streak = Math.min(7, Math.max(0, num(profile().streak)));
    const claimedToday = Boolean(S.data?.claimedToday);
    const claimableDay = claimedToday ? 0 : Math.min(7, streak + 1);
    const busy = Boolean(S.busy.daily);
    return `
      ${noticeHtml('daily')}
      <p class="tg-panel-intro">Claim a reward every day to build your streak. Rewards reset on a 7-day cycle,
      and a new day starts at midnight UTC.</p>
      <p class="tg-streak">${svg(TAB_ICONS.daily, 18)} Current streak: <b>${fmt(streak)} ${streak === 1 ? 'day' : 'days'}</b>
        <span class="tg-countdown">Next day in <b data-tg-countdown>${countdownText()}</b> (UTC)</span></p>
      <div class="tg-daily-grid" role="list" aria-label="7-day daily rewards">
        ${rewards.map((reward, index) => {
          const day = index + 1;
          const claimed = day < claimableDay || (claimedToday && day <= streak);
          const today = day === claimableDay;
          return `
            <div class="tg-day ${claimed ? 'tg-day-claimed' : ''} ${today ? 'tg-day-today' : ''}" role="listitem"
              aria-label="Day ${day}: ${fmt(reward)} game coins${claimed ? ', claimed' : today ? ', ready to claim' : ''}">
              <span>Day ${day}</span>
              ${coinSvg(26)}
              <b>+${fmt(reward)}</b>
              <small>${claimed ? 'Claimed' : today ? 'Today' : 'Locked'}</small>
            </div>`;
        }).join('')}
      </div>
      ${claimedToday
        ? `<p class="tg-claimed" role="status">You have claimed today’s reward. Come back tomorrow for Day ${fmt(Math.min(7, streak + 1))}.</p>`
        : `<button type="button" class="tg-btn tg-btn-gold tg-claim-btn" data-tg-action="claim-daily" ${busy ? 'disabled' : ''}>
             ${busy ? 'Claiming…' : `Claim Day ${fmt(claimableDay)} — +${fmt(rewards[claimableDay - 1])} game coins`}
           </button>`}`;
  }

  /* ---------------------------------------------------------------- */
  /* League panel                                                      */
  /* ---------------------------------------------------------------- */

  function leaderboardRowsHtml(rows) {
    if (!rows.length) {
      return `<p class="tg-empty">${S.boardPeriod === 'weekly'
        ? 'No players on this week’s leaderboard yet — be the first to tap.'
        : 'No players on the all-time leaderboard yet — be the first to tap.'}</p>`;
    }
    return `
      <ol class="tg-list tg-board">
        ${rows.map((row) => `
          <li class="tg-row ${row.isMe ? 'tg-row-me' : ''}">
            <span class="tg-rank">${fmt(row.rank)}</span>
            ${avatarHtml(row, 'tg-avatar-sm')}
            <span class="tg-row-main">
              <b>${esc(row.displayName || 'KindMeet member')}${row.isMe ? ' <span class="tg-chip tg-chip-approved">You</span>' : ''}</b>
              ${row.city ? `<small>${esc(row.city)}</small>` : ''}
            </span>
            <span class="tg-row-coins">${coinSvg(16)} ${fmt(row.coins)}</span>
          </li>`).join('')}
      </ol>`;
  }

  function leaguePanelHtml() {
    const league = S.data?.league || {};
    const leagues = Array.isArray(S.data?.leagues) ? S.data.leagues : [];
    const total = displayTotalEarned();
    let boardHtml;
    if (S.boardLoading && !S.board) {
      boardHtml = '<p class="tg-empty" role="status">Loading leaderboard…</p>';
    } else if (S.boardError && !S.board) {
      boardHtml = `<div class="tg-state" role="alert"><p>${esc(errorText(S.boardError))}</p>
        <button type="button" class="tg-btn tg-btn-gold" data-tg-action="retry-board">Try again</button></div>`;
    } else {
      const rows = Array.isArray(S.board?.[S.boardPeriod]) ? S.board[S.boardPeriod] : [];
      const me = S.board?.me;
      const meInRows = rows.some((row) => row.isMe);
      boardHtml = `
        ${leaderboardRowsHtml(rows)}
        ${me && me.rank && !meInRows ? `
          <p class="tg-me-summary">Your position: <b>#${fmt(me.rank)}</b> with ${coinSvg(15)} <b>${fmt(me.coins)}</b> game coins
          (${S.boardPeriod === 'weekly' ? 'this week' : 'all time'}).</p>` : ''}`;
    }
    return `
      ${noticeHtml('league')}
      <div class="tg-league-current">
        <span class="tg-league-badge tg-league-badge-lg">${svg(TAB_ICONS.league, 18)} ${esc(league.name || 'League')} League</span>
        <p><b data-tg-total>${fmt(total)}</b> total game coins earned
        ${league.nextName ? `· <b>${fmt(Math.max(0, num(league.nextThreshold) - total))}</b> to ${esc(league.nextName)} League` : '· you are in the top league'}</p>
        <div class="tg-bar" role="progressbar" aria-label="Progress to next league" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(leagueProgress())}" data-tg-league-bar-wrap>
          <span data-tg-league-bar style="width:${leagueProgress()}%"></span>
        </div>
      </div>
      <h2 class="tg-section-title">All leagues</h2>
      ${leagues.length ? `
        <ul class="tg-list">
          ${leagues.map((entry) => {
            const isCurrent = entry.name === league.name;
            const reached = total >= num(entry.threshold);
            return `
              <li class="tg-row ${isCurrent ? 'tg-row-me' : ''}">
                <span class="tg-rank">${svg(TAB_ICONS.league, 17)}</span>
                <span class="tg-row-main"><b>${esc(entry.name)} League</b>
                <small>${num(entry.threshold) > 0 ? `From ${fmt(entry.threshold)} total game coins` : 'Starting league'}</small></span>
                ${isCurrent ? '<span class="tg-chip tg-chip-approved">You are here</span>'
                  : reached ? '<span class="tg-chip">Reached</span>' : ''}
              </li>`;
          }).join('')}
        </ul>` : '<p class="tg-empty">League list unavailable right now.</p>'}
      <h2 class="tg-section-title">Leaderboard</h2>
      <div class="tg-toggle" role="group" aria-label="Leaderboard period">
        <button type="button" class="${S.boardPeriod === 'weekly' ? 'active' : ''}" data-tg-action="board-period" data-tg-period="weekly" aria-pressed="${S.boardPeriod === 'weekly'}">Weekly</button>
        <button type="button" class="${S.boardPeriod === 'allTime' ? 'active' : ''}" data-tg-action="board-period" data-tg-period="allTime" aria-pressed="${S.boardPeriod === 'allTime'}">All time</button>
      </div>
      ${boardHtml}`;
  }

  const PANEL_RENDERERS = {
    tap: tapPanelHtml,
    upgrades: upgradesPanelHtml,
    tasks: tasksPanelHtml,
    friends: friendsPanelHtml,
    daily: dailyPanelHtml,
    league: leaguePanelHtml,
  };

  /* ---------------------------------------------------------------- */
  /* Whole-page states                                                 */
  /* ---------------------------------------------------------------- */

  function tabsHtml() {
    return `
      <nav class="tg-tabs" role="tablist" aria-label="Tap Game sections">
        ${TABS.map(([id, label]) => `
          <button type="button" role="tab" id="tg-tab-${id}" aria-controls="tg-panel-${id}"
            aria-selected="${S.activeTab === id}" class="${S.activeTab === id ? 'active' : ''}" data-tg-tab="${id}">
            ${svg(TAB_ICONS[id], 20)}<span>${label}</span>
          </button>`).join('')}
      </nav>`;
  }

  function gameHtml() {
    return `
      ${heroHtml()}
      ${headerHtml()}
      <div class="tg-main">
        ${TABS.map(([id, label]) => `
          <section class="tg-panel" id="tg-panel-${id}" role="tabpanel" aria-labelledby="tg-tab-${id}"
            data-tg-panel="${id}" ${S.activeTab === id ? '' : 'hidden'}>
            <h2 class="tg-sr-only">${label}</h2>
            <div data-tg-panel-body="${id}">${PANEL_RENDERERS[id]()}</div>
          </section>`).join('')}
        ${tabsHtml()}
      </div>
      ${partyRoomsHtml()}`;
  }

  function coinPreviewHtml() {
    return `
        <div class="tg-coin-stage tg-coin-stage-guest" aria-hidden="true">
          <span class="tg-coin tg-coin-preview">
            <span class="tg-coin-face">
              <span class="tg-coin-ring"></span>
              <span class="tg-coin-heart">${heartSvg(92)}</span>
              <span class="tg-coin-word">KindMeet</span>
            </span>
          </span>
        </div>`;
  }

  function guestHtml(expired = false) {
    return `
      ${heroHtml()}
      <section class="tg-guest" aria-labelledby="tg-guest-title">
        ${coinPreviewHtml()}
        <h2 id="tg-guest-title">${expired ? 'Your session has expired' : 'Log in to start tapping'}</h2>
        <p>${expired
          ? 'Please log in again to see your game coins, league and rewards.'
          : 'Tap the gold coin to earn game coins, buy upgrades, complete daily tasks, claim daily rewards and climb the leagues with real KindMeet members.'}</p>
        <ul class="tg-guest-list">
          <li>Earn game coins with every tap and upgrade your profit per hour</li>
          <li>Follow and daily social tasks, reviewed fairly by an admin</li>
          <li>7-day daily rewards, referral bonuses and weekly leaderboards</li>
        </ul>
        <div class="tg-actions tg-actions-center">
          <a class="tg-btn tg-btn-gold" href="login.html?next=games.html">Log in</a>
          <a class="tg-btn tg-btn-ghost" href="register.html?next=games.html">Sign up free</a>
        </div>
        <p class="tg-honest">${esc(HONEST)}</p>
      </section>
      ${partyRoomsHtml()}`;
  }

  function stateHtml(kind) {
    if (kind === 'launching') {
      return `
      ${heroHtml()}
      <section class="tg-state" role="status" aria-labelledby="tg-launching-title">
        ${coinPreviewHtml()}
        <h2 id="tg-launching-title">Tap Game is launching very soon — check back shortly</h2>
        <p>We are putting the finishing touches on the gold coin, leagues, upgrades and daily
        tasks. Nothing is wrong with your account — tap Retry in a little while and the game
        will open as soon as it goes live.</p>
        <div class="tg-actions tg-actions-center">
          <button type="button" class="tg-btn tg-btn-gold" data-tg-action="retry-state">Retry</button>
          <a class="tg-btn tg-btn-ghost" href="discover.html">Go to Discover</a>
        </div>
        <p class="tg-honest">${esc(HONEST)}</p>
      </section>
      ${partyRoomsHtml()}`;
    }
    const copy = {
      loading: ['Loading the Tap Game…', 'Waking the KindMeet server can take up to a minute on the first request.'],
      disabled: ['The Tap Game is not available right now', 'It may be paused for maintenance. Your game coins and league are safe — please check back soon.'],
      suspended: ['Your account is suspended from the Tap Game', 'If you think this is a mistake, contact KindMeet support from the Help Centre.'],
      error: ['We could not load the Tap Game', errorText(S.error)],
    }[kind] || ['', ''];
    return `
      ${heroHtml()}
      <section class="tg-state" role="${kind === 'loading' ? 'status' : 'alert'}">
        <h2>${esc(copy[0])}</h2>
        <p>${esc(copy[1])}</p>
        ${kind === 'loading' ? '<span class="tg-spinner" aria-hidden="true"></span>' : `
          <div class="tg-actions tg-actions-center">
            <button type="button" class="tg-btn tg-btn-gold" data-tg-action="retry-state">Try again</button>
            <a class="tg-btn tg-btn-ghost" href="help.html">Help Centre</a>
            <a class="tg-btn tg-btn-ghost" href="discover.html">Go to Discover</a>
          </div>`}
      </section>
      ${partyRoomsHtml()}`;
  }

  function render() {
    if (!host) return;
    clearInterval(countdownTimer);
    countdownTimer = null;
    if (S.status === 'guest') host.innerHTML = guestHtml(Boolean(S.error));
    else if (S.status === 'ready') host.innerHTML = gameHtml();
    else host.innerHTML = stateHtml(S.status === 'idle' ? 'loading' : S.status);
    if (S.status === 'ready') {
      paint();
      countdownTimer = setInterval(() => {
        const el = host?.querySelector('[data-tg-countdown]');
        if (el) el.textContent = countdownText();
      }, 1000);
    }
  }

  function renderPanel(name) {
    const body = host?.querySelector(`[data-tg-panel-body="${name}"]`);
    if (!body) return;
    body.innerHTML = PANEL_RENDERERS[name]();
    paint();
  }

  /* ---------------------------------------------------------------- */
  /* Painting dynamic values without re-rendering (keeps tap state)    */
  /* ---------------------------------------------------------------- */

  function paint() {
    if (!host || S.status !== 'ready') return;
    const p = profile();
    const dailyLimit = num(p.dailyLimit);
    const dailyEarned = displayDailyEarned();
    host.querySelectorAll('[data-tg-balance]').forEach((el) => { el.textContent = fmt(displayBalance()); });
    host.querySelectorAll('[data-tg-per-tap]').forEach((el) => { el.textContent = `${el.dataset.tgPlus ? '+' : ''}${fmt(coinsPerTap())}`; });
    host.querySelectorAll('[data-tg-profit]').forEach((el) => { el.textContent = `+${fmt(p.profitPerHour)}`; });
    host.querySelectorAll('[data-tg-total]').forEach((el) => { el.textContent = fmt(displayTotalEarned()); });
    const percent = leagueProgress();
    host.querySelectorAll('[data-tg-league-bar]').forEach((el) => { el.style.width = `${percent}%`; });
    host.querySelectorAll('[data-tg-league-bar-wrap]').forEach((el) => { el.setAttribute('aria-valuenow', String(Math.round(percent))); });
    const dailyText = host.querySelector('[data-tg-daily-text]');
    if (dailyText) dailyText.textContent = `${fmt(dailyEarned)}${dailyLimit > 0 ? ` / ${fmt(dailyLimit)}` : ''} game coins`;
    const dailyPercent = dailyLimit > 0 ? Math.min(100, (dailyEarned / dailyLimit) * 100) : 0;
    const dailyBar = host.querySelector('[data-tg-daily-bar]');
    if (dailyBar) dailyBar.style.width = `${dailyPercent}%`;
    const dailyWrap = host.querySelector('[data-tg-daily-bar-wrap]');
    if (dailyWrap) dailyWrap.setAttribute('aria-valuenow', String(Math.round(dailyPercent)));
    const coin = host.querySelector('[data-tg-coin]');
    if (coin) {
      const limitHit = S.dailyLimitReached || (dailyLimit > 0 && dailyEarned >= dailyLimit);
      coin.disabled = Boolean(limitHit);
      coin.setAttribute('aria-label', limitHit
        ? 'Daily tap limit reached. Come back tomorrow.'
        : `Tap the gold coin to earn ${fmt(coinsPerTap())} game coins`);
    }
    const sync = host.querySelector('[data-tg-sync]');
    if (sync && sync.textContent !== S.syncText) sync.textContent = S.syncText;
    const auto = host.querySelector('[data-tg-auto]');
    if (auto && auto.dataset.pending !== String(num(p.pendingAuto))) {
      auto.dataset.pending = String(num(p.pendingAuto));
      auto.innerHTML = autoClaimHtml();
    }
    host.querySelectorAll('[data-tg-action="buy"]').forEach((button) => {
      if (S.busy[`buy:${button.dataset.tgId}`] || button.dataset.tgMaxed) return;
      button.disabled = displayBalance() < num(button.dataset.tgPrice);
    });
  }

  /* ---------------------------------------------------------------- */
  /* Loading state and panels                                          */
  /* ---------------------------------------------------------------- */

  function applyState(data) {
    S.data = data || {};
    if (S.data.enabled === false) S.status = 'disabled';
    else if (profile().suspended) S.status = 'suspended';
    else S.status = 'ready';
    const limit = num(profile().dailyLimit);
    if (limit > 0 && num(profile().dailyEarned) < limit) S.dailyLimitReached = false;
    if (limit > 0 && num(profile().dailyEarned) >= limit) S.dailyLimitReached = true;
  }

  async function loadState() {
    if (!session()) { S.status = 'guest'; S.error = null; render(); return; }
    if (!S.data) { S.status = 'loading'; render(); }
    try {
      applyState(await api('/api/game/state'));
      S.error = null;
    } catch (error) {
      S.error = error;
      if (error?.message === 'AUTH_REQUIRED' || error?.status === 401) S.status = 'guest';
      else if (error?.message === 'GAME_DISABLED') S.status = 'disabled';
      else if (error?.message === 'GAME_SUSPENDED') S.status = 'suspended';
      else if (isNotDeployed(error) && !S.data) S.status = 'launching';
      else if (!S.data) S.status = 'error';
      else setNotice(S.activeTab, 'error', errorText(error));
    }
    render();
    if (S.status === 'ready') ensurePanelData(S.activeTab);
  }

  /* Quiet refresh after a confirmed action; never drops to a spinner. */
  async function refreshState({ full = true } = {}) {
    try {
      applyState(await api('/api/game/state'));
      if (full || S.status !== 'ready') render();
      else { renderPanel(S.activeTab); paint(); }
      return true;
    } catch {
      paint();
      return false;
    }
  }

  async function loadTasks(force = false) {
    if (S.tasksLoading || (S.tasks && !force)) return;
    S.tasksLoading = true;
    renderPanel('tasks');
    try {
      S.tasks = await api('/api/game/tasks');
      S.tasksError = null;
    } catch (error) {
      S.tasksError = error;
      if (S.tasks) setNotice('tasks', 'error', errorText(error));
    } finally {
      S.tasksLoading = false;
      renderPanel('tasks');
    }
  }

  async function loadFriends(force = false) {
    if (S.friendsLoading || (S.friends && !force)) return;
    S.friendsLoading = true;
    renderPanel('friends');
    try {
      S.friends = await api('/api/game/friends');
      S.friendsError = null;
    } catch (error) {
      S.friendsError = error;
      if (S.friends) setNotice('friends', 'error', errorText(error));
    } finally {
      S.friendsLoading = false;
      renderPanel('friends');
    }
  }

  async function loadBoard(force = false) {
    if (S.boardLoading || (S.board && !force)) return;
    S.boardLoading = true;
    renderPanel('league');
    try {
      S.board = await api('/api/game/leaderboard');
      S.boardError = null;
    } catch (error) {
      S.boardError = error;
      if (S.board) setNotice('league', 'error', errorText(error));
    } finally {
      S.boardLoading = false;
      renderPanel('league');
    }
  }

  function ensurePanelData(tab) {
    if (S.status !== 'ready') return;
    if (tab === 'tasks') loadTasks();
    else if (tab === 'friends') loadFriends();
    else if (tab === 'league') loadBoard();
  }

  /* ---------------------------------------------------------------- */
  /* Tap batching and reconciliation                                   */
  /* ---------------------------------------------------------------- */

  function notifySyncWaiters() {
    if (pendingTapCount() !== 0) return;
    tapSync.waiters.splice(0).forEach((resolve) => resolve(true));
  }

  function scheduleFlush(delay = 2000) {
    if (tapSync.timer || tapSync.inFlight || tapSync.unsynced === 0) return;
    tapSync.timer = setTimeout(() => { tapSync.timer = null; flushTaps(); }, delay);
  }

  function flushTaps() {
    if (S.status !== 'ready' || tapSync.inFlight || tapSync.unsynced === 0) return;
    clearTimeout(tapSync.timer);
    tapSync.timer = null;
    const count = Math.min(50, tapSync.unsynced);
    tapSync.unsynced -= count;
    tapSync.inFlight = { count, key: idempotencyKey(), attempts: 0 };
    sendBatch();
  }

  function discardPendingTaps() {
    clearTimeout(tapSync.timer);
    clearTimeout(tapSync.retryTimer);
    tapSync.timer = null;
    tapSync.retryTimer = null;
    tapSync.unsynced = 0;
    tapSync.inFlight = null;
    tapSync.waiters.splice(0).forEach((resolve) => resolve(false));
  }

  async function sendBatch() {
    const batch = tapSync.inFlight;
    if (!batch) return;
    try {
      const result = await post('/api/game/tap', { count: batch.count, idempotencyKey: batch.key });
      if (tapSync.inFlight !== batch) return;
      tapSync.inFlight = null;
      const p = profile();
      if (Number.isFinite(Number(result?.balance))) p.balance = num(result.balance);
      else p.balance = num(p.balance) + num(result?.credited);
      if (Number.isFinite(Number(result?.totalEarned))) p.totalEarned = num(result.totalEarned);
      else p.totalEarned = num(p.totalEarned) + num(result?.credited);
      if (Number.isFinite(Number(result?.dailyEarned))) p.dailyEarned = num(result.dailyEarned);
      else p.dailyEarned = num(p.dailyEarned) + num(result?.credited);
      if (Number.isFinite(Number(result?.dailyLimit))) p.dailyLimit = num(result.dailyLimit);
      S.syncText = '';
      const limit = num(p.dailyLimit);
      if (limit > 0 && num(p.dailyEarned) >= limit && pendingTapCount() === 0) {
        S.dailyLimitReached = true;
        setNotice('tap', 'info', ERRORS.DAILY_LIMIT_REACHED);
        renderPanel('tap');
      }
      paint();
      notifySyncWaiters();
      if (tapSync.unsynced >= 20) flushTaps();
      else scheduleFlush(2000);
    } catch (error) {
      if (tapSync.inFlight !== batch) return;
      if (error?.message === 'NETWORK_ERROR' || error?.status === 0) {
        // Same batch, same idempotency key: the server can never credit
        // these taps twice, however many times the retry lands.
        batch.attempts += 1;
        S.syncText = 'Connection lost — your taps are queued and will sync automatically.';
        paint();
        clearTimeout(tapSync.retryTimer);
        tapSync.retryTimer = setTimeout(sendBatch, Math.min(15000, 3000 * batch.attempts));
        return;
      }
      const code = error?.message;
      discardPendingTaps();
      S.syncText = '';
      if (code === 'DAILY_LIMIT_REACHED') {
        S.dailyLimitReached = true;
        setNotice('tap', 'info', ERRORS.DAILY_LIMIT_REACHED);
        renderPanel('tap');
        paint();
        refreshState({ full: false });
      } else if (code === 'GAME_SUSPENDED') {
        S.status = 'suspended';
        render();
      } else if (code === 'GAME_DISABLED') {
        S.status = 'disabled';
        render();
      } else if (code === 'AUTH_REQUIRED' || error?.status === 401) {
        S.error = error;
        S.status = 'guest';
        render();
      } else {
        setNotice('tap', 'error', errorText(error));
        renderPanel('tap');
        paint();
      }
    }
  }

  function ensureSynced(timeoutMs = 12000) {
    flushTaps();
    if (pendingTapCount() === 0) return Promise.resolve(true);
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(pendingTapCount() === 0), timeoutMs);
      tapSync.waiters.push((ok) => { clearTimeout(timer); resolve(ok); });
    });
  }

  function floatReward(clientX, clientY) {
    if (reducedMotion()) return;
    const layer = host?.querySelector('[data-tg-float-layer]');
    if (!layer) return;
    const rect = layer.getBoundingClientRect();
    const el = document.createElement('span');
    el.className = 'tg-float';
    el.textContent = `+${fmt(coinsPerTap())}`;
    el.style.left = `${clientX != null ? clientX - rect.left : rect.width / 2}px`;
    el.style.top = `${clientY != null ? clientY - rect.top : rect.height / 3}px`;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 900);
    while (layer.children.length > 14) layer.firstChild.remove();
  }

  function doTap(clientX, clientY, coin) {
    if (S.status !== 'ready' || S.dailyLimitReached) return;
    const limit = num(profile().dailyLimit);
    if (limit > 0 && displayDailyEarned() >= limit) {
      S.dailyLimitReached = true;
      setNotice('tap', 'info', ERRORS.DAILY_LIMIT_REACHED);
      renderPanel('tap');
      paint();
      return;
    }
    tapSync.unsynced += 1;
    try { navigator.vibrate?.(10); } catch { /* vibration is best-effort */ }
    if (coin && !reducedMotion()) {
      coin.classList.remove('tg-coin-pop');
      void coin.offsetWidth;
      coin.classList.add('tg-coin-pop');
    }
    floatReward(clientX, clientY);
    paint();
    if (tapSync.unsynced >= 20) flushTaps();
    else scheduleFlush(2000);
  }

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  async function claimAuto() {
    if (S.busy.auto) return;
    S.busy.auto = true;
    if (!S.autoKey) S.autoKey = idempotencyKey();
    renderPanel('tap');
    try {
      const result = await post('/api/game/auto/claim', { idempotencyKey: S.autoKey });
      S.autoKey = null;
      const p = profile();
      if (Number.isFinite(Number(result?.balance))) p.balance = num(result.balance);
      else p.balance = num(p.balance) + num(result?.credited);
      p.pendingAuto = 0;
      setNotice('tap', 'ok', `Claimed +${fmt(result?.credited)} auto game coins.`);
      renderPanel('tap');
      paint();
      refreshState({ full: false });
    } catch (error) {
      if (error?.message === 'ALREADY_CLAIMED') {
        S.autoKey = null;
        profile().pendingAuto = 0;
        setNotice('tap', 'info', 'Those auto coins were already claimed.');
        renderPanel('tap');
        refreshState({ full: false });
      } else {
        // Keep S.autoKey so a retry after a network error reuses it.
        setNotice('tap', 'error', errorText(error));
        renderPanel('tap');
      }
    } finally {
      S.busy.auto = false;
      paint();
      const auto = host?.querySelector('[data-tg-auto]');
      if (auto) { auto.dataset.pending = String(num(profile().pendingAuto)); auto.innerHTML = autoClaimHtml(); }
    }
  }

  async function buyUpgrade(id) {
    const busyKey = `buy:${id}`;
    if (S.busy[busyKey]) return;
    if (!(await ensureSynced())) {
      setNotice('upgrades', 'error', 'Your taps are still syncing. Check your connection, then try buying again — nothing was charged.');
      renderPanel('upgrades');
      return;
    }
    S.busy[busyKey] = true;
    if (!S.purchaseKeys[id]) S.purchaseKeys[id] = idempotencyKey();
    renderPanel('upgrades');
    let bought = false;
    try {
      const result = await post(`/api/game/upgrades/${encodeURIComponent(id)}`, { idempotencyKey: S.purchaseKeys[id] });
      delete S.purchaseKeys[id];
      bought = true;
      setNotice('upgrades', 'ok', 'Upgrade bought with game coins. Your new level is active now.');
      const refreshed = await refreshState();
      if (!refreshed && result && typeof result === 'object') {
        // Flexible fallback if the refetch failed: merge what the
        // purchase response itself reported, then repaint.
        if (result.profile && typeof result.profile === 'object') S.data.profile = { ...profile(), ...result.profile };
        if (Number.isFinite(Number(result.balance))) profile().balance = num(result.balance);
        if (Array.isArray(result.upgrades)) S.data.upgrades = result.upgrades;
        render();
      }
      host?.querySelector(`[data-tg-action="buy"][data-tg-id="${escId(id)}"]`)?.focus({ preventScroll: true });
    } catch (error) {
      if (error?.message !== 'NETWORK_ERROR' && error?.status !== 0) delete S.purchaseKeys[id];
      setNotice('upgrades', 'error', errorText(error));
      renderPanel('upgrades');
      if (error?.message === 'INSUFFICIENT_GAME_COINS') refreshState({ full: false });
    } finally {
      delete S.busy[busyKey];
      // On failure the button still says "Buying…"; on success the panel
      // was already re-rendered and focus restored, so leave it alone.
      if (!bought) renderPanel('upgrades');
      paint();
    }
  }

  async function submitTask(id) {
    const busyKey = `task:${id}`;
    if (S.busy[busyKey]) return;
    const proof = String(S.proofDrafts[id] || '').trim();
    if (proof.length < 2) {
      setNotice('tasks', 'error', 'Add your proof first: a screenshot image URL or your username/handle.');
      renderPanel('tasks');
      host?.querySelector(`[data-tg-proof="${escId(id)}"]`)?.focus();
      return;
    }
    S.busy[busyKey] = true;
    renderPanel('tasks');
    try {
      await post(`/api/game/tasks/${encodeURIComponent(id)}/submit`, { proof });
      delete S.proofDrafts[id];
      const task = [...(S.tasks?.follow || []), ...(S.tasks?.daily || [])].find((entry) => String(entry.id) === String(id));
      if (task) task.status = 'PENDING';
      setNotice('tasks', 'ok', 'Proof submitted. An admin will review it — coins are credited only after approval, never automatically.');
      renderPanel('tasks');
      loadTasks(true);
    } catch (error) {
      setNotice('tasks', 'error', errorText(error));
      renderPanel('tasks');
      if (error?.message === 'TASK_ALREADY_SUBMITTED') loadTasks(true);
    } finally {
      delete S.busy[busyKey];
      renderPanel('tasks');
    }
  }

  async function claimDaily() {
    if (S.busy.daily) return;
    S.busy.daily = true;
    renderPanel('daily');
    try {
      const result = await post('/api/game/daily/claim');
      S.data.claimedToday = true;
      if (Number.isFinite(Number(result?.streak))) profile().streak = num(result.streak);
      if (Number.isFinite(Number(result?.balance))) profile().balance = num(result.balance);
      setNotice('daily', 'ok', `Claimed +${fmt(result?.credited)} game coins. Come back tomorrow to keep your streak going.`);
      renderPanel('daily');
      paint();
      refreshState({ full: false });
    } catch (error) {
      if (error?.message === 'ALREADY_CLAIMED') {
        S.data.claimedToday = true;
        setNotice('daily', 'info', 'You have already claimed today’s reward. Come back tomorrow.');
        renderPanel('daily');
        refreshState({ full: false });
      } else {
        setNotice('daily', 'error', errorText(error));
        renderPanel('daily');
      }
    } finally {
      S.busy.daily = false;
      renderPanel('daily');
      paint();
    }
  }

  async function copyReferralLink() {
    const link = S.friends?.link || '';
    if (!link) return;
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        copied = true;
      }
    } catch { copied = false; }
    if (!copied) {
      const input = host?.querySelector('[data-tg-referral-link]');
      if (input) {
        input.focus();
        input.select();
        try { copied = document.execCommand('copy'); } catch { copied = false; }
      }
    }
    setNotice('friends', copied ? 'ok' : 'info',
      copied ? 'Referral link copied. Share it with friends who will genuinely join KindMeet.'
        : 'Copy the referral link from the box above and share it with your friends.');
    renderPanel('friends');
  }

  async function shareReferralLink() {
    const link = S.friends?.link || '';
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'KindMeet Tap Game',
          text: `Join me on KindMeet and play the Tap Game. ${TAGLINE}`,
          url: link,
        });
        return;
      } catch (error) {
        if (error?.name === 'AbortError') return;
      }
    }
    copyReferralLink();
  }

  function switchTab(tab, { focus = false } = {}) {
    if (!TABS.some(([id]) => id === tab)) return;
    S.activeTab = tab;
    host?.querySelectorAll('[data-tg-tab]').forEach((button) => {
      const active = button.dataset.tgTab === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      if (active && focus) button.focus({ preventScroll: true });
    });
    host?.querySelectorAll('[data-tg-panel]').forEach((panel) => {
      panel.hidden = panel.dataset.tgPanel !== tab;
    });
    ensurePanelData(tab);
  }

  function handleAction(button) {
    const action = button.dataset.tgAction;
    if (action === 'retry-state') loadState();
    else if (action === 'claim-auto') claimAuto();
    else if (action === 'buy') buyUpgrade(button.dataset.tgId);
    else if (action === 'submit-task') submitTask(button.dataset.tgId);
    else if (action === 'claim-daily') claimDaily();
    else if (action === 'copy-link') copyReferralLink();
    else if (action === 'share-link') shareReferralLink();
    else if (action === 'retry-tasks') loadTasks(true);
    else if (action === 'retry-friends') loadFriends(true);
    else if (action === 'retry-board') loadBoard(true);
    else if (action === 'board-period') {
      S.boardPeriod = button.dataset.tgPeriod === 'allTime' ? 'allTime' : 'weekly';
      renderPanel('league');
      loadBoard();
    }
  }

  function bindHost() {
    host.addEventListener('click', (event) => {
      const tab = event.target.closest('[data-tg-tab]');
      if (tab) { switchTab(tab.dataset.tgTab); return; }
      const coin = event.target.closest('[data-tg-coin]');
      if (coin) {
        // Pointer taps already counted on pointerdown; this covers
        // keyboard/assistive clicks that arrive as click only.
        if (Date.now() - lastPointerTapAt > 600 && Date.now() - lastKeyboardTapAt > 600) doTap(event.clientX || null, event.clientY || null, coin);
        return;
      }
      const button = event.target.closest('[data-tg-action]');
      if (button && !button.disabled) handleAction(button);
    });
    host.addEventListener('pointerdown', (event) => {
      const coin = event.target.closest('[data-tg-coin]');
      if (!coin || coin.disabled) return;
      event.preventDefault();
      lastPointerTapAt = Date.now();
      doTap(event.clientX, event.clientY, coin);
    });
    host.addEventListener('keydown', (event) => {
      const coin = event.target.closest?.('[data-tg-coin]');
      if (coin && (event.key === ' ' || event.key === 'Enter')) {
        event.preventDefault();
        if (!event.repeat) { lastKeyboardTapAt = Date.now(); doTap(null, null, coin); }
        return;
      }
      const tab = event.target.closest?.('[data-tg-tab]');
      if (tab && ['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const ids = TABS.map(([id]) => id);
        const current = ids.indexOf(tab.dataset.tgTab);
        const next = event.key === 'Home' ? 0
          : event.key === 'End' ? ids.length - 1
            : (current + (event.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
        switchTab(ids[next], { focus: true });
      }
    });
    host.addEventListener('input', (event) => {
      const proof = event.target.closest?.('[data-tg-proof]');
      if (proof) S.proofDrafts[proof.dataset.tgProof] = proof.value;
    });
  }

  /* ---------------------------------------------------------------- */
  /* Mount: follow the christmas.js / old party.js placeholder pattern */
  /* ---------------------------------------------------------------- */

  function mount() {
    const placeholder = document.querySelector('[data-party-placeholder]');
    if (!placeholder) return;
    host = document.createElement('div');
    host.className = 'party-wrap tg-wrap';
    host.dataset.tapGame = '1';
    placeholder.replaceWith(host);
    bindHost();
    if (!session()) {
      S.status = 'guest';
      render();
    } else if (S.data && S.status === 'ready') {
      render();
      ensurePanelData(S.activeTab);
    } else {
      loadState();
    }
  }

  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      try {
        mount();
      } catch (error) {
        // Error isolation: a Tap Game failure must never take the page
        // (or its loading screen) down with it.
        console.error('KindMeet Tap Game module failed:', error);
        try {
          const placeholder = document.querySelector('[data-party-placeholder]');
          if (placeholder) {
            placeholder.innerHTML = '<h1>KindMeet Tap Game</h1><p class="muted">The Tap Game could not load. <a href="games.html">Try again</a> or <a href="discover.html">go to Discover</a>.</p>';
          }
        } catch { /* placeholder already gone: nothing else to do */ }
      }
    });
  };
  schedule();
  const appRoot = document.getElementById('app');
  // childList only (not subtree): app.js replaces #app content per render,
  // while our own injections happen deeper and must not retrigger mount.
  if (appRoot) new MutationObserver(schedule).observe(appRoot, { childList: true });
  window.addEventListener('kindmeet:language', schedule);
  window.addEventListener('kindmeet:rendered', schedule);
  window.addEventListener('kindmeet:session', () => {
    if (!session() && S.status !== 'guest') {
      discardPendingTaps();
      S.status = 'guest';
      S.error = null;
      render();
    } else if (session() && S.status === 'guest') {
      S.error = null;
      loadState();
    }
  });
  window.addEventListener('online', () => {
    if (tapSync.inFlight) {
      clearTimeout(tapSync.retryTimer);
      sendBatch();
    } else {
      flushTaps();
    }
  });
  window.addEventListener('pagehide', () => {
    // Best-effort final flush so taps are not lost when leaving the page;
    // the idempotency key makes a duplicate delivery harmless.
    if (S.status !== 'ready' || tapSync.inFlight || tapSync.unsynced === 0) return;
    const count = Math.min(50, tapSync.unsynced);
    tapSync.unsynced -= count;
    try {
      api('/api/game/tap', {
        method: 'POST',
        body: JSON.stringify({ count, idempotencyKey: idempotencyKey() }),
        keepalive: true,
      }).catch(() => {});
    } catch { /* leaving anyway */ }
  });
})();
