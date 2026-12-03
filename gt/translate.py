"""Traducción EN→ES con varios proveedores y caché persistente.

Por qué hay más de un proveedor: MyMemory anónimo permite unos 5.000
caracteres al día. Con una biblioteca de cientos de juegos ese cupo se agota
enseguida y antes la app devolvía el texto en inglés sin avisar. Ahora:

  1. MyMemory  (gratis; con `translate_email` en config.json sube a 50.000/día)
  2. Google    (endpoint público de traducción, sin clave)

Si TODOS fallan se devuelve `ok=False` para que quien llame sepa que el texto
sigue en inglés y no pise una traducción buena que ya tuviera guardada.
"""
import json
import os
import re
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from .config import CACHE_DIR, load_config
from .log import log

CACHE_FILE = os.path.join(CACHE_DIR, 'translations.json')
CHUNK_LEN = 500          # mismo tamaño que antes: la caché existente sigue valiendo
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36'

_ssl_ctx = ssl.create_default_context()
_lock = threading.Lock()
_cache = None
_dirty = False
_last_flush = 0.0

# Un proveedor que falla se aparta un rato para no reintentar en cada juego.
_cooldown = {}
COOLDOWN_SECONDS = 900


# ── Caché ─────────────────────────────────────────────────────────────────────

def _load():
    global _cache
    if _cache is not None:
        return _cache
    try:
        with open(CACHE_FILE, 'r', encoding='utf-8') as f:
            _cache = json.load(f)
        if not isinstance(_cache, dict):
            _cache = {}
        log(f'{len(_cache)} traducciones en caché', 'TRANSLATE')
    except Exception:
        _cache = {}
    return _cache


def flush(force=False):
    """Vuelca la caché a disco (como mucho cada 20 s salvo force=True)."""
    global _dirty, _last_flush
    with _lock:
        if not _dirty:
            return
        if not force and time.time() - _last_flush < 20:
            return
        try:
            tmp = CACHE_FILE + '.tmp'
            with open(tmp, 'w', encoding='utf-8') as f:
                json.dump(_load(), f, ensure_ascii=False)
            os.replace(tmp, CACHE_FILE)
            _dirty = False
            _last_flush = time.time()
        except Exception as e:
            log(f'no se pudo guardar la caché: {e}', 'TRANSLATE')


def cache_size():
    with _lock:
        return len(_load())


# ── Detección de idioma (heurística, suficiente para esto) ───────────────────

_EN_WORDS = re.compile(
    r'\b(the|and|of|in|is|to|that|you|with|your|for|this|are|on|from|as|by|at|'
    r'his|her|their|its|was|were|has|have|been|but|not|can|will|who|which|when|'
    r'where|world|game|player|story|must|help|battle|fight|through|against|'
    r'across|new|first|while|during|between|into|over|after|before|about)\b', re.I)

_ES_WORDS = re.compile(
    r'\b(el|la|los|las|un|una|de|del|que|en|es|con|por|para|su|sus|se|al|lo|'
    r'como|más|pero|este|esta|todo|cuando|donde|mundo|juego|jugador|historia|'
    r'debe|ayuda|batalla|través|contra|nuevo|primero|mientras|entre|sobre)\b', re.I)


def looks_english(text):
    """True si el texto parece seguir en inglés."""
    if not text:
        return False
    en = len(_EN_WORDS.findall(text))
    es = len(_ES_WORDS.findall(text))
    return en > 3 and en > es


# ── Proveedores ───────────────────────────────────────────────────────────────

def _get(url, timeout=12):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'application/json'})
    with urllib.request.urlopen(req, context=_ssl_ctx, timeout=timeout) as r:
        return r.read()


def _mymemory(chunk):
    """API gratuita. Con email en config.json el cupo diario es 10x mayor."""
    params = {'q': chunk, 'langpair': 'en|es'}
    email = (load_config().get('translate_email') or '').strip()
    if email:
        params['de'] = email
    url = 'https://api.mymemory.translated.net/get?' + urllib.parse.urlencode(params)
    d = json.loads(_get(url))
    status = d.get('responseStatus', 0)
    text = (d.get('responseData') or {}).get('translatedText', '') or ''

    # MyMemory avisa del cupo agotado dentro del propio texto de respuesta
    if status == 429 or 'MYMEMORY WARNING' in text.upper() or 'QUOTA' in text.upper():
        raise RuntimeError('cupo diario agotado')
    if str(status) != '200' or not text:
        raise RuntimeError(f'respuesta inesperada (status {status})')
    return text


def _google(chunk):
    """Endpoint público de Google Traductor. Sin clave y sin cupo práctico."""
    url = ('https://translate.googleapis.com/translate_a/single'
           '?client=gtx&sl=en&tl=es&dt=t&q=' + urllib.parse.quote(chunk))
    d = json.loads(_get(url))
    if not d or not d[0]:
        raise RuntimeError('respuesta vacía')
    text = ''.join(seg[0] for seg in d[0] if seg and seg[0])
    if not text:
        raise RuntimeError('sin texto')
    return text


PROVIDERS = (('mymemory', _mymemory), ('google', _google))


def _available(name):
    until = _cooldown.get(name, 0)
    return time.time() >= until


def _pause_provider(name, seconds=COOLDOWN_SECONDS):
    _cooldown[name] = time.time() + seconds
    log(f'{name} en pausa {seconds // 60} min', 'TRANSLATE')


# ── API pública ───────────────────────────────────────────────────────────────

def translate_summary(text):
    """Traduce al español. Devuelve (texto, ok).

    `ok=False` significa que no se pudo traducir y el texto sigue en inglés.
    """
    global _dirty
    if not text:
        return text, True

    chunk = text[:CHUNK_LEN]
    suffix = '...' if len(text) > CHUNK_LEN else ''

    with _lock:
        cached = _load().get(chunk)
    if cached:
        return cached + suffix, True

    errors = []
    for name, fn in PROVIDERS:
        if not _available(name):
            continue
        try:
            result = fn(chunk)
            if looks_english(result) and looks_english(chunk):
                # Devolvió el original sin traducir: no lo damos por bueno
                raise RuntimeError('devolvió el texto sin traducir')
            with _lock:
                _load()[chunk] = result
                _dirty = True
            flush()
            return result + suffix, True
        except Exception as e:
            errors.append(f'{name}: {e}')
            # Cupo agotado o bloqueo: apartamos ese proveedor un rato
            msg = str(e).lower()
            if 'cupo' in msg or '429' in msg or 'quota' in msg or '403' in msg:
                _pause_provider(name)

    log('no se pudo traducir — ' + ' | '.join(errors), 'TRANSLATE')
    return text, False


def status():
    """Estado de los proveedores, para /api/version."""
    return {
        'cached': cache_size(),
        'providers': {name: ('ok' if _available(name) else 'en pausa') for name, _ in PROVIDERS},
    }
