/* global self, caches, fetch, URL, Response */
// App shell service worker (decision 49), filled in at build time by vite.config.ts. It caches only this build's
// own files so the installed app opens offline. API requests (another origin) and anything that is not a GET
// pass straight through, so no response from the server and nothing decrypted is ever cached.
const SHELL = /* __SHELL__ */ [];
const CACHE = 'tenggo-shell-__VERSION__';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // Network first: a new deploy shows at once; the cached shell is only the offline fallback.
    event.respondWith(fetch(request).catch(() => caches.match('/index.html', { cacheName: CACHE }).then((hit) => hit ?? Response.error())));
    return;
  }
  if (SHELL.includes(url.pathname)) {
    event.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then((hit) => hit ?? fetch(request)));
  }
});

// Daily reminder (decision 80): the push carries no data, so the text is fixed, from en.json at build time.
const REMINDER = /* __REMINDER__ */ { title: '', body: '' };

self.addEventListener('push', (event) => {
  event.waitUntil(self.registration.showNotification(REMINDER.title, { body: REMINDER.body, icon: '/icon-192.png', tag: 'tenggo-reminder' }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      // Focus only: navigating would reload the page, locking it and dropping a draft (decision 90).
      return open ? open.focus() : self.clients.openWindow('/today');
    }),
  );
});
