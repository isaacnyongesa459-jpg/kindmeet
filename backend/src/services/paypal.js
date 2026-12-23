// PayPal official REST (Orders v2 + webhook verification) via fetch.
// No SDK dependency. Config is injected so tests can mock fetch and so
// importing this module never requires env vars.
export class PayPalError extends Error {
  constructor(message, { status = 502, code = 'PAYPAL_ERROR', details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function paypalConfigFromEnv(env) {
  return {
    clientId: env.PAYPAL_CLIENT_ID,
    clientSecret: env.PAYPAL_CLIENT_SECRET,
    mode: env.PAYPAL_MODE || 'sandbox',
    webhookId: env.PAYPAL_WEBHOOK_ID,
  };
}

export const isPayPalConfigured = (config) => Boolean(config?.clientId && config?.clientSecret);

export const paypalBaseUrl = (mode) =>
  mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

export function createPayPalClient(config, fetchImpl = globalThis.fetch) {
  const base = paypalBaseUrl(config?.mode);
  let cachedToken = null;
  let cachedTokenExpiresAt = 0;

  async function request(path, { method = 'GET', token, body, headers = {} } = {}) {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) {
      throw new PayPalError(`PayPal ${method} ${path} failed (${response.status})`, {
        status: response.status,
        details: data,
      });
    }
    return data;
  }

  async function accessToken() {
    if (cachedToken && Date.now() < cachedTokenExpiresAt - 60_000) return cachedToken;
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
    const data = await request('/v1/oauth2/token', {
      method: 'POST',
      headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    cachedToken = data.access_token;
    cachedTokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
    return cachedToken;
  }

  return {
    async createOrder({ paymentId, amountUsd, description }) {
      const token = await accessToken();
      return request('/v2/checkout/orders', {
        method: 'POST',
        token,
        headers: { 'PayPal-Request-Id': `kindmeet-order-${paymentId}` },
        body: {
          intent: 'CAPTURE',
          purchase_units: [{
            reference_id: paymentId,
            custom_id: paymentId,
            description,
            amount: { currency_code: 'USD', value: Number(amountUsd).toFixed(2) },
          }],
        },
      });
    },

    async captureOrder(orderId) {
      const token = await accessToken();
      return request(`/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
        method: 'POST',
        token,
        headers: { 'PayPal-Request-Id': `kindmeet-capture-${orderId}` },
        body: {},
      });
    },

    async getOrder(orderId) {
      const token = await accessToken();
      return request(`/v2/checkout/orders/${encodeURIComponent(orderId)}`, { token });
    },

    async refundCapture(captureId, { amountUsd, paymentId, requestId } = {}) {
      const token = await accessToken();
      return request(`/v2/payments/captures/${encodeURIComponent(captureId)}/refund`, {
        method: 'POST',
        token,
        // Caller-supplied requestId makes an admin retry idempotent while
        // still allowing a second, distinct partial refund of the same
        // amount (the amount-derived fallback would collide with it).
        headers: { 'PayPal-Request-Id': requestId || `kindmeet-refund-${paymentId || captureId}-${amountUsd ?? 'full'}` },
        body: amountUsd === undefined
          ? {}
          : { amount: { currency_code: 'USD', value: Number(amountUsd).toFixed(2) } },
      });
    },

    // Signature verification is delegated to PayPal's API (needs WEBHOOK_ID).
    async verifyWebhook(headers, event) {
      if (!config.webhookId) return false;
      const token = await accessToken();
      const data = await request('/v1/notifications/verify-webhook-signature', {
        method: 'POST',
        token,
        body: {
          auth_algo: headers['paypal-auth-algo'],
          cert_url: headers['paypal-cert-url'],
          transmission_id: headers['paypal-transmission-id'],
          transmission_sig: headers['paypal-transmission-sig'],
          transmission_time: headers['paypal-transmission-time'],
          webhook_id: config.webhookId,
          webhook_event: event,
        },
      });
      return data?.verification_status === 'SUCCESS';
    },
  };
}

// Extract the capture from an Orders v2 capture/get-order response.
export function extractCapture(order) {
  const unit = order?.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  if (!capture) return null;
  return {
    captureId: capture.id,
    status: capture.status,
    amountUsd: capture.amount?.value,
    currency: capture.amount?.currency_code,
    customId: capture.custom_id || unit.custom_id || null,
    orderId: order.id,
  };
}

// A capture only fulfils a payment if status, amount, currency and the
// custom_id we set at creation all match the server-side payment row.
export function captureMatchesPayment(capture, payment) {
  if (!capture?.captureId || capture.status !== 'COMPLETED') return false;
  if (capture.currency !== (payment.currency || 'USD')) return false;
  if (!Number.isFinite(Number(capture.amountUsd))) return false;
  if (Number(capture.amountUsd).toFixed(2) !== Number(payment.amountUsd).toFixed(2)) return false;
  if (capture.orderId && payment.providerOrderId && capture.orderId !== payment.providerOrderId) return false;
  // Bind the capture to this payment: either the custom_id we set at order
  // creation, or (webhook resources that omit it) the exact PayPal order.
  if (capture.customId) return capture.customId === payment.id;
  return Boolean(capture.orderId && payment.providerOrderId
    && capture.orderId === payment.providerOrderId);
}
