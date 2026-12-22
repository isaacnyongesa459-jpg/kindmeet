import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  FRONTEND_ORIGIN: z.string().url(),
  COOKIE_DOMAIN: z.string().optional(),
});

const result = schema.safeParse({
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
  DATABASE_URL: process.env.DATABASE_URL,
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET,
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET,
  FRONTEND_ORIGIN: process.env.FRONTEND_ORIGIN,
  COOKIE_DOMAIN: process.env.COOKIE_DOMAIN,
});

if (!result.success) {
  const problems = [...new Set(result.error.issues.map((issue) => issue.path.join('.') || 'environment'))];
  console.error(
    [
      'KindMeet API cannot start: missing or invalid environment variables:',
      ...problems.map((name) => `  - ${name}`),
      'Set them in Render → kindmeet-api → Environment (see docs/DEPLOYMENT.md).',
      'DATABASE_URL comes from your Render PostgreSQL database; JWT secrets must each be at least 32 characters; FRONTEND_ORIGIN must be a valid URL such as https://isaacnyongesa459-jpg.github.io',
    ].join('\n'),
  );
  process.exit(1);
}

export const env = result.data;
