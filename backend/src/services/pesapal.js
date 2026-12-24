// PesaPal API 3.0 client via fetch. No SDK. Config is injected so
// tests can mock fetch and importing this module never requires env
// vars. Without consumer key/secret + IPN id the deposit endpoints
// return 503 PESAPAL_NOT_CONFIGURED — never a fake success.
//
// Money rule: submitting an order only creates a PENDING payment and a
// hosted-checkout redirect. The wallet is credited only after
// GetTransactionStatus (called from the IPN handler, the browser-return
// verify endpoint, or a status poll) reports Completed with an amount,
// currency and merchant reference matching the payment row
// (see services/deposits.js).

export class PesapalError extends Error {
  constructor(message, { status = 502, code = 'PESAPAL_ERROR', details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function pesapalConfigFromEnv(env) {
  return {
    consumerKey: env.PESAPAL_CONSUMER_KEY,
    consumerSecret: env.PESAPAL_CONSUMER_SECRET,
    ipnId: env.PESAPAL_IPN_ID,
    mode: env.PESAPAL_ENV || 'sandbox',
    callbackUrl: env.PESAPAL_CALLBACK_URL,
  };
}

export const isPesapalConfigured = (config) => Boolean(
  config?.consumerKey && config?.consumerSecret && config?.ipnId,
);

export const pesapalBaseUrl = (mode) =>
  (mode === 'live'
    ? 'https://pay.pesapal.com/v3/api'
    : 'https://cybqa.pesapal.com/pesapalv3/api');

export function createPesapalClient(config, fetchImpl = globalThis.fetch) {
  const base = pesapalBaseUrl(config?.mode);
  let cachedToken = null;
  let cachedTokenExpiresAt = 0;

  async function request(path, { method = 'GET', token, body } = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok || data?.error) {
      throw new PesapalError(`PesaPal ${method} ${path} failed (${response.status})`, {
        status: response.ok ? 502 : response.status,
        details: data,
      });
    }
    return data;
  }

  async function accessToken() {
    if (cachedToken && Date.now() < cachedTokenExpiresAt - 60_000) return cachedToken;
    const data = await request('/Auth/RequestToken', {
      method: 'POST',
      body: {
        consumer_key: config.consumerKey,
        consumer_secret: config.consumerSecret,
      },
    });
    if (!data?.token) throw new PesapalError('PesaPal auth returned no token');
    cachedToken = data.token;
    const expiry = data.expiryDate ? new Date(data.expiryDate).getTime() : NaN;
    cachedTokenExpiresAt = Number.isFinite(expiry) ? expiry : Date.now() + 5 * 60_000;
    return cachedToken;
  }

  return {
    // Submit a hosted-checkout order in USD (the wallet currency, so the
    // credited amount is exact). Returns the redirect URL to send the
    // member to; nothing is credited at this point.
    async submitOrder({
      merchantReference, amountUsd, description, callbackUrl, email,
    }) {
      const token = await accessToken();
      const data = await request('/Transactions/SubmitOrderRequest', {
        method: 'POST',
        token,
        body: {
          id: merchantReference,
          currency: 'USD',
          amount: Number(Number(amountUsd).toFixed(2)),
          description: String(description || 'KindMeet wallet deposit').slice(0, 100),
          callback_url: callbackUrl,
          notification_id: config.ipnId,
          billing_address: { email_address: email },
        },
      });
      if (!data?.order_tracking_id || !data?.redirect_url) {
        throw new PesapalError('PesaPal did not return a checkout redirect', { details: data });
      }
      return {
        orderTrackingId: data.order_tracking_id,
        merchantReference: data.merchant_reference || merchantReference,
        redirectUrl: data.redirect_url,
      };
    },

    // Authoritative transaction status from PesaPal.
    async getTransactionStatus(orderTrackingId) {
      const token = await accessToken();
      const data = await request(
        `/Transactions/GetTransactionStatus?orderTrackingId=${encodeURIComponent(orderTrackingId)}`,
        { token },
      );
      return {
        statusDescription: data?.payment_status_description || null,
        statusCode: data?.status_code ?? null,
        amount: data?.amount === undefined ? null : Number(data.amount),
        currency: data?.currency || null,
        merchantReference: data?.merchant_reference || null,
        confirmationCode: data?.confirmation_code || null,
        paymentMethod: data?.payment_method || null,
        paymentAccountMasked: data?.payment_account
          ? `${String(data.payment_account).slice(0, 4)}***${String(data.payment_account).slice(-2)}`
          : null,
      };
    },
  };
}

// A GetTransactionStatus result only credits a payment when PesaPal
// says Completed and amount/currency/merchant reference all match the
// server-side payment row.
export function pesapalStatusMatchesPayment(status, payment) {
  if (!status || !payment) return false;
  if (String(status.statusDescription || '').toLowerCase() !== 'completed') return false;
  if ((status.currency || 'USD') !== (payment.currency || 'USD')) return false;
  if (!Number.isFinite(status.amount)) return false;
  if (status.amount.toFixed(2) !== Number(payment.amountUsd).toFixed(2)) return false;
  if (status.merchantReference && payment.providerReference
    && status.merchantReference !== payment.providerReference) return false;
  return true;
}

export const pesapalStatusIsFailure = (status) =>
  ['failed', 'invalid'].includes(String(status?.statusDescription || '').toLowerCase());

export const pesapalStatusIsReversed = (status) =>
  String(status?.statusDescription || '').toLowerCase() === 'reversed';
