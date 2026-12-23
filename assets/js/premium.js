/*
 * KindMeet account layer: wallet, earnings, referrals, notifications,
 * security, help, membership/premium checkout and the admin console.
 * Everything reads/writes the real KindMeet API. There is no local balance,
 * inbox or account state: unconfigured endpoints (503) show an honest
 * unavailable state. PayPal orders are created and captured through the
 * backend; the browser never marks a payment successful on its own.
 */
(() => {
  'use strict';
  const page = document.body?.dataset.page || '';
  const esc = (v) => escapeHtml(v ?? '');
  const listOf = (payload, ...keys) => {
    if (Array.isArray(payload)) return payload;
    for (const key of keys) if (Array.isArray(payload?.[key])) return payload[key];
    return [];
  };
  const money = (amount, currency = 'USD') => {
    const value = Number(amount);
    if (!Number.isFinite(value)) return '';
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value); }
    catch { return `${currency} ${value.toFixed(2)}`; }
  };
  const coins = (v) => `${Number(v || 0).toLocaleString()} coins`;
  const when = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : ''; };
  const hero = (eyebrow, title, copy) => `<section class="km-hero"><span class="eyebrow">${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(copy)}</p></section>`;
  const emptyRow = (text) => `<div class="km-empty">${esc(text)}</div>`;
  const unavailable = (title, text) => `<div class="card panel empty-state" role="status"><div class="empty-icon">${icon('info', 28)}</div><h3>${esc(title)}</h3><p class="muted">${esc(text)}</p></div>`;

  function signInPanel(nextPage = page) {
    const prefix = page === 'admin' ? '../' : '';
    const next = encodeURIComponent(`${nextPage}.html`);
    return `<div class="card panel empty-state" role="status"><div class="empty-icon">${icon('lock', 28)}</div>
      <h3>Sign in to continue</h3><p class="muted">This page shows private account information, so it needs your KindMeet account.</p>
      <div class="inline-actions"><a class="btn btn-primary" href="${prefix}login.html?next=${next}">Sign in</a>
      <a class="btn btn-outline" href="${prefix}register.html?next=${next}">Create free account</a></div></div>`;
  }
  const errorBox = (error, retryPage) => {
    if (error?.status === 503) return unavailable('Not available yet', 'This service is not configured on the KindMeet server yet. Nothing has been charged or changed — please check back later.');
    if (error?.status === 401) return signInPanel(retryPage);
    return `<div class="card panel" role="alert"><p>${esc(messageFor(error))}</p><button class="btn btn-primary" type="button" data-km-retry>Try again</button></div>`;
  };
  const loading = '<div class="card panel" role="status"><p class="muted">Loading… The free server may take up to a minute to wake on the first request.</p></div>';
  const publicConfig = () => (window.KindMeet?.getPublicConfig ? window.KindMeet.getPublicConfig() : api('/api/config/public'));

  /* PayPal: SDK loads only when config says configured with a client id. */
  let sdkPromise = null;
  function loadPayPalSdk(config) {
    const paypal = config?.paypal || {};
    if (!paypal.configured || !paypal.clientId) return Promise.resolve(null);
    if (window.paypal?.Buttons) return Promise.resolve(window.paypal);
    if (!sdkPromise) {
      sdkPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(paypal.clientId)}&currency=${encodeURIComponent(paypal.currency || 'USD')}&intent=capture`;
        script.onload = () => resolve(window.paypal || null);
        script.onerror = () => reject(new Error('PAYPAL_SDK_FAILED'));
        document.head.appendChild(script);
      });
    }
    return sdkPromise;
  }

  async function mountPayPalCheckouts(config, onCaptured) {
    const hosts = [...document.querySelectorAll('[data-paypal-checkout]')];
    if (!hosts.length) return;
    const paypal = config?.paypal || {};
    if (!paypal.configured || !paypal.clientId) {
      hosts.forEach((host) => { host.innerHTML = '<p class="muted small">PayPal checkout is not available yet. Nothing will be charged.</p>'; });
      return;
    }
    if (!isSignedIn()) {
      hosts.forEach((host) => { host.innerHTML = '<a class="btn btn-primary full" href="login.html">Sign in to buy</a>'; });
      return;
    }
    let sdk;
    try { sdk = await loadPayPalSdk(config); } catch { sdk = null; }
    if (!sdk?.Buttons) {
      hosts.forEach((host) => { host.innerHTML = '<p class="muted small">PayPal could not be loaded. Please try again later.</p>'; });
      return;
    }
    hosts.forEach((host) => {
      if (host.dataset.mounted) return;
      host.dataset.mounted = '1';
      const { kind, itemId } = host.dataset;
      sdk.Buttons({
        createOrder: async () => {
          const body = kind === 'coins' ? { kind, packageId: itemId } : { kind, planId: itemId };
          try {
            const result = await api('/api/payments/paypal/orders', { method: 'POST', body: JSON.stringify(body) });
            const orderId = result?.orderId || result?.id || result?.order?.id;
            if (!orderId) throw new Error('ORDER_NOT_CREATED');
            return orderId;
          } catch (error) {
            toast(error.status === 503 ? 'PayPal checkout is not available yet. Nothing was charged.' : messageFor(error), 'error');
            throw error;
          }
        },
        onApprove: async (data) => {
          try {
            await api(`/api/payments/paypal/orders/${encodeURIComponent(data.orderID)}/capture`, {
              method: 'POST', body: JSON.stringify({ paypalOrderId: data.orderID }),
            });
            toast('Payment confirmed by KindMeet. Thank you!', 'success');
            if (onCaptured) await onCaptured();
          } catch {
            toast('PayPal approved the payment, but KindMeet could not confirm it yet. Check your payment history before paying again.', 'error', 6000);
          }
        },
        onCancel: () => toast('Checkout cancelled. Nothing was charged.', 'info'),
        onError: () => toast('PayPal checkout failed. Nothing was charged.', 'error'),
      }).render(host).catch(() => { host.innerHTML = '<p class="muted small">PayPal checkout is unavailable right now.</p>'; });
    });
  }
  const checkoutHost = (kind, id) => `<div data-paypal-checkout data-kind="${esc(kind)}" data-item-id="${esc(id)}"><p class="muted small">Loading checkout…</p></div>`;

  /* Shared tables/forms */
  function transactionRows(txs) {
    if (!txs.length) return emptyRow('No transactions yet.');
    return `<div class="km-table-wrap"><table class="km-table"><thead><tr><th>Date</th><th>Description</th><th>Status</th><th>Amount</th></tr></thead><tbody>
      ${txs.map((tx) => { const amount = Number(tx.amountCoins ?? tx.amount ?? 0); return `<tr><td>${esc(when(tx.createdAt))}</td><td>${esc(tx.description || tx.reason || tx.type || 'Wallet transaction')}</td><td>${esc(tx.status || '')}</td><td class="${amount >= 0 ? 'km-amount-pos' : 'km-amount-neg'}">${amount >= 0 ? '+' : ''}${esc(coins(amount))}</td></tr>`; }).join('')}
      </tbody></table></div>`;
  }
  function paymentRows(payments) {
    if (!payments.length) return emptyRow('No payments yet.');
    return `<div class="km-table-wrap"><table class="km-table"><thead><tr><th>Date</th><th>Item</th><th>Status</th><th>Amount</th></tr></thead><tbody>
      ${payments.map((p) => `<tr><td>${esc(when(p.createdAt))}</td><td>${esc(p.description || p.kind || p.type || 'PayPal payment')}</td><td>${esc(p.status || '')}</td><td>${esc(money(p.amount ?? p.price, p.currency || 'USD'))}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  function withdrawalRows(rows) {
    if (!rows.length) return emptyRow('No withdrawal requests yet.');
    return `<div class="km-table-wrap"><table class="km-table"><thead><tr><th>Date</th><th>Method</th><th>Status</th><th>Amount</th></tr></thead><tbody>
      ${rows.map((w) => `<tr><td>${esc(when(w.createdAt))}</td><td>${esc(w.method || '')}</td><td>${esc(w.status || 'pending')}</td><td>${esc(coins(w.amountCoins ?? w.amount))}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  const withdrawalForm = (balance) => `<form id="km-withdrawal-form">
      <div class="km-field"><label for="km-withdraw-amount">Amount (coins)</label>
        <input class="input" id="km-withdraw-amount" name="amountCoins" type="number" min="1" step="1" ${balance != null ? `max="${esc(balance)}"` : ''} required></div>
      <div class="km-field"><label for="km-withdraw-method">Payout method</label>
        <select class="select" id="km-withdraw-method" name="method"><option value="paypal">PayPal</option><option value="bank">Bank transfer</option><option value="mobile_money">Mobile money</option></select></div>
      <div class="km-field"><label for="km-withdraw-destination">Payout destination</label>
        <input class="input" id="km-withdraw-destination" name="destination" autocomplete="off" placeholder="PayPal email, account or phone number" required>
        <small class="muted">Only used to send your payout. Never enter a PIN, password or card number.</small></div>
      <button class="btn btn-primary" type="submit">Request withdrawal</button>
      <div data-status class="notice" role="status"></div></form>`;
  function bindWithdrawalForm(host, rerender) {
    host.querySelector('#km-withdrawal-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target;
      const status = form.querySelector('[data-status]');
      const raw = Object.fromEntries(new FormData(form).entries());
      const data = { coins: Number(raw.amountCoins), method: raw.method, details: { destination: raw.destination } };
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        await api('/api/wallet/withdrawals', { method: 'POST', body: JSON.stringify(data) });
        toast('Withdrawal request submitted.', 'success');
        await rerender();
      } catch (error) {
        status.textContent = error.status === 503 ? 'Withdrawals are not available yet. Your balance has not changed.' : messageFor(error);
        status.className = 'notice error';
        button.disabled = false;
      }
    });
  }

  async function renderWallet(host) {
    const head = hero('Wallet', 'Your KindMeet wallet', 'Coins, purchases and withdrawals in one place.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('wallet'); return; }
    host.innerHTML = head + loading;
    try {
      const [wallet, config, history, withdrawals] = await Promise.all([
        api('/api/wallet'), publicConfig().catch(() => ({})),
        api('/api/payments/history').catch((error) => ({ error })),
        api('/api/wallet/withdrawals').catch((error) => ({ error })),
      ]);
      const packages = listOf(config, 'coinPackages');
      host.innerHTML = `${head}
        <div class="km-grid">
          <section class="km-card km-balance"><span class="km-stat-label">Coin balance</span>
            <div class="km-stat-value">${esc(coins(wallet.balanceCoins))}</div>
            <p class="km-stat-sub">Use coins for premium features as they become available.</p></section>
          <section class="km-card"><h2>Withdraw</h2><p class="muted">Request a payout of your coin balance.</p>
            <a class="btn btn-outline" href="earnings.html">Go to Earnings</a></section>
        </div>
        <section class="km-card"><h2>Buy coins</h2>
          ${packages.length ? `<div class="km-grid">${packages.map((pkg) => `<article class="km-card">
            <span class="km-stat-label">${esc(pkg.name || pkg.title || 'Coin package')}</span>
            <div class="km-stat-value">${esc(coins(pkg.coins ?? pkg.amountCoins ?? pkg.coinAmount))}</div>
            <p class="km-stat-sub">${esc(money(pkg.price ?? pkg.priceUsd ?? pkg.amount, pkg.currency || 'USD'))}</p>
            ${checkoutHost('coins', pkg.id)}</article>`).join('')}</div>`
            : unavailable('Coin packages unavailable', 'No coin packages are configured right now.')}
        </section>
        <section class="km-card"><h2>Wallet transactions</h2>${transactionRows(listOf(wallet, 'transactions'))}</section>
        <section class="km-card"><h2>Payment history</h2>${history.error ? errorBox(history.error, 'wallet') : paymentRows(listOf(history, 'payments', 'history'))}</section>
        <section class="km-card"><h2>Withdrawals</h2>${withdrawals.error ? errorBox(withdrawals.error, 'wallet') : withdrawalRows(listOf(withdrawals, 'withdrawals'))}</section>`;
      await mountPayPalCheckouts(config, () => renderWallet(host));
    } catch (error) { host.innerHTML = head + errorBox(error, 'wallet'); }
  }

  async function renderEarnings(host) {
    const head = hero('Earnings', 'Your earnings', 'Referral rewards and payouts.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('earnings'); return; }
    host.innerHTML = head + loading;
    try {
      const [wallet, referrals, withdrawals] = await Promise.all([
        api('/api/wallet'),
        api('/api/referrals/me').catch((error) => ({ error })),
        api('/api/wallet/withdrawals').catch((error) => ({ error })),
      ]);
      const earningTxs = listOf(wallet, 'transactions').filter((tx) => /earn|referral|reward|bonus/i.test(`${tx.type || ''} ${tx.description || ''} ${tx.reason || ''}`));
      host.innerHTML = `${head}
        <div class="km-grid">
          <section class="km-card km-balance"><span class="km-stat-label">Coin balance</span><div class="km-stat-value">${esc(coins(wallet.balanceCoins))}</div></section>
          <section class="km-card"><span class="km-stat-label">Referral earnings</span>
            <div class="km-stat-value">${referrals.error ? '—' : esc(coins(referrals.earningsCoins))}</div>
            <p class="km-stat-sub"><a href="referrals.html">Invite friends and earn coins</a></p></section>
        </div>
        <section class="km-card"><h2>Request a withdrawal</h2>${withdrawalForm(wallet.balanceCoins)}</section>
        <section class="km-card"><h2>Withdrawal history</h2>${withdrawals.error ? errorBox(withdrawals.error, 'earnings') : withdrawalRows(listOf(withdrawals, 'withdrawals'))}</section>
        <section class="km-card"><h2>Earning transactions</h2>${transactionRows(earningTxs)}</section>`;
      bindWithdrawalForm(host, () => renderEarnings(host));
    } catch (error) { host.innerHTML = head + errorBox(error, 'earnings'); }
  }

  async function renderReferrals(host) {
    const head = hero('Referrals', 'Invite friends', 'Share KindMeet and earn coins when friends join.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('referrals'); return; }
    host.innerHTML = head + loading;
    try {
      const data = await api('/api/referrals/me');
      const referrals = listOf(data, 'referrals');
      host.innerHTML = `${head}
        <section class="km-card"><h2>Your referral code</h2>
          <div class="km-code-box"><span class="km-code">${esc(data.code || '—')}</span>
          ${data.code ? `<button class="btn btn-soft" type="button" data-km-copy="${esc(data.code)}">Copy code</button>` : ''}</div>
          ${data.link ? `<p class="km-link-text">${esc(data.link)}</p><div class="km-actions"><button class="btn btn-primary" type="button" data-km-copy="${esc(data.link)}">Copy invite link</button></div>` : ''}
        </section>
        <div class="km-grid">
          <section class="km-card"><span class="km-stat-label">Friends joined</span><div class="km-stat-value">${referrals.length}</div></section>
          <section class="km-card"><span class="km-stat-label">Coins earned</span><div class="km-stat-value">${esc(coins(data.earningsCoins))}</div></section>
        </div>
        <section class="km-card"><h2>Your referrals</h2>
          ${referrals.length ? `<div class="km-list">${referrals.map((r) => `<div class="km-row"><div><b>${esc(r.displayName || r.name || r.email || 'KindMeet member')}</b><p>${esc(when(r.createdAt || r.joinedAt))}</p></div><span class="km-chip">${esc(r.status || 'joined')}</span></div>`).join('')}</div>`
            : emptyRow('No referrals yet. Share your invite link to get started.')}
        </section>`;
    } catch (error) { host.innerHTML = head + errorBox(error, 'referrals'); }
  }

  async function renderNotifications(host) {
    const head = hero('Notifications', 'Notifications', 'Matches, likes, messages and account updates.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('notifications'); return; }
    host.innerHTML = head + loading;
    try {
      const notifications = listOf(await api('/api/notifications'), 'notifications');
      const unread = notifications.filter((n) => !n.read && !n.readAt).length;
      host.innerHTML = `${head}<section class="km-card">
        <div class="km-actions" style="justify-content:space-between;margin:0 0 14px">
          <span class="km-chip">${unread} unread</span>
          ${unread ? '<button class="btn btn-soft" type="button" data-km-read-all>Mark all as read</button>' : ''}
        </div>
        ${notifications.length ? notifications.map((n) => {
          const isUnread = !n.read && !n.readAt;
          return `<article class="km-notif${isUnread ? ' unread' : ''}"><span class="km-notif-icon">${icon('bell', 18)}</span>
            <div class="km-notif-body"><h3>${esc(n.title || 'KindMeet update')}</h3><p>${esc(n.body || n.message || '')}</p>
            <p class="muted small">${esc(when(n.createdAt))}</p>
            ${isUnread && n.id ? `<button class="btn btn-soft btn-sm" type="button" data-km-read="${esc(n.id)}">Mark as read</button>` : ''}</div>
            ${isUnread ? '<span class="km-dot" aria-label="Unread"></span>' : ''}</article>`;
        }).join('') : emptyRow('No notifications yet. Matches, likes and messages will appear here.')}
      </section>`;
      host.querySelector('[data-km-read-all]')?.addEventListener('click', async (event) => {
        event.target.disabled = true;
        try { await api('/api/notifications/read-all', { method: 'POST' }); await renderNotifications(host); }
        catch (error) { toast(messageFor(error), 'error'); event.target.disabled = false; }
      });
      host.querySelectorAll('[data-km-read]').forEach((button) => button.addEventListener('click', async () => {
        button.disabled = true;
        try { await api(`/api/notifications/${encodeURIComponent(button.dataset.kmRead)}/read`, { method: 'POST' }); await renderNotifications(host); }
        catch (error) { toast(messageFor(error), 'error'); button.disabled = false; }
      }));
    } catch (error) { host.innerHTML = head + errorBox(error, 'notifications'); }
  }

  function renderSecurity(host) {
    const head = hero('Security Centre', 'Security Centre', 'Password and account controls.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('security'); return; }
    host.innerHTML = `${head}
      <section class="km-card"><h2>Change password</h2>
        <form id="km-change-password">
          <div class="km-field"><label for="km-current-password">Current password</label>
            <input class="input" id="km-current-password" name="currentPassword" type="password" autocomplete="current-password" required></div>
          <div class="km-field"><label for="km-new-password">New password</label>
            <input class="input" id="km-new-password" name="newPassword" type="password" autocomplete="new-password" minlength="12" required>
            <small class="muted">At least 12 characters.</small></div>
          <div class="km-field"><label for="km-confirm-password">Confirm new password</label>
            <input class="input" id="km-confirm-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="12" required></div>
          <button class="btn btn-primary" type="submit">Change password</button>
          <div data-status class="notice" role="status"></div>
        </form></section>
      <section class="km-card" id="blocked"><h2>Blocked members</h2>
        ${unavailable('Blocking is not available yet', 'In-app blocking and reporting are not available yet, so there is no blocked-members list to show. If someone makes you uncomfortable, stop replying and email safety@kindmeet.app.')}
        <div class="km-actions"><a class="btn btn-outline" href="safety.html">Visit the Safety Centre</a></div></section>
      <section class="km-card km-danger-zone"><h2>Delete account</h2>
        <p class="muted">Deleting your account is permanent. Your profile, matches and messages will be removed.</p>
        <form id="km-delete-account">
          <div class="km-field"><label for="km-delete-password">Your password</label>
            <input class="input" id="km-delete-password" name="password" type="password" autocomplete="current-password" required></div>
          <div class="km-field"><label for="km-delete-confirm">Type DELETE to confirm</label>
            <input class="input" id="km-delete-confirm" name="confirm" autocomplete="off" required></div>
          <button class="btn btn-danger" type="submit">Delete my account</button>
          <div data-status class="notice" role="status"></div>
        </form></section>`;
    host.querySelector('#km-change-password').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target; const status = form.querySelector('[data-status]');
      const data = Object.fromEntries(new FormData(form).entries());
      if (data.newPassword !== data.confirmPassword) { status.textContent = 'The new passwords do not match.'; status.className = 'notice error'; return; }
      const button = form.querySelector('button[type=submit]'); button.disabled = true;
      try {
        await api('/api/account/change-password', { method: 'POST', body: JSON.stringify({ currentPassword: data.currentPassword, newPassword: data.newPassword }) });
        form.reset(); status.textContent = 'Your password has been changed.'; status.className = 'notice';
        toast('Password changed.', 'success');
      } catch (error) { status.textContent = messageFor(error); status.className = 'notice error'; }
      finally { button.disabled = false; }
    });
    host.querySelector('#km-delete-account').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target; const status = form.querySelector('[data-status]');
      const data = Object.fromEntries(new FormData(form).entries());
      if (data.confirm !== 'DELETE') { status.textContent = 'Type DELETE exactly to confirm account deletion.'; status.className = 'notice error'; return; }
      const button = form.querySelector('button[type=submit]'); button.disabled = true;
      try {
        await api('/api/account', { method: 'DELETE', body: JSON.stringify({ password: data.password }) });
        if (typeof state !== 'undefined') { state.accessToken = null; state.user = null; }
        localStorage.removeItem('kindmeet_session');
        toast('Your account has been deleted.', 'success');
        location.href = 'index.html';
      } catch (error) { status.textContent = messageFor(error); status.className = 'notice error'; button.disabled = false; }
    });
  }

  function renderHelp(host) {
    const items = typeof faqs !== 'undefined' ? faqs : [];
    host.innerHTML = `${hero('Help Centre', 'How can we help?', 'Answers about accounts, safety, payments and privacy.')}
      <section class="km-card">
        <div class="km-field"><label for="km-help-search">Search help</label>
          <input class="input km-search" id="km-help-search" type="search" placeholder="Search questions…" autocomplete="off"></div>
        <div>${items.map((item) => `<details class="km-faq" data-km-faq><summary>${esc(item.q)}</summary><div class="km-faq-body">${esc(item.a)}</div></details>`).join('')}
        <div class="km-empty" id="km-help-empty" hidden>No help articles match that search.</div></div>
      </section>
      <section class="km-card"><h2>Contact KindMeet</h2>
        <p class="muted">Email <a href="mailto:support@kindmeet.app">support@kindmeet.app</a> for account help, or
        <a href="mailto:safety@kindmeet.app">safety@kindmeet.app</a> for urgent safety concerns.</p>
        <div class="km-actions"><a class="btn btn-outline" href="contact.html">Contact page</a>
        <a class="btn btn-soft" href="safety.html">Safety Centre</a></div></section>`;
    host.querySelector('#km-help-search').addEventListener('input', (event) => {
      const term = event.target.value.trim().toLowerCase();
      let visible = 0;
      host.querySelectorAll('[data-km-faq]').forEach((item) => {
        const show = !term || item.textContent.toLowerCase().includes(term);
        item.hidden = !show; if (show) visible += 1;
      });
      host.querySelector('#km-help-empty').hidden = visible > 0;
    });
  }

  /* Membership / premium plans from public config + current subscription */
  function planCard(plan, currentPlanId) {
    const interval = plan.interval || plan.billingPeriod || plan.period || '';
    const perks = plan.features || plan.perks || [];
    const isCurrent = currentPlanId && String(currentPlanId) === String(plan.id);
    return `<article class="card plan${plan.popular ? ' popular' : ''}${isCurrent ? ' selected' : ''}">
      ${plan.popular ? '<span class="plan-flag">Most popular</span>' : ''}
      <h3>${esc(plan.name || 'KindMeet plan')}</h3><p class="muted">${esc(plan.description || plan.tagline || '')}</p>
      <div class="price"><b>${esc(money(plan.price ?? plan.priceUsd ?? plan.amount, plan.currency || 'USD'))}</b><span>${esc(interval ? `per ${interval}` : '')}</span></div>
      ${Array.isArray(perks) && perks.length ? `<ul class="check-list">${perks.map((perk) => `<li>${esc(perk)}</li>`).join('')}</ul>` : ''}
      ${isCurrent ? '<p class="notice">This is your current plan.</p>' : checkoutHost('premium', plan.id)}
    </article>`;
  }

  async function hydratePlans() {
    const plansHost = document.getElementById('plans');
    const subscriptionHost = document.getElementById('subscription-panel');
    if (!plansHost && !subscriptionHost) return;
    try {
      const [config, mine] = await Promise.all([
        publicConfig(),
        isSignedIn() ? api('/api/subscriptions/me').catch((error) => ({ error })) : Promise.resolve(null),
      ]);
      const subscription = mine && !mine.error ? (mine.subscription ?? mine) : null;
      const hasSubscription = subscription && (subscription.planId || subscription.plan || subscription.status);
      if (subscriptionHost) {
        if (!isSignedIn()) {
          subscriptionHost.innerHTML = '<h2>Your subscription</h2><p class="muted">Sign in to see your current plan.</p><a class="btn btn-primary" href="login.html?next=membership.html">Sign in</a>';
        } else if (mine.error) {
          subscriptionHost.innerHTML = `<h2>Your subscription</h2>${errorBox(mine.error, 'membership')}`;
        } else if (hasSubscription) {
          subscriptionHost.innerHTML = `<h2>Your subscription</h2>
            <p><b>${esc(subscription.plan?.name || subscription.planName || subscription.planId || 'KindMeet plan')}</b>
            <span class="km-chip">${esc(subscription.status || 'active')}</span></p>
            ${subscription.currentPeriodEnd || subscription.endsAt ? `<p class="muted">Current period ends ${esc(when(subscription.currentPeriodEnd || subscription.endsAt))}.</p>` : ''}
            ${subscription.status !== 'cancelled' ? '<button class="btn btn-outline" type="button" data-km-cancel-subscription>Cancel subscription</button>' : '<p class="muted">Your subscription is cancelled and will not renew.</p>'}
            <div data-status class="notice" role="status"></div>`;
          subscriptionHost.querySelector('[data-km-cancel-subscription]')?.addEventListener('click', async (event) => {
            event.target.disabled = true;
            try {
              await api('/api/subscriptions/cancel', { method: 'POST' });
              toast('Subscription cancelled. It stays active until the end of the current period.', 'success');
              await hydratePlans();
            } catch (error) {
              const status = subscriptionHost.querySelector('[data-status]');
              status.textContent = messageFor(error); status.className = 'notice error';
              event.target.disabled = false;
            }
          });
        } else {
          subscriptionHost.innerHTML = '<h2>Your subscription</h2><p class="muted">You are on the free plan. Choose a paid plan below to upgrade.</p>';
        }
      }
      if (plansHost) {
        const plans = listOf(config, 'plans');
        plansHost.innerHTML = plans.length
          ? plans.map((plan) => planCard(plan, subscription?.planId || subscription?.plan?.id)).join('')
          : unavailable('Plans unavailable', 'No membership plans are configured right now. The free plan remains available.');
        await mountPayPalCheckouts(config, hydratePlans);
      }
    } catch (error) {
      if (plansHost) plansHost.innerHTML = errorBox(error, 'membership');
      if (subscriptionHost) subscriptionHost.innerHTML = `<h2>Your subscription</h2>${errorBox(error, 'membership')}`;
    }
  }

  /* Admin console (role-gated by the API; 403 shows an honest denial) */
  function genericTable(rows, emptyText) {
    if (!rows.length) return emptyRow(emptyText);
    const columns = [...new Set(rows.flatMap((row) => Object.keys(row || {})))].slice(0, 6);
    const cell = (value) => (value == null ? '' : typeof value === 'object' ? JSON.stringify(value).slice(0, 120) : String(value).slice(0, 160));
    return `<div class="km-table-wrap"><table class="km-table"><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${columns.map((c) => `<td>${esc(cell(row?.[c]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  async function renderAdmin(host) {
    const head = hero('Admin', 'KindMeet admin', 'Operations console for authorised KindMeet staff.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('admin/index'); return; }
    const role = getSession()?.role || (typeof state !== 'undefined' ? state.user?.role : '');
    if (role && !/admin/i.test(role)) {
      host.innerHTML = head + unavailable('Admin access required', 'Your account does not have admin access. If you believe this is a mistake, contact the KindMeet team.');
      return;
    }
    host.innerHTML = head + loading;
    const sections = [
      ['Users', '/api/admin/users', 'users'], ['Reports', '/api/admin/reports', 'reports'],
      ['Transactions', '/api/admin/transactions', 'transactions'],
      ['Subscriptions', '/api/admin/subscriptions', 'subscriptions'],
      ['Withdrawals', '/api/admin/withdrawals', 'withdrawals'],
    ];
    try {
      const stats = await api('/api/admin/stats');
      const results = await Promise.all(sections.map(async ([title, path, key]) => {
        try { return { title, rows: listOf(await api(path), key) }; }
        catch (error) { return { title, error }; }
      }));
      const statEntries = Object.entries(stats?.stats || stats || {}).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v));
      host.innerHTML = `${head}
        <section class="km-card"><h2>Overview</h2>
          ${statEntries.length ? `<div class="km-grid">${statEntries.map(([key, value]) => `<div><span class="km-stat-label">${esc(key.replace(/([A-Z])/g, ' $1'))}</span><div class="km-stat-value">${esc(value)}</div></div>`).join('')}</div>` : emptyRow('No statistics returned.')}
        </section>
        ${results.map(({ title, rows, error }) => `<section class="km-card"><h2>${esc(title)}</h2>${error ? errorBox(error, 'admin/index') : genericTable(rows, `No ${title.toLowerCase()} returned.`)}</section>`).join('')}`;
    } catch (error) {
      host.innerHTML = head + (error.status === 403
        ? unavailable('Admin access required', 'Your account does not have admin access. If you believe this is a mistake, contact the KindMeet team.')
        : errorBox(error, 'admin/index'));
    }
  }

  const RENDERERS = {
    wallet: renderWallet, earnings: renderEarnings, referrals: renderReferrals,
    notifications: renderNotifications, security: renderSecurity, help: renderHelp, admin: renderAdmin,
  };
  let rendering = false;
  async function renderAccountPage() {
    if (rendering) return;
    const placeholder = document.querySelector('[data-premium-placeholder], [data-admin-placeholder]');
    if (placeholder && RENDERERS[page]) {
      rendering = true;
      const host = document.createElement('div');
      host.className = 'km-premium';
      host.dataset.kmAccountPage = page;
      placeholder.replaceWith(host);
      try { await RENDERERS[page](host); } finally { rendering = false; }
      return;
    }
    if (['membership', 'premium'].includes(page)) {
      const plansHost = document.getElementById('plans');
      if (plansHost && plansHost.dataset.kmHydrated !== '1') {
        plansHost.dataset.kmHydrated = '1';
        await hydratePlans();
      }
    }
  }

  document.addEventListener('click', async (event) => {
    const copy = event.target.closest('[data-km-copy]');
    if (copy) {
      try { await navigator.clipboard.writeText(copy.dataset.kmCopy); toast('Copied.', 'success'); }
      catch { toast('Copy failed — please copy it manually.', 'error'); }
    }
    if (event.target.closest('[data-km-retry]')) {
      const host = document.querySelector('[data-km-account-page]');
      if (host && RENDERERS[page]) RENDERERS[page](host);
      else if (['membership', 'premium'].includes(page)) hydratePlans();
    }
  });

  let queued = false;
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; renderAccountPage(); }); } };
  schedule();
  const appRoot = document.getElementById('app');
  if (appRoot) new MutationObserver(schedule).observe(appRoot, { childList: true, subtree: true });
  window.addEventListener('kindmeet:language', schedule);
  window.addEventListener('kindmeet:rendered', schedule);
})();
