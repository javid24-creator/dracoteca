"""Extensiones locales: complementos que viven en extensions/<nombre>/.

Sirven para añadir a TU copia de la app cosas que no forman parte del proyecto
público. La carpeta extensions/ está en .gitignore (salvo su README), así que
lo que pongas ahí nunca se sube al repositorio.

Cada extensión es una carpeta con, como mínimo, uno de estos ficheros:

  client.js   Módulo ES. Debe exportar setup(ctx); ver assets/js/24-extensions.js.
  style.css   Estilos propios (opcional).
  server.py   Rutas del servidor (opcional). Define GET = {'sub': fn}, donde
              fn(handler, query) responde a GET /api/ext/<nombre>/<sub>.
              query es un dict {clave: valor}.

Por HTTP sólo se sirven client.js y style.css; server.py y cualquier otro
fichero de la carpeta nunca se exponen. En modo demo no se carga ninguna.
"""
import importlib.util
import os
import re

from .config import BASE_DIR, DEMO
from .log import log

EXT_DIR = os.path.join(BASE_DIR, 'extensions')
PUBLIC_FILES = ('client.js', 'style.css')
_NAME_RE = re.compile(r'^[a-z0-9][a-z0-9_-]{0,40}$')

_loaded = None


def _load_server_module(name, path):
    spec = importlib.util.spec_from_file_location(f'gt_ext_{name.replace("-", "_")}', path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def discover(ext_dir=None):
    """Lista las extensiones instaladas. Un fallo en una no afecta al resto."""
    ext_dir = ext_dir or EXT_DIR
    found = []
    try:
        names = sorted(os.listdir(ext_dir))
    except OSError:
        return found
    for name in names:
        folder = os.path.join(ext_dir, name)
        if not _NAME_RE.match(name) or not os.path.isdir(folder):
            continue
        has = {f: os.path.isfile(os.path.join(folder, f)) for f in PUBLIC_FILES + ('server.py',)}
        if not (has['client.js'] or has['server.py']):
            continue
        ext = {'name': name, 'get': {}}
        if has['client.js']:
            ext['js'] = f'/extensions/{name}/client.js'
        if has['style.css']:
            ext['css'] = f'/extensions/{name}/style.css'
        if has['server.py']:
            try:
                mod = _load_server_module(name, os.path.join(folder, 'server.py'))
                routes = getattr(mod, 'GET', {}) or {}
                ext['get'] = {k: v for k, v in routes.items() if callable(v)}
            except Exception as e:
                log(f'extensión "{name}": no se pudo cargar server.py ({e})', 'EXT')
        found.append(ext)
    if found:
        log('extensiones locales: ' + ', '.join(e['name'] for e in found), 'EXT')
    return found


def loaded():
    """Extensiones activas. El modo demo enseña la app tal como se publica: sin ellas."""
    global _loaded
    if _loaded is None:
        _loaded = [] if DEMO else discover()
    return _loaded


def public_list():
    """Lo que necesita saber el navegador: nombre y ficheros a cargar."""
    return [{k: e[k] for k in ('name', 'js', 'css') if k in e} for e in loaded()]


def get_route(path):
    """'/api/ext/<nombre>/<sub>' → función, o None."""
    m = re.fullmatch(r'/api/ext/([a-z0-9_-]+)/([A-Za-z0-9_/-]+)', path or '')
    if not m:
        return None
    for e in loaded():
        if e['name'] == m.group(1):
            return e['get'].get(m.group(2))
    return None


def static_file(path):
    """Ruta en disco de /extensions/<nombre>/<fichero público>, o None."""
    m = re.fullmatch(r'/extensions/([a-z0-9][a-z0-9_-]{0,40})/([a-z.]+)', path or '')
    if not m or m.group(2) not in PUBLIC_FILES:
        return None
    full = os.path.join(EXT_DIR, m.group(1), m.group(2))
    return full if os.path.isfile(full) else None
