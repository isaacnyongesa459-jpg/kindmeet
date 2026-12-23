/*
 * KindMeet Party & Games.
 *
 * Party rooms and multiplayer games are not available yet. This page says so
 * plainly: there are no rooms to join, no other players, and no games to
 * play until the realtime backend is built and connected.
 */
(() => {
  'use strict';
  if (document.body?.dataset.page !== 'games') return;

  function renderComingSoon() {
    const placeholder = document.querySelector('[data-party-placeholder]');
    if (!placeholder) return;
    const host = document.createElement('div');
    host.className = 'party-wrap';
    host.innerHTML = `
      <section class="party-head">
        <span class="party-eyebrow">Party &amp; Games</span>
        <h1>Coming soon</h1>
        <p class="party-muted">Party rooms and multiplayer games are not available yet.
        We are building them properly — real rooms, real people, real voice — rather than
        showing you an imitation.</p>
      </section>
      <section class="party-card party-empty" role="status">
        <h2>Nothing to join just yet</h2>
        <p class="party-muted">There are no live rooms or games today, and no coins are needed or charged here.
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
  }

  let queued = false;
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; renderComingSoon(); }); } };
  schedule();
  const appRoot = document.getElementById('app');
  if (appRoot) new MutationObserver(schedule).observe(appRoot, { childList: true, subtree: true });
  window.addEventListener('kindmeet:language', schedule);
  window.addEventListener('kindmeet:rendered', schedule);
})();
