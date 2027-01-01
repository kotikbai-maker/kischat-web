/* KisChat Beta 9.0 service worker: app-shell cache + push notification click routing. */
const VERSION = 'kischat-beta18-v1';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css',
  './enhance.js',
  './vendor/model-viewer.min.js',
  './vendor/qrcode.js',
  './manifest.webmanifest',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await Promise.allSettled(APP_SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('kischat-') && k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/kischat-sw.js')) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(VERSION);
        cache.put('./index.html', fresh.clone()).catch(() => {});
        return fresh;
      } catch (err) {
        const cached = await caches.match('./index.html') || await caches.match('./');
        return cached || Response.error();
      }
    })());
    return;
  }

  // Network-first: stale app-shell assets (enhance.js/styles.css) must never
  // outlive a deploy. The cache is only the offline fallback.
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: true });
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      return cached || Response.error();
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  const data = event.notification && event.notification.data ? event.notification.data : {};
  const conversationId = data.conversationId || null;
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visible = all.find((c) => 'focus' in c) || all[0];
    if (visible) {
      try { await visible.focus(); } catch (e) {}
      if (conversationId) visible.postMessage({ type: 'KISCHAT_OPEN_CONVERSATION', conversationId });
      return;
    }
    const opened = await self.clients.openWindow('./');
    if (opened && conversationId) {
      setTimeout(() => opened.postMessage({ type: 'KISCHAT_OPEN_CONVERSATION', conversationId }), 1200);
    }
  })());
});
