/* KindMeet localization runtime. English is complete/default; Swahili is a limited preview. */
(() => {
  const PREF_KEY = 'kindmeet_language';
  const EXPLICIT_KEY = 'kindmeet_language_explicit';
  const COUNTRY_KEY = 'kindmeet_last_country';
  const DISMISSED_KEY = 'kindmeet_country_prompt_dismissed';
  const supported = { en: { file: 'locales/en.json', label: 'English', complete: true }, sw: { file: 'locales/sw.json', label: 'Kiswahili', complete: false } };
  let dictionaries = {};
  let countryRows = [];
  let active = 'en';

  const safeGet = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const safeSet = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const interpolate = (value, params = {}) => value.replace(/\{(\w+)\}/g, (_, key) => params[key] ?? `{${key}}`);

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

  async function setLanguage(code, { explicit = true } = {}) {
    if (!supported[code] || !(await load(code))) return false;
    active = code;
    safeSet(PREF_KEY, code);
    if (explicit) safeSet(EXPLICIT_KEY, '1');
    document.documentElement.lang = code;
    document.documentElement.dir = ['ar', 'fa', 'he', 'ur'].includes(code) ? 'rtl' : 'ltr';
    document.documentElement.dataset.locale = code;
    window.KINDMEET_I18N.current = code;
    window.dispatchEvent(new CustomEvent('kindmeet:language', { detail: { code } }));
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

  function supportedSuggestion(row) {
    const uiLanguage = navigator.language?.split('-')[0];
    return row?.official?.find((code) => supported[code] && code !== 'en')
      || (supported[uiLanguage] && uiLanguage !== 'en' ? uiLanguage : null);
  }

  async function detectCountry() {
    const locale = navigator.language || 'en';
    let region = '';
    try { region = new Intl.Locale(locale).region || ''; } catch { region = locale.split('-')[1] || ''; }
    if (region && countryRows.some((row) => row.code === region.toUpperCase())) return region.toUpperCase();
    // Optional coarse IP country lookup; no GPS permission is requested. Failure is silent.
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1800);
      const response = await fetch('https://ipapi.co/json/', { signal: controller.signal, cache: 'no-store' });
      clearTimeout(timeout);
      if (response.ok) {
        const data = await response.json();
        if (/^[A-Z]{2}$/.test(data.country_code || '')) return data.country_code;
      }
    } catch {}
    return '';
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

  async function init() {
    await load('en');
    try {
      const [countries] = await Promise.all([
        fetch('assets/js/country-languages.json').then((r) => r.ok ? r.json() : []).catch(() => []),
        load('sw')
      ]);
      countryRows = Array.isArray(countries) ? countries : [];
    } catch { countryRows = []; }
    const stored = safeGet(PREF_KEY);
    await setLanguage(supported[stored] ? stored : 'en', { explicit: safeGet(EXPLICIT_KEY) === '1' });
    const code = await detectCountry();
    if (!code) return;
    const row = countryRows.find((item) => item.code === code);
    const previous = safeGet(COUNTRY_KEY);
    safeSet(COUNTRY_KEY, code);
    if (safeGet(EXPLICIT_KEY) === '1') return;
    const lang = supportedSuggestion(row);
    if (!lang || lang === active || safeGet(DISMISSED_KEY) === code) return;
    showSuggestion(row, lang, Boolean(previous && previous !== code));
  }

  window.KINDMEET_I18N = {
    current: 'en', supported, t, setLanguage, formatDate, formatNumber,
    getCountry: (code) => countryRows.find((row) => row.code === code) || null,
    dismissCountry: (code) => safeSet(DISMISSED_KEY, code),
    onSuggestion: null
  };
  init();
})();
