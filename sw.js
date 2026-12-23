/*
 * KindMeet service worker.
 * - Pre-caches the app shell and key public pages on install.
 * - Navigations: network first, falling back to the cached page or offline.html.
 * - Static assets (CSS, JS, images, icons): stale-while-revalidate.
 * Works from any base path (GitHub Pages project sites included) because all
 * URLs are resolved relative to the service worker's own location.
 */
const VERSION = 'kindmeet-v24';
const url = (path) => new URL(path, self.location).toString();

const CORE = [
  './', 'index.html', 'offline.html', 'manifest.webmanifest',
  'assets/css/styles.css', 'assets/css/site.css', 'assets/css/upgrade.css', 'assets/css/redesign.css', 'assets/css/premium.css', 'assets/css/refined.css', 'assets/css/party.css', 'assets/css/aurora.css', 'assets/css/christmas.css',
  'assets/js/i18n.js', 'assets/js/country-languages.json', 'locales/en.json', 'locales/sw.json',
  'assets/js/config.js', 'assets/js/data.js', 'assets/js/ui.js', 'assets/js/app.js', 'assets/js/upgrade.js', 'assets/js/redesign.js', 'assets/js/premium.js', 'assets/js/party.js', 'assets/js/christmas.js',
  'assets/icons/icon-192.png', 'assets/icons/icon-512.png', 'assets/icons/apple-touch-icon.png', 'assets/icons/favicon-64.png',
  'assets/images/hero.webp',
];

/* Public pages are cached lazily on first visit, then served offline. */
/* Page shells only (no account data — that comes from the API, cross-origin
 * and never cached), so every page at least opens offline. */
const PREFETCH = ['browse.html', 'discover.html', 'events.html', 'stores.html', 'membership.html', 'premium.html', 'faq.html', 'how-it-works.html', 'wallet.html', 'earnings.html', 'referrals.html', 'notifications.html', 'security.html', 'help.html', 'games.html', 'christmas.html', 'login.html', 'register.html', 'dashboard.html', 'likes.html', 'matches.html', 'messages.html', 'settings.html', 'profile.html', 'about.html', 'contact.html', 'privacy.html', 'terms.html', 'safety.html', 'verification.html', 'community.html', 'referrals.html', 'earnings.html'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.allSettled([...CORE, ...PREFETCH].map((path) => cache.add(url(path))));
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

async function staleWhileRevalidate(request) {
  const cache = await caches.open(VERSION);
  const cached = await cache.match(request, { ignoreSearch: true });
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
  event.respondWith(staleWhileRevalidate(request));
});
