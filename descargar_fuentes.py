#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Vuelve a descargar las fuentes (Bebas Neue y DM Sans) en assets/fonts/.

No hace falta para usar la app: las fuentes ya vienen incluidas. Sirve sólo si
borraste assets/fonts/ o quieres actualizarlas:   python descargar_fuentes.py

Sin ellas, la app usa la tipografía del sistema (sólo cambia el estilo de los títulos).
"""
import os
import re
import ssl
import sys
import urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
FONT_DIR = os.path.join(BASE, 'assets', 'fonts')

# Un User-Agent moderno hace que Google devuelva woff2 (el formato compacto).
UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/120.0 Safari/537.36')

FAMILIES = {
    'dm-sans':    'https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,300..800&display=swap',
    'bebas-neue': 'https://fonts.googleapis.com/css2?family=Bebas+Neue&display=swap',
}

ctx = ssl.create_default_context()


def get(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {'User-Agent': UA})
    with urllib.request.urlopen(req, context=ctx, timeout=30) as r:
        return r.read()


def main():
    os.makedirs(FONT_DIR, exist_ok=True)
    ok = 0
    for name, css_url in FAMILIES.items():
        dest = os.path.join(FONT_DIR, name + '.woff2')
        if os.path.exists(dest):
            print(f'  · {name}.woff2 ya existe, se omite')
            ok += 1
            continue
        try:
            css = get(css_url).decode('utf-8', 'replace')
            urls = re.findall(r'url\((https://fonts\.gstatic\.com/[^)]+\.woff2)\)', css)
            if not urls:
                print(f'  ! {name}: no se encontró ningún .woff2 en el CSS')
                continue
            # El primer subconjunto suele ser latin/latin-ext: suficiente para español.
            data = get(urls[-1])
            with open(dest, 'wb') as f:
                f.write(data)
            print(f'  ✓ {name}.woff2 ({len(data) // 1024} KB)')
            ok += 1
        except Exception as e:
            print(f'  ! {name}: {e}')

    print()
    if ok == len(FAMILIES):
        print('Listo. Fuentes guardadas en assets/fonts/.')
        return 0
    print('Algunas fuentes no se pudieron descargar. La app sigue funcionando '
          'con la tipografía del sistema.')
    return 1


if __name__ == '__main__':
    sys.exit(main())
