/*
 * KindMeet service worker.
 * - Pre-caches the app shell and key public pages on install.
 * - Navigations AND JS/CSS: network first (revalidated), cache only as
 *   offline fallback. Serving JS stale-while-revalidate paired fresh
 *   HTML with stale scripts after rapid deploys and left users stuck on
 *   the loading screen; asset URLs are also versioned (?v=35, bump with
 *   ASSET_VERSION in scripts/generate-pages.mjs).
 * - Images/icons/locales: stale-while-revalidate, exact-URL match only.
 * Works from any base path (GitHub Pages project sites included) because all
 * URLs are resolved relative to the service worker's own location.
 */
const VERSION = 'kindmeet-v35';
const url = (path) => new URL(path, self.location).toString();

const CORE = [
  './', 'index.html', 'offline.html', 'manifest.webmanifest',
  'assets/css/styles.css?v=35', 'assets/css/site.css?v=35', 'assets/css/upgrade.css?v=35', 'assets/css/redesign.css?v=35', 'assets/css/premium.css?v=35', 'assets/css/refined.css?v=35', 'assets/css/party.css?v=35', 'assets/css/aurora.css?v=35', 'assets/css/christmas.css?v=35', 'assets/css/admin-analytics.css?v=35',
  'assets/js/i18n.js?v=35', 'assets/js/country-languages.json', 'locales/en.json', 'locales/sw.json', 'locales/fr.json', 'locales/ar.json', 'locales/ur.json',
  'assets/js/config.js?v=35', 'assets/js/data.js?v=35', 'assets/js/ui.js?v=35', 'assets/js/app.js?v=35', 'assets/js/upgrade.js?v=35', 'assets/js/redesign.js?v=35', 'assets/js/premium.js?v=35', 'assets/js/party.js?v=35', 'assets/js/christmas.js?v=35', 'assets/js/phase-c.js?v=35', 'assets/js/admin-analytics.js?v=35',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/apple-touch-icon.png', 'assets/icons/favicon-64.png',
  'assets/images/hero.webp',
];

/* Public pages are cached lazily on first visit, then served offline. */
/* Page shells only (no account data — that comes from the API, cross-origin
 * and never cached), so every page at least opens offline. */
const PREFETCH = ['browse.html', 'discover.html', 'events.html', 'stores.html', 'membership.html', 'premium.html', 'faq.html', 'how-it-works.html', 'wallet.html', 'earnings.html', 'referrals.html', 'notifications.html', 'security.html', 'help.html', 'games.html', 'christmas.html', 'login.html', 'register.html', 'forgot-password.html', 'reset-password.html', 'verify-email.html', 'dashboard.html', 'likes.html', 'matches.html', 'messages.html', 'settings.html', 'profile.html', 'about.html', 'contact.html', 'privacy.html', 'terms.html', 'safety.html', 'verification.html', 'community.html', 'referrals.html', 'earnings.html'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.allSettled([...CORE, ...PREFETCH].map((path) => cache.add(new Request(url(path), { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

async function networkFirst(request, fallbackPage = 'offline.html') {
  const cache = await caches.open(VERSION);
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      // Cache the shell under its path only: query strings can carry member
      // or conversation ids that should not sit in Cache Storage.
      const shellUrl = new URL(request.url);
      shellUrl.search = '';
      shellUrl.hash = '';
      cache.put(shellUrl.toString(), response.clone());
      return response;
    }
    // Unknown page or host error: prefer a cached copy, then the offline page.
    if (response && (response.status === 404 || response.status >= 500)) {
      return (await cache.match(request, { ignoreSearch: true })) || (await cache.match(url(fallbackPage))) || response;
    }
    return response;
  } catch {
    return (await cache.match(request, { ignoreSearch: true })) || (await cache.match(url(fallbackPage)));
  }
}

async function networkFirstAsset(request) {
  const cache = await caches.open(VERSION);
  try {
    const response = await fetch(request, { cache: 'no-cache' });
    if (response && response.ok) {
      cache.put(request, response.clone());
      return response;
    }
    return (await cache.match(request)) || response;
  } catch {
    return cache.match(request);
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(request);
  const network = fetch(request).then((response) => {
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  }).catch(() => cached);
  return cached || network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const target = new URL(request.url);
  if (target.origin !== self.location.origin) return; // let the API and fonts go straight to the network
  if (target.pathname.includes('/api/')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }
  if (/\.(?:js|css)(?:\?|$)/.test(target.pathname + target.search)) {
    event.respondWith(networkFirstAsset(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});

/* Web Push: show the notification the server sent; clicking opens
 * the in-app page it points at (same-origin paths only). */
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = {}; }
  const title = payload.title || 'KindMeet';
  const target = typeof payload.url === 'string' && payload.url.startsWith('/')
    ? payload.url.slice(1) : 'notifications.html';
  event.waitUntil(self.registration.showNotification(title, {
    body: payload.body || 'You have a new KindMeet notification.',
    icon: url('assets/icons/icon-192.png'),
    badge: url('assets/icons/favicon-64.png'),
    tag: payload.category || 'kindmeet',
    data: { url: url(target) },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || url('notifications.html');
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const existing = clients.find((client) => client.url.startsWith(self.location.origin));
    if (existing) {
      await existing.focus();
      if ('navigate' in existing) await existing.navigate(target).catch(() => {});
      return;
    }
    await self.clients.openWindow(target);
  })());
});
