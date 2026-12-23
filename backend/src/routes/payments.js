import express from 'express';
import { z } from 'zod';
import { prisma } from '../config/db.js';
import { env } from '../config/env.js';
import { resolvePurchase } from '../config/catalog.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import {
  createPayPalClient, paypalConfigFromEnv, isPayPalConfigured,
  extractCapture, captureMatchesPayment, PayPalError,
} from '../services/paypal.js';
import { fulfillCapturedPayment, applyRefund } from '../services/fulfillment.js';
import { parseLimit, serializePayment } from './helpers.js';

export const paymentsRouter = express.Router();

const paypal = () => {
  const config = paypalConfigFromEnv(env);
  return { config, client: createPayPalClient(config), configured: isPayPalConfigured(config) };
};
const notConfigured = (res) => res.status(503).json({ error: 'PAYMENTS_NOT_CONFIGURED' });

const orderSchema = z.object({
  kind: z.enum(['coins', 'premium']),
  packageId: z.string().trim().min(1).max(60).optional(),
  planId: z.string().trim().min(1).max(60).optional(),
}).refine((d) => (d.kind === 'coins' ? Boolean(d.packageId) : Boolean(d.planId)), {
  message: 'packageId is required for coins, planId for premium',
});

paymentsRouter.post('/paypal/orders', requireAuth, validate(orderSchema), async (req, res, next) => {
  try {
    const { client, configured } = paypal();
    if (!configured) return notConfigured(res);
    const purchase = resolvePurchase(req.body);
    if (!purchase) return res.status(422).json({ error: 'UNKNOWN_PACKAGE_OR_PLAN' });
    // Price comes from the server catalogue, never from the client.
    const payment = await prisma.payment.create({
      data: {
        userId: req.auth.sub, kind: purchase.kind, status: 'CREATED',
        packageId: purchase.packageId, planId: purchase.planId,
        coins: purchase.coins, amountUsd: purchase.amountUsd, currency: 'USD',
      },
    });
    try {
      const order = await client.createOrder({
        paymentId: payment.id, amountUsd: purchase.amountUsd, description: purchase.description,
      });
      await prisma.payment.update({ where: { id: payment.id }, data: { providerOrderId: order.id } });
      return res.status(201).json({ orderId: order.id, paymentId: payment.id, amountUsd: purchase.amountUsd, currency: 'USD' });
    } catch (error) {
      await prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED' } }).catch(() => {});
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
    } else if (['PAYMENT.CAPTURE.DENIED', 'PAYMENT.CAPTURE.DECLINED'].includes(event.event_type)) {
      const paymentId = resource.custom_id;
      const orderId = resource.supplementary_data?.related_ids?.order_id;
      const payment = paymentId
        ? await prisma.payment.findUnique({ where: { id: paymentId } })
        : orderId
          ? await prisma.payment.findFirst({ where: { providerOrderId: orderId } })
          : null;
      if (payment && payment.status === 'CREATED') {
        await prisma.payment.updateMany({
          where: { id: payment.id, status: 'CREATED' }, data: { status: 'FAILED' },
        });
      }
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

paymentsRouter.get('/history', requireAuth, async (req, res, next) => {
  try {
    const payments = await prisma.payment.findMany({
      where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' }, take: parseLimit(req.query.limit),
    });
    return res.json({ payments: payments.map(serializePayment) });
  } catch (error) { return next(error); }
});
