"""Logging simple con marca de tiempo y etiqueta.

Escribe siempre a consola (formato bonito, con flush) y —cuando el servidor
arranca de verdad (setup_console)— también a un fichero rotativo en
data/dracoteca.log, para poder diagnosticar problemas que el usuario reporte
después de cerrar la ventana. Los tests no activan el fichero, así que no
ensucian el disco.
"""
import datetime
import logging
import os
import sys
from logging.handlers import RotatingFileHandler

_LOG_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                        'demo-data' if os.environ.get('GT_DEMO') == '1' else 'data')
LOG_FILE = os.path.join(_LOG_DIR, 'dracoteca.log')

_file_enabled = False
_file_logger = None
_file_init_done = False


def _get_file_logger():
    """Crea (una sola vez) el logger a fichero rotativo. None si no se puede."""
    global _file_logger, _file_init_done
    if _file_init_done:
        return _file_logger
    _file_init_done = True
    try:
        os.makedirs(_LOG_DIR, exist_ok=True)
        lg = logging.getLogger('dracoteca')
        lg.setLevel(logging.INFO)
        lg.propagate = False
        if not lg.handlers:
            h = RotatingFileHandler(LOG_FILE, maxBytes=1_000_000, backupCount=3, encoding='utf-8')
            h.setFormatter(logging.Formatter('%(asctime)s %(message)s', '%Y-%m-%d %H:%M:%S'))
            lg.addHandler(h)
        _file_logger = lg
    except Exception:
        _file_logger = None
    return _file_logger


def enable_file_logging():
    """Activa el log a fichero (lo llama setup_console al arrancar el servidor)."""
    global _file_enabled
    _file_enabled = True
    _get_file_logger()


def log(msg, tag='INFO'):
    ts = datetime.datetime.now().strftime('%H:%M:%S')
    line = f'[{ts}] [{tag}] {msg}'
    try:
        print(line, flush=True)
    except UnicodeEncodeError:
        safe = str(msg).encode('ascii', 'replace').decode('ascii')
        print(f'[{ts}] [{tag}] {safe}', flush=True)
    if _file_enabled:
        lg = _get_file_logger()
        if lg:
            try:
                lg.info(f'[{tag}] {msg}')
            except Exception:
                pass


def setup_console():
    """En Windows fuerza UTF-8 en stdout/stderr para que los emojis no rompan."""
    if sys.platform == 'win32':
        import io
        try:
            sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')
            sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8', errors='replace')
        except Exception:
            pass
    enable_file_logging()
