import { z } from 'zod';

// Verified-badge submission shape. Document must be an https link;
// it is stored for admin review only and never serialized publicly.
export const verificationSubmitSchema = z.object({
  documentUrl: z.string().trim().url().max(2048)
    .refine((value) => value.startsWith('https://'), 'documentUrl must be https'),
  note: z.string().trim().max(1000).optional(),
}).strict();
