import { ZodError } from 'zod';

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return res.status(422).json({ error: 'VALIDATION_ERROR', details: result.error.flatten() });
    req[source] = result.data;
    return next();
  };
}

// CSRF guard for cookie-authenticated endpoints (refresh/logout). Bearer
// endpoints are not CSRF-able, but the refresh cookie is SameSite=None in
// production (cross-site GitHub Pages frontend), so a foreign site could
// otherwise POST /refresh (rotating the victim's token) or /logout.
// Browsers always send Origin on POST; reject a present-but-unlisted one.
export function originGuard(allowedOrigins) {
  const allowed = new Set(allowedOrigins.map((o) => o.trim().replace(/\/$/, '')));
  return (req, res, next) => {
    const origin = req.get('origin');
    if (origin && !allowed.has(origin.replace(/\/$/, ''))) {
      return res.status(403).json({ error: 'ORIGIN_NOT_ALLOWED' });
    }
    return next();
  };
}

export function notFound(req, res) {
  res.status(404).json({ error: 'NOT_FOUND' });
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ZodError) return res.status(422).json({ error: 'VALIDATION_ERROR', details: error.flatten() });
  if (error?.code === 'P2002') return res.status(409).json({ error: 'CONFLICT' });
  if (error?.code === 'P2025') return res.status(404).json({ error: 'NOT_FOUND' });
  if (error?.code === 'INSUFFICIENT_COINS') return res.status(422).json({ error: 'INSUFFICIENT_COINS' });
  if (error?.code === 'INSUFFICIENT_FUNDS') return res.status(422).json({ error: 'INSUFFICIENT_FUNDS' });
  // Log identifiers only: Prisma/PayPal error messages can embed submitted
  // values (emails, payout details), which must not land in log storage.
  console.error(JSON.stringify({
    requestId: req.requestId || null,
    errorName: error?.name || 'Error',
    errorCode: error?.code || null,
    status: error?.status || 500,
  }));
  return res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
}
