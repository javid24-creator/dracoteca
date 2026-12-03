"""Tests de las extensiones locales (gt/extensions.py).

Usan una carpeta temporal con extensiones de prueba: no dependen de lo que
tengas instalado en extensions/.

Ejecutar:  python -m unittest discover tests
"""
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt import extensions  # noqa: E402


def _write(path, text=''):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(text)


class TestExtensions(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = self.tmp.name
        _write(os.path.join(d, 'demo', 'client.js'), 'export function setup() {}')
        _write(os.path.join(d, 'demo', 'style.css'), '.x{}')
        _write(os.path.join(d, 'demo', 'server.py'),
               'def hola(handler, query):\n    return "hola"\nGET = {"hola": hola, "nofn": 3}\n')
        _write(os.path.join(d, 'demo', 'secreto.txt'), 'no se sirve')
        _write(os.path.join(d, 'rota', 'server.py'), 'esto no es python (')
        _write(os.path.join(d, 'Mayus', 'client.js'), '')        # nombre no válido
        _write(os.path.join(d, 'vacia', 'LEEME.txt'), '')         # sin client.js ni server.py
        p_dir = mock.patch.object(extensions, 'EXT_DIR', d)
        p_dir.start()
        self.addCleanup(p_dir.stop)
        p_loaded = mock.patch.object(extensions, '_loaded', None)
        p_loaded.start()
        self.addCleanup(p_loaded.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_descubre_solo_las_validas(self):
        names = [e['name'] for e in extensions.loaded()]
        self.assertEqual(names, ['demo', 'rota'])

    def test_lista_publica_sin_rutas_del_servidor(self):
        demo = [e for e in extensions.public_list() if e['name'] == 'demo'][0]
        self.assertEqual(demo, {'name': 'demo', 'js': '/extensions/demo/client.js',
                                'css': '/extensions/demo/style.css'})

    def test_server_py_roto_no_tumba_nada(self):
        rota = [e for e in extensions.loaded() if e['name'] == 'rota'][0]
        self.assertEqual(rota['get'], {})

    def test_rutas(self):
        fn = extensions.get_route('/api/ext/demo/hola')
        self.assertEqual(fn(None, {}), 'hola')
        self.assertIsNone(extensions.get_route('/api/ext/demo/nofn'))
        self.assertIsNone(extensions.get_route('/api/ext/otra/hola'))
        self.assertIsNone(extensions.get_route('/api/ext/demo/../hola'))

    def test_solo_sirve_client_js_y_style_css(self):
        self.assertTrue(extensions.static_file('/extensions/demo/client.js'))
        self.assertTrue(extensions.static_file('/extensions/demo/style.css'))
        for bad in ('/extensions/demo/server.py', '/extensions/demo/secreto.txt',
                    '/extensions/../config.json', '/extensions/demo/../../config.json',
                    '/extensions/Mayus/client.js', '/extensions/nada/client.js'):
            self.assertIsNone(extensions.static_file(bad), bad)


if __name__ == '__main__':
    unittest.main()
