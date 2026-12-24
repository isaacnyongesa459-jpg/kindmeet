import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { resolvePurchase, resolveDeposit, walletLimitsFromEnv } from '../config/catalog.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import {
  createPayPalClient, paypalConfigFromEnv, isPayPalConfigured,
  extractCapture, captureMatchesPayment, PayPalError,
} from '../services/paypal.js';
import {
  fulfillCapturedPayment, applyRefund, adjustPendingUsd, markPaymentFailed,
} from '../services/fulfillment.js';
import { parseLimit, serializePayment } from './helpers.js';
import { getPremiumConfig } from '../services/premium.js';
import {
  createMpesaClient, mpesaConfigFromEnv, isMpesaConfigured, parseMpesaCallback,
} from '../services/mpesa.js';
import {
  createPesapalClient, pesapalConfigFromEnv, isPesapalConfigured,
} from '../services/pesapal.js';
import {
  initiateMpesaDeposit, handleMpesaCallback, verifyMpesaPayment,
  initiatePesapalDeposit, verifyPesapalPayment,
} from '../services/deposits.js';
import { frontendBaseUrl } from '../services/email.js';

export const paymentsRouter = express.Router();

const paypal = () => {
  const config = paypalConfigFromEnv(env);
  return { config, client: createPayPalClient(config), configured: isPayPalConfigured(config) };
};
const notConfigured = (res) => res.status(503).json({ error: 'PAYMENTS_NOT_CONFIGURED' });

const orderSchema = z.object({
  kind: z.enum(['coins', 'premium', 'deposit']),
  packageId: z.string().trim().min(1).max(60).optional(),
  planId: z.string().trim().min(1).max(60).optional(),
  // Deposit only: user-chosen amount, validated against server limits.
  amountUsdCents: z.number().int().positive().max(10_000_000).optional(),
}).refine((d) => (d.kind === 'coins' ? Boolean(d.packageId)
  : d.kind === 'premium' ? Boolean(d.planId)
    : Number.isInteger(d.amountUsdCents)), {
  message: 'packageId is required for coins, planId for premium, amountUsdCents for deposit',
});

paymentsRouter.post('/paypal/orders', requireAuth, validate(orderSchema), async (req, res, next) => {
  try {
    const { client, configured } = paypal();
    if (!configured) return notConfigured(res);
    const limits = walletLimitsFromEnv(env);
    // Premium price from the admin-configured catalogue, server-side.
    const { plans } = await getPremiumConfig(prisma);
    const purchase = req.body.kind === 'deposit'
      ? resolveDeposit(req.body.amountUsdCents, limits)
      : resolvePurchase(req.body, limits, plans);
    if (!purchase) {
      return req.body.kind === 'deposit'
        ? res.status(422).json({
          error: 'DEPOSIT_AMOUNT_OUT_OF_RANGE',
          depositMinUsdCents: limits.depositMinUsdCents,
          depositMaxUsdCents: limits.depositMaxUsdCents,
        })
        : res.status(422).json({ error: 'UNKNOWN_PACKAGE_OR_PLAN' });
    }
    // Price comes from the server catalogue (or, for deposits, the
    // limit-checked amount), never unchecked from the client. A deposit
    // counts as pending until its capture completes or fails.
    const payment = await prisma.$transaction(async (tx) => {
      const created = await tx.payment.create({
        data: {
          userId: req.auth.sub, kind: purchase.kind, status: 'CREATED',
          packageId: purchase.packageId, planId: purchase.planId,
          coins: purchase.coins, amountUsd: purchase.amountUsd, currency: 'USD',
        },
      });
      if (purchase.kind === 'DEPOSIT') {
        await adjustPendingUsd(tx, req.auth.sub, purchase.amountUsdCents);
      }
      return created;
    });
    try {
      const order = await client.createOrder({
        paymentId: payment.id, amountUsd: purchase.amountUsd, description: purchase.description,
      });
      await prisma.payment.update({ where: { id: payment.id }, data: { providerOrderId: order.id } });
      return res.status(201).json({
        orderId: order.id, paymentId: payment.id, kind: req.body.kind,
        amountUsd: purchase.amountUsd, amountUsdCents: purchase.amountUsdCents, currency: 'USD',
      });
    } catch (error) {
      await markPaymentFailed(prisma, payment.id).catch(() => {});
      if (error instanceof PayPalError) return res.status(502).json({ error: 'PAYPAL_ERROR' });
      throw error;
    }
  } catch (error) { return next(error); }
});

paymentsRouter.post('/paypal/orders/:id/capture', requireAuth, async (req, res, next) => {
  try {
    const payment = await prisma.payment.findFirst({
      where: { providerOrderId: req.params.id, userId: req.auth.sub },
    });
    if (!payment) return res.status(404).json({ error: 'PAYMENT_NOT_FOUND' });
    if (['FAILED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(payment.status)) {
      return res.status(409).json({ error: 'PAYMENT_NOT_CAPTURABLE' });
    }
    if (payment.status === 'COMPLETED') {
      // Idempotent: a retried capture returns the original result.
      const result = await fulfillCapturedPayment(prisma, payment.id, { captureId: payment.providerCaptureId });
      return res.json(result);
    }
    const { client, configured } = paypal();
    if (!configured) return notConfigured(res);
    let order;
    try {
      order = await client.captureOrder(req.params.id);
    } catch (error) {
      // Already captured (e.g. webhook beat us): fetch and verify instead.
      const issue = error?.details?.details?.[0]?.issue;
      if (issue !== 'ORDER_ALREADY_CAPTURED') {
        if (error instanceof PayPalError) return res.status(502).json({ error: 'PAYPAL_ERROR' });
        throw error;
      }
      order = await client.getOrder(req.params.id);
    }
    const capture = extractCapture(order);
    if (capture?.status === 'PENDING') {
      // PayPal is still settling: nothing credited yet. The completed
      // webhook (or a later capture retry) fulfils it idempotently; a
      // deposit stays in pendingUsdCents meanwhile.
      return res.status(202).json({ status: 'PENDING', paymentId: payment.id });
    }
    if (capture && ['DECLINED', 'FAILED'].includes(capture.status)) {
      await markPaymentFailed(prisma, payment.id);
      return res.status(422).json({ error: 'CAPTURE_FAILED', paymentId: payment.id });
    }
    if (!captureMatchesPayment(capture, payment)) {
      return res.status(422).json({ error: 'CAPTURE_VERIFICATION_FAILED' });
    }
    const result = await fulfillCapturedPayment(prisma, payment.id, capture);
    return res.json(result);
  } catch (error) { return next(error); }
});

// No auth: authenticity comes from PayPal signature verification.
paymentsRouter.post('/paypal/webhook', async (req, res, next) => {
  try {
    const { config, client, configured } = paypal();
    if (!configured || !config.webhookId) return notConfigured(res);
    const verified = await client.verifyWebhook(req.headers, req.body).catch(() => false);
    if (!verified) return res.status(400).json({ error: 'WEBHOOK_VERIFICATION_FAILED' });
    const event = req.body || {};
    const resource = event.resource || {};
    if (event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
      const paymentId = resource.custom_id;
      const orderId = resource.supplementary_data?.related_ids?.order_id;
      const payment = paymentId
        ? await prisma.payment.findUnique({ where: { id: paymentId } })
        : orderId
          ? await prisma.payment.findFirst({ where: { providerOrderId: orderId } })
          : null;
      if (payment && payment.status !== 'COMPLETED') {
        const capture = {
          captureId: resource.id, status: resource.status,
          amountUsd: resource.amount?.value, currency: resource.amount?.currency_code,
          customId: resource.custom_id || null, orderId: orderId || null,
        };
        if (captureMatchesPayment(capture, payment)) {
          await fulfillCapturedPayment(prisma, payment.id, capture);
        }
      }
    } else if (event.event_type === 'PAYMENT.CAPTURE.PENDING') {
      // Still settling at PayPal: leave CREATED (deposit stays pending);
      // the COMPLETED/DENIED event settles it exactly once.
      return res.json({ received: true, ignored: 'capture-pending' });
    } else if (['PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.DECLINED'].includes(event.event_type)) {
      const paymentId = resource.custom_id;
      const orderId = resource.supplementary_data?.related_ids?.order_id;
      const payment = paymentId
        ? await prisma.payment.findUnique({ where: { id: paymentId } })
        : orderId
          ? await prisma.payment.findFirst({ where: { providerOrderId: orderId } })
          : null;
      if (payment) await markPaymentFailed(prisma, payment.id);
    } else if (event.event_type === 'CHECKOUT.ORDER.VOIDED') {
      const payment = resource.id
        ? await prisma.payment.findFirst({ where: { providerOrderId: resource.id } })
        : null;
      if (payment) await markPaymentFailed(prisma, payment.id);
    } else if (event.event_type === 'PAYMENT.CAPTURE.REFUNDED' || event.event_type === 'PAYMENT.CAPTURE.REVERSED') {
      // A PENDING/FAILED refund has not moved money yet; do not debit.
      if (resource.status && !['COMPLETED', 'REVERSED'].includes(resource.status)) {
        return res.json({ received: true, ignored: 'refund-not-completed' });
      }
      const upLink = Array.isArray(resource.links)
        ? resource.links.find((l) => l.rel === 'up')?.href : null;
      const captureId = resource.supplementary_data?.related_ids?.capture_id
        || upLink?.match(/\/captures\/([^/]+)/)?.[1]
        || null;
      const payment = captureId
        ? await prisma.payment.findFirst({ where: { providerCaptureId: captureId } })
        : null;
      if (payment) {
        await applyRefund(prisma, payment.id, {
          refundId: resource.id,
          amountUsd: resource.amount?.value ? Number(resource.amount.value) : undefined,
        });
      }
    }
    return res.json({ received: true });
  } catch (error) { return next(error); }
});


// ---- M-Pesa Daraja + PesaPal wallet deposits (Phase B) ------------------
// Env-gated: without credentials these return an honest 503
// MPESA_NOT_CONFIGURED / PESAPAL_NOT_CONFIGURED and create nothing.
// Initiation only creates a pending payment; crediting happens only
// after provider verification (see services/deposits.js).

const mpesa = () => {
  const config = mpesaConfigFromEnv(env);
  return { config, client: createMpesaClient(config), configured: isMpesaConfigured(config) };
};
const pesapal = () => {
  const config = pesapalConfigFromEnv(env);
  return { config, client: createPesapalClient(config), configured: isPesapalConfigured(config) };
};

const DEPOSIT_ERROR_STATUS = {
  MPESA_NOT_CONFIGURED: 503,
  PESAPAL_NOT_CONFIGURED: 503,
  DEPOSIT_AMOUNT_OUT_OF_RANGE: 422,
  INVALID_PHONE_NUMBER: 422,
  IDEMPOTENCY_KEY_CONFLICT: 409,
  MPESA_ERROR: 502,
  PESAPAL_ERROR: 502,
};
function depositError(res, error) {
  const status = DEPOSIT_ERROR_STATUS[error?.code];
  if (!status) return null;
  return res.status(status).json({ error: error.code, ...(error.details || {}) });
}

const depositSchema = z.object({
  amountUsdCents: z.number().int().positive().max(10_000_000),
  idempotencyKey: z.string().trim().regex(/^[A-Za-z0-9._-]{8,128}$/).optional(),
}).strict();
const mpesaDepositSchema = depositSchema.extend({
  phoneNumber: z.string().trim().min(9).max(20),
}).strict();

paymentsRouter.post('/mpesa/deposits', requireAuth, validate(mpesaDepositSchema), async (req, res, next) => {
  try {
    const { config, client, configured } = mpesa();
    if (!configured) return res.status(503).json({ error: 'MPESA_NOT_CONFIGURED' });
    const result = await initiateMpesaDeposit(prisma, {
      userId: req.auth.sub,
      amountUsdCents: req.body.amountUsdCents,
      phoneNumber: req.body.phoneNumber,
      idempotencyKey: req.body.idempotencyKey,
      limits: walletLimitsFromEnv(env),
      config, client,
    });
    return res.status(result.duplicate ? 200 : 201).json(result);
  } catch (error) { return depositError(res, error) || next(error); }
});

// Daraja callback (no auth: authenticity is established by matching
// the checkout/amount/receipt to our payment row AND confirming with
// an STK query before any credit). Always acknowledge so Daraja does
// not retry a callback we have recorded; a stored success callback can
// still be settled by the verify endpoint below.
paymentsRouter.post('/mpesa/callback', async (req, res, next) => {
  try {
    const { config, client, configured } = mpesa();
    if (!configured) return res.status(503).json({ error: 'MPESA_NOT_CONFIGURED' });
    const callback = parseMpesaCallback(req.body);
    const result = await handleMpesaCallback(prisma, { callback, config, client })
      .catch((error) => ({ received: true, verificationError: error?.code || 'ERROR' }));
    return res.json({ ResultCode: 0, ResultDesc: 'Accepted', ...result });
  } catch (error) { return next(error); }
});

paymentsRouter.post('/mpesa/deposits/:paymentId/verify', requireAuth, async (req, res, next) => {
  try {
    const payment = await prisma.payment.findFirst({
      where: { id: req.params.paymentId, userId: req.auth.sub, provider: 'mpesa' },
    });
    if (!payment) return res.status(404).json({ error: 'PAYMENT_NOT_FOUND' });
    const { config, client } = mpesa();
    const result = await verifyMpesaPayment(prisma, { payment, config, client });
    return res.json(result);
  } catch (error) { return depositError(res, error) || next(error); }
});

paymentsRouter.post('/pesapal/deposits', requireAuth, validate(depositSchema), async (req, res, next) => {
  try {
    const { config, client, configured } = pesapal();
    if (!configured) return res.status(503).json({ error: 'PESAPAL_NOT_CONFIGURED' });
    const me = await prisma.user.findUnique({
      where: { id: req.auth.sub }, select: { email: true },
    });
    const result = await initiatePesapalDeposit(prisma, {
      userId: req.auth.sub,
      email: me?.email,
      amountUsdCents: req.body.amountUsdCents,
      idempotencyKey: req.body.idempotencyKey,
      limits: walletLimitsFromEnv(env),
      config, client,
      callbackUrl: config.callbackUrl || `${frontendBaseUrl(env)}/wallet.html`,
    });
    return res.status(result.duplicate ? 200 : 201).json(result);
  } catch (error) { return depositError(res, error) || next(error); }
});

// PesaPal IPN (no auth: the notification only names a transaction;
// crediting requires GetTransactionStatus to confirm Completed with
// matching amount/currency/reference). PesaPal sends the ids as query
// parameters (GET) or a JSON body (POST) depending on registration.
async function pesapalIpn(req, res, next) {
  try {
    const { config, client, configured } = pesapal();
    if (!configured) return res.status(503).json({ error: 'PESAPAL_NOT_CONFIGURED' });
    const orderTrackingId = req.query.OrderTrackingId || req.body?.OrderTrackingId
      || req.query.orderTrackingId || req.body?.orderTrackingId;
    const orderMerchantReference = req.query.OrderMerchantReference
      || req.body?.OrderMerchantReference
      || req.query.orderMerchantReference || req.body?.orderMerchantReference;
    const orderNotificationType = req.query.OrderNotificationType
      || req.body?.OrderNotificationType || 'IPNCHANGE';
    const payment = orderTrackingId
      ? await prisma.payment.findFirst({
        where: { provider: 'pesapal', providerOrderId: String(orderTrackingId) },
      })
      : orderMerchantReference
        ? await prisma.payment.findFirst({
          where: { provider: 'pesapal', providerReference: String(orderMerchantReference) },
        })
        : null;
    if (payment) {
      await verifyPesapalPayment(prisma, { payment, config, client })
        .catch(() => null);
    }
    return res.json({
      orderNotificationType,
      orderTrackingId: orderTrackingId || null,
      orderMerchantReference: orderMerchantReference || null,
      status: 200,
    });
  } catch (error) { return next(error); }
}
paymentsRouter.get('/pesapal/ipn', pesapalIpn);
paymentsRouter.post('/pesapal/ipn', pesapalIpn);

// Browser-return / poll verification: the member returning from PesaPal
// hosted checkout (OrderTrackingId in the wallet URL) or polling a
// payment settles it through the same GetTransactionStatus check.
const pesapalVerifySchema = z.object({
  paymentId: z.string().trim().min(1).max(100).optional(),
  orderTrackingId: z.string().trim().min(1).max(200).optional(),
  merchantReference: z.string().trim().min(1).max(100).optional(),
}).strict().refine(
  (d) => d.paymentId || d.orderTrackingId || d.merchantReference,
  { message: 'paymentId, orderTrackingId or merchantReference is required' },
);
paymentsRouter.post('/pesapal/verify', requireAuth, validate(pesapalVerifySchema), async (req, res, next) => {
  try {
    const where = req.body.paymentId
      ? { id: req.body.paymentId }
      : req.body.orderTrackingId
        ? { providerOrderId: req.body.orderTrackingId }
        : { providerReference: req.body.merchantReference };
    const payment = await prisma.payment.findFirst({
      where: { ...where, userId: req.auth.sub, provider: 'pesapal' },
    });
    if (!payment) return res.status(404).json({ error: 'PAYMENT_NOT_FOUND' });
    const { config, client } = pesapal();
    const result = await verifyPesapalPayment(prisma, { payment, config, client });
    return res.json(result);
  } catch (error) { return depositError(res, error) || next(error); }
});

paymentsRouter.get('/history', requireAuth, async (req, res, next) => {
  try {
    const payments = await prisma.payment.findMany({
      where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
    });
    return res.json({ payments: payments.map(serializePayment) });
  } catch (error) { return next(error); }
});
