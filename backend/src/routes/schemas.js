import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().email().transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
  displayName: z.string().trim().min(2).max(80),
  birthDate: z.coerce.date(),
  country: z.string().trim().min(2).max(80),
  city: z.string().trim().min(2).max(100),
  consentToTerms: z.literal(true),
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

export const preferencesSchema = z.object({
  minAge: z.number().int().min(18).max(99).optional(),
  maxAge: z.number().int().min(18).max(99).optional(),
  countries: z.array(z.string().trim().min(2).max(80)).max(100).optional(),
  maxDistanceKm: z.number().int().min(1).max(1000).nullable().optional(),
}).strict().refine((value) => Object.keys(value).length > 0, { message: 'At least one preference must be provided.' })
  .refine((value) => value.minAge === undefined || value.maxAge === undefined || value.minAge <= value.maxAge, {
    message: 'Minimum age cannot exceed maximum age.',
    path: ['minAge'],
  });
