"""Cliente de la API de IGDB: token de Twitch, consultas y limitador de tasa."""
import json
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from .config import IGDB_RATE_LIMIT
from .log import log

_ssl_ctx = ssl.create_default_context()
_token = {'value': None, 'expires': 0, 'cid': None}
_token_lock = threading.Lock()


class RateLimiter:
    """Limitador sencillo: como mucho `rate` llamadas por segundo, hilo-seguro."""

    def __init__(self, rate):
        self.interval = 1.0 / max(rate, 0.1)
        self._lock = threading.Lock()
        self._next = 0.0

    def wait(self):
        with self._lock:
            now = time.monotonic()
            if now < self._next:
                time.sleep(self._next - now)
                now = time.monotonic()
            self._next = max(now, self._next) + self.interval


limiter = RateLimiter(IGDB_RATE_LIMIT)


def get_token(cid, cs):
    """Token de aplicación de Twitch, cacheado hasta su expiración."""
    if not cid or not cs:
        return None
    now = time.time()
    with _token_lock:
        if _token['value'] and now < _token['expires'] and _token['cid'] == cid:
            return _token['value']
    try:
        body = urllib.parse.urlencode({
            'client_id': cid, 'client_secret': cs, 'grant_type': 'client_credentials'
        }).encode()
        req = urllib.request.Request(
            'https://id.twitch.tv/oauth2/token', data=body,
            headers={'Content-Type': 'application/x-www-form-urlencoded'}, method='POST')
        with urllib.request.urlopen(req, context=_ssl_ctx, timeout=15) as r:
            d = json.loads(r.read())
        with _token_lock:
            _token['value']   = d.get('access_token')
            _token['expires'] = now + d.get('expires_in', 3600) - 60
            _token['cid']     = cid
        log('token IGDB obtenido', 'TOKEN')
        return _token['value']
    except Exception as e:
        log(f'error de token: {e}', 'TOKEN')
        return None


def query(endpoint, body, cid, cs):
    """POST a /v4/{endpoint}. Devuelve (datos, error)."""
    token = get_token(cid, cs)
    if not token:
        return None, 'No se pudo obtener el token de IGDB'
    try:
        limiter.wait()
        data = body.encode() if isinstance(body, str) else body
        req = urllib.request.Request(
            f'https://api.igdb.com/v4/{endpoint}', data=data,
            headers={
                'Client-ID': cid,
                'Authorization': f'Bearer {token}',
                'Content-Type': 'text/plain',
            }, method='POST')
        with urllib.request.urlopen(req, context=_ssl_ctx, timeout=15) as r:
            return json.loads(r.read()), None
    except urllib.error.HTTPError as e:
        detail = ''
        try:
            detail = e.read().decode('utf-8', 'replace')[:200]
        except Exception:
            pass
        return None, f'HTTP {e.code} {e.reason} {detail}'.strip()
    except Exception as e:
        return None, str(e)


DATE_FIELDS = 'release_dates.date,release_dates.date_format'

# date_format de IGDB: 0 día exacto, 1 mes, 2 año, 3-6 trimestre 1-4, 7 por anunciar
_FORMAT = {0: 'day', 1: 'month', 2: 'year', 3: 'q1', 4: 'q2', 5: 'q3', 6: 'q4', 7: 'tbd'}
_RANK = {'day': 0, 'month': 1, 'q1': 2, 'q2': 2, 'q3': 2, 'q4': 2, 'year': 3, 'tbd': 4}


def date_precision(game):
    """Precisión de first_release_date: 'day', 'month', 'q1'…'q4', 'year' o 'tbd'.

    IGDB guarda "2026" como 31-dic-2026 y "Q4 2026" igual: sin esto parecen
    fechas exactas. Se mira la entrada de release_dates con esa misma fecha y
    se queda la más precisa. None si no hay datos (se trata como exacta).
    """
    first = game.get('first_release_date')
    if not first:
        return None
    found = [_FORMAT.get(r.get('date_format', r.get('category'))) for r in (game.get('release_dates') or [])
             if r.get('date') == first]
    found = [f for f in found if f]
    return min(found, key=lambda f: _RANK[f]) if found else None


def release_info(ids, cid, cs):
    """{igdbId: {'releaseDate', 'datePrecision'}} de varios juegos (para tener
    al día las fechas de tus deseados: se retrasan a menudo)."""
    ids = [int(i) for i in ids if str(i).isdigit()][:100]
    if not ids:
        return {}, None
    res, err = query('games', f'fields id,first_release_date,{DATE_FIELDS}; '
                              f'where id = ({",".join(map(str, ids))}); limit {len(ids)};', cid, cs)
    if err:
        return None, err
    return {g['id']: {'releaseDate': g.get('first_release_date') or None,
                      'datePrecision': date_precision(g)} for g in (res or [])}, None


GAME_FIELDS = (f'fields name,cover.image_id,summary,genres.name,first_release_date,{DATE_FIELDS},'
               'screenshots.image_id,url,id,franchises.name,collections.name,'
               'involved_companies.developer,involved_companies.publisher,'
               'involved_companies.company.name,'
               'similar_games.id,similar_games.name,similar_games.cover.image_id,'
               'aggregated_rating,aggregated_rating_count,rating,rating_count;')


def search_games(name, cid, cs, limit=15):
    clean = ''.join(c for c in str(name or '') if c not in '"\'()')
    return query('games', f'search "{clean}"; {GAME_FIELDS} limit {limit};', cid, cs)


def game_by_id(game_id, cid, cs):
    return query('games', f'{GAME_FIELDS} where id = {int(game_id)};', cid, cs)


# Campos propios de las recomendaciones (sin duplicados: repetir un campo
# que ya está en la lista puede hacer que IGDB rechace la consulta).
REC_FIELDS = ('fields id,name,summary,url,cover.image_id,first_release_date,'
              'genres.name,aggregated_rating,aggregated_rating_count,'
              'rating,rating_count,involved_companies.developer,'
              'involved_companies.publisher,involved_companies.company.name;')


def recommend(genre_ids, exclude_ids, cid, cs, limit=24, min_rating=75):
    """Juegos bien valorados de los géneros dados.

    Se consulta UN GÉNERO POR PETICIÓN y luego se mezclan los resultados.

    OJO con la sintaxis, que ya nos ha mordido dos veces:
      · `genres = (a,b)`  → pide que el juego tenga TODOS esos géneros.
      · `genres = 25`     → compara el array con un escalar: NUNCA coincide,
                            y IGDB no da error, simplemente devuelve 0 filas.
      · `genres = (25)`   → "contiene 25". Esta es la buena, y con un solo
                            id entre paréntesis no hay ambigüedad posible.

    Los juegos que ya tienes se descartan después, no dentro de la consulta:
    meter cientos de ids la hacía enorme y frágil.

    Devuelve (resultados, error, diagnóstico) — el diagnóstico dice cuántos
    salieron por género, para poder explicar un resultado vacío.
    """
    if not genre_ids:
        return None, 'sin géneros de referencia', []

    fetch = max(int(limit), 20)
    strict = int(min_rating)
    relaxed = max(strict - 15, 60)

    # De más exigente a menos. Se para en cuanto un nivel da resultados.
    # El último no pone ninguna condición extra: si ni así aparece nada, el
    # problema está en el filtro de género y el diagnóstico lo dejará claro.
    niveles = [
        (f'cover != null & aggregated_rating >= {strict} & aggregated_rating_count >= 3', 'aggregated_rating'),
        (f'cover != null & aggregated_rating >= {relaxed}',                               'aggregated_rating'),
        ('cover != null & rating >= 70 & rating_count >= 20',                             'rating'),
        ('cover != null',                                                                 'rating'),
    ]

    encontrados = {}      # id -> juego (deduplica entre géneros)
    diag, last_err = [], None

    for gid in [int(g) for g in genre_ids[:5]]:
        for nivel, (cond, sort) in enumerate(niveles, 1):
            body = (f'{REC_FIELDS} '
                    f'where genres = ({gid}) & {cond}; '
                    f'sort {sort} desc; limit {fetch};')
            results, err = query('games', body, cid, cs)
            if err:
                last_err = err
                diag.append(f'género {gid}: error ({err[:60]})')
                continue
            if results:
                for g in results:
                    encontrados.setdefault(g.get('id'), g)
                diag.append(f'género {gid}: {len(results)} (nivel {nivel})')
                break
        else:
            diag.append(f'género {gid}: 0')

    if encontrados:
        log(f'{len(encontrados)} candidatos · ' + ' | '.join(diag), 'RECO')
        # Los mejor valorados primero
        ordenados = sorted(encontrados.values(),
                           key=lambda g: (g.get('aggregated_rating') or g.get('rating') or 0),
                           reverse=True)
        return ordenados, None, diag

    log('sin candidatos · ' + ' | '.join(diag), 'RECO')
    if last_err and not any(':' in d and 'error' not in d for d in diag):
        return None, last_err, diag
    return [], None, diag


UPCOMING_FIELDS = ('fields id,name,summary,url,cover.image_id,first_release_date,'
                   f'genres.name,hypes,{DATE_FIELDS};')


def upcoming(genre_ids, cid, cs, limit=24, by_hype=False):
    """Juegos aún sin salir (first_release_date > ahora), ordenados por fecha.

    Con géneros: uno por petición y se mezclan (como en recommend). Sin géneros:
    los más esperados (hypes) que estén por salir; con by_hype se devuelven en ese
    orden (el más esperado primero) en vez de por fecha. Devuelve (resultados, error).
    """
    now = int(time.time())
    if genre_ids and not by_hype:
        found = {}
        last_err = None
        for gid in [int(g) for g in genre_ids[:5]]:
            body = (f'{UPCOMING_FIELDS} where first_release_date > {now} & '
                    f'cover != null & genres = ({gid}); sort first_release_date asc; limit {limit};')
            results, err = query('games', body, cid, cs)
            if err:
                last_err = err
                continue
            for g in (results or []):
                found.setdefault(g.get('id'), g)
        if not found and last_err:
            return None, last_err
        ordered = sorted(found.values(), key=lambda g: g.get('first_release_date') or 0)
        return ordered[:limit], None

    body = (f'{UPCOMING_FIELDS} where first_release_date > {now} & cover != null & '
            f'hypes != null; sort hypes desc; limit {limit};')
    results, err = query('games', body, cid, cs)
    if err:
        return None, err
    if by_hype:
        return list(results or []), None
    ordered = sorted(results or [], key=lambda g: g.get('first_release_date') or 0)
    return ordered, None


RECENT_DAYS = 90           # "recién salidos": lo de los últimos 3 meses
RECENT_LIMIT = 48          # los más relevantes (hypes) de ese periodo
SOON_DAYS = 90             # ventana en la que se buscan también los menos esperados


def calendar(cid, cs, limit=40, now=None):
    """Calendario de lanzamientos relevantes. Devuelve (recientes, próximos, error).

    · recientes: salieron en los últimos RECENT_DAYS días; los más esperados
      (hypes) primero se eligen, pero se devuelven del más nuevo al más viejo.
    · próximos: los más esperados en general MÁS los más esperados de los
      próximos SOON_DAYS días (si no, los gigantes de dentro de un año tapan lo
      que sale este mes), ordenados por fecha: lo más cercano primero.
    Las ediciones (version_parent) se descartan.
    """
    now = int(now if now is not None else time.time())
    base = f'{UPCOMING_FIELDS} where cover != null & version_parent = null & hypes != null'
    recent_q = (f'{base} & first_release_date >= {now - RECENT_DAYS * 86400} & '
                f'first_release_date <= {now}; sort hypes desc; limit {RECENT_LIMIT};')
    soon_q = (f'{base} & first_release_date > {now} & '
              f'first_release_date <= {now + SOON_DAYS * 86400}; sort hypes desc; limit 30;')
    top_q = f'{base} & first_release_date > {now}; sort hypes desc; limit {limit};'

    recent, err_r = query('games', recent_q, cid, cs)
    soon, err_s = query('games', soon_q, cid, cs)
    top, err_t = query('games', top_q, cid, cs)
    if err_r and err_s and err_t:
        return None, None, err_t

    upcoming = {}
    for g in (soon or []) + (top or []):
        upcoming.setdefault(g.get('id'), g)
    recent_sorted = sorted(recent or [], key=lambda g: g.get('first_release_date') or 0, reverse=True)
    upcoming_sorted = sorted(upcoming.values(), key=lambda g: g.get('first_release_date') or 0)
    return recent_sorted, upcoming_sorted, None


def genres_catalog(cid, cs):
    """Catálogo id→nombre de géneros (para traducir nombres a ids)."""
    return query('genres', 'fields id,name; limit 100;', cid, cs)


def search_games_light(name, cid, cs, limit=8):
    """Consulta mínima para lotes de portadas (menos campos = más rápida)."""
    clean = ''.join(c for c in str(name or '') if c not in '"\'()')
    return query('games', f'search "{clean}"; fields name,cover.image_id,id; limit {limit};', cid, cs)
