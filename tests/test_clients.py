"""Tests de los clientes de red: su lógica de parseo, con la red simulada.

No hacen ninguna petición real: se sustituye el punto de E/S (query / _get_json)
por una función falsa y se comprueba que la construcción de la consulta y el
parseo de la respuesta son correctos.

Ejecutar:  python -m unittest discover tests
"""
import os
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt import hltb, igdb  # noqa: E402


class TestIgdbSearchBuild(unittest.TestCase):
    def test_limpia_comillas_y_parentesis(self):
        captured = {}

        def fake_query(endpoint, body, cid, cs):
            captured['body'] = body
            return [], None

        with patch.object(igdb, 'query', fake_query):
            igdb.search_games('God of War: (Deluxe) "GOTY"', 'cid', 'cs')

        body = captured['body']
        self.assertNotIn('(', body)
        self.assertNotIn(')', body)
        # Sólo las dos comillas que envuelven el término de búsqueda.
        self.assertEqual(body.count('"'), 2)


class TestIgdbUpcoming(unittest.TestCase):
    def _run(self, genres):
        bodies = []

        def spy(endpoint, body, cid, cs):
            bodies.append(body)
            return [], None

        with patch.object(igdb, 'query', spy):
            igdb.upcoming(list(genres), 'cid', 'cs', limit=10)
        return bodies

    def test_filtra_por_fecha_futura_y_genero(self):
        bodies = self._run([12])
        self.assertTrue(bodies)
        for b in bodies:
            self.assertIn('first_release_date >', b, 'debe pedir solo lo que aún no ha salido')
            self.assertIn('genres = (12)', b)
            self.assertIn('sort first_release_date asc', b)

    def test_sin_generos_usa_hypes(self):
        bodies = self._run([])
        self.assertEqual(len(bodies), 1)
        self.assertIn('hypes', bodies[0])
        self.assertIn('first_release_date >', bodies[0])

    def test_ordena_por_fecha(self):
        def fake(endpoint, body, cid, cs):
            return [{'id': 1, 'first_release_date': 200}, {'id': 2, 'first_release_date': 100}], None
        with patch.object(igdb, 'query', fake):
            res, err = igdb.upcoming([], 'cid', 'cs')
        self.assertIsNone(err)
        self.assertEqual([g['id'] for g in res], [2, 1], 'lo más cercano primero')


class TestIgdbCalendar(unittest.TestCase):
    def test_recientes_y_proximos_por_fecha(self):
        now = 1_000_000
        bodies = []

        def fake(endpoint, body, cid, cs):
            bodies.append(body)
            if f'first_release_date <= {now};' in body:            # recién salidos
                return [{'id': 1, 'first_release_date': now - 500}, {'id': 2, 'first_release_date': now - 100}], None
            if 'first_release_date <=' in body:                    # próximos 90 días
                return [{'id': 3, 'first_release_date': now + 300}], None
            return [{'id': 4, 'first_release_date': now + 9000}, {'id': 3, 'first_release_date': now + 300}], None

        with patch.object(igdb, 'query', fake):
            recent, upcoming, err = igdb.calendar('cid', 'cs', now=now)
        self.assertIsNone(err)
        self.assertEqual([g['id'] for g in recent], [2, 1], 'lo más nuevo primero')
        self.assertEqual([g['id'] for g in upcoming], [3, 4], 'lo más cercano primero, sin duplicados')
        for b in bodies:
            self.assertIn('version_parent = null', b)
            self.assertIn('sort hypes desc', b, 'se eligen por relevancia')

    def test_error_solo_si_fallan_todas(self):
        with patch.object(igdb, 'query', lambda *a: (None, 'boom')):
            recent, upcoming, err = igdb.calendar('cid', 'cs', now=1)
        self.assertEqual(err, 'boom')


class TestIgdbDatePrecision(unittest.TestCase):
    def test_precision_de_la_fecha(self):
        g = {'first_release_date': 100, 'release_dates': [
            {'date': 100, 'date_format': 2}, {'date': 100, 'date_format': 6}, {'date': 50, 'date_format': 0}]}
        self.assertEqual(igdb.date_precision(g), 'q4', 'la más precisa con esa misma fecha')
        g['release_dates'].append({'date': 100, 'date_format': 0})
        self.assertEqual(igdb.date_precision(g), 'day')
        self.assertEqual(igdb.date_precision({'first_release_date': 100,
                                              'release_dates': [{'date': 100, 'date_format': 2}]}), 'year')
        self.assertIsNone(igdb.date_precision({'first_release_date': 100}))
        self.assertIsNone(igdb.date_precision({}))

    def test_release_info_sin_ids_no_consulta(self):
        with patch.object(igdb, 'query', lambda *a: self.fail('no debía consultar')):
            self.assertEqual(igdb.release_info([], 'cid', 'cs'), ({}, None))


class TestHltbEntry(unittest.TestCase):
    def test_entry_to_dict(self):
        class E:
            game_id = 42
            game_name = 'Control'
            game_image_url = 'Control_cover.jpg'
            main_story = 11.0
            main_extra = 15.5
            completionist = 20.0

        d = hltb.entry_to_dict(E())
        self.assertEqual(d['id'], 42)
        self.assertEqual(d['name'], 'Control')
        self.assertTrue(d['imageUrl'].startswith('https://howlongtobeat.com/games/'))
        self.assertEqual(d['mainStory'], 11)      # entero si no tiene decimales
        self.assertEqual(d['mainExtra'], 15.5)


if __name__ == '__main__':
    unittest.main(verbosity=2)
