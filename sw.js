// Release 0.14.15: equals APP_VERSION so each release changes this file, else installed apps never update.
const SW_VERSION = (self.location && self.location.search && self.location.search.replace(/^\?v=/, '')) || 'app';
const CACHE_NAME = `notpresso-next-v${SW_VERSION}`;
// Everything the app shell loads (classic.html and app.js are a porting reference, not precached).
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-m3.svg',
  './src/ui/app.css',
  './src/ui/main.js',
  './src/ui/context.js',
  './src/ui/connection.js',
  './src/ui/overlay.js',
  './src/ui/theme.js',
  './src/ui/status.js',
  './src/ui/holds.js',
  './src/ui/log.js',
  './src/ui/dom.js',
  './src/ui/widgets.js',
  './src/ui/recipe-list.js',
  './src/ui/icons.js',
  './src/ui/reorder.js',
  './src/ui/views/brew.js',
  './src/ui/views/brew.css',
  './src/ui/views/craft.js',
  './src/ui/views/craft.css',
  './src/ui/views/saved.js',
  './src/ui/views/saved.css',
  './src/ui/views/machine.js',
  './src/ui/views/machine.css',
  './src/ui/views/maintenance.js',
  './src/ui/views/maintenance.css',
  './src/ui/views/settings.js',
  './src/ui/views/settings.css',
  './src/ui/views/logs.js',
  './src/ui/views/logs.css',
  './src/ui/views/manual.js',
  './src/ui/views/manual.css',
  './src/core/protocol.js',
  './src/core/store.js',
  './src/core/ble.js',
  './src/core/session.js',
  './src/core/dial.js',
  './src/core/descale.js',
  './src/core/telemetry.js',
  './src/core/drinks.js',
  './src/core/brew.js',
  './src/core/craft.js',
  './src/core/version.js',
  './src/core/manual.js',
  './src/core/machine.js',
  './src/core/lockout.js',
  './documentation/NespressoExpertEN350G.pdf',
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
