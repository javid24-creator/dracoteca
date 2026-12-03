"""Tests de escritura/lectura de storage: control de versión (anti-clobber
entre pestañas) y que ya NO se duplican los mapas heredados en disco.

Usa un DATA_FILE temporal para no tocar la biblioteca real.

Ejecutar:  python -m unittest discover tests
"""
import json
import os
import sys
import tempfile
import time
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt import storage  # noqa: E402


class StorageTempCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='gt-test-')
        self._data = storage.DATA_FILE
        self._backup = storage.BACKUP_DIR
        storage.DATA_FILE = os.path.join(self.tmp, 'userdata.json')
        storage.BACKUP_DIR = os.path.join(self.tmp, 'backups')
        os.makedirs(storage.BACKUP_DIR, exist_ok=True)

    def tearDown(self):
        storage.DATA_FILE = self._data
        storage.BACKUP_DIR = self._backup


class TestWriteReturnsSavedAt(StorageTempCase):
    def test_write_devuelve_savedat_y_juegos(self):
        res = storage.write({'games': [{'name': 'Halo'}, {'name': 'Doom'}]})
        self.assertEqual(res['games'], 2)
        self.assertIsInstance(res['savedAt'], int)
        # queda en disco
        with open(storage.DATA_FILE, encoding='utf-8') as f:
            on_disk = json.load(f)
        self.assertEqual(on_disk['savedAt'], res['savedAt'])


class TestNoLegacyMapsOnDisk(StorageTempCase):
    def test_disco_sin_mapas_por_nombre(self):
        storage.write({
            'games': [{'name': 'Halo'}],
            'covers': {'Halo': 'http://x/y.webp'},   # entrada heredada
        })
        with open(storage.DATA_FILE, encoding='utf-8') as f:
            on_disk = json.load(f)
        for k in ('covers', 'igdbIds', 'summaries', 'hltbIds'):
            self.assertNotIn(k, on_disk, f'{k} no debería persistirse')
        # pero la portada sí se conserva, movida a meta[id]
        gid = on_disk['games'][0]['id']
        self.assertEqual(on_disk['meta'][gid]['cover'], 'http://x/y.webp')


class TestConcurrencyGuard(StorageTempCase):
    def test_write_obsoleto_lanza_stalewrite(self):
        first = storage.write({'games': [{'name': 'Halo'}]})
        base = first['savedAt']
        # Otra "pestaña" guarda después (savedAt mayor)
        time.sleep(1.1)
        storage.write({'games': [{'name': 'Halo'}, {'name': 'Doom'}]})
        # Ahora intentamos guardar con una base vieja → conflicto
        with self.assertRaises(storage.StaleWrite):
            storage.write({'games': [{'name': 'Halo'}]}, base_saved_at=base)

    def test_write_con_base_actual_ok(self):
        first = storage.write({'games': [{'name': 'Halo'}]})
        # guardar con la base correcta no da conflicto
        res = storage.write({'games': [{'name': 'Halo'}, {'name': 'Doom'}]},
                            base_saved_at=first['savedAt'])
        self.assertEqual(res['games'], 2)

    def test_stalewrite_lleva_el_savedat_actual(self):
        first = storage.write({'games': [{'name': 'Halo'}]})
        time.sleep(1.1)
        second = storage.write({'games': [{'name': 'Halo'}, {'name': 'Doom'}]})
        try:
            storage.write({'games': [{'name': 'Halo'}]}, base_saved_at=first['savedAt'])
            self.fail('debería haber lanzado StaleWrite')
        except storage.StaleWrite as e:
            self.assertEqual(e.current_saved_at, second['savedAt'])


class TestRestoreBackup(StorageTempCase):
    def test_restaura_desde_backup(self):
        # Estado A (2 juegos) → backup; luego estado B (1 juego)
        storage.write({'games': [{'name': 'Halo'}, {'name': 'Doom'}]})
        backup = os.path.basename(storage.make_backup('manual'))
        storage.write({'games': [{'name': 'Solo'}]})
        # Restaurar el backup devuelve el estado A
        res = storage.restore_backup(backup)
        self.assertEqual(res['games'], 2)
        with open(storage.DATA_FILE, encoding='utf-8') as f:
            names = {g['name'] for g in json.load(f)['games']}
        self.assertEqual(names, {'Halo', 'Doom'})

    def test_backup_inexistente_rechazado(self):
        with self.assertRaises(storage.InvalidData):
            storage.restore_backup('no-existe.json.gz')

    def test_no_acepta_rutas(self):
        # Nada de path traversal en el nombre del backup.
        with self.assertRaises(storage.InvalidData):
            storage.restore_backup('../../etc/passwd')


if __name__ == '__main__':
    unittest.main(verbosity=2)
