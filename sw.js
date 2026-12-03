/* Service worker de Dracoteca.

   Estrategia para una app con servidor LOCAL:
   - Estáticos de la interfaz (HTML, CSS, JS, fuentes, logo): NETWORK-FIRST.
     Como el servidor local casi siempre está vivo, cargas siempre la última
     versión y nunca mezclas ficheros de dos despliegues distintos (que es lo
     que provocaba errores del tipo "Identifier already declared" al partir un
     JS en dos). Si la red falla (sin conexión), se cae a la copia cacheada.
   - TODO lo dinámico (/api/…, /covers/…) va SIEMPRE a la red: nunca se cachea
     tu biblioteca ni las portadas, para no mostrar datos viejos.

   La lista a precachear (para uso sin conexión) se DEDUCE de index.html en la
   instalación (sus <script src> y <link href> locales): una única fuente de
   verdad. Si algo falla al leerla, se cae a CORE.

   VERSION se AUTO-VERSIONA: el servidor inyecta aquí una huella de los estáticos
   al servir sw.js, así la caché se invalida sola cuando cambia cualquier fichero
   (ya no hace falta subir la versión a mano). El valor de abajo es solo el
   respaldo por si se abre el fichero sin pasar por el servidor.
*/
const VERSION = 'gt-v13';
const CORE = ['/', '/index.html', '/manifest.webmanifest', '/logo.png'];

/** Extrae de index.html las URLs de estáticos locales de la app. */
async function collectAssets() {
  const urls = new Set(CORE);
  try {
    const res = await fetch('/index.html', { cache: 'no-cache' });
    const html = await res.text();
    const re = /(?:src|href)\s*=\s*"([^"]+)"/gi;
    let m;
    while ((m = re.exec(html))) {
      let u = m[1].trim();
      // Fuera CDN, data:, anclas y protocolo relativo (//host).
      if (!u || u.startsWith('http') || u.startsWith('//') || u.startsWith('data:') || u.startsWith('#')) continue;
      if (!u.startsWith('/')) u = '/' + u.replace(/^\.\//, '');
      u = u.split('#')[0].split('?')[0];
      if (u === '/' || /\.(css|js|png|jpe?g|webp|svg|woff2?|ttf|ico|webmanifest)$/i.test(u)) {
        urls.add(u);
      }
    }
  } catch (e) {
    /* sin index.html legible: nos quedamos con CORE */
  }
  // Módulos ES: index.html sólo enlaza main.js; el resto se importa. Añádelos
  // parseando los 'from ./x.js' de main.js para que el modo offline los tenga.
  try {
    const r = await fetch('/assets/js/main.js', { cache: 'no-cache' });
    const js = await r.text();
    const im = /from\s+['"](\.\/[^'"]+)['"]/g;
    let mm;
    while ((mm = im.exec(js))) urls.add('/assets/js/' + mm[1].replace(/^\.\//, ''));
  } catch (e) { /* sin main.js legible */ }
  return [...urls];
}

self.addEventListener('install', ev => {
  ev.waitUntil((async () => {
    const assets = await collectAssets();
    const cache = await caches.open(VERSION);
    // add() por URL con allSettled: un asset que falte no aborta la instalación.
    await Promise.allSettled(assets.map(u => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', ev => {
  ev.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', ev => {
  const req = ev.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Nunca cachear datos dinámicos ni de otros orígenes (CDN de fuentes/xlsx).
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/covers/')) return;

  // Estáticos: primero la RED; si falla, la copia cacheada. Al ir bien, se
  // refresca la caché para que el modo sin conexión tenga la última versión.
  ev.respondWith(
    fetch(req).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(VERSION).then(c => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req))
  );
});
