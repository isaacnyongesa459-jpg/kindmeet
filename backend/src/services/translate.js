// Dynamic translation of user content (bios, messages, …) plus the
// member's preferred UI language.
//
// Providers, in order:
//   1. TRANSLATION_API_URL (+ optional TRANSLATION_API_KEY): any
//      LibreTranslate-compatible endpoint. We POST
//      { q, source, target, format: 'text', api_key? } and read
//      { translatedText, detectedLanguage? }. Source 'auto' asks the
//      provider to detect the language.
//   2. Otherwise the free MyMemory API
//      (https://api.mymemory.translated.net/get?q=…&langpair=src|target).
//      MyMemory needs an explicit pair, so when the caller does not
//      know the source we guess: 'en' normally, but 'sw' when the
//      target is English (KindMeet's members are largely Kenyan, so
//      unlabelled non-English content is most often Kiswahili). The
//      guess is never reported back as a detected language — the
//      response `source` stays null unless the caller gave one or a
//      detecting provider returned one. MyMemory's anonymous tier
//      caps each query at ~500 characters, so longer text is split
//      into chunks at sentence/space boundaries and rejoined; if any
//      chunk fails the whole request falls back (below).
//
// Failure contract: translation is best-effort decoration. Any
// provider error, timeout (~6s) or malformed payload returns the
// original text with translated:false — never an error response and
// never a fake "translation". Stored originals are never modified;
// the only write is the TranslationCache row for a successful
// provider translation, keyed by sha256(trimmed text) + target so
// repeat views cost no provider quota.
import crypto from 'node:crypto';
import { z } from 'zod';

export const SUPPORTED_LANGUAGES = ['en', 'sw', 'fr', 'ar', 'ur'];
export const MAX_TRANSLATE_CHARS = 2000;
export const TRANSLATION_TIMEOUT_MS = 6000;
const MYMEMORY_URL = 'https://api.mymemory.translated.net/get';
// Stay safely under MyMemory's anonymous per-query character cap.
const MYMEMORY_CHUNK_CHARS = 450;

export const translateSchema = z.object({
  text: z.string().trim().min(1).max(MAX_TRANSLATE_CHARS),
  target: z.enum(SUPPORTED_LANGUAGES),
  source: z.enum([...SUPPORTED_LANGUAGES, 'auto']).optional(),
}).strict();

// PUT /api/profile/preferences body. preferredLanguage is the UI
// language (null clears it back to the client default); the other
// fields are the existing discovery preferences, accepted here so
// the endpoint is the single preferences write. At least one field
// must be present.
export const profilePreferencesSchema = z.object({
  preferredLanguage: z.enum(SUPPORTED_LANGUAGES).nullable().optional(),
  minAge: z.number().int().min(18).max(120).optional(),
  maxAge: z.number().int().min(18).max(120).optional(),
  genders: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  countries: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  maxDistanceKm: z.number().int().min(1).max(20000).nullable().optional(),
  // Hide online / last-seen presence from other members.
  hideOnlineStatus: z.boolean().optional(),
}).strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one preference.',
  })
  .refine(
    (data) => data.minAge === undefined || data.maxAge === undefined
      || data.minAge <= data.maxAge,
    { message: 'minAge must not exceed maxAge.', path: ['minAge'] },
  );

export const defaultProfilePreferences = () => ({
  preferredLanguage: null,
  minAge: 18,
  maxAge: 99,
  genders: [],
  countries: [],
  maxDistanceKm: null,
  hideOnlineStatus: false,
});

export function serializeProfilePreferences(row) {
  const defaults = defaultProfilePreferences();
  if (!row) return defaults;
  return {
    preferredLanguage: SUPPORTED_LANGUAGES.includes(row.preferredLanguage)
      ? row.preferredLanguage : null,
    minAge: row.minAge ?? defaults.minAge,
    maxAge: row.maxAge ?? defaults.maxAge,
    genders: Array.isArray(row.genders) ? row.genders : [],
    countries: Array.isArray(row.countries) ? row.countries : [],
    maxDistanceKm: row.maxDistanceKm ?? null,
    hideOnlineStatus: Boolean(row.hideOnlineStatus),
  };
}

export function configFromEnv(env = {}) {
  return {
    apiUrl: env.TRANSLATION_API_URL || null,
    apiKey: env.TRANSLATION_API_KEY || null,
  };
}
// Alias matching the *ConfigFromEnv naming used by other services.
export const translationConfigFromEnv = configFromEnv;

export const hashText = (text) =>
  crypto.createHash('sha256').update(String(text).trim()).digest('hex');

async function fetchWithTimeout(fetchImpl, url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function viaLibreTranslate({ config, text, target, source, fetchImpl, timeoutMs }) {
  const response = await fetchWithTimeout(fetchImpl, config.apiUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      q: text,
      source: source || 'auto',
      target,
      format: 'text',
      ...(config.apiKey ? { api_key: config.apiKey } : {}),
    }),
  }, timeoutMs);
  if (!response?.ok) throw new Error('TRANSLATION_PROVIDER_ERROR');
  const payload = await response.json();
  const translatedText = payload?.translatedText;
  if (typeof translatedText !== 'string' || !translatedText.trim()) {
    throw new Error('TRANSLATION_PROVIDER_ERROR');
  }
  // LibreTranslate returns detectedLanguage: { language, confidence }
  // when source=auto; some compatible servers return a plain string.
  const detected = payload.detectedLanguage?.language
    || (typeof payload.detectedLanguage === 'string' ? payload.detectedLanguage : null);
  return {
    translatedText,
    source: SUPPORTED_LANGUAGES.includes(detected) ? detected : null,
    provider: 'libretranslate',
  };
}

// Split into <=limit chunks, preferring sentence ends, then spaces,
// so rejoined MyMemory chunks read naturally.
export function chunkText(text, limit = MYMEMORY_CHUNK_CHARS) {
  if (text.length <= limit) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = Math.max(
      window.lastIndexOf('. '), window.lastIndexOf('! '),
      window.lastIndexOf('? '), window.lastIndexOf('\n'),
    );
    if (cut >= limit * 0.4) cut += 1; // keep the punctuation
    else cut = window.lastIndexOf(' ');
    if (cut < limit * 0.4) cut = limit; // no good boundary: hard cut
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

async function viaMyMemory({ text, target, source, fetchImpl, timeoutMs }) {
  const pairSource = source || (target === 'en' ? 'sw' : 'en');
  const parts = [];
  for (const chunk of chunkText(text)) {
    const url = `${MYMEMORY_URL}?q=${encodeURIComponent(chunk)}`
      + `&langpair=${encodeURIComponent(`${pairSource}|${target}`)}`;
    const response = await fetchWithTimeout(fetchImpl, url, { method: 'GET' }, timeoutMs);
    if (!response?.ok) throw new Error('TRANSLATION_PROVIDER_ERROR');
    const payload = await response.json();
    const translated = payload?.responseData?.translatedText;
    // MyMemory reports quota/invalid-pair problems in-band with a
    // non-200 responseStatus and/or a warning string as the "text".
    if (Number(payload?.responseStatus) !== 200
      || typeof translated !== 'string' || !translated.trim()
      || /MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID (SOURCE|TARGET|EMAIL)|NO QUERY SPECIFIED/i.test(translated)) {
      throw new Error('TRANSLATION_PROVIDER_ERROR');
    }
    parts.push(translated.trim());
  }
  return { translatedText: parts.join(' '), source: null, provider: 'mymemory' };
}

// Translate one string. Never throws for provider/cache problems:
// the fallback is always the untouched original. `prisma` and
// `fetchImpl` are injectable for tests; pass prisma=null to skip
// the cache entirely.
export async function translateText({
  prisma = null,
  text,
  target,
  source,
  config = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = TRANSLATION_TIMEOUT_MS,
} = {}) {
  const originalText = typeof text === 'string' ? text : '';
  const normalized = originalText.trim();
  const givenSource = source && source !== 'auto' ? source : null;
  const fallback = {
    translatedText: originalText,
    originalText,
    target,
    source: givenSource,
    translated: false,
    cached: false,
  };
  if (!normalized || !SUPPORTED_LANGUAGES.includes(target)) return fallback;
  // Already in the requested language: no provider call, and we do
  // not claim a translation happened.
  if (givenSource && givenSource === target) return fallback;

  const textHash = hashText(normalized);
  if (prisma?.translationCache) {
    try {
      const hit = await prisma.translationCache.findUnique({
        where: { textHash_target: { textHash, target } },
      });
      if (hit?.translatedText) {
        return {
          translatedText: hit.translatedText,
          originalText,
          target,
          source: hit.source || givenSource,
          translated: true,
          cached: true,
        };
      }
    } catch { /* cache is best-effort; fall through to provider */ }
  }

  let result;
  try {
    result = config?.apiUrl
      ? await viaLibreTranslate({
        config, text: normalized, target, source: givenSource, fetchImpl, timeoutMs,
      })
      : await viaMyMemory({
        text: normalized, target, source: givenSource, fetchImpl, timeoutMs,
      });
  } catch {
    return fallback;
  }

  const detectedSource = result.source || givenSource;
  if (prisma?.translationCache) {
    try {
      await prisma.translationCache.upsert({
        where: { textHash_target: { textHash, target } },
        create: {
          textHash, target, source: detectedSource,
          translatedText: result.translatedText, provider: result.provider,
        },
        update: {
          source: detectedSource,
          translatedText: result.translatedText, provider: result.provider,
        },
      });
    } catch { /* a lost cache race must not fail the translation */ }
  }

  return {
    translatedText: result.translatedText,
    originalText,
    target,
    source: detectedSource,
    translated: true,
    cached: false,
  };
}
