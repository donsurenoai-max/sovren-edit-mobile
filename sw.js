const shell = 'sovren-edit-mobile-1';
const assets = ['./', './index.html', './app.css', './app.js', './media-engine.js', './manifest.webmanifest',
  './assets/icon-180.png','./assets/icon-192.png','./assets/icon-512.png',
  './vendor/index.js','./vendor/classes.js','./vendor/const.js','./vendor/errors.js',
  './vendor/types.js','./vendor/utils.js','./vendor/worker.js','./licenses.html'];
const scope = self.registration.scope;
const urls = new Set(assets.map(path => new URL(path, scope).href));
self.addEventListener('install', event => event.waitUntil(caches.open(shell).then(cache => cache.addAll(assets))));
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
    event.respondWith(caches.open(shell).then(cache => cache.match('./index.html')).then(hit => hit || fetch(request)));
    return;
  }
  if (urls.has(url.href)) event.respondWith(caches.match(url.href).then(hit => hit || fetch(request)));
});
