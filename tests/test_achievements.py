"""Tests de gt/achievements.py con la red simulada (no sale nada a internet).

Ejecutar:  python -m unittest discover tests
"""
import io
import json
import os
import sys
import tempfile
import unittest
import urllib.error
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt import achievements as A  # noqa: E402


def http_error(code, location=None):
    hdrs = {'Location': location} if location else {}
    return urllib.error.HTTPError('https://x', code, 'err', hdrs, io.BytesIO(b''))


class TestParsers(unittest.TestCase):
    def test_npsso_solo_o_json(self):
        self.assertEqual(A.parse_npsso('  abc123  '), 'abc123')
        self.assertEqual(A.parse_npsso('{"npsso":"xyz"}'), 'xyz')
        self.assertEqual(A.parse_npsso('{roto'), '')

    def test_steam_id_formatos(self):
        self.assertEqual(A.parse_steam_id('76561197960287930'), ('76561197960287930', None))
        self.assertEqual(A.parse_steam_id('https://steamcommunity.com/profiles/76561197960287930/'),
                         ('76561197960287930', None))
        self.assertEqual(A.parse_steam_id('https://steamcommunity.com/id/gabelogannewell'),
                         (None, 'gabelogannewell'))
        self.assertEqual(A.parse_steam_id('minombre'), (None, 'minombre'))

    def test_clean_name(self):
        self.assertEqual(A.clean_name('DOOM™  Eternal®'), 'DOOM Eternal')


class TestPsn(unittest.TestCase):
    def test_titulo_con_platino(self):
        t = A.psn_title({'npCommunicationId': 'NPWR1', 'trophyTitleName': 'Bloodborne™',
                         'trophyTitlePlatform': 'PS4', 'progress': 100,
                         'earnedTrophies': {'bronze': 30, 'silver': 8, 'gold': 2, 'platinum': 1},
                         'definedTrophies': {'bronze': 30, 'silver': 8, 'gold': 2, 'platinum': 1}})
        self.assertTrue(t['platinum'])
        self.assertTrue(t['complete'])
        self.assertEqual(t['platforms'], ['ps4'])
        self.assertEqual((t['earned'], t['total']), (41, 41))
        self.assertEqual(t['name'], 'Bloodborne')

    def test_platino_sin_100(self):
        t = A.psn_title({'trophyTitleName': 'X', 'trophyTitlePlatform': 'PS5', 'progress': 87,
                         'earnedTrophies': {'platinum': 1, 'gold': 3},
                         'definedTrophies': {'platinum': 1, 'gold': 6}})
        self.assertTrue(t['platinum'])
        self.assertFalse(t['complete'])

    def test_multiplataforma_ignora_vita(self):
        t = A.psn_title({'trophyTitleName': 'X', 'trophyTitlePlatform': 'PS3,PSVITA', 'progress': 5})
        self.assertEqual(t['platforms'], ['ps3'])

    def test_npsso_invalido_da_error_claro(self):
        A._psn_token['value'] = None
        loc = 'com.scee.psxandroid.scecompcall://redirect/?error=login_required'
        with mock.patch.object(A, '_request', side_effect=http_error(302, loc)):
            with self.assertRaises(A.AchError) as cm:
                A.psn_sync('npsso-malo')
        self.assertIn('NPSSO', str(cm.exception))

    def test_flujo_completo_con_paginas(self):
        A._psn_token['value'] = None
        loc = 'com.scee.psxandroid.scecompcall://redirect/?code=v3.ABC&cid=1'
        calls = []

        def fake_request(url, headers=None, data=None, method=None, timeout=20, opener=None):
            calls.append(url)
            if '/authorize' in url:
                raise http_error(302, loc)
            if url.endswith('/token'):
                self.assertIn(b'code=v3.ABC', data)
                return json.dumps({'access_token': 'TOK', 'expires_in': 3600}).encode()
            raise AssertionError(url)

        pages = {
            0:   {'trophyTitles': [{'trophyTitleName': 'A', 'progress': 100,
                                    'earnedTrophies': {'platinum': 1}, 'definedTrophies': {'platinum': 1}}],
                  'nextOffset': 800},
            800: {'trophyTitles': [{'trophyTitleName': 'B', 'progress': 10}]},
        }

        def fake_get_json(url, headers=None, timeout=20):
            self.assertEqual(headers['Authorization'], 'Bearer TOK')
            off = int(url.split('offset=')[1])
            return pages[off]

        with mock.patch.object(A, '_request', side_effect=fake_request), \
             mock.patch.object(A, '_get_json', side_effect=fake_get_json):
            res = A.psn_sync('npsso-bueno')
        self.assertEqual([t['name'] for t in res['titles']], ['A', 'B'])
        self.assertTrue(res['titles'][0]['platinum'])


class TestXbox(unittest.TestCase):
    def test_titulo_completo_por_logros(self):
        t = A.xbox_title({'titleId': 1, 'name': 'Halo', 'devices': ['XboxSeries', 'PC'],
                          'achievement': {'currentAchievements': 119, 'totalAchievements': 119,
                                          'currentGamerscore': 1000, 'totalGamerscore': 1000,
                                          'progressPercentage': 100}})
        self.assertTrue(t['complete'])
        self.assertFalse(t['platinum'])
        self.assertEqual(t['platforms'], ['pc', 'xbox'])

    def test_360_solo_con_gamerscore(self):
        t = A.xbox_title({'name': 'Viejo', 'devices': ['Xbox360'],
                          'achievement': {'currentAchievements': 0, 'totalAchievements': 0,
                                          'currentGamerscore': 1000, 'totalGamerscore': 1000}})
        self.assertTrue(t['complete'])

    def test_clave_rechazada(self):
        with mock.patch.object(A, '_get_json', side_effect=http_error(401)):
            with self.assertRaises(A.AchError) as cm:
                A.xbox_sync('k')
        self.assertIn('OpenXBL', str(cm.exception))

    def test_respuesta_envuelta_en_content(self):
        # Formato real de OpenXBL: {"content": {"xuid", "titles"}, "code": 200}
        data = {'code': 200, 'content': {'xuid': '1', 'titles': [
            {'name': 'Juego', 'displayImage': 'http://store-images.s-microsoft.com/x.png',
             'achievement': {'currentAchievements': 10, 'totalAchievements': 10}}]}}
        with mock.patch.object(A, '_get_json', return_value=data):
            res = A.xbox_sync('k')
        self.assertEqual(len(res['titles']), 1)
        self.assertTrue(res['titles'][0]['complete'])
        self.assertEqual(res['titles'][0]['icon'], 'https://store-images.s-microsoft.com/x.png')

    def test_descarta_apps_sin_logros(self):
        data = {'titles': [
            {'name': 'Netflix', 'achievement': {'totalAchievements': 0, 'totalGamerscore': 0}},
            {'name': 'Juego', 'achievement': {'currentAchievements': 3, 'totalAchievements': 10}}]}
        with mock.patch.object(A, '_get_json', return_value=data):
            res = A.xbox_sync('k')
        self.assertEqual([t['name'] for t in res['titles']], ['Juego'])


class TestSteam(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='gt-ach-')
        self._cache = A._STEAM_CACHE
        A._STEAM_CACHE = os.path.join(self.tmp, 'steam.json')
        A._steam_limiter.interval = 0

    def tearDown(self):
        A._STEAM_CACHE = self._cache

    def _fake(self, private=False):
        self.ach_calls = []

        def fake(url, headers=None, timeout=20):
            if 'GetOwnedGames' in url:
                return {'response': {'games': [
                    {'appid': 10, 'name': 'Completo', 'playtime_forever': 50, 'has_community_visible_stats': True},
                    {'appid': 20, 'name': 'A medias', 'playtime_forever': 5, 'has_community_visible_stats': True},
                    {'appid': 30, 'name': 'Sin jugar', 'playtime_forever': 0, 'has_community_visible_stats': True},
                    {'appid': 40, 'name': 'Sin logros', 'playtime_forever': 9, 'has_community_visible_stats': True},
                ]}}
            if 'GetPlayerAchievements' in url:
                appid = url.split('appid=')[1].split('&')[0]
                self.ach_calls.append(appid)
                if private:
                    raise http_error(403)
                if appid == '40':
                    raise http_error(400)
                n = 3 if appid == '10' else 1
                return {'playerstats': {'achievements': [{'achieved': 1}] * n + ([] if appid == '10' else [{'achieved': 0}])}}
            if 'GetItems' in url:
                return {'response': {'store_items': [{'appid': 10, 'name': 'Completo: Edición Total', 'assets': {
                    'asset_url_format': 'steam/apps/10/${FILENAME}?t=1',
                    'header': 'abc/header.jpg', 'library_capsule': 'def/library_capsule.jpg'}}]}}
            raise AssertionError(url)
        return fake

    def test_sync_y_cache(self):
        with mock.patch.object(A, '_get_json', side_effect=self._fake()):
            res = A.steam_sync('KEY', '76561197960287930')
            by = {t['name']: t for t in res['titles']}
            self.assertTrue(by['Completo']['complete'])
            self.assertFalse(by['A medias']['complete'])
            self.assertNotIn('Sin logros', by)
            self.assertNotIn('30', self.ach_calls)          # no se consultan los no jugados
            # Imágenes con la ruta real (con hash) y nombre de la tienda
            base = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/10/'
            self.assertEqual(by['Completo']['icon'], base + 'abc/header.jpg?t=1')
            self.assertEqual(by['Completo']['cover'], base + 'def/library_capsule.jpg?t=1')
            self.assertEqual(by['Completo']['storeName'], 'Completo: Edición Total')
            self.assertNotIn('cover', by['A medias'])        # sin datos: se queda la ruta fija
            # Segunda vez: mismo tiempo de juego → todo sale de la caché
            self.ach_calls.clear()
            A.steam_sync('KEY', '76561197960287930')
            self.assertEqual(self.ach_calls, [])

    def test_perfil_privado_no_se_cachea(self):
        with mock.patch.object(A, '_get_json', side_effect=self._fake(private=True)):
            with self.assertRaises(A.AchError) as cm:
                A.steam_sync('KEY', '76561197960287930')
        self.assertIn('Público', str(cm.exception))
        with mock.patch.object(A, '_get_json', side_effect=self._fake()):
            res = A.steam_sync('KEY', '76561197960287930')
        self.assertTrue(any(t['complete'] for t in res['titles']))

    def test_sin_juegos_visibles(self):
        with mock.patch.object(A, '_get_json', return_value={'response': {}}):
            with self.assertRaises(A.AchError):
                A.steam_sync('KEY', '76561197960287930')


class TestStore(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='gt-tro-')
        self._saved = (A.TROPHIES_FILE, A.PREFS_FILE, A.DETAIL_CACHE_FILE, A._detail_cache)
        A.TROPHIES_FILE = os.path.join(self.tmp, 'trophies.json')

    def tearDown(self):
        A.TROPHIES_FILE, A.PREFS_FILE, A.DETAIL_CACHE_FILE, A._detail_cache = self._saved

    def test_cada_plataforma_se_guarda_aparte(self):
        A.save_trophies('psn', [{'name': 'A'}])
        A.save_trophies('xbox', [{'name': 'B'}])
        A.save_trophies('psn', [{'name': 'C'}])          # sustituye sólo PSN
        d = A.load_trophies()
        self.assertEqual([t['name'] for t in d['psn']['titles']], ['C'])
        self.assertEqual([t['name'] for t in d['xbox']['titles']], ['B'])

    def test_sin_fichero(self):
        self.assertEqual(A.load_trophies(), {})

    def test_extra_de_cuenta_y_link_steam(self):
        A.save_trophies('steam', [{'id': '620', 'name': 'Portal 2'}], {'steamid': '7656'})
        plat, t = A._stored_title('steam', '620')
        self.assertEqual(A.external_link('steam', t, plat),
                         'https://steamcommunity.com/profiles/7656/stats/620/achievements')
        with self.assertRaises(A.AchError):
            A._stored_title('steam', 'no-existe')

    def test_detalle_xbox_recorta_fecha(self):
        A.save_trophies('xbox', [{'id': '9', 'name': 'X'}], {'xuid': '123'})
        resp = {'content': {'achievements': [
            {'name': 'Uno', 'progressState': 'Achieved', 'progression': {'timeUnlocked': '2026-10-25T16:30:22.7830000Z'},
             'mediaAssets': [{'type': 'Icon', 'url': 'http://images-eds-ssl.xboxlive.com/i'}], 'rarity': {'currentPercentage': '29'}},
            {'name': 'Dos', 'progressState': 'NotStarted', 'progression': {'timeUnlocked': '0001-01-01T00:00:00Z'}}]}}
        with mock.patch.object(A, 'ach_config', return_value={'xbox': {'openxbl_key': 'k'}}), \
             mock.patch.object(A, '_get_json', return_value=resp):
            d = A.trophy_detail('xbox', '9')
        a, b = d['trophies']
        self.assertEqual(a['at'], '2026-10-25T16:30:22.783Z')
        self.assertTrue(a['earned'])
        self.assertEqual(a['icon'], 'https://images-eds-ssl.xboxlive.com/i')
        self.assertEqual(a['rarity'], 29.0)
        self.assertFalse(b['earned'])
        self.assertIsNone(b['at'])

    def test_preferencias(self):
        A.PREFS_FILE = os.path.join(self.tmp, 'prefs.json')
        A.set_pref('psn:NPWR1', hidden=True)
        A.set_pref('psn:NPWR1', key='7')
        self.assertEqual(A.load_prefs(), {'psn:NPWR1': {'hidden': True, 'key': '7'}})
        A.set_pref('psn:NPWR1', lib='g42')                    # vínculo con un juego de la biblioteca
        self.assertEqual(A.load_prefs()['psn:NPWR1']['lib'], 'g42')
        A.set_pref('psn:NPWR1', hidden=False, key=None, lib=None)      # quitar todo borra la entrada
        self.assertEqual(A.load_prefs(), {})
        with self.assertRaises(A.AchError):
            A.set_pref('../malo')

    def test_todos_los_trofeos_con_cache(self):
        A.DETAIL_CACHE_FILE = os.path.join(self.tmp, 'det.json')
        A._detail_cache = None
        A.save_trophies('xbox', [{'id': '9', 'name': 'Halo', 'earned': 1, 'icon': 'https://i'},
                                 {'id': '8', 'name': 'Nada', 'earned': 0}], {'xuid': '1'})
        calls = []
        resp = {'achievements': [{'id': 5, 'name': 'Uno', 'progressState': 'Achieved'}]}
        with mock.patch.object(A, 'ach_config', return_value={'xbox': {'openxbl_key': 'k'}}), \
             mock.patch.object(A, '_get_json', side_effect=lambda *a, **k: calls.append(a) or resp):
            out, games, errs = A.all_trophies()
            self.assertEqual((games, errs), (1, []))         # el juego sin nada ganado no se consulta
            self.assertEqual(out[0]['game'], 'Halo')
            self.assertEqual(out[0]['tid'], '5')
            A._detail_cache = None                           # relee de disco
            A.all_trophies()
        self.assertEqual(len(calls), 1)                      # la 2.ª vez sale de la caché

    def test_grupos_psn_base_y_dlc(self):
        defined = {'trophyGroups': [
            {'trophyGroupId': 'default', 'trophyGroupName': 'Horizon Zero Dawn™',
             'definedTrophies': {'bronze': 48, 'silver': 5, 'gold': 2, 'platinum': 1}},
            {'trophyGroupId': '001', 'trophyGroupName': 'Nueva partida+',
             'definedTrophies': {'bronze': 1, 'silver': 1, 'gold': 0, 'platinum': 0}}]}
        mine = {'trophyGroups': [
            {'trophyGroupId': 'default', 'earnedTrophies': {'bronze': 46, 'silver': 5, 'gold': 1, 'platinum': 0}}]}
        base, ng = A.psn_groups_merge(defined, mine)
        self.assertEqual(base, {'id': 'default', 'name': 'Horizon Zero Dawn', 'earned': 52, 'total': 56,
                                'plat': True, 'platGot': False})
        self.assertEqual((ng['earned'], ng['total'], ng['plat']), (0, 2, False))

    def test_detalle_psn_viejo_sin_grupo_se_vuelve_a_pedir(self):
        A.DETAIL_CACHE_FILE = os.path.join(self.tmp, 'det.json')
        A._detail_cache = {'psn:N1': {'earned': 1, 'res': {'trophies': [{'tid': '0', 'earned': True}], 'link': None}}}
        A.save_trophies('psn', [{'id': 'N1', 'name': 'Juego', 'earned': 1, 'svc': 'trophy'}])
        defs = {'trophies': [{'trophyId': 0, 'trophyName': 'A', 'trophyGroupId': 'default'},
                             {'trophyId': 1, 'trophyName': 'B', 'trophyGroupId': '001'}]}
        mine = {'trophies': [{'trophyId': 0, 'earned': True}]}
        with mock.patch.object(A, 'ach_config', return_value={'psn': {'npsso': 'x'}}), \
             mock.patch.object(A, 'psn_access_token', return_value='t'), \
             mock.patch.object(A, '_get_json', side_effect=[defs, mine]):
            d = A.trophy_detail('psn', 'N1')
        self.assertEqual([x['group'] for x in d['trophies']], ['default', '001'])

    def test_https(self):
        self.assertEqual(A.https('http://a/b.png'), 'https://a/b.png')
        self.assertEqual(A.https('//a/b.png'), 'https://a/b.png')
        self.assertIsNone(A.https('javascript:alert(1)'))
        self.assertIsNone(A.https(None))


if __name__ == '__main__':
    unittest.main(verbosity=2)
