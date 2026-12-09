const shell = 'sovren-edit-mobile-7';
const assets = ['./', './index.html', './app.css?v=7', './app.js?v=7', './media-engine.js?v=7', './manifest.webmanifest',
  './assets/icon-180.png','./assets/icon-192.png','./assets/icon-512.png',
  './vendor/index.js','./vendor/classes.js','./vendor/const.js','./vendor/errors.js',
  './vendor/types.js','./vendor/utils.js','./vendor/worker.js','./licenses.html'];
const scope = self.registration.scope;
const urls = new Set(assets.map(path => new URL(path, scope).href));
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache=await caches.open(shell);
  await cache.addAll([...urls].map(url=>new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter(key => key.startsWith('sovren-edit-mobile-') && key !== shell).map(key => caches.delete(key)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const url = new URL(request.url);
  url.hash = '';
  const home = new URL(scope).pathname;
  if (request.mode === 'navigate' && (url.pathname === home || url.pathname === home + 'index.html')) {
    event.respondWith((async()=>{
      try {
        const response=await fetch(request,{cache:'no-cache'});
        if (response.ok) return response;
      } catch {}
      const cache=await caches.open(shell);
      return await cache.match('./index.html') || Response.error();
    })());
    return;
  }
  if (urls.has(url.href)) event.respondWith(caches.open(shell).then(cache=>cache.match(url.href)).then(hit=>hit || fetch(request)));
});
