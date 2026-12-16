// Service Worker: App-Hülle für schnellen Start und Offline-Anzeige. Messdaten (/api) laufen immer übers Netz.
const CACHE = 'hofwatt-v2';
const SHELL = ['/', '/style.css', '/app.js', '/akku.js', '/settings.js', '/manifest.json', '/icons/icon-192.png', '/icons/apple-touch-icon.png', '/icons/favicon-32.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

// Netz zuerst (neue Version nach jedem Deploy sofort sichtbar), Cache nur als Rückfall ohne Verbindung
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
        return res;
      })
      .catch(() => caches.match(e.request).then(hit => hit || caches.match('/')))
  );
});
