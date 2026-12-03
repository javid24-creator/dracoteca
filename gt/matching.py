"""Limpieza de nombres y puntuación de coincidencias.

Estas funciones deciden qué resultado de IGDB / HowLongToBeat corresponde a
cada juego de la biblioteca. Es la parte que más silenciosamente falla, así
que vive aislada y con tests (tests/test_matching.py).
"""
import re
import unicodedata

# Sufijos de edición que se recortan al comparar nombres.
EDITION_RE = re.compile(
    r'\s*[-–:]\s*.*(definitive|complete|deluxe|goty|legendary|platinum|premium|'
    r'remastered|ultimate|apex|brutal|komplete|remake|rehydrated|digital|gold|'
    r'edition|collection|bundle|pack|dlc).*',
    flags=re.IGNORECASE
)

HLTB_EDITION_RE = re.compile(
    r'\s*[:\-–]\s*(deluxe|gold|complete|ultimate|definitive|premium|standard|'
    r'goty|game of the year|special|collector|digital|enhanced|remastered|anniversary|'
    r'legendary|royal|champion|director.?s cut|the old hunters)(\s+edition)?|'
    r'\s*(deluxe|gold|complete|ultimate|definitive|premium|standard|goty|special|'
    r'collector|digital|enhanced|remastered|anniversary|legendary)(\s+edition)$',
    re.IGNORECASE
)

# Palabras que penalizan una coincidencia si aparecen en el resultado pero no
# en la búsqueda (evita elegir la "Deluxe Edition" cuando buscas el juego base).
NOISE_WORDS = ['complete', 'deluxe', 'gold', 'ultimate', 'definitive',
               'remastered', 'goty', 'collection', 'bundle', 'edition',
               'dlc', 'pack', 'season', 'pass']


def strip_accents(s):
    return ''.join(c for c in unicodedata.normalize('NFD', str(s))
                   if unicodedata.category(c) != 'Mn')


def clean_name(n):
    """Recorta sufijos de edición y numerales romanos finales. Devuelve minúsculas."""
    c = EDITION_RE.sub('', str(n or '')).strip()
    return re.sub(r'\s+part\s+[IVX]+$', '', c, flags=re.IGNORECASE).strip().lower()


def hltb_base_name(name):
    """Nombre normalizado para buscar en HowLongToBeat (sin acentos ni puntuación)."""
    raw = HLTB_EDITION_RE.sub('', str(name or '')).strip() or str(name or '')
    base = re.sub(r'[^\w\s]', ' ', strip_accents(raw))
    base = re.sub(r'\s+', ' ', base).strip()
    return base or str(name or '')


def word_sim(a, b):
    """Similitud Jaccard entre los conjuntos de palabras de dos cadenas."""
    wa = set(re.findall(r'\w+', str(a or '')))
    wb = set(re.findall(r'\w+', str(b or '')))
    return len(wa & wb) / len(wa | wb) if (wa and wb) else 0.0


def igdb_score(query, result):
    """Puntúa un resultado de IGDB frente al nombre buscado."""
    ql = str(query or '').lower()
    rl = str(result.get('name') or '').lower()
    cq, cr = clean_name(query), clean_name(result.get('name'))
    if rl == ql:
        s = 1000
    elif cr == cq:
        s = 950
    elif cq and cr and (cq in cr or cr in cq):
        s = 800
    else:
        s = int(word_sim(cq, cr) * 700)
    if result.get('cover'):
        s += 30
    return s


def search_best_match(name, results):
    """Elige el mejor resultado de IGDB, o None si no hay ninguno."""
    if not results:
        return None
    return max(results, key=lambda r: igdb_score(name, r))


def hltb_score(base_name, entry_name, main_story=None):
    """Puntúa una entrada de HowLongToBeat frente al nombre base buscado."""
    bn = clean_name(base_name)
    cn = clean_name(entry_name)
    if cn == bn:
        s = 1000
    elif bn and cn and (bn in cn or cn in bn):
        s = 850
    else:
        s = int(word_sim(bn, cn) * 700)
    low_entry = str(entry_name or '').lower()
    low_base  = str(base_name or '').lower()
    for w in NOISE_WORDS:
        if w in low_entry and w not in low_base:
            s -= 80
    if main_story and main_story > 0:
        s += 20
    return s
