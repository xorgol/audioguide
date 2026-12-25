// An earlier version of this site installed a service worker at this address that kept
// serving old copies of the pages and audio. This one replaces it: it deletes those
// copies, removes itself and reloads the open pages. Keep it so returning visitors recover.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await caches.delete('pwa-cache');
    const pages = await self.clients.matchAll({ type: 'window' });
    await self.registration.unregister();
    pages.forEach((page) => page.navigate(page.url).catch(() => {}));
  })());
});
