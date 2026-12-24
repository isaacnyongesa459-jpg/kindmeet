import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
  displayName: z.string().trim().min(2).max(80),
  birthDate: z.coerce.date(),
  country: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(100),
  consentToTerms: z.literal(true),
  referralCode: z.string().trim().min(3).max(40).optional(),
}).superRefine((data, ctx) => {
  const age = (Date.now() - data.birthDate.getTime()) / (365.2425 * 24 * 60 * 60 * 1000);
  if (age < 18) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['birthDate'], message: 'KindMeet is for adults 18 and over.' });
});

export const loginSchema = z.object({ email: z.string().trim().email().transform((value) => value.toLowerCase()), password: z.string().min(1).max(128) });
export const refreshSchema = z.object({});
export const profileSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  bio: z.string().trim().max(1000).nullable().optional(),
  intention: z.string().trim().max(180).nullable().optional(),
  occupation: z.string().trim().max(120).nullable().optional(),
  education: z.string().trim().max(120).nullable().optional(),
  country: z.string().trim().max(80).nullable().optional(),
  city: z.string().trim().max(100).nullable().optional(),
  interests: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  isDiscoverable: z.boolean().optional(),
}).strict();

const FORBIDDEN_DETAIL_KEYS = /pass|pin|cvv|card|secret|token|otp/i;
export const withdrawalSchema = z.object({
  coins: z.number().int().positive().max(10_000_000),
  method: z.enum(['paypal', 'bank', 'mobile_money', 'other']),
  details: z.record(z.union([z.string().trim().min(1).max(200), z.number(), z.boolean()])).refine(
    (d) => {
      const keys = Object.keys(d);
      return keys.length >= 1 && keys.length <= 10
        && keys.every((k) => /^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(k) && !FORBIDDEN_DETAIL_KEYS.test(k));
    },
    { message: 'details must contain 1-10 payout fields and no credentials' },
  ),
});

const emailField = z.string().trim().email().transform((value) => value.toLowerCase());
export const forgotPasswordSchema = z.object({ email: emailField }).strict();
export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16).max(256),
  password: z.string().min(12).max(128),
}).strict();
export const verifyEmailSchema = z.object({
  token: z.string().trim().min(16).max(256),
}).strict();
