/*
 * KindMeet Christmas Love Festival 2026 — frontend.
 *
 * Everything here reads/writes the real KindMeet API:
 *   GET  /api/christmas/config            festival window, gift catalogue
 *   POST /api/christmas/gifts/send        send a gift (coins, idempotent)
 *   GET  /api/christmas/gifts/received    gifts received by the member
 *   GET  /api/christmas/gifts/sent        gifts sent by the member
 *   POST /api/christmas/rewards/daily     claim the daily coin reward
 *   GET  /api/christmas/rewards/status    claim status + reward history
 *   GET/POST /api/christmas/wishes        Christmas wishes board
 *   DELETE /api/christmas/wishes/:id      delete your own wish
 * No local festival state is invented: if the config endpoint errors or
 * reports the festival disabled, the homepage promo/lights/snow stay hidden
 * and the festival page says so plainly. Coins are only ever moved by the
 * server — a gift or reward is shown as done only after the API confirms it.
 * The Christmas Community is the wishes board only: there are no pictures,
 * comments or group chat, and the page says that honestly.
 */
(() => {
  'use strict';
  const page = document.body?.dataset.page || '';
  const esc = (v) => escapeHtml(v ?? '');
  const HEADLINE = 'KindMeet Christmas Love Festival 2026 ❤️';
  const DESCRIPTION = 'Celebrate love, create memories, share happiness and make meaningful connections this Christmas.';
  const CONFIG_CACHE_KEY = 'kindmeet_christmas_config_v1';
  const signedIn = () => typeof isSignedIn === 'function' && isSignedIn();
  const myId = () => (typeof getSession === 'function' ? getSession()?.id || '' : '');
  const when = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : ''; };
  const coinsText = (v) => `${Number(v || 0).toLocaleString()} coins`;
  const listOf = (payload, ...keys) => {
    if (Array.isArray(payload)) return payload;
    for (const key of keys) if (Array.isArray(payload?.[key])) return payload[key];
    return [];
  };

  const ERRORS = {
    INSUFFICIENT_COINS: 'You do not have enough coins for this gift. Nothing was charged.',
    INSUFFICIENT_COIN_BALANCE: 'You do not have enough coins for this gift. Nothing was charged.',
    INSUFFICIENT_BALANCE: 'You do not have enough coins for this gift. Nothing was charged.',
    INSUFFICIENT_FUNDS: 'You do not have enough coins for this gift. Nothing was charged.',
    RECIPIENT_NOT_FOUND: 'No member was found for that recipient. Check the member ID and try again.',
    USER_NOT_FOUND: 'No member was found for that recipient. Check the member ID and try again.',
    TARGET_NOT_FOUND: 'That member is no longer available.',
    SELF_GIFT: 'You cannot send a Christmas gift to yourself.',
    CANNOT_GIFT_SELF: 'You cannot send a Christmas gift to yourself.',
    CANNOT_SEND_TO_SELF: 'You cannot send a Christmas gift to yourself.',
    GIFT_NOT_FOUND: 'That gift is no longer available. Refresh the page to see the current gifts.',
    CHRISTMAS_DISABLED: 'The Christmas festival is not running right now. Nothing was charged.',
    FESTIVAL_DISABLED: 'The Christmas festival is not running right now. Nothing was charged.',
    FESTIVAL_ENDED: 'The Christmas festival has ended. Nothing was charged.',
    CHRISTMAS_ENDED: 'The Christmas festival has ended. Nothing was charged.',
    FESTIVAL_NOT_STARTED: 'The Christmas festival has not started yet. Nothing was charged.',
    ALREADY_CLAIMED: 'You have already claimed today\u2019s Christmas reward. Come back tomorrow.',
    REWARD_ALREADY_CLAIMED: 'You have already claimed today\u2019s Christmas reward. Come back tomorrow.',
    VALIDATION_ERROR: 'Please check the form fields and try again.',
    AUTH_REQUIRED: 'Please sign in to continue.',
  };
  const isInsufficient = (error) => /INSUFFICIENT/.test(error?.message || '');
  const errorText = (error) => ERRORS[error?.message]
    || (error?.status === 503 ? 'The Christmas festival service is not available yet. Nothing was charged or changed.'
      : error?.status === 401 ? ERRORS.AUTH_REQUIRED
        : messageFor(error));
  const errorHtml = (error) => `<div class="notice error" role="alert">${esc(errorText(error))}${isInsufficient(error)
    ? ' <a href="wallet.html#buy-coins">Buy coins in your wallet</a>' : ''}</div>`;

  /* ---------------------------------------------------------------- */
  /* Festival config: fetched once, cached in sessionStorage           */
  /* ---------------------------------------------------------------- */

  let configPromise = null;
  function getConfig() {
    if (!configPromise) {
      configPromise = (async () => {
        try {
          const cached = sessionStorage.getItem(CONFIG_CACHE_KEY);
          if (cached) return JSON.parse(cached);
        } catch { /* storage unavailable: fetch fresh */ }
        const config = await api('/api/christmas/config');
        try { sessionStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(config)); } catch { /* ignore */ }
        return config;
      })().catch((error) => { configPromise = null; throw error; });
    }
    return configPromise;
  }
  const festivalState = (config) => {
    if (!config || config.enabled !== true) return 'disabled';
    const now = Date.now();
    const starts = config.startsAt ? new Date(config.startsAt).getTime() : null;
    const ends = config.endsAt ? new Date(config.endsAt).getTime() : null;
    if (ends && !Number.isNaN(ends) && now > ends) return 'ended';
    if (starts && !Number.isNaN(starts) && now < starts) return 'upcoming';
    return 'active';
  };

  /* ---------------------------------------------------------------- */
  /* Festive decoration: string lights + lightweight snowfall          */
  /* ---------------------------------------------------------------- */

  function lightsMarkup() {
    const bulbs = Array.from({ length: 28 }, (_, i) =>
      `<span class="xmas-bulb xmas-bulb-${(i % 4) + 1}" style="--xmas-delay:${(i % 7) * 0.35}s"></span>`).join('');
    return `<div class="xmas-lights" aria-hidden="true">${bulbs}</div>`;
  }

  // Deterministic flake positions (no layout thrash, same every render).
  const FLAKES = [
    [4, 0, 11, 5], [11, 2.4, 14, 4], [18, 5.1, 10, 6], [26, 1.2, 13, 4],
    [33, 6.8, 12, 5], [41, 3.3, 15, 4], [48, 7.6, 11, 6], [55, 0.7, 14, 5],
    [62, 4.5, 10, 4], [69, 8.2, 13, 6], [76, 2.9, 12, 4], [83, 6.1, 15, 5],
    [89, 1.8, 11, 4], [95, 5.7, 13, 6], [22, 9.0, 14, 4], [58, 9.6, 12, 5],
  ];
  function mountSnow() {
    if (document.querySelector('.xmas-snow')) return;
    const snow = document.createElement('div');
    snow.className = 'xmas-snow';
    snow.setAttribute('aria-hidden', 'true');
    snow.innerHTML = FLAKES.map(([left, delay, duration, size]) =>
      `<span style="left:${left}%;animation-delay:${delay}s;animation-duration:${duration}s;width:${size}px;height:${size}px"></span>`).join('');
    document.body.appendChild(snow);
  }

  /* ---------------------------------------------------------------- */
  /* Countdown                                                         */
  /* ---------------------------------------------------------------- */

  let countdownTimer = null;
  function countdownParts(target) {
    const diff = Math.max(0, new Date(target).getTime() - Date.now());
    const seconds = Math.floor(diff / 1000);
    return [
      [Math.floor(seconds / 86400), 'days'],
      [Math.floor((seconds % 86400) / 3600), 'hrs'],
      [Math.floor((seconds % 3600) / 60), 'min'],
      [seconds % 60, 'sec'],
    ];
  }
  function countdownMarkup(target, label) {
    if (!target || Number.isNaN(new Date(target).getTime())) return '';
    return `<div class="xmas-countdown" data-xmas-countdown="${esc(target)}" role="timer" aria-label="${esc(label)}">
      <span class="xmas-countdown-label">${esc(label)}</span>
      ${countdownParts(target).map(([value, unit]) =>
        `<span class="xmas-countdown-cell"><b data-xmas-count="${unit}">${value}</b><small>${unit}</small></span>`).join('')}
    </div>`;
  }
  function tickCountdowns() {
    document.querySelectorAll('[data-xmas-countdown]').forEach((node) => {
      for (const [value, unit] of countdownParts(node.dataset.xmasCountdown)) {
        const cell = node.querySelector(`[data-xmas-count="${unit}"]`);
        if (cell) cell.textContent = String(value);
      }
    });
  }
  function startCountdowns() {
    if (!document.querySelector('[data-xmas-countdown]')) return;
    tickCountdowns();
    if (!countdownTimer) countdownTimer = setInterval(tickCountdowns, 1000);
  }

  /* ---------------------------------------------------------------- */
  /* Homepage: lights strip, greeting and promo (config-gated)         */
  /* ---------------------------------------------------------------- */

  async function hydrateHome() {
    const host = document.querySelector('[data-christmas-home]');
    if (!host || host.dataset.xmasHydrated) return;
    host.dataset.xmasHydrated = '1';
    let config;
    try { config = await getConfig(); } catch { host.hidden = true; return; }
    if (festivalState(config) !== 'active') { host.hidden = true; return; }
    const session = typeof getSession === 'function' ? getSession() : null;
    const rawName = signedIn() ? String(session?.name || '').trim() : '';
    const firstName = rawName && !rawName.includes('@') ? rawName.split(' ')[0] : '';
    const greeting = firstName ? `Merry Christmas, ${firstName} 🎄` : 'Merry Christmas 🎄';
    host.innerHTML = `${lightsMarkup()}
      <section class="xmas-home-promo" aria-label="KindMeet Christmas Love Festival">
        <p class="xmas-greeting">${esc(greeting)}</p>
        <h2>${esc(HEADLINE)}</h2>
        <p>${esc(DESCRIPTION)}</p>
        ${countdownMarkup(config.endsAt, 'Festival ends in')}
        <a class="btn xmas-btn-gold" href="christmas.html">Celebrate With Us</a>
      </section>`;
    host.hidden = false;
    mountSnow();
    startCountdowns();
  }

  /* ---------------------------------------------------------------- */
  /* Shared gift list rendering (festival page + profile page)         */
  /* ---------------------------------------------------------------- */

  function giftRow(gift, direction) {
    const person = gift.counterparty || (direction === 'received' ? gift.sender : gift.recipient);
    const who = person?.displayName || 'KindMeet member';
    const place = person?.city ? ` · ${person.city}` : '';
    const verb = direction === 'received' ? 'From' : 'To';
    return `<article class="xmas-gift-row">
      <span class="xmas-gift-row-icon" aria-hidden="true">${esc(gift.icon || '🎁')}</span>
      <div class="xmas-gift-row-main">
        <b>${esc(gift.giftName || gift.name || 'Christmas gift')}</b>
        <span class="xmas-muted">${esc(`${verb} ${who}${place}`)}${gift.createdAt ? ` · ${esc(when(gift.createdAt))}` : ''}</span>
        ${gift.message ? `<p class="xmas-gift-message">“${esc(gift.message)}”</p>` : ''}
      </div>
      <span class="xmas-coins">${esc(coinsText(gift.coins))}</span>
    </article>`;
  }
  const giftListHtml = (gifts, direction, emptyText) => (gifts.length
    ? `<div class="xmas-gift-list">${gifts.map((gift) => giftRow(gift, direction)).join('')}</div>`
    : `<p class="xmas-muted">${esc(emptyText)}</p>`);

  /* Profile page: received Christmas gifts, hidden when none/guest. */
  async function hydrateProfileGifts() {
    const host = document.querySelector('[data-christmas-profile-gifts]');
    if (!host || host.dataset.xmasHydrated) return;
    host.dataset.xmasHydrated = '1';
    if (!signedIn()) { host.hidden = true; return; }
    try {
      const gifts = listOf(await api('/api/christmas/gifts/received'), 'gifts');
      if (!gifts.length) { host.hidden = true; return; }
      host.innerHTML = `<div class="xmas-profile-head"><h2>🎁 Christmas gifts received</h2>
        <a href="christmas.html#gifts">Open the Christmas Festival</a></div>
        ${giftListHtml(gifts, 'received', '')}`;
      host.hidden = false;
    } catch { host.hidden = true; }
  }

  /* ---------------------------------------------------------------- */
  /* Festival page                                                     */
  /* ---------------------------------------------------------------- */

  const QUICK_ACTIONS = [
    ['🎁', 'Send Christmas Gift', '#gifts'],
    ['💌', 'Send Love Message', 'messages.html'],
    ['❤️', 'Find Christmas Matches', 'discover.html'],
    ['🎄', 'Invite Friends', 'referrals.html'],
    ['🌟', 'Christmas Community', '#wishes'],
    ['🪙', 'Christmas Rewards', '#rewards'],
    ['🎲', 'Christmas Games', 'games.html'],
    ['👥', 'Explore Members', 'browse.html'],
  ];

  const signInPrompt = (text) => `<div class="xmas-signin" role="status">
    <p>${esc(text)}</p>
    <div class="inline-actions"><a class="btn btn-primary" href="login.html?next=christmas.html">Sign in</a>
    <a class="btn btn-outline" href="register.html?next=christmas.html">Create free account</a></div></div>`;

  function heroMarkup(config, state) {
    const countdown = state === 'active'
      ? countdownMarkup(config?.endsAt, 'Festival ends in')
      : state === 'upcoming' ? countdownMarkup(config?.startsAt, 'Festival starts in') : '';
    const dates = config?.startsAt && config?.endsAt
      ? `<p class="xmas-hero-dates">${esc(when(config.startsAt))} – ${esc(when(config.endsAt))}</p>` : '';
    return `<section class="xmas-hero">${lightsMarkup()}
      <p class="xmas-eyebrow">KindMeet · Christmas 2026</p>
      <h1>${esc(HEADLINE)}</h1>
      <p class="xmas-hero-copy">${esc(DESCRIPTION)}</p>
      ${dates}${countdown}
    </section>`;
  }

  async function renderFestival(host) {
    host.innerHTML = `<section class="xmas-hero">${lightsMarkup()}
      <p class="xmas-eyebrow">KindMeet · Christmas 2026</p><h1>${esc(HEADLINE)}</h1>
      <p class="xmas-hero-copy">${esc(DESCRIPTION)}</p>
      <p class="xmas-hero-dates" role="status">Loading the festival… the free server may take up to a minute to wake.</p></section>`;
    let config;
    try {
      config = await getConfig();
    } catch (error) {
      host.innerHTML = `${heroMarkup(null, 'disabled')}
        <section class="xmas-card" role="alert"><h2>The festival could not be loaded</h2>
        ${errorHtml(error)}
        <p class="xmas-muted">We could not reach the KindMeet server, so we cannot show gifts, rewards or wishes right now. Nothing has been charged or changed.</p>
        <button class="btn btn-primary" type="button" data-xmas-retry>Try again</button></section>`;
      host.querySelector('[data-xmas-retry]')?.addEventListener('click', () => renderFestival(host));
      return;
    }

    const state = festivalState(config);
    if (state === 'disabled') {
      host.innerHTML = `${heroMarkup(config, state)}
        <section class="xmas-card" role="status"><h2>The Christmas festival is not running right now</h2>
        <p class="xmas-muted">Gifts, daily rewards and the wishes board open only while the festival is live. In the meantime, meet people in Discover and chat with your matches.</p>
        <div class="inline-actions"><a class="btn btn-primary" href="discover.html">Go to Discover</a>
        <a class="btn btn-outline" href="index.html">Back to Home</a></div></section>`;
      return;
    }

    const live = state === 'active';
    const stateNotice = state === 'ended'
      ? `<div class="notice" role="status">The Christmas festival has ended, so gifts, daily rewards and new wishes are closed. Your received and sent gifts and the wishes board are still shown below. Thank you for celebrating with KindMeet. 🎄</div>`
      : state === 'upcoming'
        ? `<div class="notice" role="status">The Christmas festival has not started yet. Gifts, daily rewards and wishes open when the countdown reaches zero.</div>`
        : '';

    host.innerHTML = `${heroMarkup(config, state)}
      ${stateNotice}
      <nav class="xmas-quick" aria-label="Christmas festival quick actions">
        ${QUICK_ACTIONS.map(([glyph, label, href]) =>
          `<a class="xmas-quick-tile" href="${href}"><span aria-hidden="true">${glyph}</span><b>${esc(label)}</b></a>`).join('')}
      </nav>
      <section class="xmas-card" id="gifts" aria-labelledby="xmas-gifts-title">
        <h2 id="xmas-gifts-title">🎁 Christmas gifts</h2>
        <p class="xmas-muted">Send a gift with your KindMeet coins. The server confirms every gift before any coins move — if a send fails, nothing is charged. Need coins? <a href="wallet.html#buy-coins">Buy coins in your wallet</a>.</p>
        <div data-xmas-catalogue></div>
        <div data-xmas-send></div>
        <div data-xmas-my-gifts></div>
      </section>
      <section class="xmas-card" id="rewards" aria-labelledby="xmas-rewards-title">
        <h2 id="xmas-rewards-title">🪙 Christmas Rewards</h2>
        <div data-xmas-rewards><p class="xmas-muted" role="status">Loading your reward status…</p></div>
      </section>
      <section class="xmas-card" id="wishes" aria-labelledby="xmas-wishes-title">
        <h2 id="xmas-wishes-title">🌟 Christmas Community — wishes board</h2>
        <p class="xmas-muted">Our Christmas Community is this wishes board: share a short Christmas wish with other members. To be clear, there are no pictures, comments or group chat here — just wishes. Please keep wishes kind and do not share personal contact details.</p>
        <div data-xmas-wish-form></div>
        <div data-xmas-wishes><p class="xmas-muted" role="status">Loading wishes…</p></div>
      </section>`;

    mountSnow();
    startCountdowns();
    renderCatalogue(host, config, live);
    renderSendForm(host, config, live);
    hydrateMyGifts(host);
    hydrateRewards(host, config, live);
    renderWishForm(host, live);
    hydrateWishes(host, live);
    if (location.hash) {
      setTimeout(() => {
        try { document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: 'start' }); } catch { /* ignore */ }
      }, 50);
    }
  }

  /* --- Gift catalogue + send flow ---------------------------------- */

  let selectedGift = null;

  function renderCatalogue(host, config, live) {
    const catalogue = host.querySelector('[data-xmas-catalogue]');
    const gifts = Array.isArray(config.gifts) ? config.gifts : [];
    if (!gifts.length) {
      catalogue.innerHTML = '<p class="xmas-muted">No Christmas gifts are available right now. Please check back during the festival.</p>';
      return;
    }
    catalogue.innerHTML = `<div class="xmas-gift-grid">${gifts.map((gift) => `
      <article class="xmas-gift-card" data-xmas-gift-card="${esc(gift.id)}">
        <span class="xmas-gift-icon" aria-hidden="true">${esc(gift.icon || '🎁')}</span>
        <h3>${esc(gift.name || 'Christmas gift')}</h3>
        <p class="xmas-coins">${esc(coinsText(gift.coins))}</p>
        <button class="btn ${live ? 'btn-primary' : 'btn-soft'}" type="button" data-xmas-choose="${esc(gift.id)}" ${live ? '' : 'disabled'}>${live ? 'Send this gift' : 'Festival closed'}</button>
      </article>`).join('')}</div>`;
    catalogue.querySelectorAll('[data-xmas-choose]').forEach((button) => {
      button.addEventListener('click', () => {
        selectedGift = gifts.find((gift) => String(gift.id) === button.dataset.xmasChoose) || null;
        catalogue.querySelectorAll('.xmas-gift-card').forEach((card) =>
          card.classList.toggle('is-selected', card.dataset.xmasGiftCard === button.dataset.xmasChoose));
        updateChosenGift(host);
        host.querySelector('[data-xmas-send]')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        host.querySelector('#xmas-recipient, #xmas-recipient-id')?.focus({ preventScroll: true });
      });
    });
  }

  function updateChosenGift(host) {
    const summary = host.querySelector('[data-xmas-chosen]');
    if (!summary) return;
    summary.textContent = selectedGift
      ? `Chosen gift: ${selectedGift.icon || '🎁'} ${selectedGift.name || 'Christmas gift'} — ${coinsText(selectedGift.coins)}`
      : 'Choose a gift above, then pick who receives it.';
  }

  async function loadMatchOptions(select) {
    try {
      const { matches } = await api('/api/discover/matches');
      const options = (matches || []).map((match) => {
        const other = match.userA?.id === myId() ? match.userB : match.userA;
        if (!other?.id) return '';
        const name = other.profile?.displayName || 'KindMeet member';
        const city = other.profile?.city ? ` · ${other.profile.city}` : '';
        return `<option value="${esc(other.id)}">${esc(name + city)}</option>`;
      }).join('');
      select.insertAdjacentHTML('beforeend', options);
      if (!options) select.insertAdjacentHTML('beforeend', '<option value="" disabled>No matches yet — use a member ID below</option>');
    } catch {
      select.insertAdjacentHTML('beforeend', '<option value="" disabled>Matches could not be loaded — use a member ID below</option>');
    }
  }

  function renderSendForm(host, config, live) {
    const sendHost = host.querySelector('[data-xmas-send]');
    if (!live) { sendHost.innerHTML = ''; return; }
    if (!signedIn()) {
      sendHost.innerHTML = signInPrompt('Sign in to send a Christmas gift with your coins, see gifts you have received and sent, and claim daily rewards.');
      return;
    }
    const toParam = new URLSearchParams(location.search).get('to') || '';
    sendHost.innerHTML = `<form class="xmas-form" id="xmas-send-form" novalidate>
      <h3>Send a gift</h3>
      <p class="xmas-chosen" data-xmas-chosen role="status">Choose a gift above, then pick who receives it.</p>
      <label class="form-label" for="xmas-recipient">Send to one of your matches</label>
      <select class="select" id="xmas-recipient" name="recipient"><option value="">Choose a match…</option></select>
      <label class="form-label" for="xmas-recipient-id">…or enter a member ID</label>
      <input class="input" id="xmas-recipient-id" name="recipientId" autocomplete="off" value="${esc(toParam)}" placeholder="Member ID (overrides the match choice)">
      <label class="form-label" for="xmas-gift-message">Message (optional)</label>
      <textarea class="input" id="xmas-gift-message" name="message" rows="3" maxlength="500" placeholder="Merry Christmas! 🎄"></textarea>
      <div data-xmas-send-status role="status"></div>
      <div class="xmas-confirm" data-xmas-confirm hidden></div>
      <button class="btn btn-primary" type="submit" data-xmas-review>Review gift</button>
    </form>`;

    const form = sendHost.querySelector('#xmas-send-form');
    const select = form.querySelector('#xmas-recipient');
    const manual = form.querySelector('#xmas-recipient-id');
    const status = form.querySelector('[data-xmas-send-status]');
    const confirmBox = form.querySelector('[data-xmas-confirm]');
    let pending = null; // { payload, idempotencyKey } awaiting confirmation

    loadMatchOptions(select).then(() => {
      if (toParam && [...select.options].some((option) => option.value === toParam)) {
        select.value = toParam;
        manual.value = '';
      }
    });
    updateChosenGift(host);

    form.addEventListener('input', () => { pending = null; confirmBox.hidden = true; confirmBox.innerHTML = ''; });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      status.innerHTML = '';
      const recipientId = manual.value.trim() || select.value;
      if (!selectedGift) { status.innerHTML = '<div class="notice error" role="alert">Please choose a gift from the catalogue above first.</div>'; return; }
      if (!recipientId) { status.innerHTML = '<div class="notice error" role="alert">Please choose one of your matches or enter a member ID.</div>'; return; }
      if (recipientId === myId()) { status.innerHTML = `<div class="notice error" role="alert">${esc(ERRORS.SELF_GIFT)}</div>`; return; }
      const recipientLabel = manual.value.trim()
        ? `member ID ${recipientId}`
        : (select.options[select.selectedIndex]?.textContent || 'your match');
      pending = {
        payload: { recipientId, giftId: selectedGift.id, message: form.elements.message.value.trim() },
        // One key per confirmed send: retrying after a network error reuses
        // it, so the server can never charge the same gift twice.
        idempotencyKey: window.crypto?.randomUUID
          ? window.crypto.randomUUID()
          : `xmas-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
      };
      confirmBox.innerHTML = `<p><b>Confirm:</b> send ${esc(selectedGift.icon || '🎁')} ${esc(selectedGift.name || 'Christmas gift')}
        (${esc(coinsText(selectedGift.coins))}) to ${esc(recipientLabel)}?${pending.payload.message ? ` Message: “${esc(pending.payload.message)}”` : ''}</p>
        <div class="inline-actions"><button class="btn xmas-btn-gold" type="button" data-xmas-confirm-send>Confirm and send</button>
        <button class="btn btn-outline" type="button" data-xmas-confirm-cancel>Back</button></div>`;
      confirmBox.hidden = false;
      confirmBox.querySelector('[data-xmas-confirm-cancel]').addEventListener('click', () => {
        pending = null; confirmBox.hidden = true; confirmBox.innerHTML = '';
      });
      confirmBox.querySelector('[data-xmas-confirm-send]').addEventListener('click', async (clickEvent) => {
        const button = clickEvent.currentTarget;
        button.disabled = true;
        button.textContent = 'Sending…';
        status.innerHTML = '';
        try {
          const result = await api('/api/christmas/gifts/send', {
            method: 'POST',
            body: JSON.stringify({ ...pending.payload, idempotencyKey: pending.idempotencyKey }),
          });
          const sent = result?.gift || result || {};
          status.innerHTML = `<div class="notice" role="status">🎁 Gift sent and confirmed by KindMeet: ${esc(sent.giftName || selectedGift.name || 'Christmas gift')} (${esc(coinsText(sent.coins ?? selectedGift.coins))}). Your updated sent gifts are listed below.</div>`;
          if (typeof toast === 'function') toast('Christmas gift sent 🎁', 'success');
          pending = null;
          confirmBox.hidden = true;
          confirmBox.innerHTML = '';
          form.elements.message.value = '';
          hydrateMyGifts(host);
        } catch (error) {
          // Keep `pending` (and its idempotency key) so a retry is safe.
          status.innerHTML = errorHtml(error);
          button.disabled = false;
          button.textContent = 'Try sending again';
        }
      });
    });
  }

  async function hydrateMyGifts(host) {
    const giftsHost = host.querySelector('[data-xmas-my-gifts]');
    if (!giftsHost) return;
    if (!signedIn()) { giftsHost.innerHTML = ''; return; }
    giftsHost.innerHTML = '<p class="xmas-muted" role="status">Loading your Christmas gifts…</p>';
    const [received, sent] = await Promise.allSettled([
      api('/api/christmas/gifts/received'),
      api('/api/christmas/gifts/sent'),
    ]);
    const section = (title, result, direction, emptyText) => `<div class="xmas-subsection"><h3>${esc(title)}</h3>${
      result.status === 'fulfilled'
        ? giftListHtml(listOf(result.value, 'gifts'), direction, emptyText)
        : errorHtml(result.reason)}</div>`;
    giftsHost.innerHTML = section('🎁 Gifts you received', received, 'received', 'No Christmas gifts received yet. When a member sends you one, it will appear here.')
      + section('💌 Gifts you sent', sent, 'sent', 'You have not sent a Christmas gift yet. Choose a gift above to make someone\u2019s day.');
  }

  /* --- Daily reward ------------------------------------------------- */

  async function hydrateRewards(host, config, live) {
    const rewardsHost = host.querySelector('[data-xmas-rewards]');
    if (!rewardsHost) return;
    const daily = config.dailyRewardCoins;
    if (!signedIn()) {
      rewardsHost.innerHTML = `<p class="xmas-muted">Members can claim ${daily != null ? esc(coinsText(daily)) : 'a daily coin reward'} every day of the festival.</p>`
        + signInPrompt('Sign in to claim your daily Christmas reward and see your reward history.');
      return;
    }
    rewardsHost.innerHTML = '<p class="xmas-muted" role="status">Loading your reward status…</p>';
    let status;
    try {
      status = await api('/api/christmas/rewards/status');
    } catch (error) {
      rewardsHost.innerHTML = errorHtml(error)
        + '<button class="btn btn-soft" type="button" data-xmas-rewards-retry>Try again</button>';
      rewardsHost.querySelector('[data-xmas-rewards-retry]')?.addEventListener('click', () => hydrateRewards(host, config, live));
      return;
    }
    const claimed = status?.claimedToday === true;
    const amount = status?.dailyRewardCoins ?? daily;
    const history = listOf(status, 'history', 'rewards', 'claims');
    rewardsHost.innerHTML = `
      <p>${amount != null ? `Claim <b>${esc(coinsText(amount))}</b> every day of the festival.` : 'Claim a coin reward every day of the festival.'}
      ${claimed ? 'You have claimed today\u2019s reward — come back tomorrow. 🎄' : live ? 'Today\u2019s reward is waiting for you.' : 'Rewards are closed while the festival is not live.'}</p>
      <div data-xmas-reward-status role="status"></div>
      <button class="btn ${claimed || !live ? 'btn-soft' : 'btn-primary'}" type="button" data-xmas-claim ${claimed || !live ? 'disabled' : ''}>
        ${claimed ? 'Claimed today ✓' : live ? `Claim ${amount != null ? esc(coinsText(amount)) : 'daily reward'}` : 'Festival closed'}</button>
      <div class="xmas-subsection"><h3>Reward history</h3>
      ${history.length ? `<div class="xmas-gift-list">${history.map((row) => `<article class="xmas-gift-row">
          <span class="xmas-gift-row-icon" aria-hidden="true">🪙</span>
          <div class="xmas-gift-row-main"><b>Daily Christmas reward</b>
          <span class="xmas-muted">${esc(when(row.createdAt || row.claimedAt || row.date))}</span></div>
          <span class="xmas-coins">+${esc(coinsText(row.coins ?? row.amountCoins ?? row.amount ?? amount))}</span></article>`).join('')}</div>`
        : '<p class="xmas-muted">No rewards claimed yet. Your claimed daily rewards will appear here.</p>'}
      </div>`;
    rewardsHost.querySelector('[data-xmas-claim]')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      const statusBox = rewardsHost.querySelector('[data-xmas-reward-status]');
      button.disabled = true;
      button.textContent = 'Claiming…';
      try {
        const result = await api('/api/christmas/rewards/daily', { method: 'POST' });
        const credited = result?.coins ?? result?.amountCoins ?? result?.reward?.coins ?? amount;
        if (typeof toast === 'function') toast('Daily Christmas reward claimed 🪙', 'success');
        await hydrateRewards(host, config, live);
        const freshBox = host.querySelector('[data-xmas-reward-status]');
        if (freshBox) freshBox.innerHTML = `<div class="notice" role="status">🪙 Reward claimed and confirmed by KindMeet${credited != null ? `: +${esc(coinsText(credited))}` : ''}. It is in your coin balance and reward history below.</div>`;
      } catch (error) {
        statusBox.innerHTML = errorHtml(error);
        if (/ALREADY_CLAIMED/.test(error?.message || '')) await hydrateRewards(host, config, live);
        else { button.disabled = false; button.textContent = `Claim ${amount != null ? coinsText(amount) : 'daily reward'}`; }
      }
    });
  }

  /* --- Wishes board ------------------------------------------------- */

  const myWishIds = new Set();
  const wishIsMine = (wish) => wish?.mine === true || wish?.isMine === true || wish?.canDelete === true
    || (myId() && String(wish?.authorId || wish?.author?.id || '') === String(myId()))
    || myWishIds.has(String(wish?.id));

  function renderWishForm(host, live) {
    const formHost = host.querySelector('[data-xmas-wish-form]');
    if (!formHost) return;
    if (!live) { formHost.innerHTML = ''; return; }
    if (!signedIn()) {
      formHost.innerHTML = signInPrompt('Sign in to post a Christmas wish. Everyone can read the wishes below.');
      return;
    }
    formHost.innerHTML = `<form class="xmas-form" id="xmas-wish-form" novalidate>
      <label class="form-label" for="xmas-wish-text">Your Christmas wish</label>
      <textarea class="input" id="xmas-wish-text" name="text" rows="3" maxlength="500" required
        placeholder="Wishing everyone love, health and a kind Christmas… 🎄"></textarea>
      <div data-xmas-wish-status role="status"></div>
      <button class="btn btn-primary" type="submit">Post wish 🌟</button>
    </form>`;
    const form = formHost.querySelector('#xmas-wish-form');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const statusBox = form.querySelector('[data-xmas-wish-status]');
      const text = form.elements.text.value.trim();
      if (!text) { statusBox.innerHTML = '<div class="notice error" role="alert">Please write your wish first.</div>'; return; }
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        const result = await api('/api/christmas/wishes', { method: 'POST', body: JSON.stringify({ text }) });
        const wish = result?.wish || result;
        if (wish?.id) myWishIds.add(String(wish.id));
        form.elements.text.value = '';
        statusBox.innerHTML = '<div class="notice" role="status">🌟 Your wish is on the board below.</div>';
        if (typeof toast === 'function') toast('Christmas wish posted 🌟', 'success');
        hydrateWishes(host, live);
      } catch (error) {
        statusBox.innerHTML = errorHtml(error);
      } finally { button.disabled = false; }
    });
  }

  async function hydrateWishes(host, live) {
    const wishesHost = host.querySelector('[data-xmas-wishes]');
    if (!wishesHost) return;
    let wishes;
    try {
      wishes = listOf(await api('/api/christmas/wishes'), 'wishes');
    } catch (error) {
      wishesHost.innerHTML = errorHtml(error)
        + '<button class="btn btn-soft" type="button" data-xmas-wishes-retry>Try again</button>';
      wishesHost.querySelector('[data-xmas-wishes-retry]')?.addEventListener('click', () => hydrateWishes(host, live));
      return;
    }
    if (!wishes.length) {
      wishesHost.innerHTML = '<p class="xmas-muted">No Christmas wishes yet. Be the first to share one. 🌟</p>';
      return;
    }
    wishesHost.innerHTML = `<div class="xmas-wish-list">${wishes.map((wish) => {
      const author = wish.displayName || wish.author?.displayName || 'KindMeet member';
      const city = (wish.city || wish.author?.city) ? ` · ${wish.city || wish.author.city}` : '';
      return `<article class="xmas-wish" data-xmas-wish="${esc(wish.id)}">
        <p class="xmas-wish-text">“${esc(wish.text || '')}”</p>
        <div class="xmas-wish-meta"><span>${esc(author + city)}${wish.createdAt ? ` · ${esc(when(wish.createdAt))}` : ''}</span>
        ${wishIsMine(wish) ? `<button class="btn btn-soft btn-sm" type="button" data-xmas-delete-wish="${esc(wish.id)}">Delete my wish</button>` : ''}
        </div><div data-xmas-wish-row-status role="status"></div></article>`;
    }).join('')}</div>`;
    wishesHost.querySelectorAll('[data-xmas-delete-wish]').forEach((button) => {
      button.addEventListener('click', async () => {
        if (button.dataset.confirming !== '1') {
          button.dataset.confirming = '1';
          button.textContent = 'Tap again to confirm delete';
          setTimeout(() => { button.dataset.confirming = ''; button.textContent = 'Delete my wish'; }, 4000);
          return;
        }
        button.disabled = true;
        try {
          await api(`/api/christmas/wishes/${encodeURIComponent(button.dataset.xmasDeleteWish)}`, { method: 'DELETE' });
          myWishIds.delete(String(button.dataset.xmasDeleteWish));
          if (typeof toast === 'function') toast('Wish deleted.', 'success');
          hydrateWishes(host, live);
        } catch (error) {
          const row = button.closest('[data-xmas-wish]');
          const statusBox = row?.querySelector('[data-xmas-wish-row-status]');
          if (statusBox) statusBox.innerHTML = errorHtml(error);
          button.disabled = false;
          button.dataset.confirming = '';
          button.textContent = 'Delete my wish';
        }
      });
    });
  }

  /* ---------------------------------------------------------------- */
  /* Boot: follow the premium.js / party.js placeholder pattern        */
  /* ---------------------------------------------------------------- */

  let festivalRendering = false;
  function mount() {
    if (page === 'home') hydrateHome();
    if (page === 'profile') hydrateProfileGifts();
    if (page === 'christmas' && !festivalRendering) {
      const placeholder = document.querySelector('[data-christmas-placeholder]');
      if (placeholder) {
        festivalRendering = true;
        const host = document.createElement('div');
        host.className = 'xmas-wrap';
        host.dataset.xmasFestival = '1';
        placeholder.replaceWith(host);
        renderFestival(host).finally(() => { festivalRendering = false; });
      }
    }
  }

  let queued = false;
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; mount(); }); } };
  schedule();
  const appRoot = document.getElementById('app');
  // childList only (not subtree): app.js replaces #app content per render,
  // while our own injections happen deeper and must not retrigger mount.
  if (appRoot) new MutationObserver(schedule).observe(appRoot, { childList: true });
  window.addEventListener('kindmeet:language', schedule);
  window.addEventListener('kindmeet:rendered', schedule);
})();
