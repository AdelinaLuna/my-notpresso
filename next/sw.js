// Kill switch: /next/ moved to the root in release 1.0.0. Installed copies fetch this file on their next open,
// then it deletes the /next/ caches, removes its own registration and moves open windows to the root app.
self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('notpresso-next-')) await caches.delete(key);
    }
    await self.clients.claim();
    await self.registration.unregister();
    const root = new URL('../', self.registration.scope).href;
    for (const client of await self.clients.matchAll({ type: 'window' })) {
      client.navigate(root).catch(() => {});
    }
  })());
});
// No fetch handler on purpose: every request goes to the network.
