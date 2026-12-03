"""Sincronización de logros/trofeos: Steam, PlayStation (NPSSO) y Xbox (OpenXBL).

Cada plataforma se reduce al mismo formato de "título":

    {'src': 'steam'|'psn'|'xbox', 'id': str, 'name': str,
     'platforms': ['pc'|'ps3'|'ps4'|'ps5'|'xbox'…],
     'earned': int, 'total': int, 'pct': int,
     'platinum': bool,      # PSN: platino ganado
     'complete': bool}      # 100 % de logros/trofeos

El emparejado con la biblioteca lo hace el navegador (es quien conoce los
juegos y sus marcas manuales). Aquí sólo se habla con cada API.

Credenciales: config.json → "achievements". Nunca se devuelven al navegador.

  · Steam: API oficial (clave en steamcommunity.com/dev/apikey) + SteamID64 o
    nombre personalizado. Perfil y "Detalles del juego" en público.
  · PSN:   API móvil de PlayStation (la misma que usa la app oficial). Se
    autentica con el NPSSO de una sesión de navegador; caduca a los ~2 meses.
  · Xbox:  OpenXBL (xbl.io), una API de terceros con clave gratuita. Una sola
    petición trae todos los juegos con su progreso.
"""
import base64
import json
import os
import re
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from .config import CACHE_DIR, DATA_DIR, load_config
from .igdb import RateLimiter
from .log import log

_ssl = ssl.create_default_context()
UA = 'Dracoteca/1 (uso local)'


class AchError(Exception):
    """Error presentable al usuario (en español, sin trazas)."""


# ── HTTP ──────────────────────────────────────────────────────────────────────

def _request(url, headers=None, data=None, method=None, timeout=20, opener=None):
    req = urllib.request.Request(url, data=data, method=method,
                                 headers={'User-Agent': UA, **(headers or {})})
    op = opener.open if opener else (lambda r, timeout: urllib.request.urlopen(r, context=_ssl, timeout=timeout))
    with op(req, timeout=timeout) as r:
        return r.read()


def _get_json(url, headers=None, timeout=20):
    return json.loads(_request(url, headers, timeout=timeout) or b'{}')


def _http_detail(e):
    try:
        return e.read().decode('utf-8', 'replace')[:200]
    except Exception:
        return ''


def clean_name(name):
    """Quita ™ ® © y espacios sobrantes de un título."""
    return re.sub(r'\s+', ' ', re.sub(r'[™®©]', '', str(name or ''))).strip()


def https(url):
    """Imágenes: fuerza https (el CSP de la app no admite http)."""
    u = str(url or '').strip()
    if u.startswith('//'):
        u = 'https:' + u
    return 'https://' + u[7:] if u.startswith('http://') else (u if u.startswith('https://') else None)


def _title(src, tid, name, platforms, earned, total, pct=None, platinum=False, complete=None,
           icon=None, last=None, **extra):
    earned, total = int(earned or 0), int(total or 0)
    if pct is None:
        pct = round(earned * 100 / total) if total else 0
    pct = int(pct)
    if complete is None:
        complete = total > 0 and earned >= total
    return {'src': src, 'id': str(tid), 'name': clean_name(name),
            'platforms': [p for p in platforms if p], 'earned': earned,
            'total': total, 'pct': pct, 'platinum': bool(platinum),
            'complete': bool(complete), 'icon': https(icon), 'last': last or None,
            **{k: v for k, v in extra.items() if v is not None}}


# ── Almacén de trofeos (separado de la biblioteca) ────────────────────────────
# Cada sincronización sustituye la lista de SU plataforma en data/trophies.json.
# La biblioteca (userdata.json) no se toca nunca desde aquí.
TROPHIES_FILE = os.path.join(DATA_DIR, 'trophies.json')
_store_lock = threading.Lock()


def load_trophies():
    try:
        with open(TROPHIES_FILE, 'r', encoding='utf-8') as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def save_trophies(platform, titles, extra=None):
    """`extra`: datos de la cuenta que hacen falta para el detalle (xuid, steamid)."""
    with _store_lock:
        d = load_trophies()
        d[platform] = {'syncedAt': int(time.time()), 'titles': titles, **(extra or {})}
        tmp = TROPHIES_FILE + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(d, f, ensure_ascii=False)
        os.replace(tmp, TROPHIES_FILE)
        return d


# ── Config ────────────────────────────────────────────────────────────────────

def ach_config():
    cfg = load_config().get('achievements')
    return cfg if isinstance(cfg, dict) else {}


def status():
    """Qué está configurado (sin revelar claves)."""
    c = ach_config()
    st, ps, xb = c.get('steam') or {}, c.get('psn') or {}, c.get('xbox') or {}
    return {
        'steam': {'configured': bool(st.get('api_key') and st.get('steam_id')),
                  'steamId': st.get('steam_id') or ''},
        'psn':   {'configured': bool(ps.get('npsso'))},
        'xbox':  {'configured': bool(xb.get('openxbl_key'))},
    }


def parse_npsso(raw):
    """Acepta el NPSSO solo o el JSON entero de /api/v1/ssocookie."""
    s = str(raw or '').strip()
    if s.startswith('{'):
        try:
            s = str(json.loads(s).get('npsso') or '')
        except Exception:
            return ''
    return s.strip().strip('"')


def parse_steam_id(raw):
    """SteamID64, URL de perfil o nombre personalizado → (steamid64|None, vanity|None)."""
    s = str(raw or '').strip().rstrip('/')
    m = re.search(r'/profiles/(\d{17})', s)
    if m:
        return m.group(1), None
    m = re.search(r'/id/([^/?#]+)', s)
    if m:
        return None, m.group(1)
    if re.fullmatch(r'\d{17}', s):
        return s, None
    return (None, s) if s else (None, None)


# ══════════════════════════════════════════════════════════════════════════════
# Steam
# ══════════════════════════════════════════════════════════════════════════════

STEAM_API = 'https://api.steampowered.com'
_steam_limiter = RateLimiter(8)
_STEAM_CACHE = os.path.join(CACHE_DIR, 'steam_achievements.json')
_steam_cache_lock = threading.Lock()


def _steam_load_cache():
    try:
        with open(_STEAM_CACHE, 'r', encoding='utf-8') as f:
            d = json.load(f)
            return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _steam_save_cache(cache):
    tmp = _STEAM_CACHE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(cache, f)
    os.replace(tmp, _STEAM_CACHE)


def _steam_call(path, params):
    _steam_limiter.wait()
    url = f'{STEAM_API}/{path}?' + urllib.parse.urlencode(params)
    return _get_json(url)


def steam_resolve(api_key, raw_id):
    sid, vanity = parse_steam_id(raw_id)
    if sid:
        return sid
    if not vanity:
        raise AchError('Falta tu SteamID (o el nombre de tu URL de perfil).')
    d = _steam_call('ISteamUser/ResolveVanityURL/v1/', {'key': api_key, 'vanityurl': vanity})
    r = d.get('response') or {}
    if r.get('success') != 1:
        raise AchError(f'No encontré el perfil de Steam «{vanity}».')
    return r['steamid']


class _SteamPrivate(Exception):
    pass


def _steam_game_achievements(api_key, steamid, appid):
    """(ganados, total) de un juego. (0, 0) si no tiene logros."""
    try:
        d = _steam_call('ISteamUserStats/GetPlayerAchievements/v1/',
                        {'key': api_key, 'steamid': steamid, 'appid': appid})
    except urllib.error.HTTPError as e:
        if e.code == 400:                 # "Requested app has no stats"
            return 0, 0
        if e.code == 403:                 # "Profile is not public": NO se cachea
            raise _SteamPrivate()
        raise
    ps = d.get('playerstats') or {}
    ach = ps.get('achievements') or []
    return sum(1 for a in ach if a.get('achieved')), len(ach)


STEAM_ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/'


def steam_assets(appids):
    """Rutas reales de las imágenes de la tienda: {appid: {header, cover, storeName}}.

    Los juegos nuevos guardan sus imágenes en rutas con hash
    (…/apps/ID/<hash>/library_capsule.jpg), así que la ruta fija
    …/apps/ID/header.jpg da 404. IStoreBrowseService/GetItems devuelve la ruta
    buena de muchos juegos por llamada y no necesita clave. Si falla, se sigue
    sin imágenes (no es motivo para que falle la sincronización).
    """
    out = {}
    ids = [str(a) for a in appids if str(a).isdigit()]
    for i in range(0, len(ids), 50):
        chunk = ids[i:i + 50]
        q = json.dumps({'ids': [{'appid': int(a)} for a in chunk],
                        'context': {'language': 'spanish', 'country_code': 'CO'},
                        'data_request': {'include_assets': True}})
        try:
            d = _get_json(f'{STEAM_API}/IStoreBrowseService/GetItems/v1/?'
                          + urllib.parse.urlencode({'input_json': q}))
        except Exception as e:
            log(f'steam: imágenes no disponibles: {e}', 'ACH')
            continue
        for it in (d.get('response') or {}).get('store_items') or []:
            a = it.get('assets') or {}
            fmt = a.get('asset_url_format') or ''
            url = (lambda f: STEAM_ASSETS + fmt.replace('${FILENAME}', f) if f and '${FILENAME}' in fmt else None)
            out[str(it.get('appid'))] = {
                'header': url(a.get('header')),
                'cover': url(a.get('library_capsule_2x') or a.get('library_capsule')),
                'storeName': clean_name(it.get('name')) if it.get('name') else None,
            }
    return out


def steam_sync(api_key=None, steam_id=None, progress=None):
    c = ach_config().get('steam') or {}
    api_key = (api_key or c.get('api_key') or '').strip()
    steam_id = (steam_id or c.get('steam_id') or '').strip()
    if not api_key:
        raise AchError('Falta la clave de la API de Steam.')
    try:
        sid = steam_resolve(api_key, steam_id)
        d = _steam_call('IPlayerService/GetOwnedGames/v1/', {
            'key': api_key, 'steamid': sid, 'include_appinfo': 1,
            'include_played_free_games': 1, 'format': 'json'})
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise AchError('Steam rechazó la clave de la API (¿está bien copiada?).')
        raise AchError(f'Steam respondió HTTP {e.code}.')
    except AchError:
        raise
    except Exception as e:
        raise AchError(f'No se pudo contactar con Steam: {e}')

    games = (d.get('response') or {}).get('games')
    if games is None:
        raise AchError('Steam no devolvió juegos: pon tu perfil y «Detalles del juego» en Público '
                       '(Perfil → Editar perfil → Configuración de privacidad).')

    # Sólo los jugados y con estadísticas visibles. La caché evita volver a
    # preguntar por juegos cuyo tiempo de juego no ha cambiado.
    todo = [g for g in games if (g.get('playtime_forever') or 0) > 0
            and g.get('has_community_visible_stats', True)]
    with _steam_cache_lock:
        all_cache = _steam_load_cache()
    cache = all_cache.setdefault(sid, {})
    titles, errors = [], 0

    def one(g):
        appid = str(g['appid'])
        pt = g.get('playtime_forever') or 0
        hit = cache.get(appid)
        if hit and hit.get('pt') == pt:
            return g, hit['e'], hit['t'], False
        e, t = _steam_game_achievements(api_key, sid, appid)
        return g, e, t, True

    fetched, private = 0, 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for fut in [pool.submit(one, g) for g in todo]:
            try:
                g, e, t, fresh = fut.result()
            except _SteamPrivate:
                private += 1
                continue
            except Exception as ex:
                errors += 1
                log(f'steam: {ex}', 'ACH')
                continue
            cache[str(g['appid'])] = {'pt': g.get('playtime_forever') or 0, 'e': e, 't': t}
            fetched += fresh
            if t:
                rt = g.get('rtime_last_played') or 0
                titles.append(_title(
                    'steam', g['appid'], g.get('name'), ['pc'], e, t,
                    icon=f"https://cdn.cloudflare.steamstatic.com/steam/apps/{g['appid']}/header.jpg",
                    last=time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(rt)) if rt else None))

    with _steam_cache_lock:
        try:
            _steam_save_cache(all_cache)
        except Exception as ex:
            log(f'steam: no se pudo guardar la caché: {ex}', 'ACH')

    assets = steam_assets([t['id'] for t in titles])
    for t in titles:
        a = assets.get(t['id'])
        if a:
            t['icon'] = a.get('header') or t['icon']
            if a.get('cover'):
                t['cover'] = a['cover']
            if a.get('storeName') and a['storeName'] != t['name']:
                t['storeName'] = a['storeName']

    if private and not titles:
        raise AchError('Steam no deja ver tus logros: pon «Detalles del juego» en Público '
                       '(Perfil → Editar perfil → Configuración de privacidad).')
    errors += private

    log(f'steam: {len(games)} juegos, {len(todo)} jugados, {fetched} consultados, '
        f'{len(titles)} con logros, {errors} errores', 'ACH')
    # Tiempo jugado de cada juego (sólo para mostrar horas en los juegos que ya
    # tienes en la biblioteca: no añade nada a ella).
    playtime = [{'id': str(g['appid']), 'name': clean_name(g.get('name')), 'min': int(g.get('playtime_forever') or 0)}
                for g in games if (g.get('playtime_forever') or 0) > 0 and g.get('name')]
    return {'titles': titles, 'owned': len(games), 'checked': len(todo), 'errors': errors,
            'steamid': sid, 'playtime': playtime}


# ══════════════════════════════════════════════════════════════════════════════
# PlayStation (NPSSO)
# ══════════════════════════════════════════════════════════════════════════════

PSN_AUTH = 'https://ca.account.sony.com/api/authz/v3/oauth'
PSN_CLIENT_ID = '09515159-7237-4370-9b40-3806e67c0891'
PSN_CLIENT_SECRET = 'ucPjka5tntB2KqsP'
PSN_REDIRECT = 'com.scee.psxandroid.scecompcall://redirect'
PSN_SCOPE = 'psn:mobile.v2.core psn:clientapp'
PSN_TROPHY = 'https://m.np.playstation.com/api/trophy/v1'
PSN_PLATFORMS = {'PS5': 'ps5', 'PS4': 'ps4', 'PS3': 'ps3', 'PSVITA': None, 'PSPC': 'pc'}

_psn_token = {'value': None, 'expires': 0, 'npsso': None}
_psn_lock = threading.Lock()


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None                        # queremos leer el Location, no seguirlo


def _psn_code(npsso):
    qs = urllib.parse.urlencode({
        'access_type': 'offline', 'client_id': PSN_CLIENT_ID,
        'redirect_uri': PSN_REDIRECT, 'response_type': 'code', 'scope': PSN_SCOPE})
    opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=_ssl))
    location = ''
    try:
        _request(f'{PSN_AUTH}/authorize?{qs}', {'Cookie': f'npsso={npsso}'}, opener=opener)
    except urllib.error.HTTPError as e:
        location = e.headers.get('Location') or ''
    q = urllib.parse.parse_qs(urllib.parse.urlparse(location).query)
    code = (q.get('code') or [None])[0]
    if not code:
        raise AchError('El NPSSO no es válido o caducó. Inicia sesión en playstation.com y '
                       'vuelve a copiarlo desde ca.account.sony.com/api/v1/ssocookie.')
    return code


_psn_login_lock = threading.Lock()     # un solo inicio de sesión a la vez


def psn_access_token(npsso):
    with _psn_login_lock:
        return _psn_access_token(npsso)


def _psn_access_token(npsso):
    now = time.time()
    with _psn_lock:
        if _psn_token['value'] and now < _psn_token['expires'] and _psn_token['npsso'] == npsso:
            return _psn_token['value']
    code = _psn_code(npsso)
    basic = base64.b64encode(f'{PSN_CLIENT_ID}:{PSN_CLIENT_SECRET}'.encode()).decode()
    body = urllib.parse.urlencode({'code': code, 'redirect_uri': PSN_REDIRECT,
                                   'grant_type': 'authorization_code',
                                   'token_format': 'jwt'}).encode()
    try:
        raw = _request(f'{PSN_AUTH}/token', {
            'Authorization': f'Basic {basic}',
            'Content-Type': 'application/x-www-form-urlencoded'}, data=body, method='POST')
    except urllib.error.HTTPError as e:
        raise AchError(f'PlayStation rechazó el inicio de sesión (HTTP {e.code}).')
    d = json.loads(raw)
    with _psn_lock:
        _psn_token.update(value=d['access_token'], npsso=npsso,
                          expires=now + int(d.get('expires_in') or 3600) - 60)
    log('token PSN obtenido', 'ACH')
    return _psn_token['value']


def psn_title(t):
    earned_by = t.get('earnedTrophies') or {}
    defined_by = t.get('definedTrophies') or {}
    plats = [PSN_PLATFORMS.get(p.strip()) for p in str(t.get('trophyTitlePlatform') or '').split(',')]
    progress = int(t.get('progress') or 0)
    return _title('psn', t.get('npCommunicationId'), t.get('trophyTitleName'), plats,
                  sum(int(v or 0) for v in earned_by.values()),
                  sum(int(v or 0) for v in defined_by.values()),
                  pct=progress,
                  platinum=int(earned_by.get('platinum') or 0) > 0,
                  complete=progress >= 100,
                  icon=t.get('trophyTitleIconUrl'),
                  last=t.get('lastUpdatedDateTime'),
                  svc=t.get('npServiceName'))           # 'trophy' (PS3/PS4) | 'trophy2' (PS5)


PSN_GROUPS_CACHE = os.path.join(CACHE_DIR, 'psn_groups.json')


def _count(d):
    return sum(int(v or 0) for v in (d or {}).values())


def psn_groups_merge(defined, mine):
    """Une las dos respuestas de trophyGroups (definición + tu progreso) en
    [{'id': 'default'|'001'…, 'name', 'earned', 'total', 'plat': bool, 'platGot': bool}].
    'default' es el juego base; el resto, DLC, Nueva partida+, packs… Pura."""
    got = {g.get('trophyGroupId'): g.get('earnedTrophies') or {} for g in (mine or {}).get('trophyGroups') or []}
    out = []
    for g in (defined or {}).get('trophyGroups') or []:
        gid = str(g.get('trophyGroupId') or '')
        dt, et = g.get('definedTrophies') or {}, got.get(gid) or {}
        out.append({'id': gid, 'name': clean_name(g.get('trophyGroupName')) or gid,
                    'earned': _count(et), 'total': _count(dt),
                    'plat': int(dt.get('platinum') or 0) > 0,
                    'platGot': int(et.get('platinum') or 0) > 0})
    return out


def psn_groups(token, raw_titles):
    """Progreso por grupo de los juegos que tienen DLC/expansiones. Dos
    peticiones por juego, así que se guarda en caché y sólo se repite si
    ganaste algo nuevo en él (o cambió su lista de trofeos). Si falla, se
    sigue sin el desglose. Devuelve {npCommunicationId: [grupos]}."""
    try:
        with open(PSN_GROUPS_CACHE, 'r', encoding='utf-8') as f:
            cache = json.load(f)
    except Exception:
        cache = {}
    hdr = {'Authorization': f'Bearer {token}', 'Accept-Language': 'es-ES'}
    out, fails = {}, 0
    for t in raw_titles:
        cid = t.get('npCommunicationId')
        if not cid or not t.get('hasTrophyGroups'):
            continue
        stamp = f"{t.get('trophySetVersion')}|{t.get('lastUpdatedDateTime')}"
        hit = cache.get(cid)
        if hit and hit.get('stamp') == stamp:
            out[cid] = hit['groups']
            continue
        if fails >= 3:                             # no insistir si la ruta no responde
            if hit:
                out[cid] = hit['groups']
            continue
        svc = t.get('npServiceName') or 'trophy'
        q = f"{urllib.parse.quote(cid)}/trophyGroups?npServiceName={svc}"
        try:
            groups = psn_groups_merge(_get_json(f'{PSN_TROPHY}/npCommunicationIds/{q}', hdr),
                                      _get_json(f'{PSN_TROPHY}/users/me/npCommunicationIds/{q}', hdr))
        except Exception as e:
            fails += 1
            log(f'psn: sin grupos de {t.get("trophyTitleName")} ({e})', 'ACH')
            if hit:
                out[cid] = hit['groups']
            continue
        cache[cid] = {'stamp': stamp, 'groups': groups}
        out[cid] = groups
    try:
        with open(PSN_GROUPS_CACHE + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(cache, f, ensure_ascii=False)
        os.replace(PSN_GROUPS_CACHE + '.tmp', PSN_GROUPS_CACHE)
    except Exception:
        pass
    return out


def psn_sync(npsso=None):
    npsso = parse_npsso(npsso or (ach_config().get('psn') or {}).get('npsso'))
    if not npsso:
        raise AchError('Falta el NPSSO de PlayStation.')
    try:
        token = psn_access_token(npsso)
        titles, raw, offset = [], [], 0
        while True:
            d = _get_json(f'{PSN_TROPHY}/users/me/trophyTitles?limit=800&offset={offset}',
                          {'Authorization': f'Bearer {token}', 'Accept-Language': 'es-ES'})
            raw += d.get('trophyTitles') or []
            titles += [psn_title(t) for t in (d.get('trophyTitles') or [])]
            nxt = d.get('nextOffset')
            if not nxt or nxt <= offset:
                break
            offset = nxt
    except urllib.error.HTTPError as e:
        if e.code == 401:
            with _psn_lock:
                _psn_token['value'] = None
            raise AchError('PlayStation cerró la sesión: vuelve a copiar el NPSSO.')
        raise AchError(f'PlayStation respondió HTTP {e.code}: {_http_detail(e)}')
    except AchError:
        raise
    except Exception as e:
        raise AchError(f'No se pudo contactar con PlayStation: {e}')
    groups = psn_groups(token, raw)
    for t in titles:
        if len(groups.get(t['id']) or []) > 1:
            t['groups'] = groups[t['id']]
    playtime = psn_playtime(token)
    log(f'psn: {len(titles)} títulos con trofeos, tiempo de {len(playtime)} juegos', 'ACH')
    return {'titles': titles, 'owned': len(titles), 'checked': len(titles), 'errors': 0,
            'playtime': playtime}


PSN_GAMELIST = 'https://m.np.playstation.com/api/gamelist/v2/users/me/titles'
_ISO_DUR = re.compile(r'P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$')


def iso_minutes(s):
    """'PT228H56M33S' → 13736 minutos. None si no se entiende."""
    m = _ISO_DUR.match(str(s or '').strip())
    if not m or not any(m.groups()):
        return None
    d, h, mi, se = (float(x) if x else 0 for x in m.groups())
    return int(d * 1440 + h * 60 + mi + se / 60)


def psn_playtime(token):
    """Tiempo jugado (PS4/PS5) de la lista de juegos de la cuenta. Sin trofeos
    de por medio: PS3/PSP no lo registran. Si falla, se sigue sin él."""
    out, offset = [], 0
    try:
        for _ in range(20):
            d = _get_json(f'{PSN_GAMELIST}?categories=ps4_game,ps5_native_game&limit=200&offset={offset}',
                          {'Authorization': f'Bearer {token}', 'Accept-Language': 'es-ES'})
            items = d.get('titles') or []
            for t in items:
                mins = iso_minutes(t.get('playDuration'))
                name = t.get('localizedName') or t.get('name')
                if mins and name:
                    out.append({'id': str(t.get('titleId') or ''), 'name': clean_name(name), 'min': mins,
                                'last': t.get('lastPlayedDateTime')})
            nxt = d.get('nextOffset')
            if not items or not nxt or nxt <= offset:
                break
            offset = nxt
    except Exception as e:
        log(f'psn: sin tiempo de juego ({e})', 'ACH')
    return out


# ══════════════════════════════════════════════════════════════════════════════
# Xbox (OpenXBL)
# ══════════════════════════════════════════════════════════════════════════════

OPENXBL = 'https://xbl.io/api/v2'
XBOX_DEVICES = {'PC': 'pc', 'Win32': 'pc', 'XboxSeries': 'xbox', 'XboxOne': 'xbox',
                'Xbox360': 'xbox', 'Scarlett': 'xbox', 'Durango': 'xbox'}


def xbox_title(t):
    a = t.get('achievement') or {}
    cur, tot = int(a.get('currentAchievements') or 0), int(a.get('totalAchievements') or 0)
    gs, gs_tot = int(a.get('currentGamerscore') or 0), int(a.get('totalGamerscore') or 0)
    pct = int(a.get('progressPercentage') or 0)
    plats = sorted({XBOX_DEVICES.get(d) for d in (t.get('devices') or [])} - {None})
    # Algunos juegos de 360 no informan el nº de logros, sólo el gamerscore
    complete = (tot > 0 and cur >= tot) or (gs_tot > 0 and gs >= gs_tot) or pct >= 100
    return _title('xbox', t.get('titleId'), t.get('name'), plats or ['xbox'],
                  cur, tot, pct=pct, complete=complete,
                  icon=t.get('displayImage'),
                  last=(t.get('titleHistory') or {}).get('lastTimePlayed'))


def xbox_sync(key=None):
    key = (key or (ach_config().get('xbox') or {}).get('openxbl_key') or '').strip()
    if not key:
        raise AchError('Falta la clave de OpenXBL.')
    try:
        d = _get_json(f'{OPENXBL}/achievements', {
            'X-Authorization': key, 'Accept': 'application/json', 'Accept-Language': 'es-ES'},
            timeout=40)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403):
            raise AchError('OpenXBL rechazó la clave (cópiala de nuevo desde xbl.io).')
        if e.code == 429:
            raise AchError('OpenXBL: límite de peticiones alcanzado, prueba en un rato.')
        raise AchError(f'OpenXBL respondió HTTP {e.code}: {_http_detail(e)}')
    except Exception as e:
        raise AchError(f'No se pudo contactar con OpenXBL: {e}')
    # OpenXBL envuelve la respuesta: {"content": {"xuid", "titles": […]}, "code": 200}
    if isinstance(d, dict) and isinstance(d.get('content'), dict):
        d = d['content']
    raw = d.get('titles') if isinstance(d, dict) else None
    if raw is None:
        keys = ', '.join(list(d)[:6]) if isinstance(d, dict) else type(d).__name__
        log(f'xbox: respuesta sin "titles" ({keys})', 'ACH')
        raise AchError('OpenXBL devolvió una respuesta inesperada.')
    titles = [xbox_title(t) for t in raw]
    titles = [t for t in titles if t['total'] or t['complete']]
    playtime = xbox_playtime(key, d.get('xuid'), raw)
    log(f'xbox: {len(raw)} títulos, {len(titles)} con logros, tiempo de {len(playtime)}', 'ACH')
    return {'titles': titles, 'owned': len(raw), 'checked': len(raw), 'errors': 0,
            'xuid': d.get('xuid'), 'playtime': playtime}


XBOX_PT_CACHE = os.path.join(CACHE_DIR, 'xbox_playtime.json')


def _find_minutes(obj):
    """Busca la estadística MinutesPlayed en la respuesta, tenga la forma que tenga."""
    if isinstance(obj, dict):
        if str(obj.get('name') or '').lower() == 'minutesplayed' and obj.get('value') not in (None, ''):
            try:
                return int(float(obj['value']))
            except (TypeError, ValueError):
                return None
        for v in obj.values():
            r = _find_minutes(v)
            if r is not None:
                return r
    elif isinstance(obj, list):
        for v in obj:
            r = _find_minutes(v)
            if r is not None:
                return r
    return None


def xbox_playtime(key, xuid, raw):
    """Minutos jugados por juego (estadística MinutesPlayed de Xbox Live).
    Una petición por juego, así que se guarda en caché y sólo se repite si
    lo has vuelto a jugar. Si OpenXBL no la da, se sigue sin ella."""
    try:
        with open(XBOX_PT_CACHE, 'r', encoding='utf-8') as f:
            cache = json.load(f)
    except Exception:
        cache = {}
    out, asked, fails = [], 0, 0
    for t in raw:
        tid, name = str(t.get('titleId') or ''), t.get('name')
        last = (t.get('titleHistory') or {}).get('lastTimePlayed') or ''
        if not tid or not name:
            continue
        hit = cache.get(tid)
        if hit and hit.get('last') == last:
            mins = hit.get('min')
        elif fails >= 3 or asked >= 60:            # no insistir si la ruta no responde
            mins = (hit or {}).get('min')
        else:
            asked += 1
            try:
                d = _get_json(f'{OPENXBL}/achievements/stats/{urllib.parse.quote(tid)}', {
                    'X-Authorization': key, 'Accept': 'application/json'}, timeout=20)
                mins = _find_minutes(d)
                cache[tid] = {'last': last, 'min': mins}
            except Exception as e:
                fails += 1
                mins = (hit or {}).get('min')
                if fails == 1:
                    log(f'xbox: sin tiempo de juego para {name} ({e})', 'ACH')
        if mins:
            out.append({'id': tid, 'name': clean_name(name), 'min': int(mins), 'last': last or None})
    try:
        with open(XBOX_PT_CACHE + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(cache, f)
        os.replace(XBOX_PT_CACHE + '.tmp', XBOX_PT_CACHE)
    except Exception:
        pass
    return out


SYNC = {'steam': steam_sync, 'psn': psn_sync, 'xbox': xbox_sync}


# ══════════════════════════════════════════════════════════════════════════════
# Detalle de un juego: la lista de trofeos/logros (al pulsar una tarjeta)
# ══════════════════════════════════════════════════════════════════════════════
# Formato común de cada trofeo:
#   {'name', 'desc', 'icon', 'type': 'platinum'|'gold'|'silver'|'bronze'|None,
#    'earned': bool, 'at': ISO|None, 'rarity': float|None}

# Caché en disco: 'src:id' → {'earned': n, 'res': {...}}. Sólo se vuelve a
# pedir la lista de un juego si cambió el nº de trofeos ganados.
DETAIL_CACHE_FILE = os.path.join(CACHE_DIR, 'trophy_details.json')
_detail_cache = None
_detail_lock = threading.Lock()


def _dcache():
    global _detail_cache
    if _detail_cache is None:
        try:
            with open(DETAIL_CACHE_FILE, 'r', encoding='utf-8') as f:
                _detail_cache = json.load(f)
        except Exception:
            _detail_cache = {}
    return _detail_cache


def _dcache_save():
    tmp = DETAIL_CACHE_FILE + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(_detail_cache or {}, f, ensure_ascii=False)
    os.replace(tmp, DETAIL_CACHE_FILE)


def _stored_title(src, tid):
    plat = load_trophies().get(src) or {}
    for t in plat.get('titles') or []:
        if str(t.get('id')) == str(tid):
            return plat, t
    raise AchError('Ese juego ya no está en la última sincronización: vuelve a sincronizar.')


def _rarity(v):
    try:
        return round(float(v), 1)
    except (TypeError, ValueError):
        return None


def psn_detail(t):
    npsso = parse_npsso((ach_config().get('psn') or {}).get('npsso'))
    if not npsso:
        raise AchError('Falta el NPSSO de PlayStation.')
    svc = t.get('svc') or ('trophy2' if 'ps5' in (t.get('platforms') or []) else 'trophy')
    token = psn_access_token(npsso)
    hdr = {'Authorization': f'Bearer {token}', 'Accept-Language': 'es-ES'}
    base = f"{PSN_TROPHY}/npCommunicationIds/{urllib.parse.quote(t['id'])}/trophyGroups/all/trophies?npServiceName={svc}"
    mine = f"{PSN_TROPHY}/users/me/npCommunicationIds/{urllib.parse.quote(t['id'])}/trophyGroups/all/trophies?npServiceName={svc}"
    defs = _get_json(base, hdr).get('trophies') or []
    earned = {e.get('trophyId'): e for e in (_get_json(mine, hdr).get('trophies') or [])}
    out = []
    for d in defs:
        e = earned.get(d.get('trophyId')) or {}
        out.append({'tid': str(d.get('trophyId')),
                    'name': d.get('trophyName') or '—', 'desc': d.get('trophyDetail') or '',
                    'icon': https(d.get('trophyIconUrl')), 'type': d.get('trophyType'),
                    'earned': bool(e.get('earned')), 'at': e.get('earnedDateTime'),
                    'rarity': _rarity(e.get('trophyEarnedRate')),
                    'group': str(d.get('trophyGroupId') or 'default')})
    return out


def xbox_detail(plat, t):
    key = ((ach_config().get('xbox') or {}).get('openxbl_key') or '').strip()
    xuid = plat.get('xuid')
    if not key:
        raise AchError('Falta la clave de OpenXBL.')
    if not xuid:
        raise AchError('Vuelve a sincronizar Xbox para poder ver el detalle.')
    d = _get_json(f'{OPENXBL}/achievements/player/{xuid}/{t["id"]}',
                  {'X-Authorization': key, 'Accept': 'application/json', 'Accept-Language': 'es-ES'},
                  timeout=40)
    if isinstance(d, dict) and isinstance(d.get('content'), dict):
        d = d['content']
    out = []
    for a in (d.get('achievements') or []) if isinstance(d, dict) else []:
        icon_url = next((m.get('url') for m in (a.get('mediaAssets') or []) if m.get('type') == 'Icon'), None)
        at = (a.get('progression') or {}).get('timeUnlocked')
        if at and at.startswith('0001'):
            at = None
        elif at:
            at = re.sub(r'(\.\d{3})\d+', r'\1', at)     # .7830000Z → .783Z
        out.append({'tid': str(a.get('id') or a.get('name')),
                    'name': a.get('name') or '—',
                    'desc': a.get('description') or a.get('lockedDescription') or '',
                    'icon': https(icon_url), 'type': None,
                    'earned': a.get('progressState') == 'Achieved', 'at': at,
                    'rarity': _rarity((a.get('rarity') or {}).get('currentPercentage'))})
    return out


def steam_detail(plat, t):
    key = ((ach_config().get('steam') or {}).get('api_key') or '').strip()
    sid = plat.get('steamid')
    if not key or not sid:
        raise AchError('Falta la clave de Steam o vuelve a sincronizar.')
    schema = _steam_call('ISteamUserStats/GetSchemaForGame/v2/', {'key': key, 'appid': t['id'], 'l': 'spanish'})
    defs = ((schema.get('game') or {}).get('availableGameStats') or {}).get('achievements') or []
    mine = _steam_call('ISteamUserStats/GetPlayerAchievements/v1/', {'key': key, 'steamid': sid, 'appid': t['id']})
    got = {a.get('apiname'): a for a in ((mine.get('playerstats') or {}).get('achievements') or [])}
    try:
        g = _steam_call('ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/', {'gameid': t['id']})
        pct = {a.get('name'): a.get('percent') for a in ((g.get('achievementpercentages') or {}).get('achievements') or [])}
    except Exception:
        pct = {}
    out = []
    for d in defs:
        a = got.get(d.get('name')) or {}
        ok = bool(a.get('achieved'))
        ut = a.get('unlocktime') or 0
        out.append({'tid': str(d.get('name')),
                    'name': d.get('displayName') or d.get('name'), 'desc': d.get('description') or '',
                    'icon': https(d.get('icon') if ok else (d.get('icongray') or d.get('icon'))),
                    'type': None, 'earned': ok,
                    'at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(ut)) if ut else None,
                    'rarity': _rarity(pct.get(d.get('name')))})
    return out


def external_link(src, t, plat=None):
    """Página externa con la lista completa de trofeos/logros."""
    q = urllib.parse.quote(t.get('name') or '')
    if src == 'steam' and plat and plat.get('steamid'):
        return f"https://steamcommunity.com/profiles/{plat['steamid']}/stats/{t['id']}/achievements"
    return {
        'psn':   f'https://psnprofiles.com/search/games?q={q}',
        'xbox':  f'https://www.trueachievements.com/searchresults.aspx?search={q}',
        'steam': f'https://steamcommunity.com/stats/{t.get("id")}/achievements',
    }.get(src)


def trophy_detail(src, tid, plat=None, t=None, save=True):
    if t is None:
        plat, t = _stored_title(src, tid)
    ck = f'{src}:{tid}'
    with _detail_lock:
        hit = _dcache().get(ck)
        # Las listas de PSN guardadas antes de separar juego base / DLC no
        # dicen a qué grupo es cada trofeo: se vuelven a pedir una vez.
        stale = src == 'psn' and any('group' not in x for x in (hit or {}).get('res', {}).get('trophies') or [])
        if hit and hit.get('earned') == t.get('earned') and not stale:
            return hit['res']
    fn = {'psn': lambda: psn_detail(t), 'xbox': lambda: xbox_detail(plat, t),
          'steam': lambda: steam_detail(plat, t)}.get(src)
    if not fn:
        raise AchError('Plataforma desconocida.')
    try:
        trophies = fn()
    except urllib.error.HTTPError as e:
        raise AchError(f'{src}: HTTP {e.code} al pedir la lista de trofeos.')
    except AchError:
        raise
    except Exception as e:
        raise AchError(f'No se pudo cargar la lista: {e}')
    res = {'trophies': trophies, 'link': external_link(src, t, plat)}
    with _detail_lock:
        _dcache()[ck] = {'earned': t.get('earned'), 'res': res}
        if save:
            _dcache_save()
    return res


def all_trophies():
    """Todos los trofeos de todos los juegos sincronizados (con algo ganado).

    Usa la caché de detalle: la primera vez consulta cada juego; después sólo
    los que cambiaron. Devuelve (lista plana, nº de juegos, errores).
    """
    jobs = []
    for src, plat in load_trophies().items():
        for t in plat.get('titles') or []:
            if t.get('earned'):
                jobs.append((src, plat, t))

    def one(job):
        src, plat, t = job
        return job, trophy_detail(src, t['id'], plat, t, save=False)

    out, errors = [], []
    with ThreadPoolExecutor(max_workers=3) as pool:
        for fut in [pool.submit(one, j) for j in jobs]:
            try:
                (src, plat, t), res = fut.result()
            except Exception as e:
                errors.append(str(e)[:120])
                continue
            for x in res.get('trophies') or []:
                out.append({**x, 'src': src, 'gid': t['id'], 'game': t.get('name'),
                            'gameIcon': t.get('icon')})
    with _detail_lock:
        try:
            _dcache_save()
        except Exception as e:
            log(f'no se pudo guardar la caché de trofeos: {e}', 'ACH')
    log(f'todos los trofeos: {len(jobs)} juegos, {len(out)} trofeos, {len(errors)} errores', 'ACH')
    return out, len(jobs), errors


# ── Preferencias de la pestaña (aparte de la biblioteca) ──────────────────────
# 'src:id' → {'hidden': True, 'key': '<tid del trofeo representativo>',
#             'lib': '<id del juego de la biblioteca con el que lo uniste a mano>'}
PREFS_FILE = os.path.join(DATA_DIR, 'trophy_prefs.json')


def load_prefs():
    try:
        with open(PREFS_FILE, 'r', encoding='utf-8') as f:
            d = json.load(f)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def set_pref(game_key, **changes):
    """Cambia una preferencia ('hidden' / 'key' / 'lib') de un juego. None/False la quita."""
    key = str(game_key or '')[:200]
    if not re.fullmatch(r'[a-z]+:[^\s]+', key):
        raise AchError('Clave de juego no válida.')
    with _store_lock:
        d = load_prefs()
        p = dict(d.get(key) or {})
        for k, v in changes.items():
            if k not in ('hidden', 'key', 'lib'):
                continue
            if v in (None, False, ''):
                p.pop(k, None)
            else:
                p[k] = True if k == 'hidden' else str(v)[:200]
        if p:
            d[key] = p
        else:
            d.pop(key, None)
        tmp = PREFS_FILE + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f:
            json.dump(d, f, ensure_ascii=False)
        os.replace(tmp, PREFS_FILE)
        return d
