import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  SUPPORTED_LANGUAGES, configFromEnv, hashText, chunkText, translateText,
  translateSchema, profilePreferencesSchema, serializeProfilePreferences,
  defaultProfilePreferences,
} from '../src/services/translate.js';

const backendFile = (p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

// In-memory TranslationCache stand-in keyed exactly like the unique
// (textHash, target) constraint.
function cacheDb(seed = []) {
  const rows = new Map(seed.map((r) => [`${r.textHash}|${r.target}`, { ...r }]));
  const calls = { findUnique: 0, upsert: 0 };
  return {
    rows,
    calls,
    translationCache: {
      findUnique: async ({ where }) => {
        calls.findUnique += 1;
        const { textHash, target } = where.textHash_target;
        return rows.get(`${textHash}|${target}`) || null;
      },
      upsert: async ({ where, create, update }) => {
        calls.upsert += 1;
        const { textHash, target } = where.textHash_target;
        const key = `${textHash}|${target}`;
        const row = { ...(rows.get(key) || {}), ...(rows.has(key) ? update : create) };
        rows.set(key, row);
        return row;
      },
    },
  };
}

const jsonResponse = (payload, ok = true) => ({ ok, json: async () => payload });

test('translate: languages, config and hash normalisation', () => {
  assert.deepEqual(SUPPORTED_LANGUAGES, ['en', 'sw', 'fr', 'ar', 'ur']);
  assert.deepEqual(configFromEnv({}), { apiUrl: null, apiKey: null });
  assert.deepEqual(
    configFromEnv({ TRANSLATION_API_URL: 'https://lt.example/translate', TRANSLATION_API_KEY: 'k' }),
    { apiUrl: 'https://lt.example/translate', apiKey: 'k' });
  // Hash is over the trimmed text: surrounding whitespace is not a
  // different cache entry, different text is.
  assert.equal(hashText('  hello  '), hashText('hello'));
  assert.notEqual(hashText('hello'), hashText('hello!'));
  assert.match(hashText('hello'), /^[0-9a-f]{64}$/);
});

test('translate: validation rejects bad target/source, empty and oversize text', () => {
  assert.equal(translateSchema.safeParse({ text: 'hi', target: 'sw' }).success, true);
  assert.equal(translateSchema.safeParse({ text: 'hi', target: 'sw', source: 'auto' }).success, true);
  assert.equal(translateSchema.safeParse({ text: 'hi', target: 'de' }).success, false);
  assert.equal(translateSchema.safeParse({ text: 'hi', target: 'sw', source: 'de' }).success, false);
  assert.equal(translateSchema.safeParse({ text: '', target: 'sw' }).success, false);
  assert.equal(translateSchema.safeParse({ text: '   ', target: 'sw' }).success, false);
  assert.equal(translateSchema.safeParse({ text: 'x'.repeat(2000), target: 'sw' }).success, true);
  assert.equal(translateSchema.safeParse({ text: 'x'.repeat(2001), target: 'sw' }).success, false);
  assert.equal(translateSchema.safeParse({ text: 'hi' }).success, false, 'target required');
  assert.equal(translateSchema.safeParse({ text: 'hi', target: 'sw', extra: 1 }).success, false);
});

test('translate: cache hit avoids the provider entirely', async () => {
  const prisma = cacheDb([{
    textHash: hashText('Habari yako?'), target: 'en', source: 'sw',
    translatedText: 'How are you?', provider: 'mymemory',
  }]);
  let fetchCalls = 0;
  const result = await translateText({
    prisma, text: '  Habari yako?  ', target: 'en',
    fetchImpl: async () => { fetchCalls += 1; throw new Error('must not be called'); },
  });
  assert.equal(fetchCalls, 0);
  assert.deepEqual(result, {
    translatedText: 'How are you?', originalText: '  Habari yako?  ',
    target: 'en', source: 'sw', translated: true, cached: true,
  });
});

test('translate: LibreTranslate success is cached; second call is a hit', async () => {
  const prisma = cacheDb();
  const requests = [];
  const fetchImpl = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return jsonResponse({
      translatedText: 'Habari yako?',
      detectedLanguage: { language: 'en', confidence: 90 },
    });
  };
  const config = { apiUrl: 'https://lt.example/translate', apiKey: 'secret-key' };
  const first = await translateText({
    prisma, text: 'How are you?', target: 'sw', config, fetchImpl,
  });
  assert.deepEqual(first, {
    translatedText: 'Habari yako?', originalText: 'How are you?',
    target: 'sw', source: 'en', translated: true, cached: false,
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0].body, {
    q: 'How are you?', source: 'auto', target: 'sw',
    format: 'text', api_key: 'secret-key',
  });
  const stored = [...prisma.rows.values()];
  assert.equal(stored.length, 1);
  assert.equal(stored[0].provider, 'libretranslate');
  assert.equal(stored[0].source, 'en');

  const second = await translateText({
    prisma, text: 'How are you?', target: 'sw', config, fetchImpl,
  });
  assert.equal(second.cached, true);
  assert.equal(second.translatedText, 'Habari yako?');
  assert.equal(requests.length, 1, 'provider not called again');

  // Same text, different target is a different cache entry.
  const other = await translateText({
    prisma, text: 'How are you?', target: 'fr', config, fetchImpl,
  });
  assert.equal(other.cached, false);
  assert.equal(requests.length, 2);
});

test('translate: MyMemory default, explicit and guessed source pairs', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    return jsonResponse({
      responseStatus: 200,
      responseData: { translatedText: 'TRANSLATED' },
    });
  };
  const explicit = await translateText({
    prisma: cacheDb(), text: 'Bonjour', target: 'en', source: 'fr', fetchImpl,
  });
  assert.equal(explicit.translated, true);
  assert.equal(explicit.source, 'fr');
  assert.match(urls[0], /langpair=fr%7Cen/);

  // Unknown source: guess 'en', except towards English where the
  // guess is 'sw'; the guess is never reported as detected.
  const toSw = await translateText({
    prisma: cacheDb(), text: 'Hello there', target: 'sw', fetchImpl,
  });
  assert.match(urls[1], /langpair=en%7Csw/);
  assert.equal(toSw.source, null);
  const toEn = await translateText({
    prisma: cacheDb(), text: 'Habari', target: 'en', source: 'auto', fetchImpl,
  });
  assert.match(urls[2], /langpair=sw%7Cen/);
  assert.equal(toEn.source, null);
});

test('translate: long MyMemory text is chunked under the query cap', async () => {
  const long = `${'Habari yako rafiki yangu. '.repeat(40)}Mwisho.`;
  assert.ok(long.length > 900);
  const chunks = chunkText(long);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.length <= 450));
  let calls = 0;
  const result = await translateText({
    prisma: cacheDb(), text: long, target: 'en', source: 'sw',
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ responseStatus: '200', responseData: { translatedText: 'part' } });
    },
  });
  assert.equal(result.translated, true);
  assert.equal(calls, chunks.length);
  assert.equal(result.translatedText, chunks.map(() => 'part').join(' '));
});

test('translate: provider error, in-band quota error and timeout fall back to original', async () => {
  const cases = [
    async () => { throw new Error('network down'); },
    async () => jsonResponse({ error: 'nope' }, false),
    async () => jsonResponse({
      responseStatus: 403,
      responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' },
    }),
    async () => jsonResponse({ responseStatus: 200, responseData: {} }),
  ];
  for (const fetchImpl of cases) {
    const prisma = cacheDb();
    const result = await translateText({
      prisma, text: 'Habari yako?', target: 'en', source: 'sw', fetchImpl,
    });
    assert.deepEqual(result, {
      translatedText: 'Habari yako?', originalText: 'Habari yako?',
      target: 'en', source: 'sw', translated: false, cached: false,
    });
    assert.equal(prisma.rows.size, 0, 'failures are never cached');
  }

  // Timeout: provider hangs until the AbortController fires.
  const hanging = (url, options) => new Promise((resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
  const timedOut = await translateText({
    prisma: cacheDb(), text: 'Habari', target: 'en', fetchImpl: hanging, timeoutMs: 20,
  });
  assert.equal(timedOut.translated, false);
  assert.equal(timedOut.translatedText, 'Habari');
});

test('translate: same source/target and cache failures never break translation', async () => {
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return jsonResponse({ responseStatus: 200, responseData: { translatedText: 'X' } });
  };
  const same = await translateText({
    prisma: cacheDb(), text: 'Hello', target: 'en', source: 'en', fetchImpl,
  });
  assert.equal(same.translated, false);
  assert.equal(same.translatedText, 'Hello');
  assert.equal(fetchCalls, 0);

  // Cache read/write errors (e.g. table not migrated yet, lost race)
  // degrade to a plain provider call, not an error.
  const brokenCache = {
    translationCache: {
      findUnique: async () => { throw new Error('no table'); },
      upsert: async () => { throw new Error('race'); },
    },
  };
  const result = await translateText({
    prisma: brokenCache, text: 'Hello', target: 'sw', fetchImpl,
  });
  assert.equal(result.translated, true);
  assert.equal(result.translatedText, 'X');
  assert.equal(result.cached, false);
});

test('preferences: language validation and serialization', () => {
  assert.equal(profilePreferencesSchema.safeParse({ preferredLanguage: 'sw' }).success, true);
  assert.equal(profilePreferencesSchema.safeParse({ preferredLanguage: null }).success, true);
  assert.equal(profilePreferencesSchema.safeParse({ preferredLanguage: 'de' }).success, false);
  assert.equal(profilePreferencesSchema.safeParse({}).success, false, 'at least one field');
  assert.equal(profilePreferencesSchema.safeParse({ theme: 'dark' }).success, false);
  assert.equal(profilePreferencesSchema.safeParse({ minAge: 40, maxAge: 30 }).success, false);
  assert.equal(profilePreferencesSchema.safeParse({ minAge: 25, maxAge: 40 }).success, true);

  assert.deepEqual(serializeProfilePreferences(null), defaultProfilePreferences());
  assert.deepEqual(
    serializeProfilePreferences({
      preferredLanguage: 'ar', minAge: 21, maxAge: 45,
      genders: ['female'], countries: ['Kenya'], maxDistanceKm: 50,
      userId: 'u1', id: 'p1',
    }),
    {
      preferredLanguage: 'ar', minAge: 21, maxAge: 45,
      genders: ['female'], countries: ['Kenya'], maxDistanceKm: 50,
      hideOnlineStatus: false,
    });
  // A legacy/unknown stored value serializes as null, never leaks.
  assert.equal(
    serializeProfilePreferences({ preferredLanguage: 'xx' }).preferredLanguage, null);
});

test('translate: schema, migration, route and limiter are wired additively', async () => {
  const [schema, migration, app, profileRoute, env] = await Promise.all([
    backendFile('prisma/schema.prisma'),
    backendFile('prisma/migrations/20261224170000_translation_cache/migration.sql'),
    backendFile('src/app.js'),
    backendFile('src/routes/profile.js'),
    backendFile('src/config/env.js'),
  ]);
  assert.match(schema, /model TranslationCache \{/);
  assert.match(schema, /@@unique\(\[textHash, target\]\)/);
  assert.match(schema, /preferredLanguage String\?/);
  assert.match(migration, /CREATE TABLE "TranslationCache"/);
  assert.match(migration, /CREATE UNIQUE INDEX "TranslationCache_textHash_target_key"/);
  assert.match(migration, /ALTER TABLE "Preference" ADD COLUMN "preferredLanguage" TEXT;/);
  assert.doesNotMatch(migration, /^\s*(DROP|DELETE|TRUNCATE)\b/im);
  assert.match(app, /app\.use\('\/api\/translate', limiter\(60\)\)/);
  assert.match(app, /app\.use\('\/api\/translate', translateRouter\)/);
  assert.match(profileRoute, /profileRouter\.get\('\/preferences'/);
  assert.match(profileRoute, /profileRouter\.put\('\/preferences', validate\(profilePreferencesSchema\)/);
  assert.match(env, /TRANSLATION_API_URL: optionalString/);
  assert.match(env, /TRANSLATION_API_URL: process\.env\.TRANSLATION_API_URL/);
});
