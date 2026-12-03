"""Tests de la capa HTTP — la parte con implicaciones de seguridad.

Levanta el servidor real en un puerto efímero y le habla con sockets crudos
(para poder mandar rutas y cabeceras que un cliente normal normalizaría).
Cubre: control de Host/Origin (anti DNS-rebinding y cross-site), lista blanca
de estáticos, guardas anti path-traversal y la regex de nombres de portada.

Ejecutar:  python -m unittest discover tests
"""
import os
import socket
import sys
import threading
import unittest
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from gt.server import Handler  # noqa: E402

_httpd = None
_port = None


def setUpModule():
    global _httpd, _port
    _httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    _httpd.daemon_threads = True
    _port = _httpd.server_address[1]
    threading.Thread(target=_httpd.serve_forever, daemon=True).start()


def tearDownModule():
    if _httpd:
        _httpd.shutdown()
        _httpd.server_close()


def raw_request(path, host='127.0.0.1', method='GET', extra_headers=None, body=None):
    """Manda una petición HTTP cruda y devuelve (código, cuerpo_bytes)."""
    body_bytes = body.encode('utf-8') if isinstance(body, str) else (body or b'')
    headers = [f'{method} {path} HTTP/1.1', f'Host: {host}', 'Connection: close']
    if body_bytes:
        headers.append('Content-Type: application/json')
        headers.append(f'Content-Length: {len(body_bytes)}')
    for k, v in (extra_headers or {}).items():
        headers.append(f'{k}: {v}')
    raw = ('\r\n'.join(headers) + '\r\n\r\n').encode('latin-1') + body_bytes

    s = socket.create_connection(('127.0.0.1', _port), timeout=5)
    try:
        s.sendall(raw)
        data = b''
        while True:
            chunk = s.recv(4096)
            if not chunk:
                break
            data += chunk
    finally:
        s.close()

    head, _, body = data.partition(b'\r\n\r\n')
    status_line = head.split(b'\r\n', 1)[0].decode('latin-1')
    code = int(status_line.split(' ')[1])
    return code, body


class TestStaticServing(unittest.TestCase):
    def test_sirve_index(self):
        code, body = raw_request('/')
        self.assertEqual(code, 200)
        self.assertIn(b'Dracoteca', body)

    def test_sirve_css(self):
        code, _ = raw_request('/assets/css/app.css')
        self.assertEqual(code, 200)

    def test_no_sirve_codigo_del_servidor(self):
        code, _ = raw_request('/gt/server.py')
        self.assertEqual(code, 404)

    def test_no_sirve_config(self):
        # config.json tiene las credenciales: nunca debe salir por HTTP.
        code, _ = raw_request('/config.json')
        self.assertEqual(code, 404)

    def test_no_sirve_userdata(self):
        code, _ = raw_request('/data/userdata.json')
        self.assertEqual(code, 404)


class TestContentSecurityPolicy(unittest.TestCase):
    def _csp(self):
        s = socket.create_connection(('127.0.0.1', _port), timeout=5)
        try:
            s.sendall(b'GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n')
            data = b''
            while True:
                chunk = s.recv(4096)
                if not chunk:
                    break
                data += chunk
        finally:
            s.close()
        head = data.split(b'\r\n\r\n', 1)[0].decode('latin-1').lower()
        for line in head.split('\r\n'):
            if line.startswith('content-security-policy:'):
                return line.split(':', 1)[1].strip()
        return None

    def test_csp_presente_en_html(self):
        self.assertIsNotNone(self._csp(), 'el HTML debe llevar cabecera CSP')

    def test_csp_connect_src_self(self):
        self.assertIn("connect-src 'self'", self._csp())

    def test_csp_script_src_sin_unsafe_inline(self):
        # Tras la delegación de eventos no debe hacer falta 'unsafe-inline' en scripts.
        csp = self._csp()
        script = next((p for p in csp.split(';') if 'script-src' in p), '')
        self.assertNotIn('unsafe-inline', script,
                         "script-src no debería permitir 'unsafe-inline'")


class TestSecurityHeaders(unittest.TestCase):
    def test_host_ajeno_bloqueado(self):
        # DNS-rebinding: un Host que no es localhost se rechaza.
        code, _ = raw_request('/', host='evil.example.com')
        self.assertEqual(code, 403)

    def test_origin_cross_site_bloqueado(self):
        code, _ = raw_request('/', extra_headers={'Origin': 'https://evil.example.com'})
        self.assertEqual(code, 403)

    def test_origin_localhost_permitido(self):
        code, _ = raw_request('/', extra_headers={'Origin': 'http://localhost'})
        self.assertEqual(code, 200)


class TestGamePayload(unittest.TestCase):
    def test_incluye_similar_y_release_date(self):
        from gt import server
        game = {
            'id': 1, 'name': 'X', 'first_release_date': 1893456000,
            'similar_games': [
                {'id': 2, 'name': 'Y', 'cover': {'image_id': 'ab12'}},
                {'id': 3, 'name': None},                 # sin nombre → se descarta
            ],
        }
        p = server._game_payload(game, do_translate=False, want_local_cover=False)
        self.assertEqual(p['releaseDate'], 1893456000)
        self.assertEqual(len(p['similar']), 1)
        self.assertEqual(p['similar'][0]['name'], 'Y')
        self.assertTrue(str(p['similar'][0]['coverUrl']).endswith('ab12.webp'))


class TestApiEndpoints(unittest.TestCase):
    def test_upcoming_sin_igdb_da_400(self):
        from unittest.mock import patch
        from gt import server
        with patch.object(server, 'igdb_credentials', return_value=('', '')):
            code, _ = raw_request('/api/upcoming', method='POST', body='{"genres":[]}')
        self.assertEqual(code, 400)

    def test_restore_backup_inexistente_da_404(self):
        code, _ = raw_request('/api/restore', method='POST', body='{"file":"no-existe.json.gz"}')
        self.assertEqual(code, 404)

    def test_endpoint_desconocido_da_404(self):
        code, _ = raw_request('/api/no-existe-123', method='POST', body='{}')
        self.assertEqual(code, 404)


class TestPathTraversal(unittest.TestCase):
    def test_escape_fuera_de_base(self):
        # Salir de la carpeta del proyecto debe dar 403 (nunca 200).
        code, _ = raw_request('/assets/../../etc/passwd')
        self.assertIn(code, (403, 404))

    def test_config_via_assets_bloqueado(self):
        # Aunque config.json esté dentro de BASE_DIR, la lista de extensiones
        # permitidas en /assets/ no incluye .json.
        code, _ = raw_request('/assets/../config.json')
        self.assertEqual(code, 403)

    def test_codigo_via_assets_bloqueado(self):
        code, _ = raw_request('/assets/../gt/storage.py')
        self.assertEqual(code, 403)


class TestProxyImg(unittest.TestCase):
    def test_solo_hosts_de_imagenes(self):
        from gt.server import _img_url_allowed, _image_type
        self.assertTrue(_img_url_allowed('https://cdn.cloudflare.steamstatic.com/steam/apps/1/library_600x900.jpg'))
        self.assertTrue(_img_url_allowed('https://image.api.playstation.com/x.png'))
        for bad in ('http://images.igdb.com/a', 'https://evil.com/a', 'https://images.igdb.com.evil.com/a',
                    'https://user@images.igdb.com/a', 'https://images.igdb.com:8080/a', 'file:///etc/passwd', ''):
            self.assertFalse(_img_url_allowed(bad), bad)
        self.assertEqual(_image_type(b'\xff\xd8\xff\xe0...'), 'image/jpeg')
        self.assertIsNone(_image_type(b'<html>'))

    def test_dominio_ajeno_403(self):
        code, _ = raw_request('/api/proxyimg?url=https%3A%2F%2Fevil.com%2Fa.png')
        self.assertEqual(code, 403)


class TestCoverFilename(unittest.TestCase):
    def test_nombre_invalido_rechazado(self):
        code, _ = raw_request('/covers/../config.json')
        self.assertEqual(code, 403)

    def test_nombre_valido_inexistente_es_404(self):
        # La regex acepta el nombre; simplemente el fichero no existe → 404.
        code, _ = raw_request('/covers/noexiste123.png')
        self.assertEqual(code, 404)


if __name__ == '__main__':
    unittest.main(verbosity=2)
