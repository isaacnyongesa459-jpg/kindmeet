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
  const tr = (key, fallback, params) => {
    const value = window.KINDMEET_I18N?.t(key, params);
    if (value && value !== key) return value;
    return String(fallback).replace(/\{(\w+)\}/g, (_, name) => params?.[name] ?? `{${name}}`);
  };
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
  /* Deposit providers + approximate KES display. USD is the wallet
     currency and the default; KES figures are labelled approximate
     (server-provided rate) and the exact KES charged by M-Pesa is
     confirmed in the payment record, never assumed by the browser. */
  function depositProviders(config) {
    const providers = config?.depositProviders || {};
    return {
      paypal: { configured: Boolean(providers.paypal?.configured ?? config?.paypal?.configured) },
      mpesa: { configured: Boolean(providers.mpesa?.configured ?? config?.features?.mpesa) },
      pesapal: { configured: Boolean(providers.pesapal?.configured ?? config?.features?.pesapal) },
    };
  }
  const usdKesRate = (config) => {
    const rate = Number(config?.fx?.usdKesRateApprox);
    return Number.isFinite(rate) && rate > 0 ? rate : null;
  };
  function approxKesText(usdCentsValue, config) {
    const rate = usdKesRate(config);
    const centsValue = Number(usdCentsValue);
    if (!rate || !Number.isFinite(centsValue) || centsValue <= 0) return '';
    const kes = Math.ceil((centsValue / 100) * rate);
    return `approx. KES ${kes.toLocaleString()}`;
  }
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
    MPESA_NOT_CONFIGURED: 'M-Pesa deposits are not available yet. Nothing was charged.',
    PESAPAL_NOT_CONFIGURED: 'PesaPal deposits are not available yet. Nothing was charged.',
    MPESA_ERROR: 'M-Pesa could not start that deposit. Nothing was charged — please try again.',
    PESAPAL_ERROR: 'PesaPal could not start that deposit. Nothing was charged — please try again.',
    INVALID_PHONE_NUMBER: 'Enter a valid Kenyan M-Pesa phone number, for example 0712 345 678.',
    PREMIUM_REQUIRED: 'That is a Premium feature. Upgrade on the Membership page to unlock it.',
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


  /* Deposit methods: PayPal (USD, default), M-Pesa Daraja (STK push,
     KES charged for a USD credit) and PesaPal (hosted checkout, USD).
     Unconfigured methods are shown honestly as unavailable and cannot
     be submitted. A deposit is only ever shown as successful after
     the KindMeet server verifies it with the provider. */
  function depositMethodsHtml(config, limits) {
    const providers = depositProviders(config);
    const rate = usdKesRate(config);
    const unavailableNote = (name) => `<p class="muted small">${name} is not available yet — it is not configured on the KindMeet server. Nothing will be charged.</p>`;
    return `<fieldset class="km-deposit-methods">
        <legend>Deposit method</legend>
        <label class="km-method"><input type="radio" name="km-deposit-method" value="paypal" checked>
          <span><b>PayPal</b><small>USD (default)${providers.paypal.configured ? '' : ' · not available yet'}</small></span></label>
        <label class="km-method"><input type="radio" name="km-deposit-method" value="mpesa" ${providers.mpesa.configured ? '' : 'disabled'}>
          <span><b>M-Pesa</b><small>STK push to your phone · charged in KES${providers.mpesa.configured ? '' : ' · not available yet'}</small></span></label>
        <label class="km-method"><input type="radio" name="km-deposit-method" value="pesapal" ${providers.pesapal.configured ? '' : 'disabled'}>
          <span><b>PesaPal</b><small>Card / mobile money checkout · USD${providers.pesapal.configured ? '' : ' · not available yet'}</small></span></label>
      </fieldset>
      <p class="muted small" data-km-kes-approx>${rate
        ? `KES amounts are approximate (approx. KES ${rate.toLocaleString()} = $1). Your wallet is credited in USD; the exact KES charged is confirmed by the provider.`
        : 'Your wallet is credited in USD. Any KES amount charged is confirmed by the provider.'}</p>
      <div data-km-method-panel="paypal">
        ${checkoutHost('deposit', '', `data-min-cents="${limits.minDepositUsdCents == null ? '' : esc(limits.minDepositUsdCents)}" data-max-cents="${limits.maxDepositUsdCents == null ? '' : esc(limits.maxDepositUsdCents)}"`)}
      </div>
      <div data-km-method-panel="mpesa" hidden>
        ${providers.mpesa.configured ? `<div class="km-field"><label for="km-mpesa-phone">M-Pesa phone number</label>
          <input class="input" id="km-mpesa-phone" name="phoneNumber" type="tel" inputmode="tel"
            autocomplete="tel" placeholder="0712 345 678"></div>
        <button class="btn btn-primary" type="button" data-km-mpesa-deposit>Send M-Pesa prompt</button>
        <p class="muted small">You will get an STK prompt on that phone. The deposit is credited only after KindMeet verifies the M-Pesa payment on the server.</p>`
        : unavailableNote('M-Pesa')}
      </div>
      <div data-km-method-panel="pesapal" hidden>
        ${providers.pesapal.configured ? `<button class="btn btn-primary" type="button" data-km-pesapal-deposit>Continue to PesaPal checkout</button>
        <p class="muted small">You will be redirected to PesaPal to pay. The deposit is credited only after KindMeet verifies the payment with PesaPal.</p>`
        : unavailableNote('PesaPal')}
      </div>
      <div data-km-deposit-status class="notice" role="status" hidden></div>`;
  }

  function bindDepositMethods(host, config, limits, rerender) {
    const section = host.querySelector('#deposit');
    if (!section) return;
    const status = section.querySelector('[data-km-deposit-status]');
    const setStatus = (text, kind = '') => {
      if (!status) return;
      status.hidden = !text;
      status.textContent = text || '';
      status.className = `notice${kind === 'error' ? ' error' : ''}`;
    };
    const amountInput = section.querySelector('#km-deposit-amount');
    const kesNote = section.querySelector('[data-km-kes-approx]');
    const rate = usdKesRate(config);
    const updateKes = () => {
      if (!kesNote || !rate) return;
      const centsValue = parseUsdToCents(amountInput?.value);
      const approx = approxKesText(centsValue, config);
      kesNote.textContent = approx
        ? `That is ${approx} (approximate, at approx. KES ${rate.toLocaleString()} = $1). Your wallet is credited in USD; the exact KES charged is confirmed by the provider.`
        : `KES amounts are approximate (approx. KES ${rate.toLocaleString()} = $1). Your wallet is credited in USD; the exact KES charged is confirmed by the provider.`;
    };
    amountInput?.addEventListener('input', updateKes);
    updateKes();
    section.querySelectorAll('input[name="km-deposit-method"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        section.querySelectorAll('[data-km-method-panel]').forEach((panel) => {
          panel.hidden = panel.dataset.kmMethodPanel !== radio.value;
        });
        setStatus('');
      });
    });
    const readAmount = () => {
      const amountUsdCents = parseUsdToCents(amountInput?.value);
      const problem = amountError(
        amountUsdCents, limits.minDepositUsdCents, limits.maxDepositUsdCents, 'deposit',
      );
      if (problem) {
        setStatus(problem, 'error');
        amountInput?.focus();
        return null;
      }
      return amountUsdCents;
    };
    section.querySelector('[data-km-mpesa-deposit]')?.addEventListener('click', async (event) => {
      const amountUsdCents = readAmount();
      if (!amountUsdCents) return;
      const phoneNumber = section.querySelector('#km-mpesa-phone')?.value.trim() || '';
      if (!phoneNumber) {
        setStatus('Enter your M-Pesa phone number first.', 'error');
        section.querySelector('#km-mpesa-phone')?.focus();
        return;
      }
      const button = event.target;
      button.disabled = true;
      setStatus('Sending the M-Pesa prompt to your phone…');
      try {
        const result = await api('/api/payments/mpesa/deposits', {
          method: 'POST',
          body: JSON.stringify({ amountUsdCents, phoneNumber, idempotencyKey: idempotencyKey() }),
        });
        setStatus(`Check your phone and enter your M-Pesa PIN${result.amountKes ? ` to pay KES ${Number(result.amountKes).toLocaleString()}` : ''}. `
          + 'KindMeet is verifying the payment — this can take a minute. Do not pay again.');
        // Poll the server verify endpoint; only its COMPLETED answer
        // (callback + Daraja query) marks the deposit successful.
        for (let attempt = 0; attempt < 24; attempt += 1) {
          await pause(5000);
          let check;
          try {
            check = await api(`/api/payments/mpesa/deposits/${encodeURIComponent(result.paymentId)}/verify`, { method: 'POST' });
          } catch { continue; }
          if (check.status === 'COMPLETED') {
            toast('M-Pesa deposit confirmed by KindMeet.', 'success');
            await rerender({ kind: 'success', text: 'M-Pesa deposit confirmed by KindMeet and added to your wallet balance below.' });
            return;
          }
          if (check.status === 'FAILED') {
            setStatus('That M-Pesa payment was not completed, so nothing was credited. You can try again.', 'error');
            button.disabled = false;
            return;
          }
        }
        setStatus('KindMeet has not confirmed that M-Pesa payment yet. If you entered your PIN, check your wallet history in a few minutes before paying again — do not pay twice.');
        button.disabled = false;
      } catch (error) {
        setStatus(error.status === 503
          ? 'M-Pesa deposits are not available yet. Nothing was charged.'
          : walletError(error), 'error');
        button.disabled = false;
      }
    });
    section.querySelector('[data-km-pesapal-deposit]')?.addEventListener('click', async (event) => {
      const amountUsdCents = readAmount();
      if (!amountUsdCents) return;
      const button = event.target;
      button.disabled = true;
      setStatus('Preparing PesaPal checkout…');
      try {
        const result = await api('/api/payments/pesapal/deposits', {
          method: 'POST',
          body: JSON.stringify({ amountUsdCents, idempotencyKey: idempotencyKey() }),
        });
        const redirect = new URL(result.redirectUrl || '');
        if (redirect.protocol !== 'https:' || !/(^|\.)pesapal\.com$/.test(redirect.hostname)) {
          throw new Error('PESAPAL_ERROR');
        }
        setStatus('Redirecting you to PesaPal to complete the payment…');
        location.href = redirect.toString();
      } catch (error) {
        setStatus(error.status === 503
          ? 'PesaPal deposits are not available yet. Nothing was charged.'
          : walletError(error), 'error');
        button.disabled = false;
      }
    });
  }

  /* Returning from PesaPal hosted checkout: the wallet URL carries
     OrderTrackingId. Verify it with the server (GetTransactionStatus)
     once, then clean the URL. Never mark it successful locally. */
  async function settlePesapalReturn() {
    const params = new URLSearchParams(location.search);
    const orderTrackingId = params.get('OrderTrackingId') || params.get('orderTrackingId');
    if (!orderTrackingId || !isSignedIn()) return null;
    const guardKey = `km_pesapal_return_${orderTrackingId}`;
    try {
      if (sessionStorage.getItem(guardKey)) return null;
      sessionStorage.setItem(guardKey, '1');
    } catch { /* storage unavailable: still verify once per render */ }
    try {
      const result = await api('/api/payments/pesapal/verify', {
        method: 'POST',
        body: JSON.stringify({ orderTrackingId }),
      });
      try { history.replaceState(null, '', location.pathname + location.hash); } catch {}
      if (result.status === 'COMPLETED') {
        return { kind: 'success', text: 'PesaPal deposit confirmed by KindMeet and added to your wallet balance below.' };
      }
      if (result.status === 'FAILED') {
        return { kind: 'error', text: 'That PesaPal payment was not completed, so nothing was credited. You can try again below.' };
      }
      return { kind: 'pending', text: 'KindMeet is still verifying that PesaPal payment. It will appear in your wallet history once confirmed — please do not pay again.' };
    } catch (error) {
      try { history.replaceState(null, '', location.pathname + location.hash); } catch {}
      return {
        kind: 'error',
        text: error.status === 503
          ? 'PesaPal deposits are not available yet. Nothing was charged.'
          : 'KindMeet could not verify that PesaPal payment yet. Check your wallet history before paying again — do not pay twice.',
      };
    }
  }

  async function renderWallet(host, flash) {
    const head = hero('Wallet', 'Your KindMeet wallet', 'One USD balance for deposits, sending money, coins and premium — plus your coin balance.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('wallet'); return; }
    host.innerHTML = head + wakeLoading('wallet');
    try {
      if (!flash) flash = await settlePesapalReturn() || flash;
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
          <h2>Deposit to your wallet</h2>
          <p class="muted">Top up your USD wallet balance. Deposit from ${esc(usdCents(limits.minDepositUsdCents ?? 100))}. ${esc(limitsText(limits.minDepositUsdCents, limits.maxDepositUsdCents))}
            Pay with PayPal (USD, default), M-Pesa or PesaPal when available. The deposit is credited only after KindMeet verifies it with the provider; pending deposits are not spendable.</p>
          <div class="km-field"><label for="km-deposit-amount">Deposit amount (USD)</label>
            <input class="input km-amount-input" id="km-deposit-amount" name="amountUsd" type="number" inputmode="decimal"
              min="${limits.minDepositUsdCents == null ? '0.01' : esc((limits.minDepositUsdCents / 100).toFixed(2))}"
              ${limits.maxDepositUsdCents == null ? '' : `max="${esc((limits.maxDepositUsdCents / 100).toFixed(2))}"`}
              step="0.01" placeholder="10.00" autocomplete="off"></div>
          ${depositMethodsHtml(config, limits)}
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
            : subscription?.isPremium
              ? `<p><b>${esc(subscription.plan?.name || subscription.planName || subscription.planId || subscription.plan || 'KindMeet Premium')}</b>
                 ${statusChip(subscription.status || 'active')}
                 ${subscriptionExpiry(subscription) ? `<span class="muted">Until ${esc(when(subscriptionExpiry(subscription)))}</span>` : ''}</p>`
              : subscription?.status === 'expired'
                ? '<p class="muted">Your Premium has expired, so you are back on the free plan (30 swipes a day; likes received and Super Likes need Premium). Renew below from your wallet balance, or directly with PayPal.</p>'
                : '<p class="muted">You are on the free plan (30 swipes a day). Pay for premium from your wallet balance, or directly with PayPal, to see who liked you, swipe without a daily limit and send Super Likes.</p>'}
          ${plans.length ? `<div class="plans">${plans.map((plan) => planCard(plan, {
            currentPlanId: subscription?.isPremium ? (subscription?.planId || subscription?.plan?.id) : null,
            expiry: subscriptionExpiry(subscription),
            balanceUsdCents, signedIn: true, depositHref: '#deposit',
            usdKesRateApprox: usdKesRate(config),
          })).join('')}</div>`
            : unavailable('Plans unavailable', 'No membership plans are configured right now. The free plan remains available.')}
        </section>
        <section class="km-card km-anchor" id="history"><h2>Wallet history</h2>
          <p class="muted">Deposits, transfers in and out, and coin and premium purchases in one history.</p>
          ${transactionRows(listOf(wallet, 'transactions'))}</section>`;
      bindDepositMethods(host, config, limits, (nextFlash) => renderWallet(host, nextFlash));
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
    const head = hero('Referrals', 'Invite friends', 'Share your invite link: when a friend registers with your code you earn wallet coins and Tap Game coins. You can also receive wallet money with your referral code.');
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
            ${referralUsd == null ? '' : `<p class="km-stat-sub">Plus ${esc(usdCents(referralUsd))} USD earned.</p>`}
            <p class="km-stat-sub">Wallet coins from referrals${data.rewardCoins ? ` (${esc(coins(data.rewardCoins))} per friend who joins)` : ''}.</p></section>
          <section class="km-card"><span class="km-stat-label">Game coins earned</span><div class="km-stat-value">${esc(coins(data.gameCoinsEarned))}</div>
            <p class="km-stat-sub">Tap Game coins from referrals${data.gameReferralBonus ? ` (${esc(coins(data.gameReferralBonus))} per friend who joins)` : ''}. Game coins are separate from your wallet and USD balance. <a href="games.html">Open Tap Game</a></p></section>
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

  /* Notifications inbox: GET /api/notifications?filter=&limit=&cursor=
   * ({notifications, unreadCount, nextCursor, hasMore}), mark-read /
   * read-all / delete on the same resource. The topbar bell badge
   * (ui.js) is refreshed after every change. Push preferences live in
   * Settings (phase-c.js) and are linked, not duplicated, here. */
  const notifState = { filter: 'all', cursor: null, hasMore: false, unreadCount: 0, loading: false, seq: 0 };

  const notifIcon = (type) => {
    const key = String(type || '').toLowerCase();
    if (key.includes('message') || key.includes('chat')) return 'message';
    if (key.includes('match') || key.includes('like')) return 'heart';
    if (key.includes('gift') || key.includes('coin') || key.includes('wallet') || key.includes('payment')) return 'gift';
    if (key.includes('verif') || key.includes('security') || key.includes('report')) return 'shield';
    if (key.includes('premium') || key.includes('subscription')) return 'crown';
    return 'bell';
  };

  /* Only same-site page links (or https) are ever navigated to. */
  const safeNotifUrl = (value) => {
    const url = String(value || '').trim();
    if (/^[a-z0-9-]+\.html(\?[^\s"'<>]*)?(#[^\s"'<>]*)?$/i.test(url)) return url;
    if (/^\/[a-z0-9-]+\.html(\?[^\s"'<>]*)?(#[^\s"'<>]*)?$/i.test(url)) return url.slice(1);
    if (/^https:\/\//i.test(url) && !/[\s"'<>\\]/.test(url)) return url;
    return '';
  };

  const notifWhen = (value) => {
    const date = value ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return '';
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
    if (seconds < 60) return 'Just now';
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`;
    return when(value);
  };

  function notifItemHtml(n) {
    const isUnread = !n.read && !n.readAt;
    const url = safeNotifUrl(n.url || n.data?.url);
    return `<article class="km-notif${isUnread ? ' unread' : ''}${url ? ' is-clickable' : ''}" data-km-notif-id="${esc(n.id || '')}"${url ? ` data-km-notif-url="${esc(url)}"` : ''}>
      <span class="km-notif-icon">${icon(notifIcon(n.type), 18)}</span>
      <div class="km-notif-body"><h3>${esc(n.title || 'KindMeet update')}</h3><p>${esc(n.body || n.message || '')}</p>
      <p class="muted small"><time datetime="${esc(n.createdAt || '')}" title="${esc(when(n.createdAt))}">${esc(notifWhen(n.createdAt))}</time></p>
      <div class="km-notif-actions">
        ${url ? `<a class="btn btn-soft btn-sm" href="${esc(url)}" data-km-notif-open>${esc(tr('notifications.openItem', 'Open'))}</a>` : ''}
        ${isUnread && n.id ? `<button class="btn btn-soft btn-sm" type="button" data-km-read="${esc(n.id)}">${esc(tr('notifications.markRead', 'Mark as read'))}</button>` : ''}
        ${n.id ? `<button class="btn btn-soft btn-sm km-notif-delete" type="button" data-km-notif-delete="${esc(n.id)}" aria-label="${esc(tr('notifications.delete', 'Delete'))}">${icon('x', 14)} ${esc(tr('notifications.delete', 'Delete'))}</button>` : ''}
      </div></div>
      ${isUnread ? '<span class="km-dot" aria-label="Unread"></span>' : ''}</article>`;
  }

  function notifEmptyText() {
    if (notifState.filter === 'unread') return tr('notifications.emptyUnread', 'No unread notifications. You are all caught up.');
    if (notifState.filter === 'read') return tr('notifications.emptyRead', 'No read notifications yet.');
    return 'No notifications yet. Matches, likes and messages will appear here.';
  }

  function updateNotifChrome(host) {
    host.querySelectorAll('[data-km-notif-filter]').forEach((tab) => {
      const active = tab.dataset.kmNotifFilter === notifState.filter;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-pressed', String(active));
    });
    const chip = host.querySelector('[data-km-notif-unread-chip]');
    if (chip) chip.textContent = tr('notifications.unreadCount', '{count} unread', { count: notifState.unreadCount });
    const readAll = host.querySelector('[data-km-read-all]');
    if (readAll) readAll.disabled = notifState.unreadCount === 0;
    const footer = host.querySelector('[data-km-notif-footer]');
    if (footer) {
      footer.innerHTML = notifState.hasMore
        ? `<div class="browse-more"><button class="btn btn-outline" type="button" data-km-notif-load-more>${esc(tr('notifications.loadMore', 'Load more'))}</button><p class="muted small" data-km-notif-more-status role="status"></p></div>`
        : '';
    }
  }

  function syncNotifEmptyState(host) {
    const list = host.querySelector('[data-km-notif-list]');
    if (list && !list.querySelector('.km-notif')) list.innerHTML = emptyRow(notifEmptyText());
  }

  async function loadNotifications(host, { append = false } = {}) {
    // A reset (filter change) supersedes an in-flight page via seq;
    // only appends are blocked while a page is loading.
    if (append && (notifState.loading || !notifState.hasMore)) return;
    const seq = append ? notifState.seq : ++notifState.seq;
    notifState.loading = true;
    const list = host.querySelector('[data-km-notif-list]');
    if (!append && list) list.innerHTML = loading;
    if (append) {
      const button = host.querySelector('[data-km-notif-load-more]');
      if (button) { button.disabled = true; button.textContent = tr('common.loading', 'Loading…'); }
    }
    try {
      const params = new URLSearchParams({ filter: notifState.filter, limit: '20' });
      if (append && notifState.cursor) params.set('cursor', notifState.cursor);
      const result = await api(`/api/notifications?${params.toString()}`);
      if (seq !== notifState.seq || !host.isConnected) return;
      const notifications = listOf(result, 'notifications');
      if (Number.isFinite(Number(result?.unreadCount))) notifState.unreadCount = Math.max(0, Number(result.unreadCount));
      else if (!append) notifState.unreadCount = notifications.filter((n) => !n.read && !n.readAt).length;
      notifState.cursor = result?.nextCursor || null;
      notifState.hasMore = Boolean(result?.hasMore && notifState.cursor);
      if (list) {
        if (append) list.insertAdjacentHTML('beforeend', notifications.map(notifItemHtml).join(''));
        else list.innerHTML = notifications.length ? notifications.map(notifItemHtml).join('') : emptyRow(notifEmptyText());
      }
      updateNotifChrome(host);
      window.KindMeetNotifications?.set(notifState.unreadCount);
    } catch (error) {
      if (seq !== notifState.seq || !host.isConnected) return;
      if (!append) {
        const section = host.querySelector('[data-km-notif-section]');
        if (section) section.outerHTML = errorBox(error, 'notifications');
      } else {
        const status = host.querySelector('[data-km-notif-more-status]');
        if (status) status.textContent = messageFor(error);
        const button = host.querySelector('[data-km-notif-load-more]');
        if (button) { button.disabled = false; button.textContent = tr('common.retry', 'Try again'); }
      }
    } finally {
      if (seq === notifState.seq) notifState.loading = false;
    }
  }

  async function renderNotifications(host) {
    const head = hero('Notifications', 'Notifications', 'Matches, likes, messages and account updates.');
    if (!isSignedIn()) { host.innerHTML = head + signInPanel('notifications'); return; }
    const requested = new URLSearchParams(location.search).get('filter');
    if (['all', 'unread', 'read'].includes(requested)) notifState.filter = requested;
    host.innerHTML = `${head}<section class="km-card" data-km-notif-section>
      <div class="km-notif-toolbar">
        <nav class="km-notif-tabs" aria-label="Filter notifications">
          ${[['all', 'notifications.filterAll', 'All'], ['unread', 'notifications.filterUnread', 'Unread'], ['read', 'notifications.filterRead', 'Read']]
            .map(([value, key, fallback]) => `<button class="km-notif-tab${notifState.filter === value ? ' active' : ''}" type="button" data-km-notif-filter="${value}" aria-pressed="${notifState.filter === value}">${esc(tr(key, fallback))}</button>`).join('')}
        </nav>
        <span class="km-chip" data-km-notif-unread-chip>${esc(tr('notifications.unreadCount', '{count} unread', { count: notifState.unreadCount }))}</span>
      </div>
      <div class="km-actions" style="margin:0 0 14px">
        <button class="btn btn-soft" type="button" data-km-read-all>${esc(tr('notifications.markAllRead', 'Mark all as read'))}</button>
        <a class="btn btn-outline" href="settings.html#notifications">${icon('bell', 16)} ${esc(tr('nav.notificationPreferences', 'Notification preferences'))}</a>
      </div>
      <div data-km-notif-list aria-live="polite">${loading}</div>
      <div data-km-notif-footer></div>
    </section>`;

    host.querySelectorAll('[data-km-notif-filter]').forEach((tab) => tab.addEventListener('click', () => {
      if (notifState.filter === tab.dataset.kmNotifFilter) return;
      notifState.filter = tab.dataset.kmNotifFilter;
      notifState.cursor = null;
      notifState.hasMore = false;
      updateNotifChrome(host);
      loadNotifications(host);
    }));

    host.querySelector('[data-km-read-all]')?.addEventListener('click', async (event) => {
      event.currentTarget.disabled = true;
      try {
        await api('/api/notifications/read-all', { method: 'POST' });
        notifState.unreadCount = 0;
        window.KindMeetNotifications?.refresh(true);
        await loadNotifications(host);
      } catch (error) {
        toast(messageFor(error), 'error');
        updateNotifChrome(host);
      }
    });

    // One delegated handler for list items (initial + appended pages).
    host.querySelector('[data-km-notif-list]')?.addEventListener('click', async (event) => {
      const item = event.target.closest('.km-notif');
      if (!item) return;
      const id = item.dataset.kmNotifId;
      const wasUnread = item.classList.contains('unread');

      const deleteButton = event.target.closest('[data-km-notif-delete]');
      if (deleteButton) {
        deleteButton.disabled = true;
        try {
          await api(`/api/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' });
          item.remove();
          if (wasUnread) notifState.unreadCount = Math.max(0, notifState.unreadCount - 1);
          updateNotifChrome(host);
          syncNotifEmptyState(host);
          window.KindMeetNotifications?.refresh(true);
          toast(tr('notifications.deleted', 'Notification deleted.'), 'success');
        } catch (error) {
          toast(messageFor(error), 'error');
          deleteButton.disabled = false;
        }
        return;
      }

      const readButton = event.target.closest('[data-km-read]');
      if (readButton) {
        readButton.disabled = true;
        try {
          await api(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
          if (wasUnread) notifState.unreadCount = Math.max(0, notifState.unreadCount - 1);
          if (notifState.filter === 'unread') item.remove();
          else {
            item.classList.remove('unread');
            item.querySelector('.km-dot')?.remove();
            readButton.remove();
          }
          updateNotifChrome(host);
          syncNotifEmptyState(host);
          window.KindMeetNotifications?.refresh(true);
        } catch (error) {
          toast(messageFor(error), 'error');
          readButton.disabled = false;
        }
        return;
      }

      // Clickable item / Open link: mark read best-effort (never block
      // navigation on a slow server), then go to the target.
      const url = item.dataset.kmNotifUrl;
      if (url && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        if (wasUnread && id) {
          await Promise.race([
            api(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', timeoutMs: 3000 }).catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 1500)),
          ]);
          window.KindMeetNotifications?.refresh(true);
        }
        location.href = url;
      }
    });

    if (!host.dataset.kmNotifBound) {
      host.dataset.kmNotifBound = '1';
      host.addEventListener('click', (event) => {
        if (event.target.closest('[data-km-notif-load-more]')) loadNotifications(host, { append: true });
      });
    }

    await loadNotifications(host);
  }

  async function hydrateEmailVerification(host) {
    const slot = host.querySelector('#km-email-verification');
    if (!slot) return;
    try {
      const { user } = await api('/api/auth/me');
      slot.innerHTML = user.emailVerifiedAt
        ? `<p><b>${esc(user.email)}</b> is verified.</p>`
        : `<p class="muted"><b>${esc(user.email)}</b> is not verified yet. Verifying helps you recover your account if you forget your password.</p>
           <form id="km-resend-verify"><button class="btn btn-primary" type="submit">Send verification email</button>
           <div data-status class="notice" role="status"></div></form>`;
      slot.querySelector('#km-resend-verify')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = event.target;
        const status = form.querySelector('[data-status]');
        const button = form.querySelector('button[type=submit]');
        button.disabled = true;
        try {
          const result = await api('/api/auth/verify-email/request', { method: 'POST' });
          status.textContent = result.alreadyVerified
            ? 'Your email address is already verified.'
            : 'Verification email sent. Open the link within 24 hours.';
          status.className = 'notice';
        } catch (error) {
          status.textContent = messageFor(error);
          status.className = 'notice error';
        } finally { button.disabled = false; }
      });
    } catch (error) {
      slot.innerHTML = `<p class="muted">${esc(messageFor(error))}</p>`;
    }
  }

  async function hydrateBlockedList(host) {
    const slot = host.querySelector('#km-blocked-list');
    if (!slot) return;
    try {
      const { blocks } = await api('/api/discover/blocks');
      if (!blocks?.length) {
        slot.innerHTML = emptyRow('You have not blocked anyone. Block or report a member from their profile, a match or a conversation.');
        return;
      }
      slot.innerHTML = `<div class="km-list">${blocks.map((block) => {
        const name = block.user?.profile?.displayName || 'KindMeet member';
        const place = [block.user?.profile?.city, block.user?.profile?.country].filter(Boolean).join(', ');
        return `<div class="km-row"><div><b>${esc(name)}</b><p>${esc(place || 'Location hidden')} · blocked ${esc(when(block.createdAt))}</p></div>
          <span class="km-actions">
            <button class="btn btn-soft btn-sm" type="button" data-km-report="${esc(block.user?.id || '')}" data-km-name="${esc(name)}">Report</button>
            <button class="btn btn-outline btn-sm" type="button" data-km-unblock="${esc(block.user?.id || '')}" data-km-name="${esc(name)}">Unblock</button>
          </span></div>`;
      }).join('')}</div>`;
      slot.querySelectorAll('[data-km-unblock]').forEach((button) => button.addEventListener('click', async () => {
        if (!window.confirm(`Unblock ${button.dataset.kmName}? They will be able to see your profile and contact you again.`)) return;
        button.disabled = true;
        try {
          await api(`/api/discover/blocks/${encodeURIComponent(button.dataset.kmUnblock)}`, { method: 'DELETE' });
          toast(`${button.dataset.kmName} has been unblocked.`, 'success');
          await hydrateBlockedList(host);
        } catch (error) { toast(messageFor(error), 'error'); button.disabled = false; }
      }));
      slot.querySelectorAll('[data-km-report]').forEach((button) => button.addEventListener('click', () => {
        window.KindMeet?.openSafetyDialog?.({
          targetId: button.dataset.kmReport, name: button.dataset.kmName, mode: 'report',
          onDone: () => hydrateBlockedList(host),
        });
      }));
    } catch (error) {
      slot.innerHTML = `<p class="muted">${esc(messageFor(error))}</p>`;
    }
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
      <section class="km-card" id="email-verification"><h2>Email verification</h2>
        <div id="km-email-verification"><p class="muted">Checking your email verification…</p></div></section>
      <section class="km-card" id="blocked"><h2>Blocked members</h2>
        <p class="muted">Blocked members cannot see your profile, like you, match with you or message you.</p>
        <div id="km-blocked-list"><p class="muted">Loading blocked members…</p></div>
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
    hydrateEmailVerification(host);
    hydrateBlockedList(host);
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
      ${priceCents != null && approxKesText(priceCents, { fx: { usdKesRateApprox: ctx.usdKesRateApprox } })
        ? `<p class="muted small">${esc(approxKesText(priceCents, { fx: { usdKesRateApprox: ctx.usdKesRateApprox } }))} (approximate)</p>` : ''}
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
      const hasSubscription = Boolean(subscription?.isPremium);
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
            <p><b>${esc(subscription.plan?.name || subscription.planName || subscription.planId || subscription.plan || 'KindMeet Premium')}</b>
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
            <p class="muted">${subscription?.status === 'expired'
              ? 'Your Premium has expired, so you are back on the free plan. Renew below to see who liked you again, swipe without a daily limit and send Super Likes.'
              : 'You are on the free plan (30 swipes a day). Choose a paid plan below to see who liked you, swipe without a daily limit and send Super Likes. Pay from your wallet balance, or directly with PayPal.'}</p>
            <p class="muted">Wallet balance: <b>${esc(usdCents(balanceUsdCents))}</b> available${wallet?.pendingUsdCents ? `, ${esc(usdCents(wallet.pendingUsdCents))} pending` : ''}.
              <a href="wallet.html#deposit">Deposit USD</a> · <a href="wallet.html">Open wallet</a></p>`;
        }
      }
      if (plansHost) {
        const plans = listOf(config, 'plans');
        plansHost.innerHTML = plans.length
          ? plans.map((plan) => planCard(plan, {
              currentPlanId: subscription?.isPremium ? (subscription?.planId || subscription?.plan?.id) : null,
              expiry, balanceUsdCents, signedIn: isSignedIn(),
              usdKesRateApprox: usdKesRate(config),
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

  /* Reports review + photo moderation (admin guard is server-side). */
  const REPORT_ACTIONS = [
    ['under_review', 'Under review'], ['resolve', 'Resolve'], ['dismiss', 'Dismiss'],
    ['suspend', 'Suspend member'], ['ban', 'Ban member'],
  ];

  function reportRow(report) {
    const targetName = report.target?.profile?.displayName || report.target?.email || 'member';
    const reporterName = report.reporter?.profile?.displayName || report.reporter?.email || 'member';
    return `<article class="km-row km-report" data-report-id="${esc(report.id)}">
      <div>
        <b>${esc(report.reason || 'report')}</b> ${statusChip(report.status)}
        <p>About <b>${esc(targetName)}</b> (${esc(report.target?.status || '')}) · reported by ${esc(reporterName)} · ${esc(when(report.createdAt))}</p>
        ${report.details ? `<p class="muted">${esc(report.details)}</p>` : ''}
        ${report.adminNote ? `<p class="muted small">Admin note: ${esc(report.adminNote)}</p>` : ''}
        <div class="km-actions" data-report-actions>
          ${REPORT_ACTIONS.map(([action, label]) => `<button class="btn ${action === 'ban' || action === 'suspend' ? 'btn-danger' : 'btn-soft'} btn-sm" type="button" data-report-action="${action}" data-report-target="${esc(targetName)}">${label}</button>`).join('')}
          <button class="btn btn-outline btn-sm" type="button" data-report-conversation aria-expanded="false">View reported conversation</button>
        </div>
        <div data-report-conversation-host hidden></div>
        <div data-status class="notice" role="status"></div>
      </div>
    </article>`;
  }

  /* Read-only view of the conversation attached to a report
   * (GET /api/admin/reports/:id/conversation). Messages are shown
   * exactly as stored; there is no reply/edit control here. */
  function reportedConversationHtml(payload) {
    const messages = listOf(payload, 'messages')
      .concat(listOf(payload?.conversation, 'messages'));
    const members = listOf(payload?.conversation, 'members');
    const memberName = (id) => {
      const member = members.find((m) => String(m.user?.id || m.userId || m.id) === String(id));
      return member?.user?.profile?.displayName || member?.user?.email || '';
    };
    if (!messages.length) return '<p class="muted">No messages are attached to this report.</p>';
    return `<p class="muted small">Reported conversation — read-only, ${messages.length} message${messages.length === 1 ? '' : 's'}.</p>
      <div class="km-report-conversation">${messages.map((message) => {
        const sender = message.sender?.profile?.displayName || message.sender?.email
          || message.senderName || memberName(message.senderId) || message.senderId || 'member';
        const imageUrl = typeof message.imageUrl === 'string' && /^https:\/\/[^\s"'<>\\]+$/.test(message.imageUrl)
          ? message.imageUrl : '';
        return `<article class="km-report-message">
          <p class="muted small"><b>${esc(sender)}</b> · ${esc(when(message.createdAt))}${message.readAt ? ` · read ${esc(when(message.readAt))}` : ''}</p>
          ${imageUrl ? `<img class="chat-image" src="${esc(imageUrl)}" alt="Shared photo in reported conversation" loading="lazy">` : ''}
          ${message.body ? `<p>${esc(message.body)}</p>` : ''}
        </article>`;
      }).join('')}</div>`;
  }

  function bindReportConversation(host) {
    host.querySelectorAll('[data-report-conversation]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-report-id]');
        const panel = row.querySelector('[data-report-conversation-host]');
        if (!panel.hidden) {
          panel.hidden = true;
          button.textContent = 'View reported conversation';
          button.setAttribute('aria-expanded', 'false');
          return;
        }
        panel.hidden = false;
        button.setAttribute('aria-expanded', 'true');
        if (panel.dataset.loaded) { button.textContent = 'Hide reported conversation'; return; }
        button.disabled = true;
        panel.innerHTML = '<p class="muted" role="status">Loading reported conversation…</p>';
        try {
          const payload = await api(`/api/admin/reports/${encodeURIComponent(row.dataset.reportId)}/conversation`);
          panel.innerHTML = reportedConversationHtml(payload);
          panel.dataset.loaded = '1';
          button.textContent = 'Hide reported conversation';
        } catch (error) {
          panel.innerHTML = `<p class="notice error" role="alert">${esc(error.status === 404
            ? 'No conversation is linked to this report.'
            : messageFor(error))}</p>`;
        } finally { button.disabled = false; }
      });
    });
  }

  /* User management: search name/email/ID, status + reported/blocked
   * filters, photo/location/verification/plan/last-active, and
   * suspend/ban/restore (server RBAC + audit; buttons only for roles
   * the API allows, the server still enforces). */
  function adminUserRow(u, canChangeStatus) {
    const name = u.profile?.displayName || u.email || 'member';
    const location = [u.profile?.city, u.profile?.country].filter(Boolean).join(', ');
    const photo = typeof u.photoUrl === 'string' && /^https:\/\/[^\s"'<>\\]+$/.test(u.photoUrl)
      ? `<img class="km-admin-user-photo" src="${esc(u.photoUrl)}" alt="" loading="lazy" width="48" height="48">`
      : `<span class="km-admin-user-photo km-admin-user-initial" aria-hidden="true">${esc(name.charAt(0).toUpperCase())}</span>`;
    const actions = canChangeStatus && u.status !== 'DELETED' ? `<div class="km-actions">
        ${u.status !== 'SUSPENDED' ? '<button class="btn btn-soft btn-sm" type="button" data-user-status="SUSPENDED">Suspend</button>' : ''}
        ${u.status !== 'BANNED' ? '<button class="btn btn-danger btn-sm" type="button" data-user-status="BANNED">Ban</button>' : ''}
        ${u.status !== 'ACTIVE' ? '<button class="btn btn-primary btn-sm" type="button" data-user-status="ACTIVE">Restore</button>' : ''}
      </div>` : '';
    return `<article class="km-row km-admin-user" data-admin-user-id="${esc(u.id)}">
      ${photo}
      <div>
        <b>${esc(name)}</b> ${statusChip(u.status)}
        <p class="muted small">${esc(u.email || '')} · ID ${esc(u.id)}</p>
        <p class="muted small">Registered ${esc(when(u.createdAt))}${location ? ` · ${esc(location)}` : ''}
          · ${u.verifiedAt ? 'Verified badge' : 'Unverified'}${u.emailVerifiedAt ? ' · email verified' : ''}
          · ${u.isPremium ? `Premium until ${esc(when(u.premiumUntil))}` : 'Free plan'}</p>
        <p class="muted small">Last active ${u.lastActiveAt ? esc(when(u.lastActiveAt)) : 'never'}
          · ${esc(u.reportsReceived ?? 0)} report(s) against · blocked by ${esc(u.blockedByCount ?? 0)}</p>
        ${actions}<div data-status class="notice" role="status"></div>
      </div>
    </article>`;
  }
  function adminUsersSection(payload, canChangeStatus) {
    if (!payload) return '';
    const rows = listOf(payload, 'users');
    return `<section class="km-card" id="admin-users"><h2>User management</h2>
      <p class="muted small">${esc(payload.total ?? rows.length)} registered account(s) match. Search and filters run on the server.</p>
      <form id="km-admin-user-filters" class="km-an-filters">
        <label>Search <input class="input" name="search" placeholder="name, email or user ID"></label>
        <label>Status <select class="select" name="status"><option value="">All</option>
          ${['ACTIVE', 'SUSPENDED', 'BANNED', 'DELETED'].map((x) => `<option value="${x}">${x}</option>`).join('')}</select></label>
        <label><input type="checkbox" name="reported" value="1"> Reported accounts</label>
        <label><input type="checkbox" name="blocked" value="1"> Blocked accounts</label>
        <button class="btn btn-soft btn-sm" type="submit">Apply filters</button>
      </form>
      <div data-admin-users-list>${rows.length ? `<div class="km-list">${rows.map((u) => adminUserRow(u, canChangeStatus)).join('')}</div>` : emptyRow('No users match.')}</div>
    </section>`;
  }
  function bindAdminUsers(host, canChangeStatus, rerender) {
    const bindRows = () => host.querySelectorAll('[data-user-status]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-admin-user-id]');
        const status = row.querySelector('[data-status]');
        if (!window.confirm(`${button.textContent.trim()} this account?`)) return;
        button.disabled = true;
        try {
          await api(`/api/admin/users/${encodeURIComponent(row.dataset.adminUserId)}/status`, {
            method: 'PATCH', body: JSON.stringify({ status: button.dataset.userStatus }),
          });
          toast('Account status updated.', 'success');
          await rerender();
        } catch (error) {
          status.textContent = messageFor(error); status.className = 'notice error';
          button.disabled = false;
        }
      });
    });
    bindRows();
    host.querySelector('#km-admin-user-filters')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const params = new URLSearchParams();
      if (form.elements.search.value.trim()) params.set('search', form.elements.search.value.trim());
      if (form.elements.status.value) params.set('status', form.elements.status.value);
      if (form.elements.reported.checked) params.set('reported', '1');
      if (form.elements.blocked.checked) params.set('blocked', '1');
      const list = host.querySelector('[data-admin-users-list]');
      list.innerHTML = '<p class="muted" role="status">Loading users…</p>';
      try {
        const payload = await api(`/api/admin/users?${params.toString()}`);
        const rows = listOf(payload, 'users');
        list.innerHTML = rows.length
          ? `<p class="muted small">${esc(payload.total ?? rows.length)} account(s) match.</p><div class="km-list">${rows.map((u) => adminUserRow(u, canChangeStatus)).join('')}</div>`
          : emptyRow('No users match these filters.');
        bindRows();
      } catch (error) { list.innerHTML = `<p class="notice error" role="alert">${esc(messageFor(error))}</p>`; }
    });
  }

  function bindReportActions(host, rerender) {
    bindReportConversation(host);
    host.querySelectorAll('[data-report-action]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-report-id]');
        const action = button.dataset.reportAction;
        const status = row.querySelector('[data-status]');
        // Two-step confirm for account-ending actions.
        if (['suspend', 'ban'].includes(action) && button.dataset.armed !== '1') {
          button.dataset.armed = '1';
          button.textContent = `Confirm ${action} ${button.dataset.reportTarget}?`;
          setTimeout(() => { delete button.dataset.armed; }, 6000);
          return;
        }
        row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          const result = await api(`/api/admin/reports/${encodeURIComponent(row.dataset.reportId)}/review`, {
            method: 'POST', body: JSON.stringify({ action }),
          });
          toast(`Report ${String(result.report?.status || '').toLowerCase().replace('_', ' ')}${result.target ? ` — member ${result.target.status.toLowerCase()}` : ''}.`, 'success');
          await rerender();
        } catch (error) {
          status.textContent = messageFor(error);
          status.className = 'notice error';
          row.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        }
      });
    });
  }

  function photoModerationRow(photo) {
    const name = photo.user?.profile?.displayName || photo.user?.email || 'member';
    const url = typeof photo.publicUrl === 'string' && photo.publicUrl.startsWith('https://') ? photo.publicUrl : '';
    return `<article class="km-row" data-photo-id="${esc(photo.id)}">
      <div>${url ? `<img class="km-admin-photo" src="${esc(url)}" alt="Photo awaiting moderation" loading="lazy">` : ''}
        <b>${esc(name)}</b> ${statusChip(photo.moderationStatus)}
        <p class="muted small">${esc(when(photo.createdAt))}</p>
        <div class="km-actions">
          <button class="btn btn-primary btn-sm" type="button" data-photo-moderate="APPROVED">Approve</button>
          <button class="btn btn-danger btn-sm" type="button" data-photo-moderate="REJECTED">Reject</button>
        </div>
        <div data-status class="notice" role="status"></div>
      </div>
    </article>`;
  }

  function bindPhotoModeration(host, rerender) {
    host.querySelectorAll('[data-photo-moderate]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-photo-id]');
        row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          await api(`/api/admin/photos/${encodeURIComponent(row.dataset.photoId)}`, {
            method: 'PATCH',
            body: JSON.stringify({ moderationStatus: button.dataset.photoModerate }),
          });
          toast(`Photo ${button.dataset.photoModerate.toLowerCase()}.`, 'success');
          await rerender();
        } catch (error) {
          const status = row.querySelector('[data-status]');
          status.textContent = messageFor(error);
          status.className = 'notice error';
          row.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        }
      });
    });
  }



  /* Premium plan pricing editor (admin only; the API guard decides).
     Prices are edited in USD and sent as integer cents; the server
     validates plan ids and is the only price authority. */
  function premiumPricingSection(config) {
    if (!config?.plans?.length) return '';
    return `<section class="km-card" id="admin-premium-pricing"><h2>Premium plan prices</h2>
      <p class="muted">Prices members pay for Premium (USD). Changes apply to new purchases immediately; existing subscriptions keep the period they already paid for.</p>
      <form id="km-premium-pricing-form">
        ${config.plans.map((plan) => `<div class="km-field">
          <label for="km-price-${esc(plan.id)}">${esc(plan.name)} (${esc(plan.durationDays)} days) — price (USD)</label>
          <input class="input km-amount-input" id="km-price-${esc(plan.id)}" name="${esc(plan.id)}"
            type="number" inputmode="decimal" min="0.01" step="0.01"
            value="${esc(((plan.priceUsdCents ?? Math.round((plan.priceUsd || 0) * 100)) / 100).toFixed(2))}" required>
        </div>`).join('')}
        <div class="km-field"><label for="km-free-swipe-limit">Free daily swipe limit</label>
          <input class="input" id="km-free-swipe-limit" name="freeDailySwipeLimit" type="number"
            min="0" step="1" value="${esc(config.freeDailySwipeLimit ?? 30)}" required>
          <small class="muted">Premium members always swipe without a daily limit.</small></div>
        <button class="btn btn-primary" type="submit">Save premium prices</button>
        <div data-status class="notice" role="status"></div>
      </form></section>`;
  }

  function bindPremiumPricing(host, rerender) {
    host.querySelector('#km-premium-pricing-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.target;
      const status = form.querySelector('[data-status]');
      const planPrices = {};
      for (const input of form.querySelectorAll('input[name^="premium-"]')) {
        const centsValue = parseUsdToCents(input.value);
        if (!centsValue || centsValue < 1) {
          status.textContent = 'Every plan price must be at least $0.01.';
          status.className = 'notice error';
          input.focus();
          return;
        }
        planPrices[input.name] = centsValue;
      }
      const freeDailySwipeLimit = Number(form.elements.freeDailySwipeLimit.value);
      if (!Number.isInteger(freeDailySwipeLimit) || freeDailySwipeLimit < 0) {
        status.textContent = 'The free daily swipe limit must be a whole number of 0 or more.';
        status.className = 'notice error';
        return;
      }
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        await api('/api/admin/premium/config', {
          method: 'PUT',
          body: JSON.stringify({ planPrices, freeDailySwipeLimit }),
        });
        toast('Premium prices saved.', 'success');
        await rerender();
      } catch (error) {
        status.textContent = error.status === 403
          ? 'Admin access is required to change premium prices. Nothing was changed.'
          : messageFor(error);
        status.className = 'notice error';
        button.disabled = false;
      }
    });
  }

  /* Private admin panel (Phase C): separate login at /admin/login.html,
     role-based sections (server enforces; UI only mirrors), analytics
     from real records, admin/role management + audit log (Super Admin),
     verification review, social scheduling, game task review. */
  const ADMIN_ROLE_LABELS = {
    SUPER_ADMIN: 'Super Admin', FINANCE: 'Finance Admin',
    MODERATOR: 'Moderator', SUPPORT: 'Support Admin',
  };
  const isAdminLoginPage = () => /\/admin\/login\.html$/.test(location.pathname);

  function adminLoginSection() {
    return `<section class="km-card" id="admin-login"><h2>Admin sign in</h2>
      <p class="muted">Authorised KindMeet staff only. Sign-in attempts are recorded in the audit log.</p>
      <form id="km-admin-login-form">
        <div class="km-field"><label for="km-admin-email">Email</label>
          <input class="input" id="km-admin-email" name="email" type="email" autocomplete="username" required></div>
        <div class="km-field"><label for="km-admin-password">Password</label>
          <input class="input" id="km-admin-password" name="password" type="password" autocomplete="current-password" required></div>
        <button class="btn btn-primary" type="submit">Sign in to admin</button>
        <div data-status class="notice" role="status"></div>
      </form></section>`;
  }

  function bindAdminLogin(host, rerender) {
    host.querySelector('#km-admin-login-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const status = form.querySelector('[data-status]');
      const button = form.querySelector('button[type=submit]');
      button.disabled = true;
      try {
        const result = await api('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({
            email: form.elements.email.value.trim(),
            password: form.elements.password.value,
          }),
        });
        state.accessToken = result.accessToken;
        state.user = result.user;
        // Same session persistence as member login (hint only; the
        // access token stays in memory, refresh is the httpOnly cookie).
        persistRealSession(result.user);
        if (isAdminLoginPage()) { location.href = 'index.html'; return; }
        await rerender();
      } catch (error) {
        status.textContent = error?.status === 401
          ? 'Those credentials do not have admin access.'
          : messageFor(error);
        status.className = 'notice error';
        button.disabled = false;
      }
    });
  }

  function verificationRow(request) {
    const name = request.user?.profile?.displayName || request.user?.email || 'member';
    const doc = typeof request.documentUrl === 'string' && request.documentUrl.startsWith('https://')
      ? request.documentUrl : '';
    return `<article class="km-row" data-verification-id="${esc(request.id)}"><div>
      <b>${esc(name)}</b> ${statusChip(request.status)}
      <p class="muted small">${esc(request.user?.email || '')} · ${esc(when(request.createdAt))}</p>
      ${request.note ? `<p>${esc(request.note)}</p>` : ''}
      ${doc ? `<p><a href="${esc(doc)}" target="_blank" rel="noopener noreferrer">View submitted document</a> <span class="muted small">(admin only — never public)</span></p>` : ''}
      <div class="km-actions">
        <button class="btn btn-primary btn-sm" type="button" data-verification-review="APPROVED">Approve badge</button>
        <button class="btn btn-danger btn-sm" type="button" data-verification-review="REJECTED">Reject</button>
      </div>
      <div data-status class="notice" role="status"></div>
    </div></article>`;
  }

  function socialSection(posts, publishingConfigured) {
    const rows = posts.map((post) => `<article class="km-row" data-social-id="${esc(post.id)}"><div>
      <b>${esc(post.platform)}</b> ${statusChip(post.status)}
      <span class="muted small">${esc(when(post.scheduledFor))}</span>
      <p>${esc(post.content)}</p>
      ${post.error ? `<p class="muted small">Status note: ${esc(post.error)}</p>` : ''}
      <div class="km-actions">
        ${post.status !== 'PUBLISHED' ? `<button class="btn btn-soft btn-sm" type="button" data-social-action="queue">${post.status === 'QUEUED' ? 'Queued' : 'Queue'}</button>
        <button class="btn btn-primary btn-sm" type="button" data-social-action="publish">Publish now</button>
        <button class="btn btn-outline btn-sm" type="button" data-social-action="cancel">Cancel</button>
        <button class="btn btn-danger btn-sm" type="button" data-social-action="delete">Delete</button>` : ''}
      </div>
      <div data-status class="notice" role="status"></div>
    </div></article>`).join('');
    return `<section class="km-card" id="admin-social"><h2>Social media scheduling</h2>
      <p class="muted">${publishingConfigured
        ? 'Publishing is configured. Queued posts publish at their scheduled time; a post is only marked published after the publisher confirms.'
        : 'Publishing is not configured yet (SOCIAL_WEBHOOK_URL). Posts can be drafted and queued, and stay queued — nothing is marked published until a publisher confirms.'}</p>
      <form id="km-social-form">
        <div class="km-field"><label for="km-social-platform">Platform</label>
          <select class="select" id="km-social-platform" name="platform">
            ${['instagram', 'facebook', 'telegram', 'whatsapp', 'tiktok', 'x'].map((p) => `<option value="${p}">${p}</option>`).join('')}
          </select></div>
        <div class="km-field"><label for="km-social-content">Post content</label>
          <textarea class="input" id="km-social-content" name="content" rows="3" maxlength="4000" required></textarea></div>
        <div class="km-field"><label for="km-social-media">Media URL (optional, https)</label>
          <input class="input" id="km-social-media" name="mediaUrl" type="url" maxlength="2048"></div>
        <div class="km-field"><label for="km-social-when">Scheduled for</label>
          <input class="input" id="km-social-when" name="scheduledFor" type="datetime-local" required></div>
        <div class="km-field"><label for="km-social-status">Status</label>
          <select class="select" id="km-social-status" name="status">
            <option value="DRAFT">Draft</option><option value="QUEUED">Queued</option>
          </select></div>
        <button class="btn btn-primary" type="submit">Schedule post</button>
        <div data-status class="notice" role="status"></div>
      </form>
      <h3>Scheduled posts</h3>
      ${posts.length ? `<div class="km-list">${rows}</div>` : emptyRow('No scheduled posts yet.')}
    </section>`;
  }

  function adminsSection(admins, roles) {
    const rows = admins.map((admin) => `<article class="km-row" data-admin-id="${esc(admin.id)}"><div>
      <b>${esc(admin.displayName || admin.email)}</b> ${statusChip(admin.adminRole || 'NONE')}
      <p class="muted small">${esc(admin.email)} · ${esc(admin.status)}</p>
      <div class="km-actions">
        <select class="select" data-admin-role-select aria-label="Admin role for ${esc(admin.email)}">
          <option value="" ${!admin.adminRole ? 'selected' : ''}>No admin access</option>
          ${roles.map((role) => `<option value="${role}" ${admin.adminRole === role ? 'selected' : ''}>${esc(ADMIN_ROLE_LABELS[role] || role)}</option>`).join('')}
        </select>
        <button class="btn btn-soft btn-sm" type="button" data-admin-role-save>Save role</button>
      </div>
      <div data-status class="notice" role="status"></div>
    </div></article>`).join('');
    return `<section class="km-card" id="admin-admins"><h2>Administrators</h2>
      <p class="muted">Only the Super Admin can create administrators and assign roles.</p>
      <form id="km-admin-create-form">
        <div class="km-field"><label for="km-new-admin-name">Display name</label>
          <input class="input" id="km-new-admin-name" name="displayName" required minlength="2" maxlength="80"></div>
        <div class="km-field"><label for="km-new-admin-email">Email</label>
          <input class="input" id="km-new-admin-email" name="email" type="email" required></div>
        <div class="km-field"><label for="km-new-admin-password">Temporary password (12+ characters)</label>
          <input class="input" id="km-new-admin-password" name="password" type="password" required minlength="12" maxlength="128" autocomplete="new-password"></div>
        <div class="km-field"><label for="km-new-admin-role">Role</label>
          <select class="select" id="km-new-admin-role" name="adminRole">
            ${roles.map((role) => `<option value="${role}">${esc(ADMIN_ROLE_LABELS[role] || role)}</option>`).join('')}
          </select></div>
        <button class="btn btn-primary" type="submit">Create administrator</button>
        <div data-status class="notice" role="status"></div>
      </form>
      <h3>Current administrators</h3>
      ${admins.length ? `<div class="km-list">${rows}</div>` : emptyRow('No administrators found.')}
    </section>`;
  }

  function bindAdminExtras(host, rerender) {
    host.querySelectorAll('[data-verification-review]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-verification-id]');
        const status = row.querySelector('[data-status]');
        row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          await api(`/api/admin/verification-requests/${encodeURIComponent(row.dataset.verificationId)}`, {
            method: 'PATCH', body: JSON.stringify({ status: button.dataset.verificationReview }),
          });
          toast(`Verification ${button.dataset.verificationReview.toLowerCase()}.`, 'success');
          await rerender();
        } catch (error) {
          status.textContent = messageFor(error); status.className = 'notice error';
          row.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        }
      });
    });
    host.querySelector('#km-social-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const status = form.querySelector('[data-status]');
      try {
        await api('/api/admin/social-posts', {
          method: 'POST',
          body: JSON.stringify({
            platform: form.elements.platform.value,
            content: form.elements.content.value.trim(),
            mediaUrl: form.elements.mediaUrl.value.trim() || null,
            scheduledFor: new Date(form.elements.scheduledFor.value).toISOString(),
            status: form.elements.status.value,
          }),
        });
        toast('Post scheduled.', 'success');
        await rerender();
      } catch (error) { status.textContent = messageFor(error); status.className = 'notice error'; }
    });
    host.querySelectorAll('[data-social-action]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-social-id]');
        const status = row.querySelector('[data-status]');
        const id = encodeURIComponent(row.dataset.socialId);
        button.disabled = true;
        try {
          if (button.dataset.socialAction === 'publish') {
            await api(`/api/admin/social-posts/${id}/publish`, { method: 'POST' });
            toast('Post published (publisher confirmed).', 'success');
          } else if (button.dataset.socialAction === 'delete') {
            await api(`/api/admin/social-posts/${id}`, { method: 'DELETE' });
            toast('Post deleted.', 'success');
          } else {
            await api(`/api/admin/social-posts/${id}`, {
              method: 'PATCH',
              body: JSON.stringify({ status: button.dataset.socialAction === 'queue' ? 'QUEUED' : 'CANCELLED' }),
            });
            toast('Post updated.', 'success');
          }
          await rerender();
        } catch (error) {
          status.textContent = error?.status === 503
            ? 'Publishing is not configured yet — the post stays queued and nothing was published.'
            : messageFor(error);
          status.className = 'notice error';
          button.disabled = false;
        }
      });
    });
    host.querySelector('#km-admin-create-form')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const status = form.querySelector('[data-status]');
      try {
        await api('/api/admin/admins', {
          method: 'POST',
          body: JSON.stringify({
            displayName: form.elements.displayName.value.trim(),
            email: form.elements.email.value.trim(),
            password: form.elements.password.value,
            adminRole: form.elements.adminRole.value,
          }),
        });
        toast('Administrator created.', 'success');
        await rerender();
      } catch (error) { status.textContent = messageFor(error); status.className = 'notice error'; }
    });
    host.querySelectorAll('[data-admin-role-save]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-admin-id]');
        const status = row.querySelector('[data-status]');
        const value = row.querySelector('[data-admin-role-select]').value;
        button.disabled = true;
        try {
          await api(`/api/admin/admins/${encodeURIComponent(row.dataset.adminId)}`, {
            method: 'PATCH', body: JSON.stringify({ adminRole: value || null }),
          });
          toast('Admin role updated. That account must sign in again.', 'success');
          await rerender();
        } catch (error) {
          status.textContent = messageFor(error); status.className = 'notice error';
          button.disabled = false;
        }
      });
    });
    host.querySelectorAll('[data-game-task-action]').forEach((button) => {
      button.addEventListener('click', async () => {
        const row = button.closest('[data-game-task-id]');
        const status = row.querySelector('[data-status]');
        row.querySelectorAll('button').forEach((b) => { b.disabled = true; });
        try {
          await api(`/api/admin/game/submissions/${encodeURIComponent(row.dataset.gameTaskId)}/${button.dataset.gameTaskAction}`, { method: 'POST' });
          toast(`Task ${button.dataset.gameTaskAction === 'approve' ? 'approved' : 'rejected'}.`, 'success');
          await rerender();
        } catch (error) {
          status.textContent = messageFor(error); status.className = 'notice error';
          row.querySelectorAll('button').forEach((b) => { b.disabled = false; });
        }
      });
    });
  }

  async function renderAdmin(host) {
    const head = hero('Admin', 'KindMeet admin', 'Private operations console for authorised KindMeet staff.');
    if (isAdminLoginPage() || !isSignedIn()) {
      host.innerHTML = head + adminLoginSection();
      bindAdminLogin(host, () => renderAdmin(host));
      return;
    }
    host.innerHTML = head + loading;
    let me;
    try {
      me = await api('/api/admin/me');
    } catch (error) {
      host.innerHTML = head + (error.status === 403 || error.status === 401
        ? unavailable('Admin access required', 'Your account does not have admin access. Use the separate admin sign-in if you are KindMeet staff.')
          + '<p><a class="btn btn-primary" href="login.html">Admin sign in</a></p>'
        : errorBox(error, 'admin/index'));
      return;
    }
    const adminRole = me.user?.adminRole;
    const can = (...roles) => roles.includes(adminRole);
    const fetchOr = (path, fallback) => api(path).catch(() => fallback);
    try {
      const [users, transactions, subscriptions, withdrawals,
        reportsOpen, reportsReview, photos, premiumConfig,
        verification, social, admins, audit, gameTasks] = await Promise.all([
        can('SUPER_ADMIN', 'MODERATOR', 'SUPPORT') ? fetchOr('/api/admin/users', null) : null,
        can('SUPER_ADMIN', 'FINANCE') ? fetchOr('/api/admin/transactions', null) : null,
        can('SUPER_ADMIN', 'FINANCE') ? fetchOr('/api/admin/subscriptions', null) : null,
        can('SUPER_ADMIN', 'FINANCE') ? fetchOr('/api/admin/withdrawals', null) : null,
        can('SUPER_ADMIN', 'MODERATOR', 'SUPPORT') ? fetchOr('/api/admin/reports?status=OPEN', null) : null,
        can('SUPER_ADMIN', 'MODERATOR', 'SUPPORT') ? fetchOr('/api/admin/reports?status=UNDER_REVIEW', { reports: [] }) : null,
        can('SUPER_ADMIN', 'MODERATOR') ? fetchOr('/api/admin/photos?status=PENDING', null) : null,
        can('SUPER_ADMIN', 'FINANCE') ? fetchOr('/api/admin/premium/config', null) : null,
        can('SUPER_ADMIN', 'MODERATOR') ? fetchOr('/api/admin/verification-requests?status=PENDING', null) : null,
        can('SUPER_ADMIN', 'SUPPORT') ? fetchOr('/api/admin/social-posts', null) : null,
        can('SUPER_ADMIN') ? fetchOr('/api/admin/admins', null) : null,
        can('SUPER_ADMIN') ? fetchOr('/api/admin/audit-log?limit=50', null) : null,
        can('SUPER_ADMIN', 'MODERATOR') ? fetchOr('/api/admin/game/submissions?status=PENDING', null) : null,
      ]);
      const openReports = [...listOf(reportsOpen, 'reports'), ...listOf(reportsReview, 'reports')];
      const pendingPhotos = listOf(photos, 'photos');
      const tableSection = (title, payload, key) => (payload
        ? `<section class="km-card"><h2>${esc(title)}</h2>${genericTable(listOf(payload, key), `No ${title.toLowerCase()} returned.`)}</section>` : '');
      const gameTaskRows = listOf(gameTasks, 'submissions');
      host.innerHTML = `${head}
        <section class="km-card"><h2>Your access</h2>
          <p>Signed in as <b>${esc(me.user?.email || '')}</b> — ${esc(ADMIN_ROLE_LABELS[adminRole] || adminRole || '')}.
          Sections below are limited to your role; the server enforces the same rules on every request.</p>
        </section>
        <div id="admin-analytics"></div>
        ${reportsOpen ? `<section class="km-card" id="admin-reports"><h2>Reports awaiting review</h2>
          ${openReports.length ? `<div class="km-list">${openReports.map(reportRow).join('')}</div>` : emptyRow('No open reports. New member reports will appear here.')}
        </section>` : ''}
        ${photos ? `<section class="km-card" id="admin-photos"><h2>Photos awaiting moderation</h2>
          ${pendingPhotos.length ? `<div class="km-list">${pendingPhotos.map(photoModerationRow).join('')}</div>` : emptyRow('No photos awaiting moderation.')}
        </section>` : ''}
        ${verification ? `<section class="km-card" id="admin-verification"><h2>Verified badge requests</h2>
          ${listOf(verification, 'requests').length
            ? `<div class="km-list">${listOf(verification, 'requests').map(verificationRow).join('')}</div>`
            : emptyRow('No pending verification requests.')}
        </section>` : ''}
        ${gameTasks ? `<section class="km-card" id="admin-game-tasks"><h2>Game tasks awaiting review</h2>
          ${gameTaskRows.length ? `<div class="km-list">${gameTaskRows.map((task) => `<article class="km-row" data-game-task-id="${esc(task.id)}"><div>
            <b>${esc(task.taskId)}</b> ${statusChip(task.status)}
            <p class="muted small">${esc(task.user?.email || task.userId || '')} · reward ${esc(task.reward)} game coins · ${esc(when(task.createdAt))}</p>
            <p>${esc(task.proof)}</p>
            <div class="km-actions">
              <button class="btn btn-primary btn-sm" type="button" data-game-task-action="approve">Approve</button>
              <button class="btn btn-danger btn-sm" type="button" data-game-task-action="reject">Reject</button>
            </div><div data-status class="notice" role="status"></div></div></article>`).join('')}</div>`
            : emptyRow('No game tasks awaiting review.')}
        </section>` : ''}
        ${premiumConfig?.config ? premiumPricingSection(premiumConfig.config) : ''}
        ${social ? socialSection(listOf(social, 'posts'), Boolean(social.publishingConfigured)) : ''}
        ${admins ? adminsSection(listOf(admins, 'admins'), admins.roles || Object.keys(ADMIN_ROLE_LABELS)) : ''}
        ${adminUsersSection(users, can('SUPER_ADMIN', 'MODERATOR'))}
        ${tableSection('Transactions', transactions, 'transactions')}
        ${tableSection('Subscriptions', subscriptions, 'subscriptions')}
        ${tableSection('Withdrawals', withdrawals, 'withdrawals')}
        ${audit ? `<section class="km-card" id="admin-audit"><h2>Audit log</h2>
          <p class="muted">Admin logins and actions, newest first. The log is append-only.</p>
          ${genericTable(listOf(audit, 'logs').map((log) => ({
            when: when(log.createdAt), actor: log.actorEmail || log.actorId || '',
            role: log.adminRole || '', action: log.action,
            target: [log.targetType, log.targetId].filter(Boolean).join(' '),
          })), 'No audit entries yet.')}
        </section>` : ''}`;
      const rerender = () => renderAdmin(host);
      // Phase D analytics dashboard (admin-analytics.js, /admin only).
      window.KMAdminAnalytics?.mount(host.querySelector('#admin-analytics'), adminRole);
      bindAdminUsers(host, can('SUPER_ADMIN', 'MODERATOR'), rerender);
      bindReportActions(host, rerender);
      bindPhotoModeration(host, rerender);
      bindPremiumPricing(host, rerender);
      bindAdminExtras(host, rerender);
    } catch (error) {
      host.innerHTML = head + errorBox(error, 'admin/index');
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
