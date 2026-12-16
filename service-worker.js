const CACHE_NAME = 'kindmeet-shell-v2';
const APP_SHELL = [
  './index.html', './offline.html', './login.html', './register.html', './onboarding.html',
  './discover.html', './likes.html', './matches.html', './messages.html', './profile.html', './settings.html',
  './community.html', './events.html', './premium.html', './notifications.html', './video-dating.html',
  './help.html', './terms.html', './privacy.html', './safety.html', './verification.html', './admin/index.html',
  './manifest.webmanifest', './assets/css/styles.css', './assets/js/app.js',
  './assets/images/sample-maya.jpg', './assets/images/sample-eli.jpg', './assets/images/sample-amina.jpg', './assets/images/sample-noah.jpg',
  './assets/images/kindmeet-192.png', './assets/images/kindmeet-512.png', './assets/images/kindmeet-maskable-512.png', './assets/images/apple-touch-icon.png',
];
const scopeUrl = new URL(self.registration.scope);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL.map((item) => new URL(item, scopeUrl).href))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('kindmeet-shell-') && key !== CACHE_NAME).map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== scopeUrl.origin || !url.pathname.startsWith(scopeUrl.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, fresh.clone());
          return fresh;
        }
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        return (await caches.match(new URL('./offline.html', scopeUrl).href)) || fresh;
      } catch {
        const cached = await caches.match(request, { ignoreSearch: true });
        if (cached) return cached;
        return (await caches.match(new URL('./offline.html', scopeUrl).href)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) {
      event.waitUntil(fetch(request).then((fresh) => {
        if (fresh.ok) return caches.open(CACHE_NAME).then((cache) => cache.put(request, fresh));
      }).catch(() => {}));
      return cached;
    }
    try {
      const fresh = await fetch(request);
      if (fresh.ok) event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(request, fresh.clone())));
      return fresh;
    } catch {
      return Response.error();
    }
  })());
});
