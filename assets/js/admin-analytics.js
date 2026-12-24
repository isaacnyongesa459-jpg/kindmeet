/*
 * Phase D Super Admin analytics UI. Loaded on every page like the other
 * account layers but only ever mounted from the private /admin console
 * (premium.js renderAdmin); no member page links to or renders it.
 * Every number comes from /api/admin/analytics/* (real database
 * records, role-filtered server-side). Sections the caller's role may
 * not see are simply not fetched — and the API would 403 them anyway.
 */
(() => {
  'use strict';
  if (document.body?.dataset.page !== 'admin') return;
  const esc = (v) => escapeHtml(v ?? '');
  const num = (v) => Number(v || 0).toLocaleString();
  const usd = (v) => `USD ${Number(v || 0).toFixed(2)}`;
  const when = (v) => {
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleString() : '';
  };
  const day = (v) => (v ? String(v).slice(0, 10) : '');

  let activityTimer = null;
  const stopActivityTimer = () => {
    if (activityTimer) { clearInterval(activityTimer); activityTimer = null; }
  };

  const card = (label, value, sub = '') => `<div class="km-an-card">
      <span class="km-stat-label">${esc(label)}</span>
      <div class="km-an-value">${esc(value)}</div>
      ${sub ? `<div class="km-stat-sub">${esc(sub)}</div>` : ''}
    </div>`;
  const grid = (cards) => `<div class="km-an-grid">${cards.join('')}</div>`;
  const section = (id, title, body, note = '') => `<section class="km-card km-an-section" id="${id}">
      <h2>${esc(title)}</h2>
      ${note ? `<p class="muted small">${esc(note)}</p>` : ''}
      ${body}
    </section>`;
  const table = (headers, rows, emptyText) => (rows.length
    ? `<div class="km-an-tablewrap"><table class="km-an-table"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
       <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<div class="km-empty">${esc(emptyText)}</div>`);
  // Minimal bar series (real values; title carries the exact number).
  const bars = (series, format = num) => {
    if (!series?.length) return '';
    const max = Math.max(...series.map((d) => Math.abs(Number(d.value) || 0)), 1);
    return `<div class="km-an-bars" role="img" aria-label="Daily series, latest ${esc(series[series.length - 1].date)}: ${esc(format(series[series.length - 1].value))}">
      ${series.map((d) => `<span class="km-an-bar" title="${esc(d.date)}: ${esc(format(d.value))}" style="height:${Math.max(4, Math.round((Math.abs(Number(d.value) || 0) / max) * 100))}%"></span>`).join('')}
    </div><p class="muted small">${esc(series[0].date)} → ${esc(series[series.length - 1].date)} (UTC)</p>`;
  };

  function overviewHtml(data) {
    if (!data) return '';
    const parts = [];
    if (data.users) {
      const u = data.users;
      parts.push(section('admin-overview-users', 'Dashboard overview — users', grid([
        card('Total registered users', num(u.total), 'excluding deleted accounts'),
        card('Registered today', num(u.registeredToday), 'UTC day'),
        card('New this week', num(u.last7Days), 'last 7 days'),
        card('New this month', num(u.last30Days), 'last 30 days'),
        card('Online now', num(u.online), 'live connection or seen in last 15 minutes'),
        card('Active accounts', num(u.active)),
        card('Verified badge', num(u.verified)),
        card('Unverified', num(u.unverified)),
        card('Email verified', num(u.emailVerified)),
        card('Suspended', num(u.suspended)),
        card('Banned', num(u.banned)),
        card('Premium', num(u.premium)),
        card('Free', num(u.free), 'active, not premium'),
      ])));
    }
    if (data.finance) {
      const f = data.finance;
      const e = f.earnedRevenue;
      parts.push(section('admin-overview-finance', 'Dashboard overview — revenue',
        grid([
          card('Earned revenue (total)', usd(e.total.netUsd), 'verified coins + premium, net of refunds'),
          card('Earned today', usd(e.today.netUsd)),
          card('Earned this week', usd(e.last7Days.netUsd), 'last 7 days'),
          card('Earned this month', usd(e.last30Days.netUsd), 'last 30 days'),
          card('Earned in range', usd(e.inRange.netUsd)),
          card('Received (all payments)', usd(f.receivedAllPayments.netUsd), 'includes wallet deposits'),
          card('Deposits received', usd(f.depositsReceived.netUsd), 'member liabilities, not earnings'),
          card('Pending payments', `${num(f.pendingPayments.count)} · ${usd(f.pendingPayments.amountUsd)}`, 'not yet verified'),
          card('Pending withdrawals', `${num(f.withdrawals.pending.count)} · ${num(f.withdrawals.pending.coins)} coins`),
          card('Paid withdrawals', `${num(f.withdrawals.paid.count)} · ${num(f.withdrawals.paid.coins)} coins`),
        ]),
        'Revenue counts verified payments only (COMPLETED / PARTIALLY_REFUNDED), net of refunds. Pending payments are never revenue.'));
    }
    if (data.engagement) {
      const g = data.engagement;
      parts.push(section('admin-overview-engagement', 'Dashboard overview — engagement', grid([
        card('DAU', num(g.dau), 'active last 24 hours'),
        card('WAU', num(g.wau), 'active last 7 days'),
        card('MAU', num(g.mau), 'active last 30 days'),
        card('Matches', num(g.matches.total), `${num(g.matches.inRange)} in range · ${num(g.matches.active)} active`),
        card('Messages', num(g.messages.total), `${num(g.messages.inRange)} in range · ${num(g.messages.today)} today`),
        card('Gifts', num(g.gifts.total), `${num(g.gifts.inRange)} in range · ${num(g.gifts.coinsInRange)} coins`),
        card('Swipes in range', num(g.swipes.inRange), `${num(g.swipes.likesInRange)} likes/super likes`),
      ]), 'DAU/WAU/MAU are distinct accounts by lastActiveAt (updated on authenticated activity, throttled).'));
    }
    if (data.safety) {
      const s = data.safety;
      parts.push(section('admin-overview-safety', 'Dashboard overview — safety', grid([
        card('Open reports', num(s.reports.open)),
        card('Under review', num(s.reports.underReview)),
        card('Resolved', num(s.reports.resolved)),
        card('Dismissed', num(s.reports.dismissed)),
        card('Reports in range', num(s.reports.inRange)),
        card('Blocks in range', num(s.blocksInRange)),
      ])));
    }
    if (data.referrals || data.game) {
      const cards = [];
      if (data.referrals) {
        cards.push(
          card('Referred users', num(data.referrals.referredUsers), `${num(data.referrals.referredInRange)} in range`),
          card('Referral rewards', `${num(data.referrals.rewards.count)} · ${num(data.referrals.rewards.coins)} coins`),
        );
      }
      if (data.game) {
        cards.push(
          card('Game participants', num(data.game.participants), `${num(data.game.activeInRange)} active in range`),
          card('Game rewards in range', `${num(data.game.rewardsInRange.gameCoins)} game coins`, 'separate from wallet'),
          card('Task rewards in range', `${num(data.game.taskRewardsInRange.gameCoins)} game coins`, `${num(data.game.taskRewardsInRange.approved)} approved`),
          card('Pending game tasks', num(data.game.pendingTaskSubmissions)),
        );
      }
      parts.push(section('admin-overview-growth', 'Dashboard overview — referrals & game', grid(cards)));
    }
    return parts.join('');
  }

  function registrationsHtml(data, filters) {
    if (!data) return '';
    const rows = (data.users || []).map((u) => [
      day(u.createdAt), u.displayName || '', u.email, u.country || 'Unknown',
      u.city || '', u.status, u.verified ? 'Verified' : '—',
      u.premium ? 'Premium' : 'Free', u.referred ? 'Yes' : 'No',
      u.lastActiveAt ? when(u.lastActiveAt) : 'never',
    ]);
    return section('admin-registrations', 'Registration analytics', `
      <form id="km-an-reg-filters" class="km-an-filters">
        <label>Search <input class="input" name="search" value="${esc(filters.search || '')}" placeholder="email or name"></label>
        <label>Country <input class="input" name="country" value="${esc(filters.country || '')}" placeholder="e.g. Kenya"></label>
        <label>Status <select class="select" name="status">
          ${['', 'ACTIVE', 'SUSPENDED', 'BANNED', 'DELETED'].map((s) => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${s || 'All'}</option>`).join('')}
        </select></label>
        <label>Verified <select class="select" name="verified">
          <option value="" ${!filters.verified ? 'selected' : ''}>All</option>
          <option value="true" ${filters.verified === 'true' ? 'selected' : ''}>Verified</option>
          <option value="false" ${filters.verified === 'false' ? 'selected' : ''}>Not verified</option>
        </select></label>
        <button class="btn btn-soft btn-sm" type="submit">Apply filters</button>
        <button class="btn btn-outline btn-sm" type="button" data-an-export="registrations">Export CSV</button>
      </form>
      <p class="muted small">${num(data.total)} registrations match in range${data.seriesTruncated ? ' (series truncated at 20,000 rows)' : ''}.</p>
      ${bars(data.series)}
      ${table(['Date', 'Name', 'Email', 'Country', 'City', 'Status', 'Badge', 'Plan', 'Referred', 'Last active'], rows, 'No registrations match these filters.')}`,
    'Search and filters run on the server against real accounts.');
  }

  function subscriptionsHtml(data) {
    if (!data) return '';
    const rows = (data.recent || []).map((s) => [
      day(s.createdAt), s.displayName || '', s.email || '', s.country || '',
      s.planId, s.status, day(s.currentPeriodEnd),
    ]);
    return section('admin-subscriptions', 'Subscription monitoring', `
      ${grid([
        card('Active subscriptions', num(data.active)),
        card('Premium users', num(data.premiumUsers)),
        card('Premium share', data.premiumShareOfActive === null ? '—' : `${Math.round(data.premiumShareOfActive * 100)}%`, 'of active accounts'),
        card('Expiring in 7 days', num(data.expiringWithin7Days)),
        card('Expiring in 30 days', num(data.expiringWithin30Days)),
        card('New in range', num(data.newInRange)),
        ...Object.entries(data.byStatus || {}).map(([status, count]) => card(`Status ${status}`, num(count))),
        ...(data.activeByPlan || []).map((p) => card(`Plan ${p.planId}`, num(p.active), 'active')),
      ])}
      <div class="km-actions"><button class="btn btn-outline btn-sm" type="button" data-an-export="subscriptions">Export CSV</button></div>
      <h3>Recent subscriptions</h3>
      ${table(['Created', 'Name', 'Email', 'Country', 'Plan', 'Status', 'Period ends'], rows, 'No subscriptions yet.')}`);
  }

  function financialHtml(data) {
    if (!data) return '';
    const providerRows = (data.byProvider || []).map((p) => [
      p.provider, num(p.receivedCount), usd(p.receivedGrossUsd), usd(p.refundsUsd),
      usd(p.receivedNetUsd), `${num(p.pendingCount)} · ${usd(p.pendingUsd)}`,
      num(p.failedCount), num(p.fullyRefundedCount),
    ]);
    const kindRows = (data.byKind || []).map((p) => [
      p.kind, num(p.receivedCount), usd(p.receivedNetUsd),
      `${num(p.pendingCount)} · ${usd(p.pendingUsd)}`, usd(p.refundsUsd),
    ]);
    const l = data.liabilities || {};
    return section('admin-financial', 'Financial analytics', `
      <h3>By provider — received vs pending vs refunds</h3>
      ${table(['Provider', 'Received #', 'Gross', 'Refunds', 'Net received', 'Pending', 'Failed', 'Fully refunded'], providerRows, 'No payments recorded yet.')}
      <h3>By kind</h3>
      ${table(['Kind', 'Received #', 'Net received', 'Pending', 'Refunds'], kindRows, 'No payments recorded yet.')}
      <h3>Liabilities (owed to members — not revenue)</h3>
      ${grid([
        card('Wallet USD outstanding', usd((l.walletUsdCentsOutstanding || 0) / 100)),
        card('Pending deposits', usd((l.pendingDepositUsdCents || 0) / 100)),
        card('Coins outstanding', num(l.coinsOutstanding)),
        card('Pending withdrawals', `${num(l.pendingWithdrawals)} · ${num(l.pendingWithdrawalCoins)} coins`),
        card('Game coins outstanding', num(l.gameCoinsOutstanding), 'separate from wallet USD'),
      ])}
      <h3>Earned revenue per day (range)</h3>
      ${bars(data.earnedSeries, usd)}
      <div class="km-actions">
        <button class="btn btn-outline btn-sm" type="button" data-an-export="payments">Export payments CSV</button>
        <button class="btn btn-outline btn-sm" type="button" data-an-export="withdrawals">Export withdrawals CSV</button>
      </div>`,
    'Received = verified payments net of refunds. Wallet balances are member liabilities; deposits received are not earnings.');
  }

  function engagementHtml(data) {
    if (!data) return '';
    const g = data.engagement || {};
    return section('admin-engagement', 'Engagement', `
      ${grid([
        card('DAU', num(g.dau)), card('WAU', num(g.wau)), card('MAU', num(g.mau)),
        card('DAU/MAU', g.dauMauRatio === null || g.dauMauRatio === undefined ? '—' : `${Math.round(g.dauMauRatio * 100)}%`),
        card('Active today', num(g.activeToday), 'UTC day'),
      ])}
      <h3>Registrations per day</h3>${bars(data.series?.registrations)}
      <h3>Messages per day</h3>${bars(data.series?.messages)}
      <h3>Matches per day</h3>${bars(data.series?.matches)}
      <h3>Swipes per day</h3>${bars(data.series?.swipes)}`,
    data.note || '');
  }

  function geographyHtml(data) {
    if (!data) return '';
    const rows = (data.countries || []).map((c) => [
      c.country, num(c.users),
      c.share === null ? '—' : `${Math.round(c.share * 1000) / 10}%`,
      num(c.premiumUsers), num(c.newInRange),
    ]);
    rows.push(['Unknown', num(data.unknownCountry), '—', '—', '—']);
    return section('admin-geography', 'Geographic analytics', `
      ${table(['Country', 'Users', 'Share', 'Premium', 'New in range'], rows, 'No profile countries recorded yet.')}
      <div class="km-actions"><button class="btn btn-outline btn-sm" type="button" data-an-export="geography">Export CSV</button></div>`,
    'Country is the member-entered profile country; accounts without one count as Unknown.');
  }

  function activityHtml(data) {
    const rows = (data?.events || []).map((e) => `<article class="km-row">
        <div><b>${esc(e.title)}</b>
        <p class="muted small">${esc(when(e.at))}${e.detail ? ` · ${esc(e.detail)}` : ''}</p></div>
        <span class="km-chip">${esc(e.type.replace(/_/g, ' '))}</span>
      </article>`).join('');
    return `<div class="km-list" data-an-activity-list>${rows || '<div class="km-empty">No recent activity for your role yet.</div>'}</div>`;
  }

  async function downloadCsv(dataset, query) {
    const path = `/api/admin/analytics/export/${dataset}?${query}`;
    const attempt = () => fetch(`${API_BASE}${path}`, {
      headers: { Authorization: `Bearer ${state.accessToken}` },
      credentials: 'include',
    });
    let response = await attempt();
    if (response.status === 401 && typeof refreshAccessToken === 'function') {
      await refreshAccessToken();
      response = await attempt();
    }
    if (!response.ok) throw new Error(`Export failed (${response.status})`);
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kindmeet-${dataset}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  async function mount(host, adminRole) {
    if (!host) return;
    stopActivityTimer();
    const can = (...roles) => roles.includes(adminRole);
    const state2 = { days: '30', from: '', to: '', regFilters: {} };
    const rangeQuery = () => {
      const params = new URLSearchParams();
      if (state2.from && state2.to) { params.set('from', state2.from); params.set('to', state2.to); }
      else params.set('days', state2.days);
      return params.toString();
    };
    const regQuery = () => {
      const params = new URLSearchParams(rangeQuery());
      for (const [key, value] of Object.entries(state2.regFilters)) {
        if (value) params.set(key, value);
      }
      return params.toString();
    };
    const fetchOr = (path) => api(path).catch(() => null);

    async function load() {
      host.innerHTML = '<section class="km-card"><h2>Analytics</h2><p class="muted">Loading real platform numbers…</p></section>';
      const q = rangeQuery();
      const [overview, registrations, subscriptions, financial, engagement, geography, activity] =
        await Promise.all([
          fetchOr(`/api/admin/analytics/overview?${q}`),
          can('SUPER_ADMIN', 'MODERATOR', 'SUPPORT') ? fetchOr(`/api/admin/analytics/registrations?${regQuery()}`) : null,
          can('SUPER_ADMIN', 'FINANCE') ? fetchOr(`/api/admin/analytics/subscriptions?${q}`) : null,
          can('SUPER_ADMIN', 'FINANCE') ? fetchOr(`/api/admin/analytics/financial?${q}`) : null,
          can('SUPER_ADMIN', 'MODERATOR', 'SUPPORT') ? fetchOr(`/api/admin/analytics/engagement?${q}`) : null,
          can('SUPER_ADMIN', 'MODERATOR', 'SUPPORT') ? fetchOr(`/api/admin/analytics/geography?${q}`) : null,
          fetchOr('/api/admin/analytics/activity?limit=50'),
        ]);
      if (!overview) {
        host.innerHTML = '<section class="km-card"><h2>Analytics</h2><p class="muted">Analytics could not be loaded from the server. No numbers are shown rather than estimated ones.</p></section>';
        return;
      }
      host.innerHTML = `
        <section class="km-card km-an-controls" id="admin-analytics-controls">
          <h2>Analytics</h2>
          <p class="muted small">Real database records only · generated ${esc(when(overview.generatedAt))} · day boundaries UTC · your role: ${esc(adminRole || '')}</p>
          <form id="km-an-range" class="km-an-filters">
            <label>Range <select class="select" name="days">
              ${[['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 365 days']]
                .map(([v, label]) => `<option value="${v}" ${state2.days === v && !state2.from ? 'selected' : ''}>${label}</option>`).join('')}
            </select></label>
            <label>From <input class="input" name="from" type="date" value="${esc(state2.from)}"></label>
            <label>To <input class="input" name="to" type="date" value="${esc(state2.to)}"></label>
            <button class="btn btn-primary btn-sm" type="submit">Apply date filter</button>
            <button class="btn btn-outline btn-sm" type="button" data-an-print>Print / Save PDF</button>
          </form>
          <div data-an-status class="notice" role="status"></div>
        </section>
        ${overviewHtml(overview)}
        <div data-an-registrations>${registrationsHtml(registrations, state2.regFilters)}</div>
        ${subscriptionsHtml(subscriptions)}
        ${financialHtml(financial)}
        ${engagementHtml(engagement)}
        ${geographyHtml(geography)}
        <section class="km-card km-an-section" id="admin-activity">
          <h2>Live activity</h2>
          <p class="muted small">Recent real events for your role. Message content and payout details are never shown.
            <span data-an-activity-updated>Updated ${esc(new Date().toLocaleTimeString())}</span></p>
          <div class="km-actions">
            <label class="km-an-toggle"><input type="checkbox" data-an-auto checked> Auto-refresh every 30 seconds</label>
            <button class="btn btn-soft btn-sm" type="button" data-an-refresh>Refresh now</button>
          </div>
          ${activityHtml(activity)}
        </section>`;
      bind();
    }

    async function refreshActivity() {
      const list = host.querySelector('[data-an-activity-list]');
      if (!list || !document.body.contains(host)) { stopActivityTimer(); return; }
      const data = await fetchOr('/api/admin/analytics/activity?limit=50');
      if (!data || !document.body.contains(host)) return;
      const holder = document.createElement('div');
      holder.innerHTML = activityHtml(data);
      list.replaceWith(holder.firstElementChild);
      const stamp = host.querySelector('[data-an-activity-updated]');
      if (stamp) stamp.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    }

    function bind() {
      host.querySelector('#km-an-range')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        state2.from = form.elements.from.value;
        state2.to = form.elements.to.value;
        state2.days = form.elements.days.value;
        if ((state2.from && !state2.to) || (!state2.from && state2.to)) {
          const status = host.querySelector('[data-an-status]');
          if (status) {
            status.textContent = 'Choose both From and To dates, or clear them to use the preset range.';
            status.className = 'notice error';
          }
          return;
        }
        stopActivityTimer();
        await load();
      });
      host.querySelector('[data-an-print]')?.addEventListener('click', () => window.print());
      host.querySelector('#km-an-reg-filters')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        state2.regFilters = {
          search: form.elements.search.value.trim(),
          country: form.elements.country.value.trim(),
          status: form.elements.status.value,
          verified: form.elements.verified.value,
        };
        const data = await fetchOr(`/api/admin/analytics/registrations?${regQuery()}`);
        const holder = host.querySelector('[data-an-registrations]');
        if (holder && data) { holder.innerHTML = registrationsHtml(data, state2.regFilters); bind(); }
      });
      host.querySelectorAll('[data-an-export]').forEach((button) => {
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const query = button.dataset.anExport === 'registrations' ? regQuery() : rangeQuery();
            await downloadCsv(button.dataset.anExport, query);
            if (typeof toast === 'function') toast('CSV export downloaded.', 'success');
          } catch (error) {
            if (typeof toast === 'function') toast(error.message || 'Export failed.', 'error');
          } finally { button.disabled = false; }
        });
      });
      host.querySelector('[data-an-refresh]')?.addEventListener('click', refreshActivity);
      const auto = host.querySelector('[data-an-auto]');
      const armTimer = () => {
        stopActivityTimer();
        if (auto?.checked) activityTimer = setInterval(refreshActivity, 30000);
      };
      auto?.addEventListener('change', armTimer);
      armTimer();
    }

    await load();
  }

  window.KMAdminAnalytics = { mount };
})();
