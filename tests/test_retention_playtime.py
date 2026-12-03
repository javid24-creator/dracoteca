"""Retención escalonada de copias y lectura del tiempo jugado de las cuentas."""
import os
import sys
import time
import unittest
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt import achievements, storage  # noqa: E402


def ts(s):
    return datetime.strptime(s, '%Y-%m-%d %H:%M').timestamp()


class TestRetention(unittest.TestCase):
    def test_guarda_recientes_uno_por_dia_y_por_mes(self):
        now = ts('2026-11-26 22:00')
        entries = []
        # 30 copias hoy (cada 10 min), 20 días anteriores con 3 copias, y meses viejos
        for i in range(30):
            entries.append((f'hoy-{i:02d}-auto', now - i * 600))
        for d in range(1, 21):
            for k in range(3):
                entries.append((f'dia{d:02d}-{k}-auto', now - d * 86400 - k * 600))
        for m in range(1, 16):
            entries.append((f'mes{m:02d}-auto', now - (40 + m * 30) * 86400))
        keep = storage.backups_to_keep(entries, now)
        # las 10 más nuevas
        self.assertTrue(all(f'hoy-{i:02d}-auto' in keep for i in range(10)))
        self.assertNotIn('hoy-15-auto', keep)
        # el último de cada uno de los 13 días anteriores (14 días contando hoy)
        self.assertIn('dia01-0-auto', keep)
        self.assertIn('dia13-0-auto', keep)
        self.assertNotIn('dia01-1-auto', keep)
        self.assertNotIn('dia18-0-auto', keep)        # fuera de los 14 días… salvo que sea el de su mes
        # no crece sin límite
        self.assertLessEqual(len(keep), storage.BACKUPS_TO_KEEP + storage.DAILY_TO_KEEP + storage.MONTHLY_TO_KEEP)

    def test_copias_de_seguridad_un_mes(self):
        now = time.time()
        entries = [(f'n{i:02d}-auto', now - i * 60) for i in range(20)]
        entries.append(('x-pre-borrado', now - 5 * 86400 - 30))
        entries.append(('y-pre-borrado', now - 40 * 86400))
        keep = storage.backups_to_keep(entries, now)
        self.assertIn('x-pre-borrado', keep)


class TestPlaytime(unittest.TestCase):
    def test_duracion_iso_de_psn(self):
        self.assertEqual(achievements.iso_minutes('PT228H56M33S'), 228 * 60 + 56)
        self.assertEqual(achievements.iso_minutes('PT45M'), 45)
        self.assertEqual(achievements.iso_minutes('P1DT2H'), 26 * 60)
        self.assertIsNone(achievements.iso_minutes(''))
        self.assertIsNone(achievements.iso_minutes('basura'))

    def test_minutos_de_xbox_en_cualquier_forma(self):
        d = {'groups': [{'statlistscollection': [{'stats': [
            {'name': 'MinutesPlayed', 'value': '1234', 'type': 'Integer'}]}]}]}
        self.assertEqual(achievements._find_minutes(d), 1234)
        self.assertIsNone(achievements._find_minutes({'stats': [{'name': 'Otra', 'value': 3}]}))


if __name__ == '__main__':
    unittest.main()
