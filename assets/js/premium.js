/*
 * KindMeet account layer: unified USD wallet (PayPal deposit, send money,
 * buy coins / premium from wallet balance), earnings, referrals,
 * notifications, security, help, membership/premium and the admin console.
 * Everything reads/writes the real KindMeet API. There is no local balance,
 * inbox or account state: unconfigured endpoints (503) show an honest
 * unavailable state. PayPal orders are created and captured through the
 * backend; the browser never marks a payment, deposit or purchase
 * successful on its own. USD amounts are integer cents from the API.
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

  /* USD is integer cents in the API; format only at display time. */
  const usdCents = (cents, currency = 'USD') => {
    const value = Number(cents);
    return cents == null || !Number.isFinite(value) ? '—' : money(value / 100, currency || 'USD');
  };
  const signedUsdCents = (cents, currency = 'USD') => {
    const value = Number(cents);
    if (!Number.isFinite(value) || value === 0) return '';
    return `${value > 0 ? '+' : '−'}${usdCents(Math.abs(value), currency)}`;
  };
  const signedCoins = (value) => {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount === 0) return '';
    return `${amount > 0 ? '+' : '−'}${coins(Math.abs(amount))}`;
  };
  /* Catalogue prices: prefer explicit cents, fall back to dollar fields. */
  function priceCentsOf(item) {
    for (const key of ['priceUsdCents', 'amountUsdCents', 'priceCents', 'usdCents']) {
      const value = Number(item?.[key]);
      if (item?.[key] != null && Number.isFinite(value)) return Math.round(value);
    }
    for (const key of ['price', 'priceUsd', 'amount', 'amountUsd']) {
      const value = Number(item?.[key]);
      if (item?.[key] != null && Number.isFinite(value)) return Math.round(value * 100);
    }
    return null;
  }
  /* Wallet limits from public config; every field is optional and the
     server remains the authority that enforces them. */
  function walletLimits(config) {
    const wallet = config?.wallet || {};
    const limits = config?.walletLimits || config?.limits?.wallet || config?.limits || {};
    const deposit = wallet.deposit || limits.deposit || {};
    const transfer = wallet.transfer || wallet.transfers || limits.transfer || limits.transfers || {};
    const cents = (...values) => {
      for (const value of values) {
        const amount = Number(value);
        if (value != null && value !== '' && Number.isFinite(amount)) return Math.round(amount);
      }
      return null;
    };
    const dollars = (...values) => { const amount = cents(...values); return amount == null ? null : amount * 100; };
    return {
      minDepositUsdCents: cents(wallet.minDepositUsdCents, wallet.depositMinUsdCents, limits.minDepositUsdCents, deposit.minUsdCents, deposit.minCents) ?? dollars(wallet.minDepositUsd, deposit.minUsd),
      maxDepositUsdCents: cents(wallet.maxDepositUsdCents, wallet.depositMaxUsdCents, limits.maxDepositUsdCents, deposit.maxUsdCents, deposit.maxCents) ?? dollars(wallet.maxDepositUsd, deposit.maxUsd),
      minTransferUsdCents: cents(wallet.minTransferUsdCents, wallet.transferMinUsdCents, limits.minTransferUsdCents, transfer.minUsdCents, transfer.minCents) ?? dollars(wallet.minTransferUsd, transfer.minUsd),
      maxTransferUsdCents: cents(wallet.maxTransferUsdCents, wallet.transferMaxUsdCents, limits.maxTransferUsdCents, transfer.maxUsdCents, transfer.maxCents) ?? dollars(wallet.maxTransferUsd, transfer.maxUsd),
      withdrawalMinUsdCents: cents(wallet.withdrawalMinUsdCents, limits.withdrawalMinUsdCents) ?? 500,
      withdrawalMinCoins: cents(wallet.withdrawalMinCoins, limits.withdrawalMinCoins) ?? 250,
      buyCoinsMinUsdCents: cents(wallet.buyCoinsMinUsdCents, limits.buyCoinsMinUsdCents) ?? 50,
    };
  }
  const limitsText = (minCents, maxCents) => {
    if (minCents != null && maxCents != null) return `Between ${usdCents(minCents)} and ${usdCents(maxCents)}.`;
    if (minCents != null) return `Minimum ${usdCents(minCents)}.`;
    if (maxCents != null) return `Maximum ${usdCents(maxCents)}.`;
    return 'Limits are set by KindMeet and checked on the server.';
  };
  /* Parse a typed USD amount to integer cents without float rounding. */
  function parseUsdToCents(value) {
    const match = String(value ?? '').trim().match(/^(\d{1,9})(?:\.(\d{1,2}))?$/);
    if (!match) return null;
    return Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0') || 0);
  }
  function amountError(centsValue, minCents, maxCents, label) {
    if (centsValue == null || centsValue <= 0) return `Enter a ${label} amount in USD, for example 10 or 10.50.`;
    if (minCents != null && centsValue < minCents) return `The minimum ${label} is ${usdCents(minCents)}.`;
    if (maxCents != null && centsValue > maxCents) return `The maximum ${label} is ${usdCents(maxCents)}.`;
    return '';
  }
  const idempotencyKey = () => (window.crypto?.randomUUID
    ? window.crypto.randomUUID()
    : `km-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`);
  const WALLET_ERRORS = {
    INSUFFICIENT_BALANCE: 'Your wallet balance is not enough for this. Deposit more USD first — nothing was charged.',
    INSUFFICIENT_FUNDS: 'Your wallet balance is not enough for this. Deposit more USD first — nothing was charged.',
    RECIPIENT_NOT_FOUND: 'No member was found for that ID, referral code or email. Check it and try again.',
    USER_NOT_FOUND: 'No member was found for that ID, referral code or email. Check it and try again.',
    SELF_TRANSFER: 'You cannot send money to yourself.',
    CANNOT_TRANSFER_TO_SELF: 'You cannot send money to yourself.',
    AMOUNT_TOO_SMALL: 'That amount is below the minimum allowed.',
    AMOUNT_TOO_LARGE: 'That amount is above the maximum allowed.',
    LIMIT_EXCEEDED: 'That amount is above the limit allowed right now. Nothing was charged.',
    WITHDRAWAL_BELOW_MINIMUM: 'The minimum withdrawal is $5.00 (250 coins). Your balance has not changed.',
    BUY_COINS_BELOW_MINIMUM: 'The minimum coin purchase is $0.50. Nothing was charged.',
    PACKAGE_NOT_FOUND: 'That coin package is no longer available. Refresh the page to see current packages.',
    PLAN_NOT_FOUND: 'That plan is no longer available. Refresh the page to see current plans.',
    WALLET_NOT_FOUND: 'Your wallet could not be found. Please try again later.',
  };
  const walletError = (error) => WALLET_ERRORS[error?.message]
    || (error?.status === 404 ? WALLET_ERRORS.RECIPIENT_NOT_FOUND : messageFor(error));
  const humanType = (type) => String(type || 'Wallet transaction').replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());
  const statusChip = (status) => {
    if (!status) return '';
    const key = String(status).toLowerCase().replace(/[^a-z]+/g, '-');
    /* Ledger status COMPLETED reads as "Successful" to members. */
    const label = key === 'completed' ? 'Successful' : humanType(status);
    return `<span class="km-chip km-status-${esc(key)}">${esc(label)}</span>`;
  };
  const subscriptionExpiry = (sub) => sub?.expiresAt || sub?.currentPeriodEnd || sub?.endsAt || sub?.expiry || sub?.validUntil || '';
  const flashHtml = (flash) => (flash?.text
    ? `<div class="notice${flash.kind === 'error' ? ' error' : ''}" role="status">${esc(flash.text)}</div>` : '');
  const payPalFlash = (info) => {
    if (info?.status === 'pending') return { kind: 'pending', text: 'PayPal approved the payment and KindMeet is still confirming it. It will appear in your wallet history once confirmed — please do not pay again.' };
    return { kind: 'success', text: info?.kind === 'deposit'
      ? 'Deposit confirmed by KindMeet and added to your wallet balance below.'
      : 'Payment confirmed by KindMeet. Your updated wallet and plan are shown below.' };
  };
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
  const publicConfig = (timeoutMs) => (window.KindMeet?.getPublicConfig
    ? window.KindMeet.getPublicConfig(timeoutMs)
    : api('/api/config/public', timeoutMs ? { timeoutMs } : {}));

  /* Bounded wake-up loading for the wallet/earnings pages.
   * Root cause of the old indefinite "Loading…": rawApi's default timeout
   * is 90s, a 401 first detours through refreshAccessToken (itself a
   * cold-start retry of up to 90s), and renderWallet awaited wallet +
   * config + subscription together with no wallet-level timeout or
   * status. A sleeping Render API could therefore leave a generic
   * loading card up for minutes. Now the wallet fetch itself is capped:
   * 3 attempts x 15s (timeoutMs passed through api options, plus a race
   * so even a hanging token refresh cannot stretch an attempt) with a
   * 2s pause between network/timeout (status 0) failures only — HTTP
   * answers such as 401 are real answers and are never retried blindly.
   * Worst case is ~49s, then a friendly error with a Retry button that
   * re-runs the render in place. Never indefinite. */
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const boundedAttempt = (promise, timeoutMs) => Promise.race([
    promise,
    pause(timeoutMs).then(() => {
      const error = new Error('NETWORK_ERROR');
      error.status = 0;
      throw error;
    }),
  ]);
  const wakeLoading = (label) => `<div class="card panel km-wake-loading" role="status" aria-live="polite">
      <p class="km-wake-title">Loading your ${esc(label)}…</p>
      <p class="muted" data-km-load-status>Waking secure server… attempt 1 of 3</p>
      <p class="muted small">The secure server can sleep when idle, so the first request may take a little while.
        KindMeet retries automatically and stops after about a minute — you will not be left loading forever.</p>
    </div>`;
  async function fetchWalletWithWakeRetry(host) {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const status = host.querySelector('[data-km-load-status]');
      if (status) status.textContent = `Waking secure server… attempt ${attempt} of 3`;
      try {
        return await boundedAttempt(api('/api/wallet', { timeoutMs: 15000 }), 15000);
      } catch (error) {
        if (error?.status !== 0 || attempt === 3) throw error;
        if (status) status.textContent = `Waking secure server… attempt ${attempt + 1} of 3`;
        await pause(2000);
      }
    }
    throw Object.assign(new Error('NETWORK_ERROR'), { status: 0 });
  }
  function wakeErrorBox(error, label, retryAttr) {
    if (error?.status === 401 || error?.status === 503) return errorBox(error, label);
    const network = error?.status === 0;
    return `<div class="card panel km-wake-error" role="alert">
      <h3>We couldn't load your ${esc(label)} yet</h3>
      <p class="muted">${network
        ? 'The secure server did not respond after 3 attempts. It may still be waking up — your balance has not changed and nothing was charged. Check your connection and try again in a moment.'
        : esc(messageFor(error))}</p>
      <button class="btn btn-primary" type="button" ${retryAttr}>Retry</button>
    </div>`;
  }
  const bindWakeRetry = (host, retryAttr, rerun) => {
    host.querySelector(`[${retryAttr}]`)?.addEventListener('click', () => { rerun(); });
  };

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

  /* PayPal checkout hosts: deposit (typed amount), coins and premium
     (catalogue item). Orders are created by the backend and only the
     backend capture response can mark anything successful; cancelled,
     failed and still-pending states are shown honestly in place. */
  function setCheckoutStatus(host, text, kind = '') {
    const status = host.closest('[data-checkout-scope]')?.querySelector('[data-checkout-status]');
    if (!status) return;
    status.hidden = !text;
    status.textContent = text || '';
    status.className = `notice${kind === 'error' ? ' error' : ''}`;
    status.dataset.checkoutState = kind;
  }

  async function mountPayPalCheckouts(config, onCaptured) {
    const hosts = [...document.querySelectorAll('[data-paypal-checkout]')];
    if (!hosts.length) return;
    const paypal = config?.paypal || {};
    if (!paypal.configured || !paypal.clientId) {
      hosts.forEach((host) => {
        host.innerHTML = '<p class="muted small">PayPal checkout is not available yet. Nothing will be charged.</p>';
        setCheckoutStatus(host, 'PayPal is not available yet, so no deposit or payment can be made right now. Nothing was charged.', 'error');
      });
      return;
    }
    if (!isSignedIn()) {
      hosts.forEach((host) => { host.innerHTML = '<a class="btn btn-primary full" href="login.html">Sign in to buy</a>'; });
      return;
    }
    let sdk;
    try { sdk = await loadPayPalSdk(config); } catch { sdk = null; }
    if (!sdk?.Buttons) {
      hosts.forEach((host) => {
        host.innerHTML = '<p class="muted small">PayPal could not be loaded. Please try again later.</p>';
        setCheckoutStatus(host, 'PayPal could not be loaded. Nothing was charged — please try again later.', 'error');
      });
      return;
    }
    hosts.forEach((host) => {
      if (host.dataset.mounted) return;
      host.dataset.mounted = '1';
      const { kind, itemId } = host.dataset;
      sdk.Buttons({
        createOrder: async () => {
          let body;
          if (kind === 'deposit') {
            const input = document.getElementById('km-deposit-amount');
            const amountUsdCents = parseUsdToCents(input?.value);
            const min = host.dataset.minCents === '' ? null : Number(host.dataset.minCents);
            const max = host.dataset.maxCents === '' ? null : Number(host.dataset.maxCents);
            const problem = amountError(amountUsdCents, min, max, 'deposit');
            if (problem) {
              setCheckoutStatus(host, problem, 'error');
              input?.focus();
              throw new Error('INVALID_DEPOSIT_AMOUNT');
            }
            body = { kind: 'deposit', amountUsdCents };
          } else {
            body = kind === 'coins' ? { kind, packageId: itemId } : { kind, planId: itemId };
          }
          setCheckoutStatus(host, 'Creating your PayPal order…', 'pending');
          try {
            const result = await api('/api/payments/paypal/orders', { method: 'POST', body: JSON.stringify(body) });
            const orderId = result?.orderId || result?.id || result?.order?.id;
            if (!orderId) throw new Error('ORDER_NOT_CREATED');
            setCheckoutStatus(host, kind === 'deposit'
              ? 'Complete the payment in PayPal. Your deposit is credited only after KindMeet confirms the capture.'
              : 'Complete the payment in PayPal. KindMeet confirms every purchase on the server.', 'pending');
            return orderId;
          } catch (error) {
            const text = error.status === 503
              ? 'PayPal checkout is not available yet. Nothing was charged.'
              : `Could not start PayPal checkout. ${walletError(error)} Nothing was charged.`;
            setCheckoutStatus(host, text, 'error');
            toast(text, 'error');
            throw error;
          }
        },
        onApprove: async (data) => {
          setCheckoutStatus(host, 'PayPal approved the payment — confirming it with KindMeet…', 'pending');
          try {
            const result = await api(`/api/payments/paypal/orders/${encodeURIComponent(data.orderID)}/capture`, {
              method: 'POST', body: JSON.stringify({ paypalOrderId: data.orderID }),
            });
            const captureStatus = result?.status || result?.payment?.status || result?.transaction?.status || result?.deposit?.status || '';
            if (/pending|processing/i.test(captureStatus)) {
              setCheckoutStatus(host, 'PayPal approved the payment and KindMeet is still confirming it. It will appear in your wallet history once confirmed — please do not pay again.', 'pending');
              toast('Payment pending confirmation by KindMeet.', 'info', 6000);
              if (onCaptured) await onCaptured({ kind, status: 'pending', result });
              return;
            }
            setCheckoutStatus(host, kind === 'deposit'
              ? 'Deposit confirmed by KindMeet and added to your wallet.'
              : 'Payment confirmed by KindMeet. Thank you!', 'success');
            toast(kind === 'deposit' ? 'Deposit confirmed by KindMeet.' : 'Payment confirmed by KindMeet. Thank you!', 'success');
            if (onCaptured) await onCaptured({ kind, status: 'success', result });
          } catch {
            setCheckoutStatus(host, 'PayPal approved the payment, but KindMeet could not confirm it yet. Check your wallet history before paying again — do not pay twice.', 'error');
            toast('PayPal approved the payment, but KindMeet could not confirm it yet. Check your wallet history before paying again.', 'error', 6000);
          }
        },
        onCancel: () => {
          setCheckoutStatus(host, 'Checkout cancelled. Nothing was charged and your wallet balance has not changed.', 'cancelled');
          toast('Checkout cancelled. Nothing was charged.', 'info');
        },
        onError: () => {
          setCheckoutStatus(host, 'PayPal checkout failed. Nothing was charged and your wallet balance has not changed.', 'error');
          toast('PayPal checkout failed. Nothing was charged.', 'error');
        },
      }).render(host).catch(() => {
        host.innerHTML = '<p class="muted small">PayPal checkout is unavailable right now.</p>';
        setCheckoutStatus(host, 'PayPal checkout is unavailable right now. Nothing was charged.', 'error');
      });
    });
  }
  const checkoutHost = (kind, id = '', extra = '') => `<div data-paypal-checkout data-kind="${esc(kind)}" data-item-id="${esc(id)}" ${extra}><p class="muted small">Loading checkout…</p></div>`;
  /* Direct PayPal purchase: a clear alternative that neither spends nor
     tops up the wallet balance. */
  const directPayPal = (kind, id) => `<div class="km-direct-paypal" data-checkout-scope>
      <p class="muted small"><b>Or pay directly with PayPal</b> — this does not use or top up your wallet balance.</p>
      ${checkoutHost(kind, id)}
      <div data-checkout-status class="notice" role="status" hidden></div></div>`;

  /* Buy coins / premium from the wallet balance, with an explicit confirm
     step. One idempotency key per attempt; a failed attempt keeps its key
     so retrying cannot double-charge. */
  function walletBuyBlock({ kind, id, label, priceCents, balanceUsdCents, signedIn = true, depositHref = 'wallet.html#deposit' }) {
    if (!signedIn) return `<a class="btn btn-primary full" href="login.html?next=${esc(page)}.html">Sign in to buy</a>`;
    const insufficient = priceCents != null && balanceUsdCents != null && priceCents > balanceUsdCents;
    return `<div class="km-buy" data-buy-scope>
      <button class="btn btn-primary full" type="button" data-buy-kind="${esc(kind)}" data-buy-id="${esc(id)}"
        data-buy-label="${esc(label)}" data-buy-price-cents="${priceCents == null ? '' : esc(priceCents)}" ${insufficient ? 'disabled' : ''}>
        Pay ${priceCents == null ? '' : `${esc(usdCents(priceCents))} `}from wallet</button>
      ${insufficient ? `<p class="muted small">Insufficient wallet balance (${esc(usdCents(balanceUsdCents))} available).
        <a href="${esc(depositHref)}">Deposit ${esc(usdCents(priceCents - balanceUsdCents))} more</a> to pay from your wallet, or pay directly with PayPal below.</p>` : ''}
      <div data-buy-confirm></div>
      <div data-buy-status class="notice" role="status" hidden></div>
    </div>`;
  }
  function bindWalletPurchases(root, rerender) {
    root.querySelectorAll('[data-buy-kind]').forEach((button) => {
      button.addEventListener('click', () => {
        const scope = button.closest('[data-buy-scope]');
        const confirm = scope?.querySelector('[data-buy-confirm]');
        const status = scope?.querySelector('[data-buy-status]');
        if (!confirm || confirm.dataset.open) return;
        confirm.dataset.open = '1';
        confirm.dataset.idempotencyKey = idempotencyKey();
        const price = button.dataset.buyPriceCents === '' ? 'the listed price' : usdCents(Number(button.dataset.buyPriceCents));
        confirm.innerHTML = `<div class="km-confirm" role="group" aria-label="Confirm purchase">
          <p><b>Confirm purchase</b></p>
          <p class="muted">Pay ${esc(price)} from your KindMeet wallet for ${esc(button.dataset.buyLabel)}?
            Your wallet is charged only if KindMeet confirms the purchase.</p>
          <div class="km-actions">
            <button class="btn btn-primary" type="button" data-buy-confirm-btn>Confirm — pay from wallet</button>
            <button class="btn btn-outline" type="button" data-buy-cancel>Cancel</button>
          </div></div>`;
        button.disabled = true;
        confirm.querySelector('[data-buy-cancel]').addEventListener('click', () => {
          confirm.innerHTML = '';
          delete confirm.dataset.open;
          delete confirm.dataset.idempotencyKey;
          button.disabled = false;
        });
        confirm.querySelector('[data-buy-confirm-btn]').addEventListener('click', async (event) => {
          const confirmButton = event.target;
          confirmButton.disabled = true;
          if (status) { status.hidden = false; status.className = 'notice'; status.textContent = 'Processing… KindMeet is confirming your purchase.'; }
          const isCoins = button.dataset.buyKind === 'coins';
          const endpoint = isCoins ? '/api/wallet/buy-coins' : '/api/wallet/buy-premium';
          const body = isCoins
            ? { packageId: button.dataset.buyId, idempotencyKey: confirm.dataset.idempotencyKey }
            : { planId: button.dataset.buyId, idempotencyKey: confirm.dataset.idempotencyKey };
          try {
            const result = await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
            toast('Purchase confirmed by KindMeet.', 'success');
            await rerender({ kind: 'success', text: `Purchase confirmed by KindMeet: ${button.dataset.buyLabel}. Your updated balance and plan are shown on this page.`, result });
          } catch (error) {
            if (status) {
              status.hidden = false;
              status.className = 'notice error';
              status.textContent = error.status === 503
                ? 'Wallet purchases are not available yet. Your balance has not changed.'
                : walletError(error);
            }
            confirmButton.disabled = false;
          }
        });
      });
    });
  }

  /* Shared tables/forms */
  /* Unified wallet history: deposits, transfers in/out, coin and premium
     purchases — USD cents and coins, with reference, time and status. */
  function transactionRows(txs) {
    if (!txs.length) return emptyRow('No wallet activity yet. Deposits, money you send or receive, and purchases will appear here.');
    return `<div class="km-tx-list">${txs.map((tx) => {
      const usd = tx.amountUsdCents == null ? null : Number(tx.amountUsdCents);
      const coinAmount = tx.amountCoins == null ? null : Number(tx.amountCoins);
      const primary = (usd || coinAmount || 0);
      const direction = primary > 0 ? 'Incoming' : primary < 0 ? 'Outgoing' : '';
      const amounts = [signedUsdCents(usd, tx.currency || 'USD'), signedCoins(coinAmount)].filter(Boolean);
      const counterparty = tx.counterpartyUserId ? `Member ${String(tx.counterpartyUserId).slice(0, 8)}…` : '';
      return `<article class="km-tx">
        <div class="km-tx-main">
          <p class="km-tx-title">${esc(tx.description || humanType(tx.type))}</p>
          <p class="km-tx-meta">${esc([direction, when(tx.createdAt), counterparty].filter(Boolean).join(' · '))}</p>
          ${tx.reference ? `<p class="km-tx-ref">Ref ${esc(tx.reference)}</p>` : ''}
        </div>
        <div class="km-tx-side">
          ${amounts.length ? amounts.map((amount) => `<span class="${amount.startsWith('+') ? 'km-amount-pos' : 'km-amount-neg'}">${esc(amount)}</span>`).join('') : '<span class="muted">—</span>'}
          ${statusChip(tx.status)}
        </div>
      </article>`;
    }).join('')}</div>`;
  }
  /* Totals derived honestly from the transactions the API returned.
   * GET /api/wallet returns only the latest 50 transactions, so these
   * are labelled "from your history shown" — never lifetime totals.
   * Deposits count positive DEPOSIT credits; earnings count
   * referral/reward/earn credits (USD and coins kept separate, never
   * converted or mixed); withdrawals are the net of withdrawal holds
   * and refunds. Failed/cancelled/rejected rows never count. */
  function walletTotals(txs) {
    const bucket = () => ({ usdCents: 0, coins: 0, hasUsd: false, hasCoins: false });
    const totals = { deposits: bucket(), earnings: bucket(), withdrawals: bucket() };
    for (const tx of txs) {
      const type = String(tx.type || '').toUpperCase();
      const status = String(tx.status || '').toUpperCase();
      if (['FAILED', 'CANCELLED', 'CANCELED', 'REJECTED'].includes(status)) continue;
      const usd = tx.amountUsdCents == null ? null : Number(tx.amountUsdCents);
      const coinAmount = tx.amountCoins == null ? null : Number(tx.amountCoins);
      let target = null;
      if (type === 'DEPOSIT') {
        if (!(usd > 0)) continue;
        target = totals.deposits;
      } else if (/REFERRAL|REWARD|EARN|BONUS/.test(type)) {
        target = totals.earnings;
      } else if (/WITHDRAWAL/.test(type)) {
        target = totals.withdrawals;
      } else continue;
      if (usd != null && Number.isFinite(usd) && usd !== 0) { target.usdCents += usd; target.hasUsd = true; }
      if (coinAmount != null && Number.isFinite(coinAmount) && coinAmount !== 0) { target.coins += coinAmount; target.hasCoins = true; }
    }
    return totals;
  }
  function totalText(bucket, { absolute = false } = {}) {
    const usd = absolute ? Math.abs(bucket.usdCents) : bucket.usdCents;
    const coinAmount = absolute ? Math.abs(bucket.coins) : bucket.coins;
    const parts = [];
    if (bucket.hasUsd) parts.push(usdCents(usd));
    if (bucket.hasCoins) parts.push(coins(coinAmount));
    return parts.length ? parts.join(' · ') : usdCents(0);
  }
  function walletTotalsRow(wallet) {
    const txs = listOf(wallet, 'transactions');
    const totals = walletTotals(txs);
    const shown = txs.length >= 50
      ? 'from your history shown (latest 50 transactions)'
      : 'from your history shown';
    return `<section class="km-card km-wallet-totals" aria-label="Wallet totals ${esc(shown)}">
      <div class="km-totals-head"><h2>Totals</h2><span class="muted small">${esc(shown)}</span></div>
      <div class="km-totals-row">
        <div class="km-total"><span class="km-stat-label">Total deposits</span>
          <div class="km-total-value">${esc(totalText(totals.deposits))}</div></div>
        <div class="km-total"><span class="km-stat-label">Total earnings</span>
          <div class="km-total-value">${esc(totalText(totals.earnings))}</div></div>
        <div class="km-total"><span class="km-stat-label">Total withdrawals</span>
          <div class="km-total-value">${esc(totalText(totals.withdrawals, { absolute: true }))}</div></div>
      </div>
      <p class="muted small">Calculated only from the transactions shown on this page${txs.length >= 50 ? ' — older activity beyond the latest 50 is not included' : ''}. USD and coins are shown separately and are never converted.</p>
    </section>`;
  }
  function walletBalanceCards(wallet, walletPrefix = '') {
    const pending = wallet.pendingUsdCents;
    return `<div class="km-grid km-balances">
      <section class="km-card km-balance"><span class="km-stat-label">Available balance (USD)</span>
        <div class="km-stat-value">${esc(usdCents(wallet.balanceUsdCents))}</div>
        <p class="km-stat-sub">Spendable now: send money, buy coins or pay for premium.</p>
        <div class="km-actions km-balance-actions"><a class="btn btn-primary btn-sm" href="${walletPrefix}#deposit">Deposit</a>
        <a class="btn btn-outline btn-sm" href="earnings.html#withdraw">Withdraw</a>
        <a class="btn btn-outline btn-sm" href="${walletPrefix}#send-money">Send</a></div></section>
      <section class="km-card"><span class="km-stat-label">Pending (USD)</span>
        <div class="km-stat-value">${esc(usdCents(pending))}</div>
        <p class="km-stat-sub">${pending ? 'Waiting for confirmation — not spendable until KindMeet confirms it.' : 'Nothing is waiting for confirmation.'}</p></section>
      <section class="km-card"><span class="km-stat-label">Coin balance</span>
        <div class="km-stat-value">${wallet.balanceCoins == null ? '—' : esc(coins(wallet.balanceCoins))}</div>
        <p class="km-stat-sub">Coins are separate from your USD balance.</p></section>
    </div>
    ${walletTotalsRow(wallet)}`;
  }
  function withdrawalRows(rows) {
    if (!rows.length) return emptyRow('No withdrawal requests yet.');
    return `<div class="km-table-wrap"><table class="km-table"><thead><tr><th>Date</th><th>Method</th><th>Status</th><th>Amount</th></tr></thead><tbody>
      ${rows.map((w) => `<tr><td>${esc(when(w.createdAt))}</td><td>${esc(w.method || '')}</td><td>${esc(w.status || 'pending')}</td><td>${esc(coins(w.amountCoins ?? w.amount))}</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  const withdrawalForm = (balance, limits = walletLimits({})) => `<form id="km-withdrawal-form" data-min-coins="${esc(limits.withdrawalMinCoins)}" data-min-usd-cents="${esc(limits.withdrawalMinUsdCents)}">
      <p class="muted">Withdraw from ${esc(usdCents(limits.withdrawalMinUsdCents))} — minimum ${esc(limits.withdrawalMinCoins)} coins.</p>
      <div class="km-field"><label for="km-withdraw-amount">Amount (coins)</label>
        <input class="input" id="km-withdraw-amount" name="amountCoins" type="number" min="${esc(limits.withdrawalMinCoins)}" step="1" ${balance != null ? `max="${esc(balance)}"` : ''} required>
        <small class="muted">Minimum withdrawal ${esc(usdCents(limits.withdrawalMinUsdCents))} (${esc(limits.withdrawalMinCoins)} coins).</small></div>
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
      const minCoins = Number(form.dataset.minCoins || 250);
      if (!Number.isInteger(data.coins) || data.coins < minCoins) {
        status.textContent = `The minimum withdrawal is ${usdCents(Number(form.dataset.minUsdCents || 500))} (${minCoins} coins). Your balance has not changed.`;
        status.className = 'notice error';
        return;
      }
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        await api('/api/wallet/withdrawals', { method: 'POST', body: JSON.stringify(data) });
        toast('Withdrawal request submitted.', 'success');
        await rerender();
      } catch (error) {
        status.textContent = error.status === 503 ? 'Withdrawals are not available yet. Your balance has not changed.' : walletError(error);
        status.className = 'notice error';
        button.disabled = false;
      }
    });
  }

  /* Send money: look the recipient up first, show who they are, then an
     explicit confirm step. One idempotency key per confirmed attempt. */
  function bindSendMoney(host, wallet, limits, rerender) {
    const queryInput = host.querySelector('#km-recipient-query');
    const lookupButton = host.querySelector('[data-recipient-lookup]');
    const resultBox = host.querySelector('[data-recipient-result]');
    const details = host.querySelector('[data-send-details]');
    const confirmBox = host.querySelector('[data-send-confirm]');
    const status = host.querySelector('[data-send-status]');
    if (!queryInput || !lookupButton) return;
    let recipient = null;
    const setStatus = (text, isError = false) => {
      status.hidden = !text;
      status.textContent = text || '';
      status.className = `notice${isError ? ' error' : ''}`;
    };
    const clearAttempt = () => { confirmBox.innerHTML = ''; delete confirmBox.dataset.idempotencyKey; };
    queryInput.addEventListener('input', () => {
      recipient = null;
      resultBox.innerHTML = '';
      details.hidden = true;
      clearAttempt();
      setStatus('');
    });
    lookupButton.addEventListener('click', async () => {
      const q = queryInput.value.trim();
      if (!q) { setStatus('Enter the recipient’s member ID, referral code or email first.', true); queryInput.focus(); return; }
      lookupButton.disabled = true;
      setStatus('Looking up recipient…');
      try {
        const data = await api(`/api/wallet/recipient?q=${encodeURIComponent(q)}`);
        const found = data?.recipient || data;
        if (!found?.id) throw Object.assign(new Error('RECIPIENT_NOT_FOUND'), { status: 404 });
        const myId = (typeof myUserId === 'function' ? myUserId() : '') || getSession()?.id || '';
        if (myId && String(found.id) === String(myId)) {
          recipient = null;
          details.hidden = true;
          resultBox.innerHTML = '';
          setStatus('That is your own account — you cannot send money to yourself.', true);
          return;
        }
        recipient = found;
        clearAttempt();
        setStatus('');
        resultBox.innerHTML = `<div class="km-recipient" role="status">
          <div><b>${esc(found.displayName || 'KindMeet member')}</b>
          <p class="muted">${esc(found.city || 'City not shown')}</p></div>
          <span class="km-chip">Recipient found</span></div>
          <p class="muted small">Check this is the right person before sending. Money sent to the wrong member may not be recoverable.</p>`;
        details.hidden = false;
        host.querySelector('#km-send-amount')?.focus();
      } catch (error) {
        recipient = null;
        details.hidden = true;
        resultBox.innerHTML = '';
        setStatus(error.status === 503
          ? 'Sending money is not available yet. Your balance has not changed.'
          : walletError(error), true);
      } finally { lookupButton.disabled = false; }
    });
    host.querySelector('[data-send-review]')?.addEventListener('click', () => {
      if (!recipient) { setStatus('Find the recipient first, so you can check who you are sending to.', true); return; }
      const amountUsdCents = parseUsdToCents(host.querySelector('#km-send-amount')?.value);
      const problem = amountError(amountUsdCents, limits.minTransferUsdCents, limits.maxTransferUsdCents, 'transfer');
      if (problem) { setStatus(problem, true); return; }
      if (wallet.balanceUsdCents != null && amountUsdCents > Number(wallet.balanceUsdCents)) {
        setStatus(`Insufficient wallet balance: you have ${usdCents(wallet.balanceUsdCents)} available. Deposit more USD first — nothing was sent.`, true);
        return;
      }
      const note = host.querySelector('#km-send-note')?.value.trim() || '';
      confirmBox.dataset.idempotencyKey = idempotencyKey();
      setStatus('');
      confirmBox.innerHTML = `<div class="km-confirm" role="group" aria-label="Confirm transfer">
        <p><b>Confirm transfer</b></p>
        <p>Send <b>${esc(usdCents(amountUsdCents))}</b> to <b>${esc(recipient.displayName || 'KindMeet member')}</b>${recipient.city ? ` (${esc(recipient.city)})` : ''}?</p>
        ${note ? `<p class="muted">Note: ${esc(note)}</p>` : ''}
        <p class="muted">This moves money out of your wallet as soon as KindMeet confirms it. It cannot be undone from this page.</p>
        <div class="km-actions">
          <button class="btn btn-primary" type="button" data-send-confirm-btn>Confirm — send ${esc(usdCents(amountUsdCents))}</button>
          <button class="btn btn-outline" type="button" data-send-back>Back</button>
        </div></div>`;
      confirmBox.querySelector('[data-send-back]').addEventListener('click', clearAttempt);
      confirmBox.querySelector('[data-send-confirm-btn]').addEventListener('click', async (event) => {
        const confirmButton = event.target;
        confirmButton.disabled = true;
        setStatus('Sending… KindMeet is confirming your transfer.');
        try {
          const result = await api('/api/wallet/transfers', {
            method: 'POST',
            body: JSON.stringify({
              recipientId: recipient.id,
              amountUsdCents,
              idempotencyKey: confirmBox.dataset.idempotencyKey,
              ...(note ? { note } : {}),
            }),
          });
          const reference = result?.reference || result?.transaction?.reference || result?.transfer?.reference || '';
          toast('Transfer confirmed by KindMeet.', 'success');
          await rerender({ kind: 'success', text: `Sent ${usdCents(amountUsdCents)} to ${recipient.displayName || 'KindMeet member'}. Transfer confirmed by KindMeet.${reference ? ` Reference ${reference}.` : ''} Your updated balance and history are shown below.` });
        } catch (error) {
          setStatus(error.status === 503
            ? 'Sending money is not available yet. Your balance has not changed.'
            : walletError(error), true);
          confirmButton.disabled = false;
        }
      });
    });
  }

  async function renderWallet(host, flash) {
    const head = hero('Wallet', 'Your KindMeet wallet', 'One USD balance for deposits, sending money, coins and premium — plus your coin balance.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('wallet'); return; }
    host.innerHTML = head + wakeLoading('wallet');
    try {
      /* Config/subscription run alongside the wallet fetch with their
         own 10s cap and honest fallbacks, so neither can block the
         wallet display behind a sleeping server. */
      const configPromise = boundedAttempt(publicConfig(10000), 10000).catch(() => ({}));
      const subscriptionPromise = boundedAttempt(
        api('/api/subscriptions/me', { timeoutMs: 10000 }), 10000,
      ).catch((error) => ({ error }));
      const wallet = await fetchWalletWithWakeRetry(host);
      const [config, mine] = await Promise.all([configPromise, subscriptionPromise]);
      const limits = walletLimits(config);
      const packages = listOf(config, 'coinPackages');
      const plans = listOf(config, 'plans');
      const subscription = mine && !mine.error ? (mine.subscription ?? mine) : null;
      const balanceUsdCents = wallet.balanceUsdCents == null ? null : Number(wallet.balanceUsdCents);
      host.innerHTML = `${head}
        ${flashHtml(flash)}
        ${walletBalanceCards(wallet)}
        <section class="km-card km-anchor" id="deposit" data-checkout-scope>
          <h2>Deposit USD with PayPal</h2>
          <p class="muted">Top up your wallet balance. Deposit from ${esc(usdCents(limits.minDepositUsdCents ?? 100))}. ${esc(limitsText(limits.minDepositUsdCents, limits.maxDepositUsdCents))}
            The deposit is credited only after KindMeet confirms the PayPal capture; pending deposits are not spendable.</p>
          <div class="km-field"><label for="km-deposit-amount">Deposit amount (USD)</label>
            <input class="input km-amount-input" id="km-deposit-amount" name="amountUsd" type="number" inputmode="decimal"
              min="${limits.minDepositUsdCents == null ? '0.01' : esc((limits.minDepositUsdCents / 100).toFixed(2))}"
              ${limits.maxDepositUsdCents == null ? '' : `max="${esc((limits.maxDepositUsdCents / 100).toFixed(2))}"`}
              step="0.01" placeholder="10.00" autocomplete="off"></div>
          ${checkoutHost('deposit', '', `data-min-cents="${limits.minDepositUsdCents == null ? '' : esc(limits.minDepositUsdCents)}" data-max-cents="${limits.maxDepositUsdCents == null ? '' : esc(limits.maxDepositUsdCents)}"`)}
          <div data-checkout-status class="notice" role="status" hidden></div>
        </section>
        <section class="km-card km-anchor" id="send-money">
          <h2>Send money</h2>
          <p class="muted">Send USD from your wallet to another KindMeet member. ${esc(limitsText(limits.minTransferUsdCents, limits.maxTransferUsdCents))}
            You will see the recipient and confirm before anything is sent.</p>
          <div class="km-field"><label for="km-recipient-query">Recipient member ID, referral code or email</label>
            <div class="km-inline">
              <input class="input" id="km-recipient-query" name="recipient" autocomplete="off" placeholder="Member ID, referral code or email">
              <button class="btn btn-outline" type="button" data-recipient-lookup>Find recipient</button>
            </div></div>
          <div data-recipient-result></div>
          <div data-send-details hidden>
            <div class="km-field"><label for="km-send-amount">Amount (USD)</label>
              <input class="input km-amount-input" id="km-send-amount" name="amountUsd" type="number" inputmode="decimal"
                min="${limits.minTransferUsdCents == null ? '0.01' : esc((limits.minTransferUsdCents / 100).toFixed(2))}"
                ${limits.maxTransferUsdCents == null ? '' : `max="${esc((limits.maxTransferUsdCents / 100).toFixed(2))}"`}
                step="0.01" placeholder="5.00" autocomplete="off"></div>
            <div class="km-field"><label for="km-send-note">Note (optional)</label>
              <input class="input" id="km-send-note" name="note" maxlength="140" autocomplete="off" placeholder="What is this for?"></div>
            <button class="btn btn-primary" type="button" data-send-review>Review transfer</button>
          </div>
          <div data-send-confirm></div>
          <div data-send-status class="notice" role="status" hidden></div>
        </section>
        <section class="km-card km-anchor" id="buy-coins"><h2>Buy coins</h2>
          <p class="muted">Coins from ${esc(usdCents(limits.buyCoinsMinUsdCents))}. Pay from your wallet balance (${esc(usdCents(balanceUsdCents))} available), or pay directly with PayPal.</p>
          ${packages.length ? `<div class="km-grid">${packages.map((pkg) => {
            const priceCents = priceCentsOf(pkg);
            const coinAmount = pkg.coins ?? pkg.amountCoins ?? pkg.coinAmount;
            return `<article class="km-card km-pack">
              <span class="km-stat-label">${esc(pkg.name || pkg.title || 'Coin package')}</span>
              <div class="km-stat-value">${coinAmount == null ? '—' : esc(coins(coinAmount))}</div>
              <p class="km-stat-sub">${priceCents == null ? 'Price shown at checkout' : esc(usdCents(priceCents))}</p>
              ${walletBuyBlock({ kind: 'coins', id: pkg.id, label: `${coinAmount == null ? 'coins' : coins(coinAmount)} (${pkg.name || 'coin package'})`, priceCents, balanceUsdCents, depositHref: '#deposit' })}
              ${directPayPal('coins', pkg.id)}
            </article>`;
          }).join('')}</div>`
            : unavailable('Coin packages unavailable', 'No coin packages are configured right now. Nothing will be charged.')}
        </section>
        <section class="km-card km-anchor" id="premium"><h2>Premium</h2>
          ${mine.error ? `<p class="muted">Your current plan could not be loaded right now.</p>`
            : subscription && (subscription.planId || subscription.plan || subscription.status)
              ? `<p><b>${esc(subscription.plan?.name || subscription.planName || subscription.planId || 'KindMeet plan')}</b>
                 ${statusChip(subscription.status || 'active')}
                 ${subscriptionExpiry(subscription) ? `<span class="muted">Until ${esc(when(subscriptionExpiry(subscription)))}</span>` : ''}</p>`
              : '<p class="muted">You are on the free plan. Pay for premium from your wallet balance, or directly with PayPal.</p>'}
          ${plans.length ? `<div class="plans">${plans.map((plan) => planCard(plan, {
            currentPlanId: subscription?.planId || subscription?.plan?.id,
            expiry: subscriptionExpiry(subscription),
            balanceUsdCents, signedIn: true, depositHref: '#deposit',
          })).join('')}</div>`
            : unavailable('Plans unavailable', 'No membership plans are configured right now. The free plan remains available.')}
        </section>
        <section class="km-card km-anchor" id="history"><h2>Wallet history</h2>
          <p class="muted">Deposits, transfers in and out, and coin and premium purchases in one history.</p>
          ${transactionRows(listOf(wallet, 'transactions'))}</section>`;
      bindSendMoney(host, wallet, limits, (nextFlash) => renderWallet(host, nextFlash));
      bindWalletPurchases(host, (nextFlash) => renderWallet(host, nextFlash));
      await mountPayPalCheckouts(config, (info) => renderWallet(host, payPalFlash(info)));
      const anchor = ['deposit', 'send-money', 'buy-coins', 'premium', 'history'].includes(location.hash.slice(1))
        ? document.getElementById(location.hash.slice(1)) : null;
      if (anchor && !flash) anchor.scrollIntoView();
    } catch (error) {
      host.innerHTML = head + wakeErrorBox(error, 'wallet', 'data-km-wallet-retry');
      bindWakeRetry(host, 'data-km-wallet-retry', () => renderWallet(host));
    }
  }

  async function renderEarnings(host) {
    const head = hero('Earnings', 'Your earnings', 'Your USD and coin balances, referral rewards and coin withdrawals.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('earnings'); return; }
    host.innerHTML = head + wakeLoading('earnings');
    try {
      /* Same bounded wake-up as the wallet: the wallet fetch retries
         network/timeout failures only, and the supporting calls run
         alongside it with a 10s cap and honest fallbacks. */
      const referralsPromise = boundedAttempt(
        api('/api/referrals/me', { timeoutMs: 10000 }), 10000,
      ).catch((error) => ({ error }));
      const withdrawalsPromise = boundedAttempt(
        api('/api/wallet/withdrawals', { timeoutMs: 10000 }), 10000,
      ).catch((error) => ({ error }));
      const configPromise = boundedAttempt(publicConfig(10000), 10000).catch(() => ({}));
      const wallet = await fetchWalletWithWakeRetry(host);
      const [referrals, withdrawals, config] = await Promise.all([
        referralsPromise, withdrawalsPromise, configPromise,
      ]);
      const limits = walletLimits(config);
      const earningTxs = listOf(wallet, 'transactions').filter((tx) => /earn|referral|reward|bonus/i.test(`${tx.type || ''} ${tx.description || ''}`));
      const referralUsd = referrals.error ? null : (referrals.earningsUsdCents ?? referrals.earningsUSDcents ?? null);
      host.innerHTML = `${head}
        ${walletBalanceCards(wallet, 'wallet.html')}
        <section class="km-card"><span class="km-stat-label">Referral earnings</span>
          <div class="km-stat-value">${referrals.error ? '—' : esc(coins(referrals.earningsCoins))}</div>
          ${referralUsd == null ? '' : `<p class="km-stat-sub">Plus ${esc(usdCents(referralUsd))} in USD referral earnings.</p>`}
          <p class="km-stat-sub"><a href="referrals.html">Invite friends and earn</a> ·
          <a href="wallet.html#deposit">Deposit USD</a> · <a href="wallet.html#send-money">Send money</a></p></section>
        <section class="km-card km-anchor" id="withdraw"><h2>Request a coin withdrawal</h2>
          <p class="muted">Withdraw from ${esc(usdCents(limits.withdrawalMinUsdCents))} (${esc(limits.withdrawalMinCoins)} coins). Withdrawals pay out your coin balance. Your USD wallet balance is spent or sent from the <a href="wallet.html">wallet page</a>.</p>
          ${withdrawalForm(wallet.balanceCoins, limits)}</section>
        <section class="km-card"><h2>Withdrawal history</h2>${withdrawals.error ? errorBox(withdrawals.error, 'earnings') : withdrawalRows(listOf(withdrawals, 'withdrawals'))}</section>
        <section class="km-card"><h2>Earning transactions</h2>${transactionRows(earningTxs)}
          <p class="muted small">Full history — deposits, transfers and purchases — is on the <a href="wallet.html#history">wallet page</a>.</p></section>`;
      bindWithdrawalForm(host, () => renderEarnings(host));
      if (location.hash === '#withdraw') document.getElementById('withdraw')?.scrollIntoView();
    } catch (error) {
      host.innerHTML = head + wakeErrorBox(error, 'earnings', 'data-km-earnings-retry');
      bindWakeRetry(host, 'data-km-earnings-retry', () => renderEarnings(host));
    }
  }

  async function renderReferrals(host) {
    const head = hero('Referrals', 'Invite friends', 'Share KindMeet, earn rewards when friends join, and receive wallet money with your referral code.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('referrals'); return; }
    host.innerHTML = head + loading;
    try {
      const [data, wallet] = await Promise.all([
        api('/api/referrals/me'),
        api('/api/wallet').catch(() => null),
      ]);
      const referrals = listOf(data, 'referrals');
      const referralUsd = data.earningsUsdCents ?? data.earningsUSDcents ?? null;
      const memberId = getSession()?.id || '';
      host.innerHTML = `${head}
        <section class="km-card"><h2>Your referral code</h2>
          <div class="km-code-box"><span class="km-code">${esc(data.code || '—')}</span>
          ${data.code ? `<button class="btn btn-soft" type="button" data-km-copy="${esc(data.code)}">Copy code</button>` : ''}</div>
          ${data.link ? `<p class="km-link-text">${esc(data.link)}</p><div class="km-actions"><button class="btn btn-primary" type="button" data-km-copy="${esc(data.link)}">Copy invite link</button></div>` : ''}
          <p class="muted">Friends can also send you wallet money using this referral code${memberId ? ', your member ID' : ''} or your email on the <a href="wallet.html#send-money">wallet page</a>.</p>
          ${memberId ? `<p class="muted small">Your member ID: <span class="km-mono">${esc(memberId)}</span>
            <button class="btn btn-soft btn-sm" type="button" data-km-copy="${esc(memberId)}">Copy member ID</button></p>` : ''}
        </section>
        <div class="km-grid">
          <section class="km-card"><span class="km-stat-label">Friends joined</span><div class="km-stat-value">${referrals.length}</div></section>
          <section class="km-card"><span class="km-stat-label">Coins earned</span><div class="km-stat-value">${esc(coins(data.earningsCoins))}</div>
            ${referralUsd == null ? '' : `<p class="km-stat-sub">Plus ${esc(usdCents(referralUsd))} USD earned.</p>`}</section>
          ${wallet ? `<section class="km-card"><span class="km-stat-label">Wallet balance (USD)</span>
            <div class="km-stat-value">${esc(usdCents(wallet.balanceUsdCents))}</div>
            <p class="km-stat-sub">${esc(coins(wallet.balanceCoins))} · <a href="wallet.html">Open wallet</a></p></section>` : ''}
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
        ${unavailable('Blocking is not available yet', 'In-app blocking and reporting are not available yet, so there is no blocked-members list to show. If someone makes you uncomfortable, stop replying and email Kindmeet.love@gmail.com.')}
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
        <p class="muted">Email <a href="mailto:Kindmeet.love@gmail.com">Kindmeet.love@gmail.com</a> for account help, or
        <a href="mailto:Kindmeet.love@gmail.com">Kindmeet.love@gmail.com</a> for urgent safety concerns.</p>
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

  /* Membership / premium plans from public config + current subscription.
     Pay from the USD wallet balance, or directly with PayPal as a clear
     alternative that does not touch the wallet. */
  function planCard(plan, ctx = {}) {
    const priceCents = priceCentsOf(plan);
    const interval = plan.interval || plan.billingPeriod || plan.period || '';
    const duration = plan.durationDays ? `${plan.durationDays} days` : '';
    const perks = plan.features || plan.perks || [];
    const isCurrent = ctx.currentPlanId && String(ctx.currentPlanId) === String(plan.id);
    const suffix = interval ? `per ${interval}` : duration ? `for ${duration}` : '';
    return `<article class="card plan${plan.popular ? ' popular' : ''}${isCurrent ? ' selected' : ''}">
      ${plan.popular ? '<span class="plan-flag">Most popular</span>' : ''}
      <h3>${esc(plan.name || 'KindMeet plan')}</h3><p class="muted">${esc(plan.description || plan.tagline || '')}</p>
      <div class="price"><b>${priceCents == null ? 'Price at checkout' : esc(usdCents(priceCents, plan.currency || 'USD'))}</b><span>${esc(suffix)}</span></div>
      ${Array.isArray(perks) && perks.length ? `<ul class="check-list">${perks.map((perk) => `<li>${esc(perk)}</li>`).join('')}</ul>` : ''}
      ${isCurrent
        ? `<p class="notice">This is your current plan.${ctx.expiry ? ` It runs until ${esc(when(ctx.expiry))}.` : ''}</p>`
        : `${walletBuyBlock({
            kind: 'premium', id: plan.id,
            label: `${plan.name || 'KindMeet plan'}${suffix ? ` (${suffix})` : ''}`,
            priceCents, balanceUsdCents: ctx.balanceUsdCents,
            signedIn: ctx.signedIn !== false, depositHref: ctx.depositHref || 'wallet.html#deposit',
          })}
          ${ctx.signedIn === false ? '<p class="muted small">Sign in to pay from your wallet or with PayPal. Guests are never charged.</p>' : directPayPal('premium', plan.id)}`}
    </article>`;
  }

  async function hydratePlans(flash) {
    const plansHost = document.getElementById('plans');
    const subscriptionHost = document.getElementById('subscription-panel');
    if (!plansHost && !subscriptionHost) return;
    try {
      const [config, mine, wallet] = await Promise.all([
        publicConfig(),
        isSignedIn() ? api('/api/subscriptions/me').catch((error) => ({ error })) : Promise.resolve(null),
        isSignedIn() ? api('/api/wallet').catch(() => null) : Promise.resolve(null),
      ]);
      const subscription = mine && !mine.error ? (mine.subscription ?? mine) : null;
      const hasSubscription = subscription && (subscription.planId || subscription.plan || subscription.status);
      const expiry = subscriptionExpiry(subscription);
      const balanceUsdCents = wallet?.balanceUsdCents == null ? null : Number(wallet.balanceUsdCents);
      if (subscriptionHost) {
        if (!isSignedIn()) {
          subscriptionHost.innerHTML = `<h2>Your subscription</h2>${flashHtml(flash)}
            <p class="muted">Sign in to see your current plan, wallet balance and expiry date. Guests can compare plans below and are never charged.</p>
            <a class="btn btn-primary" href="login.html?next=${esc(page)}.html">Sign in</a>`;
        } else if (mine.error) {
          subscriptionHost.innerHTML = `<h2>Your subscription</h2>${flashHtml(flash)}${errorBox(mine.error, page)}`;
        } else if (hasSubscription) {
          subscriptionHost.innerHTML = `<h2>Your subscription</h2>${flashHtml(flash)}
            <p><b>${esc(subscription.plan?.name || subscription.planName || subscription.planId || 'KindMeet plan')}</b>
            ${statusChip(subscription.status || 'active')}</p>
            ${expiry ? `<p class="muted">${subscription.status === 'cancelled' ? 'Access ends' : 'Current period ends'} ${esc(when(expiry))}.</p>` : ''}
            <p class="muted">Wallet balance: <b>${esc(usdCents(balanceUsdCents))}</b> available${wallet?.pendingUsdCents ? `, ${esc(usdCents(wallet.pendingUsdCents))} pending` : ''}.
              <a href="wallet.html#deposit">Deposit USD</a> · <a href="wallet.html#history">Wallet history</a></p>
            ${subscription.status !== 'cancelled' ? '<button class="btn btn-outline" type="button" data-km-cancel-subscription>Cancel subscription</button>' : '<p class="muted">Your subscription is cancelled and will not renew.</p>'}
            <div data-status class="notice" role="status"></div>`;
          subscriptionHost.querySelector('[data-km-cancel-subscription]')?.addEventListener('click', async (event) => {
            event.target.disabled = true;
            try {
              await api('/api/subscriptions/cancel', { method: 'POST' });
              toast('Subscription cancelled. It stays active until the end of the current period.', 'success');
              await hydratePlans({ kind: 'success', text: 'Subscription cancelled. It stays active until the end of the current period.' });
            } catch (error) {
              const status = subscriptionHost.querySelector('[data-status]');
              status.textContent = messageFor(error); status.className = 'notice error';
              event.target.disabled = false;
            }
          });
        } else {
          subscriptionHost.innerHTML = `<h2>Your subscription</h2>${flashHtml(flash)}
            <p class="muted">You are on the free plan. Choose a paid plan below and pay from your wallet balance, or directly with PayPal.</p>
            <p class="muted">Wallet balance: <b>${esc(usdCents(balanceUsdCents))}</b> available${wallet?.pendingUsdCents ? `, ${esc(usdCents(wallet.pendingUsdCents))} pending` : ''}.
              <a href="wallet.html#deposit">Deposit USD</a> · <a href="wallet.html">Open wallet</a></p>`;
        }
      }
      if (plansHost) {
        const plans = listOf(config, 'plans');
        plansHost.innerHTML = plans.length
          ? plans.map((plan) => planCard(plan, {
              currentPlanId: subscription?.planId || subscription?.plan?.id,
              expiry, balanceUsdCents, signedIn: isSignedIn(),
            })).join('')
          : unavailable('Plans unavailable', 'No membership plans are configured right now. The free plan remains available.');
        bindWalletPurchases(plansHost, (nextFlash) => hydratePlans(nextFlash));
        await mountPayPalCheckouts(config, (info) => hydratePlans(payPalFlash(info)));
      }
    } catch (error) {
      if (plansHost) plansHost.innerHTML = errorBox(error, page);
      if (subscriptionHost) subscriptionHost.innerHTML = `<h2>Your subscription</h2>${errorBox(error, page)}`;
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
      try { await RENDERERS[page](host); } catch (error) { console.error('KindMeet account page failed:', error); host.innerHTML = '<div class="notice error" role="alert">This page could not load. <button type="button" data-km-retry>Retry</button></div>'; } finally { rendering = false; }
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
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; renderAccountPage().catch((error) => console.error('KindMeet account module failed:', error)); }); } };
  schedule();
  const appRoot = document.getElementById('app');
  if (appRoot) new MutationObserver(schedule).observe(appRoot, { childList: true, subtree: true });
  window.addEventListener('kindmeet:language', schedule);
  window.addEventListener('kindmeet:rendered', schedule);
})();
