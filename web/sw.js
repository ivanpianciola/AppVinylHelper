// Cache para uso sin conexión. Sube VERSION al publicar cambios.
const VERSION = 'vinylbpm-v21';
const FILES = ['./', 'index.html', 'app.js', 'bpm-core.js', 'worklet.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// Red primero (para recibir actualizaciones), pero si la señal es mala y la red no responde
// en 2,5 s, se usa la copia guardada: la app abre igual en un sótano sin cobertura.
let slowUntil = 0;   // tras un timeout, 30 s sirviendo directo desde la copia guardada
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (Date.now() < slowUntil) {
    e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
    return;
  }
  // Siempre preguntamos al servidor si hay versión nueva (GitHub Pages deja guardar 10 min en caché).
  const fresh = e.request.mode === 'navigate'
    ? new Request(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
    : new Request(e.request, { cache: 'no-cache' });
  const network = fetch(fresh).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); }
    return r;
  });
  const cached = () => caches.match(e.request, { ignoreSearch: true });
  const timeout = new Promise(res => setTimeout(res, 2500)).then(() => { slowUntil = Date.now() + 30000; return cached(); });
  e.respondWith(
    Promise.race([network, timeout.then(r => r || network)])
      .catch(() => cached().then(r => r || Response.error()))
  );
});
