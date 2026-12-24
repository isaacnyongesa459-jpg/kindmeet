import crypto from 'node:crypto';
import { resolveDeposit, centsToUsd } from '../config/catalog.js';
import {
  adjustPendingUsd, codedError, fulfillCapturedPayment, markPaymentFailed,
  applyRefund,
} from './fulfillment.js';
import {
  isMpesaConfigured, kesForUsdCents, normalizeKenyanPhone,
  mpesaCallbackMatchesPayment, MpesaError,
} from './mpesa.js';
import {
  isPesapalConfigured, pesapalStatusMatchesPayment,
  pesapalStatusIsFailure, pesapalStatusIsReversed, PesapalError,
} from './pesapal.js';

// Phase B wallet deposits via M-Pesa Daraja and PesaPal. Both follow
// the same money rules as PayPal deposits:
//  - initiation creates a PENDING payment (status CREATED) and counts
//    the USD amount as pending (not spendable);
//  - the wallet is credited ONLY after server-side verification with
//    the provider (M-Pesa: success callback + STK query; PesaPal:
//    GetTransactionStatus Completed), with amount/currency/reference
//    matching the payment row;
//  - fulfilment is the shared idempotent fulfillCapturedPayment, keyed
//    by the provider receipt/confirmation code, so a duplicate
//    callback/IPN/poll can never credit twice;
//  - failure releases the pending amount exactly once
//    (markPaymentFailed).
// Without credentials every entry point throws a coded 503
// (*_NOT_CONFIGURED) before touching the database or the provider.

const referenceHash = (userId, idempotencyKey) =>
  crypto.createHash('sha256').update(`${userId}:${idempotencyKey}`).digest('hex');

// Merchant references are unique per payment. With a client
// idempotency key they are deterministic, so a retried initiation
// returns the original pending payment instead of sending a second
// STK push / creating a second checkout.
export function depositReference(provider, userId, idempotencyKey) {
  if (idempotencyKey) {
    const hash = referenceHash(userId, idempotencyKey);
    // Daraja AccountReference is capped at 12 characters.
    return provider === 'mpesa'
      ? `KM${hash.slice(0, 10).toUpperCase()}`
      : `KM-${hash.slice(0, 24).toUpperCase()}`;
  }
  return provider === 'mpesa'
    ? `KM${crypto.randomBytes(5).toString('hex').toUpperCase()}`
    : `KM-${crypto.randomBytes(12).toString('hex').toUpperCase()}`;
}

async function createPendingDeposit(db, {
  userId, provider, providerReference, amountUsdCents,
  chargedAmount, chargedCurrency, metadata,
}) {
  const existing = await db.payment.findUnique({
    where: { providerReference },
  }).catch(() => null);
  if (existing) {
    if (existing.userId !== userId || existing.provider !== provider
      || Math.round(Number(existing.amountUsd) * 100) !== amountUsdCents) {
      throw codedError('IDEMPOTENCY_KEY_CONFLICT');
    }
    return { payment: existing, duplicate: true };
  }
  try {
    const payment = await db.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          userId, kind: 'DEPOSIT', status: 'CREATED', provider,
          providerReference,
          amountUsd: centsToUsd(amountUsdCents), currency: 'USD',
          chargedAmount, chargedCurrency, metadata,
        },
      });
      await adjustPendingUsd(tx, userId, amountUsdCents);
      return created;
    });
    return { payment, duplicate: false };
  } catch (error) {
    // Lost a race on the unique reference: the winner is the payment.
    if (error?.code === 'P2002') {
      const winner = await db.payment.findUnique({ where: { providerReference } });
      if (winner && winner.userId === userId && winner.provider === provider) {
        return { payment: winner, duplicate: true };
      }
      throw codedError('IDEMPOTENCY_KEY_CONFLICT');
    }
    throw error;
  }
}

const depositView = (payment, extra = {}) => ({
  paymentId: payment.id,
  provider: payment.provider,
  status: payment.status,
  reference: payment.providerReference,
  amountUsdCents: Math.round(Number(payment.amountUsd) * 100),
  currency: 'USD',
  chargedAmount: payment.chargedAmount === null || payment.chargedAmount === undefined
    ? null : Number(payment.chargedAmount),
  chargedCurrency: payment.chargedCurrency || null,
  ...extra,
});

function assertDepositAmount(amountUsdCents, limits) {
  const deposit = resolveDeposit(amountUsdCents, limits);
  if (!deposit) {
    throw codedError('DEPOSIT_AMOUNT_OUT_OF_RANGE', {
      depositMinUsdCents: limits.depositMinUsdCents,
      depositMaxUsdCents: limits.depositMaxUsdCents,
    });
  }
  return deposit;
}

// ---- M-Pesa --------------------------------------------------------------

export async function initiateMpesaDeposit(db, {
  userId, amountUsdCents, phoneNumber, idempotencyKey, limits, config, client,
}) {
  if (!isMpesaConfigured(config)) throw codedError('MPESA_NOT_CONFIGURED');
  assertDepositAmount(amountUsdCents, limits);
  const phone = normalizeKenyanPhone(phoneNumber);
  if (!phone) throw codedError('INVALID_PHONE_NUMBER');
  const amountKes = kesForUsdCents(amountUsdCents, config.usdKesRate);
  if (!amountKes) throw codedError('MPESA_NOT_CONFIGURED');
  const providerReference = depositReference('mpesa', userId, idempotencyKey);
  const { payment, duplicate } = await createPendingDeposit(db, {
    userId, provider: 'mpesa', providerReference, amountUsdCents,
    chargedAmount: amountKes, chargedCurrency: 'KES',
    metadata: { usdKesRateApprox: Number(config.usdKesRate), amountKes },
  });
  if (duplicate) {
    // Never send a second STK prompt for the same attempt.
    return depositView(payment, { duplicate: true, amountKes });
  }
  let push;
  try {
    push = await client.stkPush({
      amountKes,
      phoneNumber: phone,
      accountReference: providerReference,
      description: 'KindMeet deposit',
    });
  } catch (error) {
    // Initiation failed: release the pending amount. (If Daraja had in
    // fact accepted the push before a network failure, we have no
    // CheckoutRequestID to reconcile automatically — that needs manual
    // reconciliation against the M-Pesa statement; see docs.)
    await markPaymentFailed(db, payment.id).catch(() => {});
    if (error instanceof MpesaError) throw codedError('MPESA_ERROR');
    throw error;
  }
  const updated = await db.payment.update({
    where: { id: payment.id },
    data: {
      providerOrderId: push.checkoutRequestId,
      metadata: {
        ...(payment.metadata || {}),
        merchantRequestId: push.merchantRequestId,
      },
    },
  });
  return depositView(updated, {
    duplicate: false,
    amountKes,
    checkoutRequestId: push.checkoutRequestId,
    message: 'Check your phone and enter your M-Pesa PIN to complete the deposit.',
  });
}

// Record a Daraja callback, then verify. A failure callback settles the
// payment as FAILED (releasing pending). A success callback is stored
// first (so a later poll can finish the job) and only credits after
// the STK query also confirms ResultCode 0.
export async function handleMpesaCallback(db, { callback, config, client }) {
  if (!callback?.checkoutRequestId) return { received: true, ignored: 'malformed' };
  const payment = await db.payment.findFirst({
    where: { provider: 'mpesa', providerOrderId: callback.checkoutRequestId },
  });
  if (!payment) return { received: true, ignored: 'unknown-checkout' };
  if (payment.status === 'COMPLETED') return { received: true, duplicate: true };
  if (payment.status !== 'CREATED') return { received: true, ignored: payment.status };
  if (callback.resultCode !== 0) {
    await markPaymentFailed(db, payment.id);
    return { received: true, failed: true, resultCode: callback.resultCode };
  }
  if (!mpesaCallbackMatchesPayment(callback, payment)) {
    // Success claimed but amount/receipt/checkout do not match our row:
    // credit nothing and keep the payment pending for investigation.
    return { received: true, ignored: 'callback-mismatch' };
  }
  const withCallback = await db.payment.update({
    where: { id: payment.id },
    data: {
      metadata: {
        ...(payment.metadata || {}),
        mpesaCallback: {
          resultCode: callback.resultCode,
          amountKes: callback.amountKes,
          receipt: callback.receipt,
          phoneMasked: callback.phoneMasked,
          transactionDate: callback.transactionDate,
        },
      },
    },
  });
  return verifyMpesaPayment(db, { payment: withCallback, config, client });
}

// Credit only when a stored success callback exists AND Daraja's STK
// query confirms ResultCode 0 for the same checkout.
export async function verifyMpesaPayment(db, { payment, config, client }) {
  if (payment.status === 'COMPLETED') {
    return { status: 'COMPLETED', alreadyFulfilled: true, paymentId: payment.id };
  }
  if (payment.status !== 'CREATED') {
    return { status: payment.status, paymentId: payment.id };
  }
  const stored = payment.metadata?.mpesaCallback;
  if (!stored?.receipt) {
    // No success callback yet: ask Daraja where it stands, but a query
    // alone never credits (no receipt/amount from Daraja to match).
    if (!isMpesaConfigured(config)) throw codedError('MPESA_NOT_CONFIGURED');
    let query;
    try {
      query = await client.stkQuery(payment.providerOrderId);
    } catch (error) {
      if (error instanceof MpesaError) throw codedError('MPESA_ERROR');
      throw error;
    }
    if (!query.processing && query.resultCode !== null && query.resultCode !== '0') {
      await markPaymentFailed(db, payment.id);
      return { status: 'FAILED', paymentId: payment.id, resultCode: query.resultCode };
    }
    return { status: 'PENDING', paymentId: payment.id };
  }
  if (!isMpesaConfigured(config)) throw codedError('MPESA_NOT_CONFIGURED');
  let query;
  try {
    query = await client.stkQuery(payment.providerOrderId);
  } catch (error) {
    if (error instanceof MpesaError) throw codedError('MPESA_ERROR');
    throw error;
  }
  if (query.processing || query.resultCode === null) {
    return { status: 'PENDING', paymentId: payment.id };
  }
  if (query.resultCode !== '0') {
    // Callback said success, Daraja query disagrees: credit nothing.
    return { status: 'PENDING', paymentId: payment.id, verification: 'query-mismatch' };
  }
  const result = await fulfillCapturedPayment(db, payment.id, {
    captureId: stored.receipt,
  });
  return { ...result, paymentId: payment.id };
}

// ---- PesaPal -------------------------------------------------------------

export async function initiatePesapalDeposit(db, {
  userId, email, amountUsdCents, idempotencyKey, limits, config, client, callbackUrl,
}) {
  if (!isPesapalConfigured(config)) throw codedError('PESAPAL_NOT_CONFIGURED');
  assertDepositAmount(amountUsdCents, limits);
  const providerReference = depositReference('pesapal', userId, idempotencyKey);
  const { payment, duplicate } = await createPendingDeposit(db, {
    userId, provider: 'pesapal', providerReference, amountUsdCents,
    chargedAmount: centsToUsd(amountUsdCents), chargedCurrency: 'USD',
    metadata: {},
  });
  if (duplicate) {
    return depositView(payment, {
      duplicate: true,
      redirectUrl: payment.metadata?.redirectUrl || null,
      orderTrackingId: payment.providerOrderId || null,
    });
  }
  let order;
  try {
    order = await client.submitOrder({
      merchantReference: providerReference,
      amountUsd: centsToUsd(amountUsdCents),
      description: 'KindMeet wallet deposit',
      callbackUrl,
      email,
    });
  } catch (error) {
    await markPaymentFailed(db, payment.id).catch(() => {});
    if (error instanceof PesapalError) throw codedError('PESAPAL_ERROR');
    throw error;
  }
  const updated = await db.payment.update({
    where: { id: payment.id },
    data: {
      providerOrderId: order.orderTrackingId,
      metadata: { ...(payment.metadata || {}), redirectUrl: order.redirectUrl },
    },
  });
  return depositView(updated, {
    duplicate: false,
    redirectUrl: order.redirectUrl,
    orderTrackingId: order.orderTrackingId,
  });
}

// Verify with GetTransactionStatus and settle. Used by the IPN
// handler, the browser-return verify endpoint and status polls alike,
// so every path applies the same matching + idempotency rules.
export async function verifyPesapalPayment(db, { payment, config, client }) {
  if (!payment.providerOrderId) {
    return { status: payment.status, paymentId: payment.id };
  }
  if (!isPesapalConfigured(config)) throw codedError('PESAPAL_NOT_CONFIGURED');
  let status;
  try {
    status = await client.getTransactionStatus(payment.providerOrderId);
  } catch (error) {
    if (error instanceof PesapalError) throw codedError('PESAPAL_ERROR');
    throw error;
  }
  if (pesapalStatusMatchesPayment(status, payment)) {
    if (payment.status === 'COMPLETED') {
      return { status: 'COMPLETED', alreadyFulfilled: true, paymentId: payment.id };
    }
    if (payment.status !== 'CREATED') {
      return { status: payment.status, paymentId: payment.id };
    }
    const result = await fulfillCapturedPayment(db, payment.id, {
      captureId: status.confirmationCode || payment.providerOrderId,
    });
    return { ...result, paymentId: payment.id };
  }
  if (pesapalStatusIsReversed(status)
    && ['COMPLETED', 'PARTIALLY_REFUNDED'].includes(payment.status)) {
    const result = await applyRefund(db, payment.id, {
      refundId: `pesapal-reversed:${payment.providerOrderId}`,
      amountUsd: Number(payment.amountUsd),
    });
    return { ...result, paymentId: payment.id };
  }
  if (pesapalStatusIsFailure(status) && payment.status === 'CREATED') {
    await markPaymentFailed(db, payment.id);
    return { status: 'FAILED', paymentId: payment.id };
  }
  return {
    status: payment.status === 'CREATED' ? 'PENDING' : payment.status,
    paymentId: payment.id,
    providerStatus: status.statusDescription,
  };
}
