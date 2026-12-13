import { ZodError } from 'zod';

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) return res.status(422).json({ error: 'VALIDATION_ERROR', details: result.error.flatten() });
    req[source] = result.data;
    return next();
  };
}

export function notFound(req, res) {
  res.status(404).json({ error: 'NOT_FOUND' });
}

export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  if (error instanceof ZodError) return res.status(422).json({ error: 'VALIDATION_ERROR', details: error.flatten() });
  console.error(error);
  return res.status(500).json({ error: 'INTERNAL_SERVER_ERROR' });
}
