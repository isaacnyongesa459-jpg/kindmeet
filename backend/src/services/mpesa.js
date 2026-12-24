// M-Pesa Daraja (Safaricom) STK Push client via fetch. No SDK.
// Config is injected so tests can mock fetch and importing this module
// never requires env vars. Without full credentials the deposit
// endpoints return 503 MPESA_NOT_CONFIGURED — never a fake success.
//
// Money rule: an STK push initiation only creates a PENDING payment.
// The wallet is credited only after BOTH the Daraja callback reports
// ResultCode 0 with a matching amount/receipt AND an STK query to
// Daraja confirms ResultCode 0 for the same CheckoutRequestID
// (see services/deposits.js).

export class MpesaError extends Error {
  constructor(message, { status = 502, code = 'MPESA_ERROR', details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function mpesaConfigFromEnv(env) {
  return {
    consumerKey: env.MPESA_CONSUMER_KEY,
    consumerSecret: env.MPESA_CONSUMER_SECRET,
    shortcode: env.MPESA_SHORTCODE,
    passkey: env.MPESA_PASSKEY,
    callbackUrl: env.MPESA_CALLBACK_URL,
    mode: env.MPESA_ENV || 'sandbox',
    transactionType: env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline',
    usdKesRate: env.USD_KES_RATE,
  };
}

export const isMpesaConfigured = (config) => Boolean(
  config?.consumerKey && config?.consumerSecret && config?.shortcode
  && config?.passkey && config?.callbackUrl,
);

export const mpesaBaseUrl = (mode) =>
  (mode === 'live' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke');

// Kenyan MSISDN normalisation: 07../01../+254../254.. -> 254[17]xxxxxxxx.
export function normalizeKenyanPhone(value) {
  const digits = String(value ?? '').replace(/[\s()-]/g, '').replace(/^\+/, '');
  let national = null;
  if (/^254[17]\d{8}$/.test(digits)) national = digits;
  else if (/^0[17]\d{8}$/.test(digits)) national = `254${digits.slice(1)}`;
  return national;
}

// Daraja timestamp: YYYYMMDDHHmmss (local time of the server clock is
// what Daraja expects alongside the password derived from it).
export function darajaTimestamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
    + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

export const darajaPassword = (shortcode, passkey, timestamp) =>
  Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64');

// Whole-KES amount charged for a USD-cent wallet credit at the
// configured approximate rate. Rounded UP so the KES collected never
// under-covers the USD credited; the exact figure is stored on the
// payment row and must match the callback amount before crediting.
export function kesForUsdCents(amountUsdCents, usdKesRate) {
  const rate = Number(usdKesRate);
  if (!Number.isInteger(amountUsdCents) || amountUsdCents <= 0
    || !Number.isFinite(rate) || rate <= 0) return null;
  return Math.max(1, Math.ceil((amountUsdCents / 100) * rate));
}

export function createMpesaClient(config, fetchImpl = globalThis.fetch) {
  const base = mpesaBaseUrl(config?.mode);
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
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!response.ok) {
      throw new MpesaError(`Daraja ${method} ${path} failed (${response.status})`, {
        status: response.status,
        details: data,
      });
    }
    return data;
  }

  async function accessToken() {
    if (cachedToken && Date.now() < cachedTokenExpiresAt - 60_000) return cachedToken;
    const basic = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`).toString('base64');
    const data = await request('/oauth/v1/generate?grant_type=client_credentials', {
      headers: { Authorization: `Basic ${basic}` },
    });
    if (!data?.access_token) throw new MpesaError('Daraja OAuth returned no access token');
    cachedToken = data.access_token;
    cachedTokenExpiresAt = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    return cachedToken;
  }

  const signed = (now) => {
    const timestamp = darajaTimestamp(now);
    return {
      BusinessShortCode: config.shortcode,
      Password: darajaPassword(config.shortcode, config.passkey, timestamp),
      Timestamp: timestamp,
    };
  };

  return {
    // Initiate an STK push. ResponseCode '0' only means the prompt was
    // sent to the phone — it is NOT a payment success.
    async stkPush({ amountKes, phoneNumber, accountReference, description, now = new Date() }) {
      const token = await accessToken();
      const data = await request('/mpesa/stkpush/v1/processrequest', {
        method: 'POST',
        token,
        body: {
          ...signed(now),
          TransactionType: config.transactionType || 'CustomerPayBillOnline',
          Amount: amountKes,
          PartyA: phoneNumber,
          PartyB: config.shortcode,
          PhoneNumber: phoneNumber,
          CallBackURL: config.callbackUrl,
          AccountReference: String(accountReference).slice(0, 12),
          TransactionDesc: String(description || 'KindMeet wallet deposit').slice(0, 13),
        },
      });
      if (String(data?.ResponseCode) !== '0' || !data?.CheckoutRequestID) {
        throw new MpesaError('Daraja STK push was not accepted', { details: data });
      }
      return {
        merchantRequestId: data.MerchantRequestID || null,
        checkoutRequestId: data.CheckoutRequestID,
        responseDescription: data.ResponseDescription || null,
        customerMessage: data.CustomerMessage || null,
      };
    },

    // Server-side status query for a checkout. ResultCode '0' means the
    // transaction completed; Daraja also answers with an error payload
    // (e.g. 500.001.1001) while it is still processing — that is
    // reported as { processing: true }, never as success or failure.
    async stkQuery(checkoutRequestId, now = new Date()) {
      const token = await accessToken();
      let data;
      try {
        data = await request('/mpesa/stkpushquery/v1/query', {
          method: 'POST',
          token,
          body: { ...signed(now), CheckoutRequestID: checkoutRequestId },
        });
      } catch (error) {
        const details = error?.details || {};
        if (details.errorCode === '500.001.1001'
          || /processing/i.test(details.errorMessage || '')) {
          return { processing: true, resultCode: null, resultDesc: details.errorMessage || null };
        }
        throw error;
      }
      return {
        processing: false,
        resultCode: data?.ResultCode === undefined ? null : String(data.ResultCode),
        resultDesc: data?.ResultDesc || null,
        merchantRequestId: data?.MerchantRequestID || null,
        checkoutRequestId: data?.CheckoutRequestID || checkoutRequestId,
      };
    },
  };
}

// Parse a Daraja STK callback body. Returns null for anything that is
// not a well-formed stkCallback. The phone number is masked before it
// is stored anywhere.
export function parseMpesaCallback(body) {
  const callback = body?.Body?.stkCallback;
  if (!callback || !callback.CheckoutRequestID) return null;
  const items = {};
  for (const item of callback.CallbackMetadata?.Item || []) {
    if (item?.Name) items[item.Name] = item.Value;
  }
  const phone = items.PhoneNumber ? String(items.PhoneNumber) : null;
  return {
    merchantRequestId: callback.MerchantRequestID || null,
    checkoutRequestId: callback.CheckoutRequestID,
    resultCode: callback.ResultCode === undefined ? null : Number(callback.ResultCode),
    resultDesc: callback.ResultDesc || null,
    amountKes: items.Amount === undefined ? null : Number(items.Amount),
    receipt: items.MpesaReceiptNumber ? String(items.MpesaReceiptNumber) : null,
    phoneMasked: phone ? `${phone.slice(0, 6)}***${phone.slice(-3)}` : null,
    transactionDate: items.TransactionDate ? String(items.TransactionDate) : null,
  };
}

// A callback only credits a payment when it reports success, carries a
// receipt, and the KES amount matches the amount we asked Daraja to
// charge for this exact checkout.
export function mpesaCallbackMatchesPayment(callback, payment) {
  if (!callback || callback.resultCode !== 0 || !callback.receipt) return false;
  if (!payment?.providerOrderId
    || callback.checkoutRequestId !== payment.providerOrderId) return false;
  const expectedKes = Number(payment.chargedAmount);
  if (!Number.isFinite(expectedKes) || callback.amountKes === null) return false;
  return Math.abs(callback.amountKes - expectedKes) < 0.005;
}
