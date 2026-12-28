// Service worker : garde une copie de l'application sur l'appareil
// pour qu'elle s'ouvre sans réseau.
const VERSION = 'crescent-v2.1.0';
const FILES = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/archive.js',
  './js/xlsx.js',
  './js/config.js',
  './js/crypto.js',
  './js/lock.js',
  './js/imports.js',
  './js/livrables.js',
  './js/boite.js',
  './js/fusion.js',
  './js/projicons.js',
  './js/sync.js',
  './js/tasks.js',
  './js/calendar.js',
  './js/db.js',
  './js/editor.js',
  './js/export.js',
  './js/store.js',
  './js/util.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.svg',
];

self.addEventListener('install', (event) => {
  // « reload » : prendre les fichiers sur le site, jamais dans la mémoire du navigateur.
  // Sinon une version publiée peu après une autre s'installe avec d'anciens fichiers, et les garde.
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Les pages s'ouvrent toujours depuis la copie locale de l'application.
    event.respondWith(caches.match('./index.html').then((r) => r || fetch(req)));
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => cached || fetch(req)),
  );
});
