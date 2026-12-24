/* KindMeet localization runtime. English is complete/default; Kiswahili,
 * Français, العربية and اردو cover the main UI (nav/auth/profile/chat/
 * wallet/premium/notifications/settings/help/safety), with English fallback
 * for the rest. Arabic and Urdu render right-to-left.
 *
 * Regional suggestion uses only the browser's language list and timezone
 * (no permission prompt, no IP lookup) and is only ever a suggestion: it
 * never forces a language, and an explicit choice or a dismissal wins.
 *
 * Member text (bios, wishes, chat) can be translated on demand through
 * POST /api/translate (signed-in only, server-verified). The access token
 * lives in memory in app.js, so calls go through window.KindMeet.api when
 * it is available; the fallback fetch relies on the httpOnly refresh
 * cookie and fails silently (null) for guests or when unavailable. */
(() => {
  const PREF_KEY = 'kindmeet_language';
  const EXPLICIT_KEY = 'kindmeet_language_explicit';
  const COUNTRY_KEY = 'kindmeet_last_country';
  const DISMISSED_KEY = 'kindmeet_country_prompt_dismissed';
  const SESSION_KEY = 'kindmeet_session';
  const KM_BASE = document.body?.dataset.page === 'admin' ? '../' : '';
  const RTL = ['ar', 'ur'];
  const supported = {
    en: { file: `${KM_BASE}locales/en.json`, label: 'English', complete: true },
    sw: { file: `${KM_BASE}locales/sw.json`, label: 'Kiswahili', complete: false },
    fr: { file: `${KM_BASE}locales/fr.json`, label: 'Français', complete: false },
    ar: { file: `${KM_BASE}locales/ar.json`, label: 'العربية', complete: false, rtl: true },
    ur: { file: `${KM_BASE}locales/ur.json`, label: 'اردو', complete: false, rtl: true },
  };

  /* Timezone -> country hint. A hint only: travellers and devices with a
   * foreign timezone simply get a dismissible suggestion. */
  const TIMEZONE_COUNTRY = {
    'Africa/Nairobi': 'KE', 'Africa/Dar_es_Salaam': 'TZ', 'Africa/Kampala': 'UG',
    'Africa/Kigali': 'RW', 'Africa/Bujumbura': 'BI', 'Africa/Lagos': 'NG',
    'Africa/Johannesburg': 'ZA', 'Africa/Maputo': 'MZ', 'Africa/Luanda': 'AO',
    'Africa/Kinshasa': 'CD', 'Africa/Lubumbashi': 'CD', 'Africa/Brazzaville': 'CG',
    'Africa/Douala': 'CM', 'Africa/Libreville': 'GA', 'Africa/Dakar': 'SN',
    'Africa/Abidjan': 'CI', 'Africa/Bamako': 'ML', 'Africa/Ouagadougou': 'BF',
    'Africa/Niamey': 'NE', 'Africa/Ndjamena': 'TD', 'Africa/Conakry': 'GN',
    'Africa/Porto-Novo': 'BJ', 'Africa/Lome': 'TG', 'Africa/Cairo': 'EG',
    'Africa/Casablanca': 'MA', 'Africa/Algiers': 'DZ', 'Africa/Tunis': 'TN',
    'Africa/Tripoli': 'LY', 'Africa/Khartoum': 'SD', 'Africa/Nouakchott': 'MR',
    'Africa/Djibouti': 'DJ', 'Africa/Mogadishu': 'SO', 'Indian/Comoro': 'KM',
    'Indian/Antananarivo': 'MG', 'Indian/Mauritius': 'MU', 'Indian/Mahe': 'SC',
    'Europe/Paris': 'FR', 'Europe/Brussels': 'BE', 'Europe/Zurich': 'CH',
    'Europe/London': 'GB', 'Europe/Berlin': 'DE', 'Europe/Madrid': 'ES',
    'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/New_York': 'US',
    'America/Chicago': 'US', 'America/Denver': 'US', 'America/Los_Angeles': 'US',
    'America/Sao_Paulo': 'BR', 'Asia/Kolkata': 'IN', 'Asia/Karachi': 'PK',
    'Asia/Riyadh': 'SA', 'Asia/Dubai': 'AE', 'Asia/Qatar': 'QA',
    'Asia/Kuwait': 'KW', 'Asia/Muscat': 'OM', 'Asia/Amman': 'JO',
    'Asia/Beirut': 'LB', 'Asia/Baghdad': 'IQ', 'Asia/Kabul': 'AF',
  };

  let dictionaries = {};
  let countryRows = [];
  let active = 'en';
  const translationCache = new Map();

  const safeGet = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const safeSet = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const interpolate = (value, params = {}) => value.replace(/\{(\w+)\}/g, (_, key) => params[key] ?? `{${key}}`);
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char]));

  /* Session hint only (email/name for the shell). The access token is
   * memory-only in app.js and is never read from storage here. */
  function hasSessionHint() {
    try {
      const session = JSON.parse(safeGet(SESSION_KEY) || 'null');
      return Boolean(session && !session.demo && session.email);
    } catch { return false; }
  }

  async function load(code) {
    if (!supported[code]) return false;
    if (dictionaries[code]) return true;
    try {
      const response = await fetch(supported[code].file);
      if (!response.ok) return false;
      dictionaries[code] = await response.json();
      return true;
    } catch { return false; }
  }

  function t(key, params) {
    const value = dictionaries[active]?.[key] || dictionaries.en?.[key] || key;
    return interpolate(value, params);
  }

  /* API access: prefer app.js's api() (in-memory Bearer token + one
   * refresh-and-retry on 401). i18n.js loads before app.js, so callers
   * that run during init wait briefly for the hook. The fallback fetch
   * sends the refresh cookie; without a Bearer token the API may reject
   * it, which callers treat as a silent failure. */
  async function apiCall(path, options = {}, { waitForHookMs = 0 } = {}) {
    const deadline = Date.now() + waitForHookMs;
    while (typeof window.KindMeet?.api !== 'function' && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (typeof window.KindMeet?.api === 'function') return window.KindMeet.api(path, options);
    const base = (window.KINDMEET_CONFIG?.apiBase || '').replace(/\/$/, '');
    if (!base) throw new Error('API_NOT_CONFIGURED');
    const response = await fetch(`${base}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      credentials: 'include',
    });
    const payload = response.status === 204 ? null : await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(payload?.error || 'REQUEST_FAILED');
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  /* Fire-and-forget: a failed preference save never blocks switching. */
  function syncPreference(code) {
    if (!hasSessionHint()) return;
    apiCall('/api/profile/preferences', {
      method: 'PUT',
      body: JSON.stringify({ preferredLanguage: code }),
    }, { waitForHookMs: 3000 }).catch(() => {});
  }

  async function setLanguage(code, { explicit = true, sync = true } = {}) {
    if (!supported[code] || !(await load(code))) return false;
    active = code;
    safeSet(PREF_KEY, code);
    if (explicit) safeSet(EXPLICIT_KEY, '1');
    document.documentElement.lang = code;
    document.documentElement.dir = RTL.includes(code) ? 'rtl' : 'ltr';
    document.documentElement.dataset.locale = code;
    window.KINDMEET_I18N.current = code;
    window.dispatchEvent(new CustomEvent('kindmeet:language', { detail: { code } }));
    if (explicit && sync) syncPreference(code);
    return true;
  }

  function formatDate(value, options = {}) {
    try { return new Intl.DateTimeFormat(active, options).format(value instanceof Date ? value : new Date(value)); }
    catch { return String(value); }
  }
  function formatNumber(value, options = {}) {
    try { return new Intl.NumberFormat(active, options).format(value); }
    catch { return String(value); }
  }

  function browserLanguages() {
    const list = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages : [navigator.language || 'en'];
    return list.filter(Boolean);
  }

  function timezoneCountry(timeZone) {
    const zone = timeZone || (() => {
      try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
    })();
    return TIMEZONE_COUNTRY[zone] || '';
  }

  function regionOf(locale) {
    try { return (new Intl.Locale(locale).region || '').toUpperCase(); }
    catch { return String(locale).split('-')[1]?.toUpperCase() || ''; }
  }

  function supportedSuggestion(row) {
    const fromCountry = row?.official?.find((code) => supported[code] && code !== 'en');
    if (fromCountry) return fromCountry;
    for (const locale of browserLanguages()) {
      const code = String(locale).split('-')[0].toLowerCase();
      if (supported[code] && code !== 'en') return code;
    }
    return null;
  }

  /* Candidate countries from the browser language regions first, then the
   * timezone hint. Prefer the first candidate that would actually suggest
   * a supported non-English language (so an en-US browser in Nairobi
   * still hears about Kiswahili); otherwise the first known candidate. */
  async function detectCountry() {
    const candidates = [];
    for (const locale of browserLanguages()) {
      const region = regionOf(locale);
      if (region && !candidates.includes(region)) candidates.push(region);
    }
    const fromTimezone = timezoneCountry();
    if (fromTimezone && !candidates.includes(fromTimezone)) candidates.push(fromTimezone);
    const known = candidates.filter((code) => countryRows.some((row) => row.code === code));
    const suggestive = known.find((code) => {
      const row = countryRows.find((item) => item.code === code);
      return row?.official?.some((lang) => supported[lang] && lang !== 'en');
    });
    // No third-party IP lookup: a language suggestion is not worth sending
    // every visitor's IP address to an external service.
    return suggestive || known[0] || '';
  }

  function showSuggestion(row, lang, changed) {
    if (!row || !lang || !window.KINDMEET_I18N?.onSuggestion) return;
    const content = {
      title: t('language.suggestionTitle'),
      message: t(changed ? 'language.countryChanged' : 'language.welcome', { country: `${row.flag} ${row.name}`, language: supported[lang].label }),
      note: t('language.suggestionNote'),
      accept: t('language.suggestionSwitch'),
      keep: t('language.keepEnglish'),
      choose: t('language.chooseAnother'),
      language: lang,
      country: row.code
    };
    window.KINDMEET_I18N.onSuggestion(content);
  }

  /* ---------------------------------------------------------------- */
  /* Member-text translation (See translation)                         */
  /* ---------------------------------------------------------------- */

  /* Returns { translatedText, originalText, target, source, translated,
   * cached } on success, or null for guests, unsupported targets, a
   * server fallback (translated:false) or any failure. Callers keep the
   * original text and say so honestly when this returns null. */
  async function translateText(text, target = active, source) {
    const original = String(text ?? '');
    if (!original.trim() || !supported[target] || !hasSessionHint()) return null;
    const cacheKey = `${target}\n${original}`;
    if (translationCache.has(cacheKey)) return translationCache.get(cacheKey);
    try {
      const body = { text: original, target };
      if (source && supported[source]) body.source = source;
      const result = await apiCall('/api/translate', {
        method: 'POST',
        body: JSON.stringify(body),
      }, { waitForHookMs: 3000 });
      if (!result || result.translated !== true || typeof result.translatedText !== 'string' || !result.translatedText) {
        return null;
      }
      const normalized = {
        translatedText: result.translatedText,
        originalText: result.originalText || original,
        target: result.target || target,
        source: result.source || source || '',
        translated: true,
        cached: Boolean(result.cached),
      };
      translationCache.set(cacheKey, normalized);
      return normalized;
    } catch { return null; }
  }

  /* Reusable per-item control. Markup pattern:
   *   <div data-km-translatable>
   *     <p data-km-translate-text>original (emojis preserved)</p>
   *     [translateControlHtml()]
   *   </div>
   * The delegated click handler below toggles translated/original. */
  function translateControlHtml() {
    return `<span class="km-translate"><button type="button" class="btn btn-soft btn-sm km-translate-btn" data-km-translate aria-expanded="false">${escapeHtml(t('translate.seeTranslation'))}</button><span class="km-translate-status muted small" data-km-translate-status role="status"></span></span>`;
  }

  function createTranslateControl() {
    const host = document.createElement('span');
    host.innerHTML = translateControlHtml();
    return host.firstElementChild;
  }

  function translateParts(container) {
    if (!container) return {};
    return {
      textEl: container.querySelector('[data-km-translate-text]'),
      button: container.querySelector('[data-km-translate]'),
      status: container.querySelector('[data-km-translate-status]'),
    };
  }

  /* Show a known translation (manual toggle or chat auto-translate). */
  function applyTranslation(container, translatedText) {
    const { textEl, button, status } = translateParts(container);
    if (!textEl || typeof translatedText !== 'string' || !translatedText) return false;
    if (container.dataset.kmOriginal == null) container.dataset.kmOriginal = textEl.textContent;
    textEl.textContent = translatedText;
    container.dataset.kmTranslated = '1';
    if (button) {
      button.textContent = t('translate.seeOriginal');
      button.setAttribute('aria-expanded', 'true');
    }
    if (status) status.textContent = t('translate.translated');
    return true;
  }

  function showOriginal(container) {
    const { textEl, button, status } = translateParts(container);
    if (!textEl || container.dataset.kmOriginal == null) return false;
    textEl.textContent = container.dataset.kmOriginal;
    delete container.dataset.kmTranslated;
    if (button) {
      button.textContent = t('translate.seeTranslation');
      button.setAttribute('aria-expanded', 'false');
    }
    if (status) status.textContent = '';
    return true;
  }

  /* Translate one marked container into the current language. Returns
   * true when a translation is shown; on failure the original stays and
   * the status line says translation failed (or asks guests to sign in). */
  async function translateElement(container, target = active) {
    const { textEl, button, status } = translateParts(container);
    if (!textEl) return false;
    if (container.dataset.kmTranslated === '1') return showOriginal(container);
    const original = container.dataset.kmOriginal ?? textEl.textContent;
    if (!String(original).trim()) return false;
    if (!hasSessionHint()) {
      if (status) status.textContent = t('translate.signIn');
      return false;
    }
    if (button) button.disabled = true;
    if (status) status.textContent = t('translate.translating');
    try {
      const result = await translateText(original, target);
      if (!result) {
        if (status) status.textContent = t('translate.failed');
        return false;
      }
      if (container.dataset.kmOriginal == null) container.dataset.kmOriginal = original;
      return applyTranslation(container, result.translatedText);
    } finally {
      if (button) button.disabled = false;
    }
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-km-translate]');
    if (!button) return;
    const container = button.closest('[data-km-translatable]') || button.parentElement;
    translateElement(container);
  });

  /* Server preference wins only when this device has no explicit choice.
   * Accepts { preferences: { preferredLanguage } } or a flat shape.
   * Failures are silent; the local/default language stays. */
  async function applyServerPreference() {
    if (!hasSessionHint() || safeGet(EXPLICIT_KEY) === '1') return false;
    try {
      const result = await apiCall('/api/profile/preferences', {}, { waitForHookMs: 3000 });
      const code = result?.preferences?.preferredLanguage
        || result?.preferredLanguage
        || result?.preferences?.language
        || result?.language;
      if (supported[code] && code !== active) {
        return setLanguage(code, { explicit: false, sync: false });
      }
      return Boolean(supported[code]);
    } catch { return false; }
  }

  async function init() {
    await load('en');
    const stored = safeGet(PREF_KEY);
    try {
      const [countries] = await Promise.all([
        fetch(`${KM_BASE}assets/js/country-languages.json`).then((r) => r.ok ? r.json() : []).catch(() => []),
        supported[stored] && stored !== 'en' ? load(stored) : Promise.resolve(true)
      ]);
      countryRows = Array.isArray(countries) ? countries : [];
    } catch { countryRows = []; }
    await setLanguage(supported[stored] ? stored : 'en', { explicit: safeGet(EXPLICIT_KEY) === '1', sync: false });
    const serverApplied = await applyServerPreference();
    const code = await detectCountry();
    if (!code) return;
    const row = countryRows.find((item) => item.code === code);
    const previous = safeGet(COUNTRY_KEY);
    safeSet(COUNTRY_KEY, code);
    if (safeGet(EXPLICIT_KEY) === '1' || serverApplied) return;
    const lang = supportedSuggestion(row);
    if (!lang || lang === active || safeGet(DISMISSED_KEY) === code) return;
    showSuggestion(row, lang, Boolean(previous && previous !== code));
  }

  window.KINDMEET_I18N = {
    current: 'en', supported, t, setLanguage, formatDate, formatNumber,
    translateText, translateElement, applyTranslation, showOriginal,
    translateControlHtml, createTranslateControl, hasSessionHint,
    timezoneCountry, detectCountry, TIMEZONE_COUNTRY,
    languageOptions: () => Object.entries(supported).map(([code, info]) => ({ code, label: info.label, rtl: RTL.includes(code) })),
    getCountry: (code) => countryRows.find((row) => row.code === code) || null,
    dismissCountry: (code) => safeSet(DISMISSED_KEY, code),
    onSuggestion: null
  };
  init();
})();
