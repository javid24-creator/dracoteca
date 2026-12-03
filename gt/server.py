"""Handler HTTP y arranque del servidor local.

Seguridad (servidor de escritorio, pero expuesto al navegador):
  · Escucha sólo en 127.0.0.1.
  · Comprueba Host y Origin — bloquea DNS-rebinding y peticiones de otras webs
    abiertas en el navegador que quisieran leer o borrar tu biblioteca.
  · Sirve únicamente los estáticos de la lista blanca: servidor.py, config.json,
    data/ y gt/ nunca se exponen por HTTP.
"""
import datetime
import gzip
import hashlib
import json
import os
import re
import socket
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import __version__, achievements, covers, extensions, hltb, igdb, storage, translate
from .config import (ASSETS_DIR, BASE_DIR, COMPRESSIBLE, COVERS_DIR, DATA_DIR, DEFAULT_PORT, DEMO,
                     GENRE_MAP, HOST, IGDB_MAX_WORKERS, MIME, PORT_RANGE,
                     STATIC_DIRS, STATIC_EXTS, STATIC_FILES, igdb_credentials,
                     load_config, save_config, translate_genres)
from .log import log
from .matching import search_best_match

RUNNING_PORT = DEFAULT_PORT
_SSL = ssl.create_default_context()

# Content-Security-Policy para el HTML. La app sólo habla con su propio servidor
# (connect-src 'self'): IGDB, HLTB y demás servicios se consultan a través del proxy local, así
# que nada se puede exfiltrar a otro origen.
#
# script-src NO lleva 'unsafe-inline': tras mover todo a delegación de eventos
# (data-action) no queda ni un onclick ni un <script> incrustado, así que un
# inyector de HTML tampoco podría ejecutar JavaScript. Los estilos sí conservan
# 'unsafe-inline' porque el marcado usa muchos style="" en línea.
#
# Hosts de imágenes: portadas de IGDB + iconos de la pestaña Trofeos. La misma
# lista sirve para la CSP y para /api/proxyimg (que las sirve desde el propio
# origen para poder dibujarlas en un <canvas> al hacer la captura).
IMG_HOSTS = (
    'images.igdb.com', 'image.api.playstation.com', 'psnobj.prod.dl.playstation.net',
    'store-images.s-microsoft.com', 'store-images.microsoft.com', 'images-eds-ssl.xboxlive.com',
    'cdn.cloudflare.steamstatic.com', 'shared.cloudflare.steamstatic.com',
    'cdn.akamai.steamstatic.com', 'shared.akamai.steamstatic.com',
    'cdn.fastly.steamstatic.com', 'steamcdn-a.akamaihd.net',
)
PROXYIMG_MAX = 8 * 1024 * 1024


def _img_url_allowed(url):
    try:
        u = urllib.parse.urlparse(url or '')
    except ValueError:
        return False
    return u.scheme == 'https' and u.hostname in IMG_HOSTS and not u.username and u.port in (None, 443)


def _image_type(data):
    """Tipo MIME por la firma del fichero (no nos fiamos de la cabecera remota)."""
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return 'image/png'
    if data[:3] == b'\xff\xd8\xff':
        return 'image/jpeg'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image/webp'
    if data[:6] in (b'GIF87a', b'GIF89a'):
        return 'image/gif'
    return None


CSP = (
    "default-src 'self'; "
    "base-uri 'self'; "
    "object-src 'none'; "
    "frame-ancestors 'none'; "
    "form-action 'self'; "
    "img-src 'self' " + ' '.join('https://' + h for h in IMG_HOSTS) + " data: blob:; "
    "style-src 'self' 'unsafe-inline'; "
    "font-src 'self'; "
    "script-src 'self'; "
    "connect-src 'self'; "
    "worker-src 'self'; "
    "manifest-src 'self'"
)


# ══════════════════════════════════════════════════════════════════════════════
# Utilidades de payload
# ══════════════════════════════════════════════════════════════════════════════

def _game_payload(game, do_translate=True, want_local_cover=True):
    """Convierte un juego de IGDB al formato que consume el frontend."""
    img_id = (game.get('cover') or {}).get('image_id')
    cover_local = None
    if img_id and want_local_cover:
        if covers.download(img_id):
            cover_local = covers.public_url(img_id)

    screenshots = [covers.cdn_url(s['image_id'], 't_original')
                   for s in (game.get('screenshots') or [])[:6] if s.get('image_id')]

    genres_en = [g['name'] for g in (game.get('genres') or [])]
    year = None
    if game.get('first_release_date'):
        year = datetime.datetime.fromtimestamp(game['first_release_date']).year

    # Saga sugerida por IGDB: franquicia o colección (mejor que adivinar por texto)
    franchises = [f['name'] for f in (game.get('franchises') or []) if f.get('name')]
    collections = [c['name'] for c in (game.get('collections') or []) if c.get('name')]
    saga = (collections or franchises or [None])[0]

    # Empresas: separa desarrolladoras de editoras
    developers, publishers = [], []
    for ic in (game.get('involved_companies') or []):
        name = ((ic.get('company') or {}).get('name') or '').strip()
        if not name:
            continue
        if ic.get('developer') and name not in developers:
            developers.append(name)
        if ic.get('publisher') and name not in publishers:
            publishers.append(name)

    # Notas: aggregated_rating = crítica externa · rating = usuarios de IGDB (0-100)
    def _pct(v):
        return round(v) if isinstance(v, (int, float)) and v > 0 else None
    critic_rating = _pct(game.get('aggregated_rating'))
    critic_count = game.get('aggregated_rating_count') or 0
    user_rating = _pct(game.get('rating'))
    user_count = game.get('rating_count') or 0

    # Juegos similares que sugiere IGDB (para "si te gustó, prueba…")
    similar = []
    for s in (game.get('similar_games') or [])[:12]:
        if not s.get('name'):
            continue
        similar.append({
            'igdbId': s.get('id'),
            'name': s.get('name'),
            'coverUrl': covers.cdn_url((s.get('cover') or {}).get('image_id')),
        })

    summary_en = game.get('summary', '') or ''
    translated = True
    if do_translate and summary_en:
        summary_es, translated = translate.translate_summary(summary_en)
    else:
        summary_es = summary_en
        translated = not summary_en

    return {
        'igdbId':      game.get('id'),
        'igdbName':    game.get('name'),
        'cover':       cover_local,
        'coverUrl':    covers.cdn_url(img_id),
        'imageId':     img_id,
        'summary':     summary_es,
        'summaryEn':   summary_en,
        'translated':  translated,   # False = sigue en inglés, no pises la traducción guardada
        'genres':      translate_genres(genres_en),
        'genresEn':    genres_en,
        'year':        year,
        'releaseDate': game.get('first_release_date') or None,   # unix ts (para "Próximos")
        'datePrecision': igdb.date_precision(game),               # 'day', 'q4', 'year'… (None = exacta)
        'similar':     similar,
        'screenshots': screenshots,
        'igdbUrl':     game.get('url', ''),
        'saga':        saga,
        'franchises':  franchises,
        'collections': collections,
        'developer':   developers[0] if developers else None,
        'developers':  developers,
        'publisher':   publishers[0] if publishers else None,
        'publishers':  publishers,
        'criticRating': critic_rating,
        'criticCount':  critic_count,
        'userRating':   user_rating,
        'userCount':    user_count,
    }


def _result_list(results):
    out = []
    for r in results or []:
        img = (r.get('cover') or {}).get('image_id')
        out.append({
            'id': r.get('id'), 'name': r.get('name'), 'imageId': img,
            'coverUrl': covers.cdn_url(img),
        })
    return out


_COVER_STEM_RE = re.compile(r'/([A-Za-z0-9_-]+)\.(?:png|webp|jpe?g)(?:$|\?)', re.IGNORECASE)


def _cover_stem(url):
    """Extrae el id de imagen de una URL/ruta de portada (o None)."""
    m = _COVER_STEM_RE.search(str(url or ''))
    return m.group(1) if m else None


def _assets_fingerprint():
    """Huella corta de los estáticos (tamaño+mtime). Cambia si editas cualquiera.

    Se inyecta como versión del service worker: así su caché se invalida sola
    cuando cambia algún fichero, sin tener que subir la versión a mano.
    """
    files = [os.path.join(BASE_DIR, 'index.html'),
             os.path.join(BASE_DIR, 'sw.js'),
             os.path.join(BASE_DIR, 'manifest.webmanifest'),
             os.path.join(ASSETS_DIR, 'css', 'app.css')]
    js_dir = os.path.join(ASSETS_DIR, 'js')
    try:
        files += [os.path.join(js_dir, f) for f in sorted(os.listdir(js_dir)) if f.endswith('.js')]
    except OSError:
        pass
    parts = []
    for p in files:
        try:
            st = os.stat(p)
            parts.append(f'{os.path.basename(p)}:{int(st.st_mtime)}:{st.st_size}')
        except OSError:
            continue
    return hashlib.md5('|'.join(parts).encode('utf-8')).hexdigest()[:10]


# ══════════════════════════════════════════════════════════════════════════════
# Handler
# ══════════════════════════════════════════════════════════════════════════════

class Handler(BaseHTTPRequestHandler):
    server_version = f'Dracoteca/{__version__}'
    protocol_version = 'HTTP/1.1'

    # ── logging ───────────────────────────────────────────────────────────────
    def log_message(self, fmt, *args):
        msg = fmt % args
        if '/covers/' in msg or '/assets/' in msg:
            return                      # ruido de estáticos
        log(msg, 'HTTP')

    def log_error(self, fmt, *args):
        log(fmt % args, 'HTTP')

    # ── seguridad ─────────────────────────────────────────────────────────────
    def _origin_ok(self):
        """Bloquea DNS-rebinding y peticiones cross-site."""
        host = (self.headers.get('Host') or '').split(':')[0]
        if host not in ('localhost', '127.0.0.1', '[::1]', '::1', ''):
            return False
        origin = self.headers.get('Origin')
        if not origin:
            return True                 # navegación normal / same-origin GET
        try:
            parsed = urllib.parse.urlparse(origin)
        except Exception:
            return False
        return parsed.hostname in ('localhost', '127.0.0.1', '::1')

    # ── helpers de respuesta ──────────────────────────────────────────────────
    def _finish(self, code, body=b'', ctype='application/octet-stream', headers=None):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('X-Content-Type-Options', 'nosniff')
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD' and body:
            self.wfile.write(body)

    def send_json(self, data, code=200, headers=None):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self._finish(code, body, 'application/json; charset=utf-8', headers)

    def send_error_json(self, msg, code=400):
        self.send_json({'ok': False, 'error': msg}, code)

    def _read_body(self):
        length = int(self.headers.get('Content-Length') or 0)
        if length <= 0:
            return b''
        if length > 64 * 1024 * 1024:
            raise ValueError('cuerpo demasiado grande')
        return self.rfile.read(length)

    def _json_body(self):
        raw = self._read_body()
        return json.loads(raw) if raw else {}

    def _accepts_gzip(self):
        return 'gzip' in (self.headers.get('Accept-Encoding') or '')

    def _send_static_bytes(self, data, ext, cache_seconds=0):
        ctype = MIME.get(ext, 'application/octet-stream')
        etag = '"%s"' % hashlib.md5(data).hexdigest()[:16]
        headers = {'ETag': etag, 'Cache-Control': f'max-age={cache_seconds}' if cache_seconds else 'no-cache'}
        if ext == '.html':
            headers['Content-Security-Policy'] = CSP

        if (self.headers.get('If-None-Match') or '') == etag:
            self.send_response(304)
            for k, v in headers.items():
                self.send_header(k, v)
            self.send_header('Content-Length', '0')
            self.end_headers()
            return

        if ext in COMPRESSIBLE and self._accepts_gzip() and len(data) > 1024:
            data = gzip.compress(data, 6)
            headers['Content-Encoding'] = 'gzip'
            headers['Vary'] = 'Accept-Encoding'
        self._finish(200, data, ctype, headers)

    # ══════════════════════════════════════════════════════════════════════════
    # Enrutado
    # ══════════════════════════════════════════════════════════════════════════
    def do_OPTIONS(self):
        if not self._origin_ok():
            self._finish(403)
            return
        self.send_response(204)
        self.send_header('Allow', 'GET, POST, OPTIONS, HEAD')
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self._origin_ok():
            self._finish(403, b'Origen no permitido', 'text/plain; charset=utf-8')
            return
        path = urllib.parse.urlparse(self.path).path
        try:
            handler = GET_ROUTES.get(path)
            if handler:
                return handler(self)
            if path.startswith('/covers/'):
                return self._get_cover(path)
            if path.startswith('/api/ext/'):
                return self._get_extension_api(path)
            if path.startswith('/extensions/'):
                return self._get_extension_file(path)
            return self._get_static(path)
        except BrokenPipeError:
            pass
        except Exception as e:
            log(f'GET {path}: {e}', 'ERROR')
            try:
                self.send_error_json(str(e), 500)
            except Exception:
                pass

    def do_POST(self):
        if not self._origin_ok():
            self._finish(403, b'Origen no permitido', 'text/plain; charset=utf-8')
            return
        path = urllib.parse.urlparse(self.path).path
        handler = POST_ROUTES.get(path)
        if not handler:
            return self.send_error_json('endpoint desconocido', 404)
        try:
            return handler(self)
        except storage.InvalidData as e:
            log(f'POST {path} rechazado: {e}', 'DATA')
            return self.send_error_json(f'Datos inválidos: {e}', 422)
        except json.JSONDecodeError as e:
            return self.send_error_json(f'JSON inválido: {e}', 400)
        except BrokenPipeError:
            pass
        except Exception as e:
            import traceback
            traceback.print_exc()
            try:
                return self.send_error_json(str(e), 500)
            except Exception:
                pass

    # ══════════════════════════════════════════════════════════════════════════
    # GET
    # ══════════════════════════════════════════════════════════════════════════
    def _get_static(self, path):
        if path == '/':
            path = '/index.html'
        if path not in STATIC_FILES and not path.startswith(STATIC_DIRS):
            return self._finish(404, b'No encontrado', 'text/plain; charset=utf-8')

        rel = path.lstrip('/')
        full = os.path.normpath(os.path.join(BASE_DIR, rel))
        # Anti path-traversal: el fichero debe quedar dentro de BASE_DIR
        if not full.startswith(BASE_DIR + os.sep) and full != BASE_DIR:
            return self._finish(403)

        ext = os.path.splitext(full)[1].lower()
        if path.startswith('/assets/') and ext not in STATIC_EXTS:
            return self._finish(403)
        if not os.path.isfile(full):
            return self._finish(404, b'No encontrado', 'text/plain; charset=utf-8')

        with open(full, 'rb') as f:
            data = f.read()
        # El SW se auto-versiona: se le inyecta la huella de los estáticos, así su
        # caché se invalida sola cuando cambia cualquier fichero.
        if path == '/sw.js':
            ver = ("gt-" + _assets_fingerprint()).encode('ascii')
            data = re.sub(rb"const VERSION = '[^']*';",
                          b"const VERSION = '" + ver + b"';", data, count=1)
        # HTML, JS, CSS y el SW: 'no-cache' (revalidan con ETag → 304 si no cambian).
        # Así una actualización de código se ve al recargar, sin Ctrl+Shift+R, y sin
        # servir un módulo viejo junto a uno nuevo. Fuentes/imágenes sí cachean 1 día.
        revalidate = ext in ('.html', '.js', '.css', '.webmanifest') or path == '/sw.js'
        self._send_static_bytes(data, ext, 0 if revalidate else 86400)

    def _get_cover(self, path):
        fname = os.path.basename(path)
        if not re.fullmatch(r'[A-Za-z0-9_-]+\.(png|webp|jpg|jpeg)', fname):
            return self._finish(403)
        full = os.path.join(COVERS_DIR, fname)
        if not os.path.isfile(full):
            return self._finish(404)
        with open(full, 'rb') as f:
            data = f.read()
        self._send_static_bytes(data, os.path.splitext(fname)[1].lower(), 86400)

    def _get_data(self):
        data = storage.read()
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        headers = {'Cache-Control': 'no-store'}
        if self._accepts_gzip() and len(body) > 1024:
            body = gzip.compress(body, 6)
            headers['Content-Encoding'] = 'gzip'
        self._finish(200, body, 'application/json; charset=utf-8', headers)

    def _get_version(self):
        cid, cs = igdb_credentials()
        self.send_json({
            'ok': True,
            'version': __version__,
            'port': RUNNING_PORT,
            'igdbConfigured': bool(cid and cs),
            'hltbAvailable': _hltb_available(),
            'translate': translate.status(),
            'extensions': extensions.public_list(),
            'demo': DEMO,
        })

    def _get_config(self):
        """Sólo informa de si IGDB está configurado; nunca devuelve id ni secreto."""
        cfg = load_config()
        ig = cfg.get('igdb') or {}
        self.send_json({
            'ok': True,
            'igdb': {
                'configured': bool(ig.get('client_id') and ig.get('client_secret')),
            },
            'translate': cfg.get('translate', True),
        })

    def _get_backups(self):
        self.send_json({'ok': True, 'backups': storage.list_backups()})

    def _get_covers_list(self):
        """Ficheros que existen de verdad en covers/.

        El cliente lo usa para no intentar mostrar una portada local que ya no
        está en disco (y caer a la del CDN en su lugar).
        """
        try:
            files = [f for f in os.listdir(COVERS_DIR)
                     if f.lower().endswith(('.png', '.webp', '.jpg', '.jpeg'))]
        except OSError:
            files = []
        self.send_json({'ok': True, 'files': files}, headers={'Cache-Control': 'no-store'})

    # ── Extensiones locales (extensions/<nombre>/, ver gt/extensions.py) ──────
    def _get_extension_api(self, path):
        fn = extensions.get_route(path)
        if not fn:
            return self.send_error_json('endpoint desconocido', 404)
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        try:
            return fn(self, {k: v[0] for k, v in qs.items()})
        except Exception as e:
            log(f'{path}: {e}', 'EXT')
            return self.send_error_json(str(e), 502)

    def _get_extension_file(self, path):
        full = extensions.static_file(path)
        if not full:
            return self._finish(404, b'No encontrado', 'text/plain; charset=utf-8')
        with open(full, 'rb') as f:
            data = f.read()
        self._send_static_bytes(data, os.path.splitext(full)[1].lower(), 0)

    def _get_proxyimg(self):
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        img_url = qs.get('url', [''])[0]
        if not _img_url_allowed(img_url):
            return self._finish(403, b'Dominio no permitido', 'text/plain; charset=utf-8')
        try:
            req = urllib.request.Request(img_url, headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(req, context=_SSL, timeout=15) as r:
                if not _img_url_allowed(r.geturl()):          # redirección a otro host
                    return self._finish(403, b'Dominio no permitido', 'text/plain; charset=utf-8')
                data = r.read(PROXYIMG_MAX + 1)
        except Exception as e:
            log(str(e), 'PROXYIMG')
            return self._finish(502)
        ctype = _image_type(data)
        if len(data) > PROXYIMG_MAX or not ctype:
            return self._finish(415, b'No es una imagen', 'text/plain; charset=utf-8')
        self._finish(200, data, ctype, {'Cache-Control': 'max-age=86400'})

    # ══════════════════════════════════════════════════════════════════════════
    # POST
    # ══════════════════════════════════════════════════════════════════════════
    def _post_token(self):
        d = self._json_body()
        cid, cs = igdb_credentials(d.get('cid'), d.get('cs'))
        if d.get('cid') in ('ping', 'test') or (not cid or not cs):
            # Ping de arranque: confirma que el servidor vive.
            return self.send_json({'ok': True, 'ping': True, 'configured': bool(cid and cs)})
        token = igdb.get_token(cid, cs)
        if token:
            # Nunca devolvemos el token al navegador: sólo el estado.
            return self.send_json({'ok': True, 'connected': True, 'token': 'server-side'})
        self.send_error_json('Token fallido — verifica Client ID y Secret en dev.twitch.tv', 400)

    def _post_config(self):
        d = self._json_body()
        ig = d.get('igdb') or {}
        cfg = {}
        if 'client_id' in ig or 'client_secret' in ig:
            cur = (load_config().get('igdb') or {})
            cfg['igdb'] = {
                'client_id': (ig.get('client_id') or cur.get('client_id') or '').strip(),
                'client_secret': (ig.get('client_secret') or cur.get('client_secret') or '').strip(),
            }
        if 'translate' in d:
            cfg['translate'] = bool(d['translate'])
        save_config(cfg)
        cid, cs = igdb_credentials()
        ok = bool(igdb.get_token(cid, cs)) if (cid and cs) else False
        log('credenciales IGDB guardadas en config.json', 'CONFIG')
        self.send_json({'ok': True, 'connected': ok})

    def _post_search(self):
        d = self._json_body()
        name = d.get('name', '')
        force_id = d.get('id')
        cid, cs = igdb_credentials(d.get('cid'), d.get('cs'))
        if not cid or not cs:
            return self.send_error_json('IGDB no configurado', 400)
        do_trans = d.get('translate', load_config().get('translate', True))

        if force_id:
            results, err = igdb.game_by_id(force_id, cid, cs)
        else:
            results, err = igdb.search_games(name, cid, cs)
        if err:
            return self.send_error_json(err, 502)

        game = (results[0] if results else None) if force_id else search_best_match(name, results)
        if not game:
            return self.send_json({'ok': False, 'error': 'No encontrado'})

        payload = _game_payload(game, do_trans)
        payload['ok'] = True
        payload['allResults'] = _result_list(results)
        self.send_json(payload)

    def _post_batch(self):
        """Lote de portadas — en paralelo, respetando el rate limit de IGDB."""
        d = self._json_body()
        cid, cs = igdb_credentials(d.get('cid'), d.get('cs'))
        if not cid or not cs:
            return self.send_error_json('IGDB no configurado', 400)
        names = [n for n in (d.get('games') or []) if n]

        def one(gname):
            results, err = igdb.search_games_light(gname, cid, cs)
            if err or not results:
                return {'name': gname, 'ok': False, 'error': err}
            game = search_best_match(gname, results)
            if not game:
                return {'name': gname, 'ok': False}
            img_id = (game.get('cover') or {}).get('image_id')
            cover_local = None
            if img_id and covers.download(img_id):
                cover_local = covers.public_url(img_id)
            return {
                'name': gname, 'ok': True,
                'cover': cover_local, 'coverUrl': covers.cdn_url(img_id),
                'imageId': img_id,
                'igdbId': game.get('id'), 'igdbName': game.get('name'),
            }

        t0 = time.monotonic()
        with ThreadPoolExecutor(max_workers=IGDB_MAX_WORKERS) as pool:
            out = list(pool.map(one, names))
        log(f'{len(names)} juegos en {time.monotonic() - t0:.1f}s', 'BATCH')
        self.send_json({'ok': True, 'results': out})

    def _post_enrich(self):
        """Rellena en lote los datos de IGDB (desarrollador, notas, géneros…).

        Es lo que usa el botón "Completar datos": en vez de abrir ficha por
        ficha, resuelve muchos juegos a la vez en paralelo. No descarga
        portadas (ya las tienes) ni traduce, para que sea rápido.
        """
        d = self._json_body()
        cid, cs = igdb_credentials(d.get('cid'), d.get('cs'))
        if not cid or not cs:
            return self.send_error_json('IGDB no configurado', 400)
        items = d.get('games') or []

        def one(item):
            gid = item.get('id')
            name = item.get('name') or ''
            igdb_id = item.get('igdbId')
            try:
                if igdb_id:
                    results, err = igdb.game_by_id(igdb_id, cid, cs)
                    game = results[0] if (results and not err) else None
                else:
                    results, err = igdb.search_games(name, cid, cs)
                    game = search_best_match(name, results) if (results and not err) else None
                if not game:
                    return {'id': gid, 'ok': False}
                payload = _game_payload(game, do_translate=False, want_local_cover=False)
                payload['id'] = gid
                payload['ok'] = True
                return payload
            except Exception as e:
                return {'id': gid, 'ok': False, 'error': str(e)}

        t0 = time.monotonic()
        with ThreadPoolExecutor(max_workers=IGDB_MAX_WORKERS) as pool:
            out = list(pool.map(one, items))
        done = sum(1 for r in out if r.get('ok'))
        log(f'{done}/{len(items)} enriquecidos en {time.monotonic() - t0:.1f}s', 'ENRICH')
        self.send_json({'ok': True, 'results': out})

    def _post_recommend(self):
        """Recomienda juegos según los géneros que el usuario puntúa más alto.

        El cliente manda los géneros favoritos (en inglés, tal como los guarda)
        y los IGDB id que ya tiene; aquí se traducen a ids de género y se pide
        a IGDB lo mejor valorado de esos géneros que no esté en la biblioteca.
        """
        d = self._json_body()
        cid, cs = igdb_credentials(d.get('cid'), d.get('cs'))
        if not cid or not cs:
            return self.send_error_json('IGDB no configurado', 400)

        wanted = [str(g).strip().lower() for g in (d.get('genres') or []) if g]
        if not wanted:
            return self.send_json({'ok': False, 'error': 'Puntúa algunos juegos primero'})

        catalog, err = igdb.genres_catalog(cid, cs)
        if err:
            return self.send_error_json(err, 502)

        # Índice de géneros: por su nombre en inglés (el de IGDB) y también por
        # la traducción al español, para que funcione aunque el juego sólo
        # tenga guardado el género traducido.
        by_name = {}
        for g in (catalog or []):
            name_en = (g.get('name') or '').strip()
            if not name_en:
                continue
            by_name[name_en.lower()] = g.get('id')
            es = GENRE_MAP.get(name_en)
            if es:
                by_name[es.strip().lower()] = g.get('id')

        genre_ids = []
        for w in wanted:
            gid = by_name.get(w)
            if gid and gid not in genre_ids:
                genre_ids.append(gid)
        if not genre_ids:
            return self.send_json({'ok': False,
                                   'error': 'No reconocí tus géneros. Pulsa «Completar datos» en la Biblioteca.'})

        limit = int(d.get('limit') or 24)
        results, err, diag = igdb.recommend(genre_ids, None, cid, cs, limit=limit)
        if err:
            return self.send_error_json(err, 502)

        # Fuera lo que ya tienes (se filtra aquí, no dentro de la consulta)
        owned = {int(i) for i in (d.get('excludeIds') or []) if str(i).isdigit()}
        raw = len(results or [])

        out = []
        for game in (results or []):
            if game.get('id') in owned:
                continue
            p = _game_payload(game, do_translate=False, want_local_cover=False)
            out.append({
                'igdbId': p['igdbId'], 'name': p['igdbName'], 'coverUrl': p['coverUrl'],
                'year': p['year'], 'genres': p['genres'], 'developer': p['developer'],
                'criticRating': p['criticRating'], 'summary': p['summaryEn'],
            })
            if len(out) >= limit:
                break

        log(f'{raw} candidatos → {len(out)} tras quitar los tuyos', 'RECO')
        self.send_json({'ok': True, 'results': out, 'raw': raw,
                        'owned': len(owned), 'diag': diag,
                        'genres': [g for g in genre_ids]})

    def _post_upcoming(self):
        """Juegos por salir (calendario). Con géneros favoritos si se envían."""
        d = self._json_body()
        cid, cs = igdb_credentials(d.get('cid'), d.get('cs'))
        if not cid or not cs:
            return self.send_error_json('IGDB no configurado', 400)

        wanted = [str(g).strip().lower() for g in (d.get('genres') or []) if g]
        genre_ids = []
        if wanted:
            catalog, err = igdb.genres_catalog(cid, cs)
            if not err:
                by_name = {}
                for g in (catalog or []):
                    nm = (g.get('name') or '').strip()
                    if not nm:
                        continue
                    by_name[nm.lower()] = g.get('id')
                    es = GENRE_MAP.get(nm)
                    if es:
                        by_name[es.strip().lower()] = g.get('id')
                for w in wanted:
                    gid = by_name.get(w)
                    if gid and gid not in genre_ids:
                        genre_ids.append(gid)

        def slim(games):
            out = []
            for game in (games or []):
                p = _game_payload(game, do_translate=False, want_local_cover=False)
                out.append({
                    'igdbId': p['igdbId'], 'name': p['igdbName'], 'coverUrl': p['coverUrl'],
                    'releaseDate': p['releaseDate'], 'datePrecision': p['datePrecision'],
                    'genres': p['genres'], 'summary': p['summaryEn'], 'igdbUrl': p['igdbUrl'],
                    'hypes': game.get('hypes') or 0,
                })
            return out

        limit = min(int(d.get('limit') or 24), 50)
        if d.get('order') == 'calendar':            # recién salidos + próximos, por fecha
            recent, upcoming, err = igdb.calendar(cid, cs, limit=limit)
            if err:
                return self.send_error_json(err, 502)
            # Fechas al día de los juegos por salir de tu biblioteca (se retrasan a menudo)
            owned, _ = igdb.release_info(d.get('ids') or [], cid, cs)
            return self.send_json({'ok': True, 'recent': slim(recent), 'results': slim(upcoming),
                                   'owned': {str(k): v for k, v in (owned or {}).items()}},
                                  headers={'Cache-Control': 'max-age=3600'})

        by_hype = d.get('order') == 'hype'          # los más esperados por la comunidad
        results, err = igdb.upcoming([] if by_hype else genre_ids, cid, cs,
                                     limit=limit, by_hype=by_hype)
        if err:
            return self.send_error_json(err, 502)
        self.send_json({'ok': True, 'results': slim(results)}, headers={'Cache-Control': 'max-age=3600'})

    def _post_data(self):
        data = self._json_body()
        base = data.pop('baseSavedAt', None)          # versión que el cliente cargó
        force = bool(data.pop('force', False))        # import / cierre: se salta el guardián
        try:
            res = storage.write(data, base_saved_at=(None if force else base))
        except storage.StaleWrite as e:
            # Otra pestaña guardó entre medias: no pisamos sus cambios.
            return self.send_json({
                'ok': False, 'conflict': True, 'savedAt': e.current_saved_at,
                'error': 'La biblioteca cambió en otra pestaña; recarga para no perder datos.',
            }, 409)
        self.send_json({'ok': True, 'games': res['games'], 'savedAt': res['savedAt']})

    def _post_backup(self):
        path = storage.make_backup('manual')
        if not path:
            return self.send_error_json('nada que respaldar', 400)
        self.send_json({'ok': True, 'file': os.path.basename(path)})

    def _post_restore(self):
        """Restaura la biblioteca desde un backup (haciendo antes copia de la actual)."""
        d = self._json_body()
        try:
            res = storage.restore_backup(d.get('file') or '')
        except storage.InvalidData as e:
            return self.send_error_json(str(e), 404)
        self.send_json({'ok': True, 'games': res['games'], 'savedAt': res['savedAt']})

    def _post_covers_cleanup(self):
        """Borra de covers/ las portadas que ya no referencia ningún juego."""
        data = storage.read()
        keep = set()
        for m in (data.get('meta') or {}).values():
            for key in ('coverLocal', 'cover'):
                sid = _cover_stem(m.get(key))
                if sid:
                    keep.add(sid)
            if m.get('imageId'):
                keep.add(str(m['imageId']))
        removed, freed = covers.cleanup_orphans(keep)
        self.send_json({'ok': True, 'removed': removed, 'freed': freed})

    def _post_hltb(self):
        d = self._json_body()
        name = (d.get('name') or '').strip()
        if not name:
            return self.send_error_json('Sin nombre', 400)
        try:
            best, ranked, base = hltb.search(name, d.get('id'))
        except hltb.HLTBUnavailable as e:
            return self.send_json({'ok': False, 'error': str(e)})
        except Exception as e:
            return self.send_json({'ok': False, 'error': f'HLTB: {e}'})
        if not best:
            return self.send_json({'ok': False, 'notFound': True, 'searchTerm': base})
        result = hltb.entry_to_dict(best)
        result['ok'] = True
        result['allResults'] = [hltb.entry_to_dict(r) for r in (ranked or [best])[:8]]
        self.send_json(result)


    # ── Logros / trofeos ──────────────────────────────────────────────────────
    def _get_ach_status(self):
        self.send_json({'ok': True, **achievements.status()})

    def _post_ach_config(self):
        """Guarda credenciales de logros. Un campo ausente se conserva; null lo borra."""
        d = self._json_body()
        cur = json.loads(json.dumps(achievements.ach_config()))
        fields = {'steam': ('api_key', 'steam_id'), 'psn': ('npsso',), 'xbox': ('openxbl_key',)}
        for plat, keys in fields.items():
            sec = d.get(plat)
            if not isinstance(sec, dict):
                continue
            dst = cur.setdefault(plat, {})
            for k in keys:
                if k not in sec:
                    continue
                v = sec[k]
                if v is None:
                    dst[k] = ''
                elif str(v).strip():
                    dst[k] = achievements.parse_npsso(v) if k == 'npsso' else str(v).strip()
        save_config({'achievements': cur})
        log('credenciales de logros guardadas en config.json', 'CONFIG')
        self.send_json({'ok': True, **achievements.status()})

    def _post_ach_sync(self):
        d = self._json_body()
        plat = d.get('platform')
        fn = achievements.SYNC.get(plat)
        if not fn:
            return self.send_error_json('plataforma desconocida', 400)
        t0 = time.monotonic()
        try:
            res = fn()
        except achievements.AchError as e:
            log(f'{plat}: {e}', 'ACH')
            return self.send_json({'ok': False, 'error': str(e)})
        # Se guarda aparte (data/trophies.json): la biblioteca no se toca.
        achievements.save_trophies(plat, res['titles'],
                                   {k: res[k] for k in ('xuid', 'steamid', 'playtime') if res.get(k)})
        res.pop('playtime', None)                 # al navegador le llega con /api/trophies
        res.update(ok=True, platform=plat, seconds=round(time.monotonic() - t0, 1))
        self.send_json(res)

    def _post_trophy_detail(self):
        d = self._json_body()
        try:
            res = achievements.trophy_detail(d.get('src'), d.get('id'))
        except achievements.AchError as e:
            return self.send_json({'ok': False, 'error': str(e)})
        self.send_json({'ok': True, **res})

    def _get_trophies(self):
        self.send_json({'ok': True, 'platforms': achievements.load_trophies(),
                        'prefs': achievements.load_prefs()},
                       headers={'Cache-Control': 'no-store'})

    def _post_trophy_prefs(self):
        """Trofeo representativo / juego oculto / vínculo con la biblioteca.
        {key, hidden?, keyTrophy?, lib?}"""
        d = self._json_body()
        changes = {}
        if 'hidden' in d:
            changes['hidden'] = bool(d['hidden'])
        if 'keyTrophy' in d:
            changes['key'] = d['keyTrophy']
        if 'lib' in d:
            changes['lib'] = d['lib']
        try:
            prefs = achievements.set_pref(d.get('key'), **changes)
        except achievements.AchError as e:
            return self.send_error_json(str(e), 400)
        self.send_json({'ok': True, 'prefs': prefs})

    def _post_trophies_all(self):
        t0 = time.monotonic()
        trophies, games, errors = achievements.all_trophies()
        self.send_json({'ok': True, 'trophies': trophies, 'games': games,
                        'errors': errors[:5], 'errorCount': len(errors),
                        'seconds': round(time.monotonic() - t0, 1)})


def _hltb_available():
    try:
        import howlongtobeatpy  # noqa: F401
        return True
    except ImportError:
        return False


# ── Tabla de rutas ────────────────────────────────────────────────────────────
GET_ROUTES = {
    '/api/data':     Handler._get_data,
    '/api/version':  Handler._get_version,
    '/api/config':   Handler._get_config,
    '/api/backups':  Handler._get_backups,
    '/api/covers_list': Handler._get_covers_list,
    '/api/proxyimg': Handler._get_proxyimg,
    '/api/achievements/status': Handler._get_ach_status,
    '/api/trophies':            Handler._get_trophies,
}

POST_ROUTES = {
    '/api/token':      Handler._post_token,
    '/api/config':     Handler._post_config,
    '/api/search':     Handler._post_search,
    '/api/batch':      Handler._post_batch,
    '/api/enrich':     Handler._post_enrich,
    '/api/recommend':  Handler._post_recommend,
    '/api/upcoming':   Handler._post_upcoming,
    '/api/data':       Handler._post_data,
    '/api/backup':     Handler._post_backup,
    '/api/restore':    Handler._post_restore,
    '/api/covers_cleanup': Handler._post_covers_cleanup,
    '/api/hltb':       Handler._post_hltb,
    '/api/achievements/config': Handler._post_ach_config,
    '/api/achievements/sync':   Handler._post_ach_sync,
    '/api/trophies/detail':     Handler._post_trophy_detail,
    '/api/trophies/prefs':      Handler._post_trophy_prefs,
    '/api/trophies/all':        Handler._post_trophies_all,
}


# ══════════════════════════════════════════════════════════════════════════════
# Arranque
# ══════════════════════════════════════════════════════════════════════════════

def find_free_port(preferred=DEFAULT_PORT, tries=PORT_RANGE):
    """Devuelve el primer puerto libre a partir de `preferred`."""
    for p in range(preferred, preferred + tries):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind((HOST, p))
                return p
            except OSError:
                continue
    raise RuntimeError(f'sin puertos libres entre {preferred} y {preferred + tries}')


def serve(open_browser=True):
    global RUNNING_PORT
    cfg = load_config()
    # La demo prefiere otro puerto para no quitarle el suyo a tu biblioteca.
    RUNNING_PORT = find_free_port(int(cfg.get('port') or DEFAULT_PORT) + (10 if DEMO else 0))

    # Backup de arranque: si algo sale mal hoy, el estado de ayer sigue ahí.
    storage.make_backup('arranque')

    httpd = ThreadingHTTPServer((HOST, RUNNING_PORT), Handler)
    httpd.daemon_threads = True

    url = f'http://localhost:{RUNNING_PORT}'
    cid, cs = igdb_credentials()
    print(f"""
==========================================
   DRACOTECA v{__version__}
==========================================
   URL:       {url}
   Modo:      {'DEMO (biblioteca de ejemplo)' if DEMO else 'normal'}
   Datos:     {os.path.relpath(DATA_DIR, BASE_DIR)}/userdata.json
   IGDB:      {'configurado' if (cid and cs) else 'SIN CONFIGURAR (ábrelo en la app)'}
   HLTB:      {'disponible' if _hltb_available() else 'falta howlongtobeatpy'}
   Detener:   Ctrl+C
==========================================
""", flush=True)

    if open_browser:
        import webbrowser
        threading.Thread(
            target=lambda: (time.sleep(1.0), webbrowser.open(url)), daemon=True
        ).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\n\nGuardando cachés…')
        translate.flush(force=True)
        print('Servidor detenido. ¡Hasta luego!')
    finally:
        httpd.server_close()
