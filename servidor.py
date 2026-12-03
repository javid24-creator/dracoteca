#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Dracoteca — Servidor Local

Uso:
    python servidor.py              arranca y abre el navegador
    python servidor.py --no-browser arranca sin abrir el navegador
    python servidor.py --check      comprueba dependencias y sale
    python servidor.py --demo       abre una biblioteca de ejemplo (demo-data/),
                                    sin tocar la tuya

Dependencias:  pip install -r requirements.txt
La lógica vive en el paquete gt/ (config, storage, igdb, hltb, covers…).
"""
import os
import sys

if sys.version_info < (3, 9):
    sys.exit('Dracoteca necesita Python 3.9 o superior (tienes %d.%d). '
             'Descárgalo en https://www.python.org' % sys.version_info[:2])

# Debe decidirse ANTES de importar gt: las rutas de datos se fijan al importarlo.
if '--demo' in sys.argv[1:]:
    os.environ['GT_DEMO'] = '1'

from gt.log import log, setup_console  # noqa: E402

REQUIRED = [
    ('howlongtobeatpy', 'howlongtobeatpy', 'tiempos de juego (HowLongToBeat)'),
]
# Pillow ya no hace falta: las portadas se guardan en WebP tal como llegan de
# IGDB. Si estuviera instalado, sólo se usa para recortar el ZIP de portadas.


def check_deps(verbose=True):
    """Informa de las dependencias que faltan. Ya NO instala nada por su cuenta."""
    missing = []
    for import_name, pkg, purpose in REQUIRED:
        try:
            __import__(import_name)
        except ImportError:
            missing.append((pkg, purpose))
    if missing and verbose:
        print()
        log('Faltan dependencias opcionales:', 'SETUP')
        for pkg, purpose in missing:
            log(f'  · {pkg:18s} → {purpose}', 'SETUP')
        log('  Instálalas con:  pip install -r requirements.txt', 'SETUP')
        log('  (la app funciona sin ellas, pero esas funciones quedan inactivas)', 'SETUP')
        print()
    return missing


def main():
    setup_console()
    args = set(sys.argv[1:])

    if '--check' in args:
        missing = check_deps()
        print('OK — todo instalado' if not missing else f'{len(missing)} dependencia(s) faltante(s)')
        return 0 if not missing else 1

    check_deps()

    from gt.server import serve
    serve(open_browser='--no-browser' not in args)
    return 0


if __name__ == '__main__':
    sys.exit(main())
