const SW_VERSION = (self.location && self.location.search && self.location.search.replace(/^\?v=/, '')) || 'app';
const CACHE_NAME = `notpresso-next-v${SW_VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './src/core/protocol.js',
  './src/core/store.js',
  './src/core/ble.js',
  './manifest.json',
  './icon.svg',
  './icon-m3.svg',
  './documentation/NespressoExpertEN350G.pdf',
  './m3e-test.html',
  './vendor/m3e/all.min.js'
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
        keys.filter((key) => key !== CACHE_NAME && key.startsWith('notpresso-next-')).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((response) => {
      return response || fetch(event.request).catch(() => {
        return event.request.mode === 'navigate' ? caches.match('./index.html') : Response.error();
      });
    })
  );
});
