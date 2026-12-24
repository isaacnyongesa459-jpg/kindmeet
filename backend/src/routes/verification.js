import express from 'express';
import { prisma } from '../config/db.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/http.js';
import { verificationSubmitSchema } from '../services/verification.js';

// Verified-badge requests (Phase C). The member submits a document
// URL + optional note; only reviewing admins ever see them (admin
// router). Public serializers expose just the badge boolean.
export const verificationRouter = express.Router();
verificationRouter.use(requireAuth);


const serializeOwn = (request, user) => ({
  isVerified: Boolean(user?.verifiedAt),
  verifiedAt: user?.verifiedAt ?? null,
  request: request ? {
    id: request.id,
    status: request.status,
    adminNote: request.adminNote ?? null,
    createdAt: request.createdAt,
    reviewedAt: request.reviewedAt ?? null,
    // documentUrl/note deliberately omitted even for the owner view:
    // the less the document link circulates, the better.
  } : null,
});

verificationRouter.get('/me', async (req, res, next) => {
  try {
    const [user, request] = await Promise.all([
      prisma.user.findUnique({
        where: { id: req.auth.sub }, select: { verifiedAt: true },
      }),
      prisma.verificationRequest.findFirst({
        where: { userId: req.auth.sub }, orderBy: { createdAt: 'desc' },
      }),
    ]);
    return res.json(serializeOwn(request, user));
  } catch (error) { return next(error); }
});

verificationRouter.post('/', validate(verificationSubmitSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.auth.sub }, select: { verifiedAt: true },
    });
    if (user?.verifiedAt) return res.status(409).json({ error: 'ALREADY_VERIFIED' });
    const pending = await prisma.verificationRequest.findFirst({
      where: { userId: req.auth.sub, status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
    });
    if (pending) {
      return res.status(409).json({ error: 'VERIFICATION_PENDING', request: serializeOwn(pending, user).request });
    }
    const request = await prisma.verificationRequest.create({
      data: {
        userId: req.auth.sub,
        documentUrl: req.body.documentUrl,
        note: req.body.note || null,
      },
    });
    return res.status(201).json(serializeOwn(request, user));
  } catch (error) { return next(error); }
});
