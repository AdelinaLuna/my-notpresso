// Release 0.15.1: equals APP_VERSION so each release changes this file, else installed apps never update.
const SW_VERSION = (self.location && self.location.search && self.location.search.replace(/^\?v=/, '')) || 'app';
const CACHE_NAME = `notpresso-v${SW_VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icon.svg',
  './documentation/NespressoExpertEN350G.pdf'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME && !key.startsWith('notpresso-next-')).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Leave /next and /next/… to the network so this SW never serves the classic page there.
  const pathname = new URL(event.request.url).pathname;
  const nextPath = new URL('./next', self.registration.scope).pathname;
  if (pathname === nextPath || pathname.startsWith(`${nextPath}/`)) return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((response) => {
      return response || fetch(event.request).catch(() => {
        return event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error();
      });
    })
  );
});
