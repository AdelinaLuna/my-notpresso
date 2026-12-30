// Release 1.1.0: equals APP_VERSION so each release changes this file, else installed apps never update.
// Fixed here, not taken from the ?v= registration URL: an installed app still registers its old version,
// and that would install this release into the old cache name.
const CACHE_NAME = 'notpresso-v1.1.0';
// Everything index.html (Material UI) and classic.html (Classic) load, so both work offline.
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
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
  './vendor/m3e/all.min.js',
  './classic.html',
  './styles.css',
  './app.js',
  './documentation/NespressoExpertEN350G.pdf'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  // Older caches of this app go, including /next/'s notpresso-next-* caches; other origins' caches are not ours.
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME && key.startsWith('notpresso-')).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Leave /next and /next/… to the network so this worker never answers from a cache there.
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
