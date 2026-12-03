"""Persistencia de userdata.json.

Garantías:
  · Escritura atómica (tmp + os.replace) — nunca queda un JSON a medias.
  · Validación de esquema antes de tocar el disco — un POST corrupto se rechaza
    en lugar de destruir la biblioteca.
  · Backups rotativos automáticos en data/backups/.
  · Migración a IDs estables: cada juego recibe un `id` propio, y los metadatos
    (portada, sinopsis, HLTB…) pasan a indexarse por ese id. Renombrar un
    juego ya no pierde nada.
  · Los mapas antiguos indexados por nombre se siguen escribiendo para que
    cualquier versión anterior de la app (o un export externo) siga leyendo.
"""
import gzip
import hashlib
import json
import os
import re
import threading
import time
import uuid
from datetime import datetime

from .config import BACKUPS_TO_KEEP, BACKUP_DIR, COVERS_DIR, DATA_FILE, load_config
from .log import log

SCHEMA_VERSION = 4
_lock = threading.Lock()

# Mapas heredados indexados por NOMBRE (redundantes: todo vive ya en meta[id]).
# Se conservan sólo si config.legacy_maps es True, por compatibilidad con
# exports o versiones muy antiguas del frontend.
LEGACY_MAP_KEYS = ('covers', 'igdbIds', 'summaries', 'hltbIds')


def _legacy_enabled():
    """¿Hay que seguir escribiendo los mapas por nombre? Por defecto no."""
    try:
        return bool(load_config().get('legacy_maps'))
    except Exception:
        return False


class StaleWrite(Exception):
    """El cliente intentó guardar sobre una versión más nueva (otra pestaña).

    Lleva el `savedAt` actual en disco para que el servidor pueda informar.
    """
    def __init__(self, current_saved_at):
        super().__init__('la biblioteca cambió desde que la cargaste')
        self.current_saved_at = current_saved_at

# Campos de metadatos que viven en meta[gameId]
META_KEYS = (
    'cover', 'coverLocal', 'summary', 'summaryEn', 'genres', 'genresEn',
    'releaseYear', 'releaseDate', 'similar', 'igdbId', 'igdbUrl', 'igdbName', 'screenshots',
    'hltbId', 'hltb', 'pcgw', 'gg', 'steam', 'metacritic',
)


# ── Validación ────────────────────────────────────────────────────────────────

class InvalidData(ValueError):
    """El payload recibido no cumple el esquema mínimo."""


def validate(data):
    """Lanza InvalidData si el payload no es una biblioteca creíble."""
    if not isinstance(data, dict):
        raise InvalidData('la raíz debe ser un objeto')
    games = data.get('games')
    if not isinstance(games, list):
        raise InvalidData('"games" debe ser una lista')
    for i, g in enumerate(games):
        if not isinstance(g, dict):
            raise InvalidData(f'games[{i}] no es un objeto')
        name = g.get('name')
        if not isinstance(name, str) or not name.strip():
            raise InvalidData(f'games[{i}] no tiene nombre válido')
    for key in ('meta', 'covers', 'igdbIds', 'summaries', 'hltbIds'):
        if key in data and not isinstance(data[key], dict):
            raise InvalidData(f'"{key}" debe ser un objeto')
    return True


# ── Migración ─────────────────────────────────────────────────────────────────

def _new_id():
    return uuid.uuid4().hex[:12]


# ── Capturas: guardamos sólo el id, no la URL entera (E12) ───────────────────
# Una URL de IGDB ocupa ~70 caracteres y el id ~10. Con 6 capturas por juego y
# cientos de juegos, la diferencia en userdata.json es de cientos de KB.
_SHOT_RE = re.compile(r'/([A-Za-z0-9_-]+)\.(?:webp|jpg|jpeg|png)$')


def shot_id(value):
    """Extrae el id de una URL de captura de IGDB. Si ya es un id, lo devuelve."""
    s = str(value or '').strip()
    if not s:
        return None
    if '://' not in s:
        return s
    m = _SHOT_RE.search(s)
    return m.group(1) if m else None


def compact_shots(meta):
    """Reduce meta['screenshots'] a una lista de ids."""
    shots = meta.get('screenshots')
    if not isinstance(shots, list) or not shots:
        return 0
    ids, saved = [], 0
    for s in shots:
        original = str(s or '')
        sid = shot_id(original)
        if not sid:
            continue
        if sid != original:
            saved += len(original) - len(sid)
        ids.append(sid)
    meta['screenshots'] = ids
    return saved


def migrate(data, report=None):
    """Lleva cualquier versión anterior al esquema actual (idempotente).

    Si se pasa `report` (una lista), se le añade el nº de juegos a los que se
    les asignó un id nuevo. Sirve para saber si hay que persistir el resultado.
    """
    if not isinstance(data, dict):
        return {'version': SCHEMA_VERSION, 'games': [], 'meta': {}}

    games     = data.get('games') or []
    meta      = data.get('meta') or {}
    covers    = data.get('covers') or {}
    igdb_ids  = data.get('igdbIds') or {}
    summaries = data.get('summaries') or {}
    hltb_ids  = data.get('hltbIds') or {}

    seen_ids = set()
    migrated = 0
    shrunk = 0          # bytes ahorrados al compactar capturas
    covers_fixed = 0    # rutas .png → .webp corregidas

    for g in games:
        if not isinstance(g, dict):
            continue
        gid = g.get('id')
        if not gid or gid in seen_ids:
            gid = _new_id()
            g['id'] = gid
            migrated += 1
        seen_ids.add(gid)

        name = g.get('name') or ''
        m = meta.get(gid)
        if not isinstance(m, dict):
            m = {}

        # Volcado de los mapas indexados por nombre → meta[id]
        s = summaries.get(name) or {}
        if 'cover' not in m and covers.get(name):
            m['cover'] = covers[name]
        if 'igdbId' not in m and igdb_ids.get(name):
            m['igdbId'] = igdb_ids[name]
        if 'hltbId' not in m and hltb_ids.get(name):
            m['hltbId'] = hltb_ids[name]
        for k in ('summary', 'summaryEn', 'genres', 'genresEn', 'releaseYear',
                  'igdbUrl', 'igdbName', 'screenshots', 'coverLocal'):
            if k not in m and s.get(k) not in (None, '', []):
                m[k] = s[k]
        if 'igdbId' not in m and s.get('igdbId'):
            m['igdbId'] = s['igdbId']

        # Capturas: sólo ids en disco (se reconstruyen al servir)
        shrunk += compact_shots(m)

        # Portadas locales: si el PNG antiguo se convirtió a WebP, apunta al nuevo
        if fix_cover_ext(m):
            covers_fixed += 1

        meta[gid] = m

        # Normalización de campos del juego
        g.setdefault('status', None)
        if not g.get('status') and g.get('date'):
            g['status'] = 'done'
        g.setdefault('tags', [])
        if not isinstance(g.get('tags'), list):
            g['tags'] = []

    # Descartar metadatos huérfanos (juegos borrados)
    meta = {k: v for k, v in meta.items() if k in seen_ids}
    if shrunk > 2000:
        log(f'capturas compactadas: ~{shrunk // 1024} KB menos', 'MIGRATE')

    data['version'] = SCHEMA_VERSION
    data['games']   = games
    data['meta']    = meta

    # Los mapas por nombre ya están absorbidos en meta[id]: se descartan de la
    # estructura para no duplicarlos en disco. Si config.legacy_maps está
    # activo, quien escriba los regenerará con _rebuild_legacy_maps().
    for k in LEGACY_MAP_KEYS:
        data.pop(k, None)

    if migrated:
        log(f'{migrated} juegos migrados a IDs estables', 'MIGRATE')
    if covers_fixed:
        log(f'{covers_fixed} portadas locales apuntan ahora a .webp', 'MIGRATE')
    if report is not None:
        report.extend([migrated, shrunk, covers_fixed])
    return data


_COVER_LOCAL_RE = re.compile(r'^/covers/([A-Za-z0-9_-]+)\.(png|jpe?g)$', re.IGNORECASE)


def fix_cover_ext(m):
    """'/covers/x.png' → '/covers/x.webp' cuando sólo existe el WebP en disco."""
    cl = m.get('coverLocal')
    mt = _COVER_LOCAL_RE.match(str(cl or ''))
    if not mt:
        return False
    stem = mt.group(1)
    if os.path.exists(os.path.join(COVERS_DIR, os.path.basename(cl))):
        return False
    if os.path.exists(os.path.join(COVERS_DIR, stem + '.webp')):
        m['coverLocal'] = f'/covers/{stem}.webp'
        return True
    return False


SHOT_URL = 'https://images.igdb.com/igdb/image/upload/t_original/{}.webp'


def expand_shots(data):
    """Devuelve las capturas como URLs completas (en disco viven como ids)."""
    for m in (data.get('meta') or {}).values():
        shots = m.get('screenshots')
        if isinstance(shots, list) and shots:
            m['screenshots'] = [s if '://' in str(s) else SHOT_URL.format(s) for s in shots]
    return data


def _rebuild_legacy_maps(data):
    """Regenera covers/igdbIds/summaries/hltbIds desde meta, por compatibilidad."""
    covers, igdb_ids, summaries, hltb_ids = {}, {}, {}, {}
    meta = data.get('meta') or {}
    for g in data.get('games') or []:
        if not isinstance(g, dict):
            continue
        name = g.get('name')
        m = meta.get(g.get('id')) or {}
        if not name:
            continue
        if m.get('cover'):
            covers[name] = m['cover']
        if m.get('igdbId'):
            igdb_ids[name] = m['igdbId']
        if m.get('hltbId'):
            hltb_ids[name] = m['hltbId']
        summaries[name] = {
            'summary':     m.get('summary', ''),
            'summaryEn':   m.get('summaryEn', ''),
            'genres':      m.get('genres', []),
            'genresEn':    m.get('genresEn', []),
            'releaseYear': m.get('releaseYear'),
            'igdbUrl':     m.get('igdbUrl', ''),
            'igdbId':      m.get('igdbId'),
            'igdbName':    m.get('igdbName', ''),
            'screenshots': m.get('screenshots', []),
            'coverLocal':  m.get('coverLocal'),
        }
    data['covers']    = covers
    data['igdbIds']   = igdb_ids
    data['summaries'] = summaries
    data['hltbIds']   = hltb_ids
    return data


# ── Backups ───────────────────────────────────────────────────────────────────

def _backup_paths():
    """Nombres de backup, del más nuevo al más viejo (.json y .json.gz)."""
    try:
        files = [f for f in os.listdir(BACKUP_DIR)
                 if f.startswith('userdata-') and (f.endswith('.json') or f.endswith('.json.gz'))]
    except OSError:
        return []
    files.sort(key=lambda f: os.path.getmtime(os.path.join(BACKUP_DIR, f)), reverse=True)
    return files


def _read_backup_bytes(path):
    """Bytes JSON de un backup, descomprimiendo si es .gz."""
    if path.endswith('.gz'):
        with gzip.open(path, 'rb') as f:
            return f.read()
    with open(path, 'rb') as f:
        return f.read()


def make_backup(reason='auto'):
    """Respalda userdata.json a data/backups/ (comprimido) y rota los antiguos.

    Si el contenido es idéntico al último backup no crea otro: así una ráfaga
    de reinicios ('arranque') no expulsa copias valiosas ('pre-borrado').
    Devuelve la ruta del backup (o del idéntico ya existente), o None.
    """
    if not os.path.exists(DATA_FILE) or os.path.getsize(DATA_FILE) < 3:
        return None
    try:
        with open(DATA_FILE, 'rb') as f:
            raw = f.read()
    except Exception as e:
        log(f'no se pudo leer para backup: {e}', 'BACKUP')
        return None

    digest = hashlib.sha1(raw).hexdigest()
    existing = _backup_paths()
    if existing:
        try:
            prev = _read_backup_bytes(os.path.join(BACKUP_DIR, existing[0]))
            if hashlib.sha1(prev).hexdigest() == digest:
                return os.path.join(BACKUP_DIR, existing[0])   # idéntico: reutiliza
        except Exception:
            pass

    stamp = datetime.now().strftime('%Y%m%d-%H%M%S')
    dest = os.path.join(BACKUP_DIR, f'userdata-{stamp}-{reason}.json.gz')
    try:
        with gzip.open(dest, 'wb', compresslevel=6) as f:
            f.write(raw)
    except Exception as e:
        log(f'no se pudo crear backup: {e}', 'BACKUP')
        return None
    _rotate_backups()
    return dest


DAILY_TO_KEEP = 14       # una copia por día, de los últimos 14 días con cambios
MONTHLY_TO_KEEP = 12     # una por mes, del último año
SAFETY_DAYS = 30         # las de antes de borrar/restaurar/migrar se guardan un mes


def backups_to_keep(entries, now=None):
    """Retención escalonada. `entries` = [(nombre, mtime)]. Devuelve los que se quedan.

    Antes se guardaban sólo los 10 últimos, y como se crea uno cada 10 minutos
    de uso, en una tarde ya no quedaba nada del día anterior. Ahora:
      · los BACKUPS_TO_KEEP más recientes,
      · el último de cada uno de los DAILY_TO_KEEP días más recientes,
      · el último de cada uno de los MONTHLY_TO_KEEP meses más recientes,
      · los de seguridad ('pre-…') de los últimos SAFETY_DAYS días.
    """
    now = now or time.time()
    items = sorted(entries, key=lambda e: e[1], reverse=True)
    keep = {n for n, _ in items[:BACKUPS_TO_KEEP]}
    days, months = [], []
    for name, mt in items:
        d = datetime.fromtimestamp(mt)
        day, month = d.strftime('%Y-%m-%d'), d.strftime('%Y-%m')
        if day not in days and len(days) < DAILY_TO_KEEP:
            days.append(day)
            keep.add(name)
        if month not in months and len(months) < MONTHLY_TO_KEEP:
            months.append(month)
            keep.add(name)
        if '-pre-' in name and now - mt < SAFETY_DAYS * 86400:
            keep.add(name)
    return keep


def _rotate_backups():
    try:
        entries = [(f, os.path.getmtime(os.path.join(BACKUP_DIR, f))) for f in _backup_paths()]
        keep = backups_to_keep(entries)
        for name, _ in entries:
            if name not in keep:
                os.remove(os.path.join(BACKUP_DIR, name))
    except Exception:
        pass


def list_backups():
    out = []
    for f in _backup_paths():
        p = os.path.join(BACKUP_DIR, f)
        try:
            out.append({'file': f, 'size': os.path.getsize(p), 'mtime': os.path.getmtime(p)})
        except OSError:
            continue
    return out


# ── Lectura / escritura ───────────────────────────────────────────────────────

def read():
    """Devuelve la biblioteca migrada al esquema actual."""
    with _lock:
        if not os.path.exists(DATA_FILE) or os.path.getsize(DATA_FILE) < 3:
            empty = {'version': SCHEMA_VERSION, 'games': [], 'meta': {}}
            return _rebuild_legacy_maps(empty) if _legacy_enabled() else empty
        try:
            with open(DATA_FILE, 'r', encoding='utf-8') as f:
                data = json.load(f)
        except Exception as e:
            log(f'userdata.json corrupto: {e} — intentando el backup más reciente', 'DATA')
            data = _read_latest_backup()
            if data is None:
                raise

        report = []
        data = migrate(data, report)

    # Si la migración asignó ids nuevos o compactó capturas, se fija YA en disco
    # (con las capturas en forma corta). Si no, cada lectura repetiría el trabajo
    # y los ids nuevos no quedarían anclados.
    if any(report):
        _persist_migration(data)

    # Al cliente se le entregan las capturas como URLs completas.
    data = expand_shots(data)
    return _rebuild_legacy_maps(data) if _legacy_enabled() else data


def _persist_migration(data):
    with _lock:
        make_backup('pre-migracion')
        try:
            tmp = DATA_FILE + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            os.replace(tmp, DATA_FILE)
            log('IDs estables guardados en disco', 'MIGRATE')
        except Exception as e:
            log(f'no se pudo persistir la migración: {e}', 'MIGRATE')


def _read_latest_backup():
    for b in list_backups():
        try:
            data = json.loads(_read_backup_bytes(os.path.join(BACKUP_DIR, b['file'])))
            log(f"recuperado desde backup {b['file']}", 'DATA')
            return data
        except Exception:
            continue
    return None


def restore_backup(filename):
    """Reemplaza la biblioteca con el contenido de un backup.

    Antes hace una copia de seguridad de la biblioteca ACTUAL ('pre-restauracion')
    por si la restauración no era lo que se quería. Sólo acepta nombres que
    existan en la carpeta de backups (nada de rutas). Lanza InvalidData si el
    backup no existe o no es una biblioteca válida.
    """
    base = os.path.basename(str(filename or ''))
    if base not in {b['file'] for b in list_backups()}:
        raise InvalidData('backup no encontrado')

    data = json.loads(_read_backup_bytes(os.path.join(BACKUP_DIR, base)))
    validate(data)
    data = migrate(data)
    if _legacy_enabled():
        data = _rebuild_legacy_maps(data)
    ts = int(time.time())
    data['savedAt'] = ts

    with _lock:
        make_backup('pre-restauracion')
        tmp = DATA_FILE + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, DATA_FILE)
    log(f'biblioteca restaurada desde {base}', 'DATA')
    return {'games': len(data.get('games') or []), 'savedAt': ts}


def _disk_saved_at():
    """`savedAt` que hay ahora mismo en disco (0 si no hay o es ilegible)."""
    try:
        with open(DATA_FILE, 'r', encoding='utf-8') as f:
            return int(json.load(f).get('savedAt') or 0)
    except Exception:
        return 0


def write(data, base_saved_at=None):
    """Valida, respalda y escribe de forma atómica.

    Si `base_saved_at` viene informado y en disco hay una versión más nueva
    (otra pestaña guardó entre medias), lanza StaleWrite y NO escribe nada, para
    no pisar cambios ajenos. Devuelve {'games': n, 'savedAt': ts}.
    """
    validate(data)
    data = migrate(data)
    if _legacy_enabled():
        data = _rebuild_legacy_maps(data)
    ts = int(time.time())
    data['savedAt'] = ts

    with _lock:
        # Comprobación de conflicto y escritura, juntas bajo el lock (sin TOCTOU).
        if base_saved_at is not None:
            current = _disk_saved_at()
            if current and int(base_saved_at) < current:
                raise StaleWrite(current)
        # Backup previo sólo si el contenido cambia de forma significativa
        _maybe_backup(data)
        tmp = DATA_FILE + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, DATA_FILE)
    return {'games': len(data.get('games') or []), 'savedAt': ts}


_last_backup_ts = 0.0


def _maybe_backup(new_data):
    """Un backup como mucho cada 10 minutos, y siempre si se pierden juegos."""
    global _last_backup_ts
    now = time.time()
    reason = None
    try:
        if os.path.exists(DATA_FILE):
            with open(DATA_FILE, 'r', encoding='utf-8') as f:
                old = json.load(f)
            old_n = len(old.get('games') or [])
            new_n = len(new_data.get('games') or [])
            # Caída brusca del número de juegos: respaldar SIEMPRE antes de escribir.
            if new_n < old_n * 0.9:
                reason = 'pre-borrado'
    except Exception:
        pass
    if reason is None and now - _last_backup_ts > 600:
        reason = 'auto'
    if reason:
        make_backup(reason)
        _last_backup_ts = now
