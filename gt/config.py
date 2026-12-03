"""Rutas, constantes y credenciales del servidor.

Las credenciales de IGDB viven en config.json (lado servidor, fuera del
navegador). config.json está en .gitignore y nunca se sirve por HTTP.
"""
import json
import os
import threading

from .log import log

# ── Rutas ─────────────────────────────────────────────────────────────────────
BASE_DIR     = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Modo demo (python servidor.py --demo): una biblioteca de ejemplo en demo-data/,
# separada de la tuya. Se crea a partir de demo/userdata.json la primera vez; para
# empezar de cero, borra la carpeta demo-data/.
DEMO         = os.environ.get('GT_DEMO') == '1'
DEMO_SEED    = os.path.join(BASE_DIR, 'demo', 'userdata.json')

DATA_DIR     = os.path.join(BASE_DIR, 'demo-data' if DEMO else 'data')
COVERS_DIR   = os.path.join(DATA_DIR, 'covers') if DEMO else os.path.join(BASE_DIR, 'covers')
BACKUP_DIR   = os.path.join(DATA_DIR, 'backups')
CACHE_DIR    = os.path.join(DATA_DIR, 'cache')
ASSETS_DIR   = os.path.join(BASE_DIR, 'assets')
DATA_FILE    = os.path.join(DATA_DIR, 'userdata.json')
CONFIG_FILE  = os.path.join(BASE_DIR, 'config.json')

for _d in (COVERS_DIR, DATA_DIR, BACKUP_DIR, CACHE_DIR):
    os.makedirs(_d, exist_ok=True)

if DEMO and not os.path.exists(DATA_FILE) and os.path.exists(DEMO_SEED):
    import shutil
    shutil.copyfile(DEMO_SEED, DATA_FILE)

# ── Servidor ──────────────────────────────────────────────────────────────────
DEFAULT_PORT = 8765
PORT_RANGE   = 20          # si 8765 está ocupado, prueba 8766..8785
HOST         = '127.0.0.1'

# ── Portadas ──────────────────────────────────────────────────────────────────
COVER_W, COVER_H, COVER_DPI = 264, 352, 72

# ── Límites de tasa ───────────────────────────────────────────────────────────
IGDB_RATE_LIMIT   = 4      # peticiones/segundo permitidas por IGDB
IGDB_MAX_WORKERS  = 4      # hilos del pool de descargas en lote
BACKUPS_TO_KEEP   = 10

# ── Ficheros estáticos servibles (lista blanca) ───────────────────────────────
# Todo lo demás (servidor.py, config.json, data/, gt/) devuelve 404.
STATIC_FILES = {'/', '/index.html', '/logo.png', '/favicon.ico',
                '/sw.js', '/manifest.webmanifest'}
STATIC_DIRS  = ('/assets/', '/covers/')
STATIC_EXTS  = {'.css', '.js', '.png', '.jpg', '.jpeg', '.webp', '.svg',
                '.woff', '.woff2', '.ttf', '.ico', '.map', '.webmanifest'}

MIME = {
    '.html': 'text/html; charset=utf-8',
    '.css':  'text/css; charset=utf-8',
    '.js':   'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg':  'image/svg+xml',
    '.png':  'image/png',
    '.jpg':  'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico':  'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf':  'font/ttf',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
}
COMPRESSIBLE = {'.html', '.css', '.js', '.json', '.svg'}

# ── Géneros en español ────────────────────────────────────────────────────────
# El servidor devuelve SIEMPRE el género original en inglés y su traducción.
# El cliente guarda ambos, así que cambiar este mapa re-traduce todo sin perder
# el original.
GENRE_MAP = {
    'Role-playing (RPG)': 'RPG',
    'Adventure': 'Aventura',
    'Shooter': 'Disparos',
    'Platform': 'Plataformas',
    'Racing': 'Carreras',
    'Fighting': 'Pelea',
    'Sport': 'Deportes',
    'Puzzle': 'Puzzles',
    'Simulator': 'Simulación',
    'Strategy': 'Estrategia',
    'Real Time Strategy (RTS)': 'Estrategia RTS',
    'Turn-based strategy (TBS)': 'Estrategia por turnos',
    'Arcade': 'Arcade',
    'Music': 'Música',
    "Hack and slash/Beat 'em up": 'Hack and Slash',
    'Indie': 'Indie',
    'Point-and-click': 'Point & Click',
    'Tactical': 'Táctico',
    'Visual Novel': 'Novela Visual',
    'Card & Board Game': 'Cartas/Tablero',
    'MOBA': 'MOBA',
    'Quiz/Trivia': 'Trivia',
    'Pinball': 'Pinball',
}


def translate_genres(genres):
    return [GENRE_MAP.get(g, g) for g in genres]


# ── config.json ───────────────────────────────────────────────────────────────
_cfg_lock = threading.Lock()
_cfg = None

DEFAULT_CONFIG = {
    'igdb': {'client_id': '', 'client_secret': ''},
    'translate': True,
    # Opcional: pon aquí tu correo y MyMemory pasa de 5.000 a 50.000
    # caracteres al día (es lo que pide su API gratuita a cambio).
    'translate_email': '',
    # Mapas heredados por nombre en userdata.json (covers/igdbIds/summaries/
    # hltbIds). Ya son redundantes: todo vive en meta[id]. Déjalo en false salvo
    # que necesites compatibilidad con un frontend muy antiguo.
    'legacy_maps': False,
    'port': DEFAULT_PORT,
    # Sincronización de logros/trofeos (gt/achievements.py). Se rellenan desde
    # la app (barra lateral → Logros) y nunca se envían al navegador.
    'achievements': {
        'steam': {'api_key': '', 'steam_id': ''},
        'psn':   {'npsso': ''},
        'xbox':  {'openxbl_key': ''},
    },
}


def load_config():
    """Lee config.json (creándolo si no existe). Cacheado en memoria."""
    global _cfg
    with _cfg_lock:
        if _cfg is not None:
            return _cfg
        cfg = json.loads(json.dumps(DEFAULT_CONFIG))  # copia profunda
        if os.path.exists(CONFIG_FILE):
            try:
                with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
                    disk = json.load(f)
                if isinstance(disk, dict):
                    cfg.update(disk)
                    if not isinstance(cfg.get('igdb'), dict):
                        cfg['igdb'] = dict(DEFAULT_CONFIG['igdb'])
            except Exception as e:
                log(f'config.json ilegible ({e}) — usando valores por defecto', 'CONFIG')
        else:
            try:
                with open(CONFIG_FILE, 'w', encoding='utf-8') as f:
                    json.dump(cfg, f, ensure_ascii=False, indent=2)
                log('config.json creado', 'CONFIG')
            except Exception:
                pass
        _cfg = cfg
        return _cfg


def save_config(new_cfg):
    """Guarda config.json y refresca la caché."""
    global _cfg
    with _cfg_lock:
        cur = json.loads(json.dumps(_cfg or DEFAULT_CONFIG))
        cur.update(new_cfg or {})
        tmp = CONFIG_FILE + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(cur, f, ensure_ascii=False, indent=2)
        os.replace(tmp, CONFIG_FILE)
        _cfg = cur
        return cur


def igdb_credentials(cid=None, cs=None):
    """Credenciales efectivas.

    Prioridad: las que llegan en la petición (compatibilidad con versiones
    anteriores del frontend) y, si no, las de config.json.
    """
    cid = (cid or '').strip()
    cs  = (cs  or '').strip()
    if cid and cs and cid not in ('test', 'ping') and cs not in ('test', 'ping'):
        return cid, cs
    cfg = load_config().get('igdb') or {}
    return (cfg.get('client_id') or '').strip(), (cfg.get('client_secret') or '').strip()


def has_igdb_credentials():
    cid, cs = igdb_credentials()
    return bool(cid and cs)
