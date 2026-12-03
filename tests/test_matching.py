"""Tests de las funciones de coincidencia — la parte que falla en silencio.

Ejecutar:  python -m unittest discover tests
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt.matching import (clean_name, hltb_base_name, hltb_score, igdb_score,  # noqa: E402
                         search_best_match, strip_accents, word_sim)
from gt import storage  # noqa: E402


class TestCleanName(unittest.TestCase):
    def test_recorta_ediciones(self):
        self.assertEqual(clean_name('God of War - Deluxe Edition'), 'god of war')
        self.assertEqual(clean_name('Hitman: Game of the Year Edition'), 'hitman')

    def test_conserva_subtitulos_reales(self):
        # "Miles Morales" no es una edición: no debe recortarse.
        self.assertIn('miles morales', clean_name("Marvel's Spider-Man: Miles Morales"))

    def test_numeral_romano_final(self):
        self.assertEqual(clean_name('The Last of Us Part II'), 'the last of us')

    def test_minusculas(self):
        self.assertEqual(clean_name('DOOM Eternal'), 'doom eternal')


class TestAccents(unittest.TestCase):
    def test_quita_diacriticos(self):
        self.assertEqual(strip_accents('Ragnarök'), 'Ragnarok')
        self.assertEqual(strip_accents('Pokémon'), 'Pokemon')


class TestWordSim(unittest.TestCase):
    def test_identicos(self):
        self.assertEqual(word_sim('god of war', 'god of war'), 1.0)

    def test_disjuntos(self):
        self.assertEqual(word_sim('halo', 'tetris'), 0.0)

    def test_vacios_no_explotan(self):
        self.assertEqual(word_sim('', 'algo'), 0.0)


class TestIgdbMatching(unittest.TestCase):
    def test_prefiere_coincidencia_exacta(self):
        results = [
            {'id': 1, 'name': 'God of War Ragnarök'},
            {'id': 2, 'name': 'God of War'},
            {'id': 3, 'name': 'God of War III Remastered'},
        ]
        self.assertEqual(search_best_match('God of War', results)['id'], 2)

    def test_bonus_por_portada(self):
        con = {'id': 1, 'name': 'Halo', 'cover': {'image_id': 'x'}}
        sin = {'id': 2, 'name': 'Halo'}
        self.assertGreater(igdb_score('Halo', con), igdb_score('Halo', sin))

    def test_sin_resultados(self):
        self.assertIsNone(search_best_match('lo que sea', []))

    def test_elige_el_juego_base_no_la_deluxe(self):
        results = [
            {'id': 1, 'name': 'Far Cry 5 - Gold Edition'},
            {'id': 2, 'name': 'Far Cry 5'},
        ]
        self.assertEqual(search_best_match('Far Cry 5', results)['id'], 2)


class TestHltb(unittest.TestCase):
    def test_base_name_limpia(self):
        self.assertEqual(hltb_base_name('God of War: Deluxe Edition'), 'God of War')
        self.assertEqual(hltb_base_name('Ori and the Blind Forest'), 'Ori and the Blind Forest')

    def test_penaliza_ediciones(self):
        base = hltb_score('Bloodborne', 'Bloodborne', 30)
        dlx = hltb_score('Bloodborne', 'Bloodborne: Complete Edition', 30)
        self.assertGreater(base, dlx)

    def test_exacto_gana(self):
        self.assertEqual(hltb_score('Control', 'Control'), 1000)

    def test_bonus_si_tiene_horas(self):
        self.assertEqual(hltb_score('Control', 'Control', 11), 1020)


class TestStorageValidation(unittest.TestCase):
    def test_rechaza_raiz_invalida(self):
        with self.assertRaises(storage.InvalidData):
            storage.validate([1, 2, 3])

    def test_rechaza_games_no_lista(self):
        with self.assertRaises(storage.InvalidData):
            storage.validate({'games': {}})

    def test_rechaza_juego_sin_nombre(self):
        with self.assertRaises(storage.InvalidData):
            storage.validate({'games': [{'date': '2024-01-01'}]})

    def test_acepta_biblioteca_valida(self):
        self.assertTrue(storage.validate({'games': [{'name': 'Halo'}]}))


class TestStorageMigration(unittest.TestCase):
    def test_asigna_ids_estables(self):
        data = storage.migrate({'games': [{'name': 'Halo'}, {'name': 'Doom'}]})
        ids = [g['id'] for g in data['games']]
        self.assertEqual(len(set(ids)), 2)
        self.assertTrue(all(ids))

    def test_vuelca_mapas_por_nombre_a_meta(self):
        data = storage.migrate({
            'games': [{'name': 'Halo'}],
            'covers': {'Halo': 'http://x/y.webp'},
            'igdbIds': {'Halo': 733},
            'hltbIds': {'Halo': 2127},
            'summaries': {'Halo': {'summary': 'hola', 'genres': ['Disparos'], 'releaseYear': 2001}},
        })
        gid = data['games'][0]['id']
        m = data['meta'][gid]
        self.assertEqual(m['cover'], 'http://x/y.webp')
        self.assertEqual(m['igdbId'], 733)
        self.assertEqual(m['hltbId'], 2127)
        self.assertEqual(m['releaseYear'], 2001)

    def test_renombrar_conserva_metadatos(self):
        data = storage.migrate({
            'games': [{'name': 'Halo'}],
            'covers': {'Halo': 'http://x/y.webp'},
        })
        gid = data['games'][0]['id']
        data['games'][0]['name'] = 'Halo: Combat Evolved'   # el usuario renombra
        data = storage.migrate(data)
        self.assertEqual(data['meta'][gid]['cover'], 'http://x/y.webp')

    def test_es_idempotente(self):
        once = storage.migrate({'games': [{'name': 'Halo'}]})
        gid = once['games'][0]['id']
        twice = storage.migrate(once)
        self.assertEqual(twice['games'][0]['id'], gid)

    def test_descarta_meta_huerfana(self):
        data = storage.migrate({'games': [{'name': 'Halo'}], 'meta': {'zzz': {'cover': 'x'}}})
        self.assertNotIn('zzz', data['meta'])

    def test_status_done_si_hay_fecha(self):
        data = storage.migrate({'games': [{'name': 'Halo', 'date': '2024-01-01'}]})
        self.assertEqual(data['games'][0]['status'], 'done')


class TestRecommend(unittest.TestCase):
    """La consulta de recomendaciones ya falló una vez devolviendo 0 siempre.

    El motivo fue agrupar varios géneros en una sola condición: en IGDB eso
    exige que el juego los tenga TODOS. Estos tests fijan la forma correcta.
    """

    def _run(self, fake, genres=(12, 5), **kw):
        from unittest.mock import patch
        from gt import igdb
        self.bodies = []

        def spy(endpoint, body, cid, cs):
            self.bodies.append(body)
            return fake(body)

        with patch.object(igdb, 'query', spy):
            return igdb.recommend(list(genres), None, 'cid', 'cs', **kw)

    def test_una_consulta_por_genero(self):
        self._run(lambda b: ([], None))
        for body in self.bodies:
            self.assertEqual(body.count('genres ='), 1,
                             'cada consulta debe pedir un solo género')

    def test_genero_entre_parentesis(self):
        """El fallo que nos mordió: `genres = 25` compara el array con un
        escalar y NUNCA coincide, sin dar error. La forma correcta de decir
        "contiene" es `genres = (25)`."""
        self._run(lambda b: ([], None), genres=(25,))
        for body in self.bodies:
            self.assertIn('genres = (25)', body,
                          'el id del género debe ir entre paréntesis')
            self.assertNotRegex(body, r'genres = \d',
                                'sin paréntesis IGDB devuelve 0 filas siempre')

    def test_ultimo_nivel_sin_condiciones_de_nota(self):
        """Si ni el nivel más flojo devuelve nada, el problema es el género."""
        self._run(lambda b: ([], None), genres=(25,))
        ultimo = self.bodies[-1]
        self.assertNotIn('aggregated_rating >=', ultimo)
        self.assertNotIn('rating >=', ultimo)

    def test_sin_or_ambiguo(self):
        self._run(lambda b: ([], None))
        self.assertFalse(any('|' in b for b in self.bodies),
                         'el OR sobre arrays no es fiable en IGDB')

    def test_sin_campos_duplicados(self):
        self._run(lambda b: ([], None))
        for body in self.bodies:
            fields = body.split('where')[0]
            self.assertLessEqual(fields.count('aggregated_rating,'), 1)

    def test_relaja_los_filtros_si_no_hay_nada(self):
        self._run(lambda b: ([], None), genres=(12,))
        self.assertEqual(len(self.bodies), 4, 'debería probar los 4 niveles')

    def test_para_en_cuanto_encuentra(self):
        self._run(lambda b: ([{'id': 1, 'aggregated_rating': 90}], None), genres=(12,))
        self.assertEqual(len(self.bodies), 1, 'no debe seguir si ya hay resultados')

    def test_deduplica_entre_generos(self):
        res, err, _ = self._run(
            lambda b: ([{'id': 7, 'name': 'X', 'aggregated_rating': 80}], None))
        self.assertIsNone(err)
        self.assertEqual([g['id'] for g in res], [7], 'el mismo juego no se repite')

    def test_ordena_por_nota(self):
        def fake(body):
            if 'genres = (12)' in body:
                return [{'id': 1, 'aggregated_rating': 70}], None
            return [{'id': 2, 'aggregated_rating': 95}], None
        res, _, _ = self._run(fake)
        self.assertEqual([g['id'] for g in res], [2, 1],
                         'primero el mejor valorado, aunque venga de otro género')

    def test_vacio_no_es_error(self):
        res, err, diag = self._run(lambda b: ([], None), genres=(12,))
        self.assertEqual(res, [])
        self.assertIsNone(err, 'quedarse sin resultados no es un fallo')
        self.assertTrue(diag, 'debe explicar qué pasó por género')

    def test_sin_generos_avisa(self):
        from gt import igdb
        res, err, _ = igdb.recommend([], None, 'cid', 'cs')
        self.assertIsNone(res)
        self.assertTrue(err)


if __name__ == '__main__':
    unittest.main(verbosity=2)
