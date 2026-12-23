/*
 * KindMeet Party & Games.
 *
 * Love Tap is a real single-player game that runs entirely on this device:
 * tap the heart as many times as you can in 30 seconds. Points are game
 * points only — they are never converted to wallet coins, cash or earnings,
 * and nothing is charged or credited. Only your best score is kept, in
 * localStorage on this device.
 *
 * Party rooms and multiplayer games are not available yet. That section
 * below says so plainly: there are no rooms to join and no other players
 * until the realtime backend is built and connected.
 */
(() => {
  'use strict';
  if (document.body?.dataset.page !== 'games') return;

  const ROUND_SECONDS = 30;
  const BEST_KEY = 'kindmeet_love_tap_best';
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function readBest() {
    try { return Math.max(0, parseInt(localStorage.getItem(BEST_KEY), 10) || 0); } catch { return 0; }
  }
  function saveBest(score) {
    try { localStorage.setItem(BEST_KEY, String(score)); } catch { /* private mode: score just is not kept */ }
  }

  const heartSvg = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" fill="currentColor"/></svg>`;

  function gameMarkup() {
    return `
      <section class="tap-game" aria-labelledby="tap-game-title">
        <div class="tap-head">
          <span class="party-eyebrow">Love Tap</span>
          <h2 id="tap-game-title">Tap the heart. Beat the clock.</h2>
          <p class="party-muted">You have ${ROUND_SECONDS} seconds. Tap fast to build a combo — every 10 taps in a row
          raises your multiplier up to &times;5, and the heart gets quicker and trickier as your level rises.</p>
          <p class="tap-honest">Points are game points only. They do not become wallet coins, cash or earnings,
          and playing never charges your wallet.</p>
        </div>
        <div class="tap-hud" role="group" aria-label="Game status">
          <div class="tap-stat"><span>Score</span><b data-tap-score>0</b></div>
          <div class="tap-stat"><span>Combo</span><b data-tap-combo>&times;1</b></div>
          <div class="tap-stat"><span>Level</span><b data-tap-level>1</b></div>
          <div class="tap-stat"><span>Best</span><b data-tap-best>${readBest()}</b></div>
          <div class="tap-stat tap-stat-time"><span>Time</span><b data-tap-time>${ROUND_SECONDS}s</b></div>
        </div>
        <div class="tap-timer" aria-hidden="true"><span data-tap-timer-bar></span></div>
        <div class="tap-arena" data-tap-arena>
          <button type="button" class="tap-heart" data-tap-heart aria-label="Tap the heart" disabled>
            ${heartSvg(120)}
          </button>
          <div class="tap-overlay" data-tap-overlay>
            <p data-tap-overlay-text>Ready when you are.</p>
            <button type="button" class="btn btn-primary tap-start" data-tap-start>Start game</button>
          </div>
        </div>
        <p class="tap-status" role="status" data-tap-status></p>
      </section>`;
  }

  function initGame(root) {
    const arena = root.querySelector('[data-tap-arena]');
    const heart = root.querySelector('[data-tap-heart]');
    const overlay = root.querySelector('[data-tap-overlay]');
    const overlayText = root.querySelector('[data-tap-overlay-text]');
    const startBtn = root.querySelector('[data-tap-start]');
    const scoreEl = root.querySelector('[data-tap-score]');
    const comboEl = root.querySelector('[data-tap-combo]');
    const levelEl = root.querySelector('[data-tap-level]');
    const bestEl = root.querySelector('[data-tap-best]');
    const timeEl = root.querySelector('[data-tap-time]');
    const timerBar = root.querySelector('[data-tap-timer-bar]');
    const statusEl = root.querySelector('[data-tap-status]');
    if (!arena || !heart || !startBtn) return;

    let playing = false;
    let score = 0;
    let combo = 0;
    let lastTapAt = 0;
    let endsAt = 0;
    let tickTimer = null;
    let moveTimer = null;

    const level = () => Math.min(10, 1 + Math.floor(score / 60));
    const multiplier = () => Math.min(5, 1 + Math.floor(combo / 10));

    function paint() {
      scoreEl.textContent = String(score);
      comboEl.textContent = `×${multiplier()}`;
      levelEl.textContent = String(level());
      arena.style.setProperty('--tap-level', String(level()));
    }

    function moveHeart() {
      // Higher levels: the heart hops around the arena more often.
      const pad = 8;
      const maxX = Math.max(pad, arena.clientWidth - heart.offsetWidth - pad);
      const maxY = Math.max(pad, arena.clientHeight - heart.offsetHeight - pad);
      heart.style.left = `${pad + Math.random() * (maxX - pad)}px`;
      heart.style.top = `${pad + Math.random() * (maxY - pad)}px`;
    }

    function scheduleMove() {
      clearTimeout(moveTimer);
      if (!playing || level() < 2) return;
      const delay = Math.max(450, 1900 - level() * 160);
      moveTimer = setTimeout(() => { if (playing) { moveHeart(); scheduleMove(); } }, delay);
    }

    function floatPoints(x, y, points) {
      if (reducedMotion()) return;
      const el = document.createElement('span');
      el.className = 'tap-float';
      el.innerHTML = `+${points} ${heartSvg(14)}`;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      arena.appendChild(el);
      setTimeout(() => el.remove(), 900);
    }

    function tap(clientX, clientY) {
      if (!playing) return;
      const now = performance.now();
      combo = now - lastTapAt <= 900 ? combo + 1 : 1;
      lastTapAt = now;
      const points = multiplier();
      score += points;
      paint();
      const rect = arena.getBoundingClientRect();
      const x = clientX != null ? clientX - rect.left : heart.offsetLeft + heart.offsetWidth / 2;
      const y = clientY != null ? clientY - rect.top : heart.offsetTop;
      floatPoints(x, y, points);
      heart.classList.remove('tap-pop');
      void heart.offsetWidth; // restart the pop animation
      heart.classList.add('tap-pop');
      if (level() >= 2 && combo % 12 === 0) moveHeart();
    }

    function endRound() {
      playing = false;
      clearInterval(tickTimer);
      clearTimeout(moveTimer);
      heart.disabled = true;
      timeEl.textContent = '0s';
      timerBar.style.width = '0%';
      const best = readBest();
      const isBest = score > best;
      if (isBest) { saveBest(score); bestEl.textContent = String(score); }
      overlayText.textContent = isBest
        ? `Time! New best score: ${score} points.`
        : `Time! You scored ${score} points. Best: ${Math.max(best, score)}.`;
      startBtn.textContent = 'Play again';
      overlay.hidden = false;
      statusEl.textContent = overlayText.textContent;
    }

    function startRound() {
      score = 0;
      combo = 0;
      lastTapAt = 0;
      playing = true;
      endsAt = performance.now() + ROUND_SECONDS * 1000;
      overlay.hidden = true;
      heart.disabled = false;
      heart.style.left = '';
      heart.style.top = '';
      statusEl.textContent = 'Go! Tap the heart.';
      paint();
      timeEl.textContent = `${ROUND_SECONDS}s`;
      timerBar.style.width = '100%';
      clearInterval(tickTimer);
      tickTimer = setInterval(() => {
        const left = Math.max(0, endsAt - performance.now());
        timeEl.textContent = `${Math.ceil(left / 1000)}s`;
        timerBar.style.width = `${(left / (ROUND_SECONDS * 1000)) * 100}%`;
        if (left <= 0) endRound();
      }, 100);
      scheduleMove();
      heart.focus({ preventScroll: true });
    }

    startBtn.addEventListener('click', startRound);
    heart.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      tap(event.clientX, event.clientY);
    });
    heart.addEventListener('keydown', (event) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        if (!event.repeat) tap(null, null);
      }
    });
    paint();
  }

  function renderGames() {
    const placeholder = document.querySelector('[data-party-placeholder]');
    if (!placeholder) return;
    const host = document.createElement('div');
    host.className = 'party-wrap';
    host.innerHTML = `
      <section class="party-head">
        <span class="party-eyebrow">Party &amp; Games</span>
        <h1>Games</h1>
        <p class="party-muted">Play Love Tap now. Party rooms and multiplayer games are still on the way —
        real rooms, real people, real voice — rather than an imitation.</p>
      </section>
      ${gameMarkup()}
      <section class="party-card party-empty" role="status">
        <h2>Party Rooms — coming soon</h2>
        <p class="party-muted">There are no live rooms today, and no coins are needed or charged here.
        In the meantime, meet people in Discover and chat with your matches.</p>
        <div class="km-actions">
          <a class="btn btn-primary" href="discover.html">Go to Discover</a>
          <a class="btn btn-outline" href="matches.html">Your matches</a>
          <a class="btn btn-soft" href="notifications.html">Get notified</a>
        </div>
      </section>
      <section class="party-card">
        <h2>What is planned</h2>
        <ul class="check-list">
          <li>Voice party rooms you can host or join</li>
          <li>Multiplayer games with your matches</li>
          <li>Gifts using your KindMeet coin wallet</li>
          <li>Moderation, blocking and reporting in every room</li>
        </ul>
        <p class="party-muted">Adults 18+ only. We will announce the launch in Notifications when rooms open.</p>
      </section>`;
    placeholder.replaceWith(host);
    initGame(host);
  }

  let queued = false;
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; try { renderGames(); } catch (error) { console.error('KindMeet Games module failed:', error); } }); } };
  schedule();
  const appRoot = document.getElementById('app');
  if (appRoot) new MutationObserver(schedule).observe(appRoot, { childList: true, subtree: true });
  window.addEventListener('kindmeet:language', schedule);
  window.addEventListener('kindmeet:rendered', schedule);
})();
