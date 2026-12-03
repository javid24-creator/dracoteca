"""Tests de covers: saneado de nombres y limpieza de portadas huérfanas.

Ejecutar:  python -m unittest discover tests
"""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt import covers  # noqa: E402


class TestSafeNames(unittest.TestCase):
    def test_safe_filename_quita_ilegales(self):
        out = covers.safe_filename('Halo: Combat / Evolved?*')
        for ch in '\\/:*?"<>|':
            self.assertNotIn(ch, out)
        self.assertNotIn(' ', out)   # los espacios pasan a _

    def test_local_path_sin_traversal(self):
        # Un id malicioso no debe poder salir de covers/
        p = covers.local_path('../../etc/passwd')
        self.assertIsNotNone(p)
        self.assertEqual(os.path.dirname(p), covers.COVERS_DIR)
        self.assertNotIn('..', os.path.basename(p))


class TestCleanupOrphans(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='gt-covers-')
        self._orig = covers.COVERS_DIR
        covers.COVERS_DIR = self.tmp
        for name in ('aaa.png', 'bbb.png', 'ccc.webp', 'nota.txt'):
            with open(os.path.join(self.tmp, name), 'wb') as f:
                f.write(b'x' * 100)

    def tearDown(self):
        covers.COVERS_DIR = self._orig

    def test_borra_solo_las_no_referenciadas(self):
        removed, freed = covers.cleanup_orphans({'aaa'})   # sólo aaa se conserva
        self.assertEqual(removed, 2)                        # bbb.png y ccc.webp
        self.assertGreater(freed, 0)
        quedan = set(os.listdir(self.tmp))
        self.assertIn('aaa.png', quedan)
        self.assertIn('nota.txt', quedan)                   # no toca lo que no es portada
        self.assertNotIn('bbb.png', quedan)

    def test_keep_vacio_no_borra_nada(self):
        # Salvaguarda: con keep vacío no debe vaciar la carpeta.
        removed, freed = covers.cleanup_orphans(set())
        self.assertEqual(removed, 0)
        self.assertEqual(freed, 0)
        self.assertEqual(len(os.listdir(self.tmp)), 4)


class TestWebp(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='gt-covers-')
        self._orig = covers.COVERS_DIR
        covers.COVERS_DIR = self.tmp

    def tearDown(self):
        covers.COVERS_DIR = self._orig

    def _touch(self, name):
        with open(os.path.join(self.tmp, name), 'wb') as f:
            f.write(b'x')

    def test_nuevas_portadas_son_webp(self):
        self.assertTrue(covers.local_path('abc').endswith('abc.webp'))

    def test_png_heredado_sigue_reconociendose(self):
        self._touch('old.png')
        self.assertTrue(covers.has_local('old'))
        self.assertEqual(covers.public_url('old'), '/covers/old.png')

    def test_webp_tiene_prioridad(self):
        self._touch('dup.png'); self._touch('dup.webp')
        self.assertEqual(covers.public_url('dup'), '/covers/dup.webp')

    def test_sin_fichero_no_hay_url(self):
        self.assertIsNone(covers.public_url('nada'))

    def test_sniff_ext(self):
        self.assertEqual(covers.sniff_ext(b'RIFF\x00\x00\x00\x00WEBPVP8 '), '.webp')
        self.assertEqual(covers.sniff_ext(b'\x89PNG\r\n\x1a\n....'), '.png')
        self.assertEqual(covers.sniff_ext(b'\xff\xd8\xff\xe0'), '.jpg')


if __name__ == '__main__':
    unittest.main(verbosity=2)
