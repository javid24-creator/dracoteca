"""Verifica la integridad de los imports ES entre los módulos de assets/js.

Por qué es un test aparte: el harness del frontend prueba la lógica llamando a
las funciones con TODOS los exports en el ámbito, así que NO detecta que un
módulo use algo de otro sin importarlo (falla sólo en el navegador, dentro de
una función). Esto lo comprueba de forma estática: cada identificador que un
módulo toma de otro módulo debe estar importado o declarado en él.

Ejecutar:  python -m unittest discover tests
"""
import glob
import os
import re
import unittest

JS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'assets', 'js')

# Sólo declaraciones de nivel superior (sin sangría). Es estricto a propósito:
# una variable local que se llama igual que un export de otro módulo también
# da aviso, porque si no taparía un import que falte de verdad en ese archivo.
DECL = re.compile(r'^(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)', re.M)

FIX_HINT = ('Cómo resolverlo: si usas la función/constante del otro módulo, añádela a su '
            '`import { … }`; si es una variable local que se llama igual, renómbrala '
            '(p. ej. byId → titleById) para no confundirlas.')
IMPORT = re.compile(r"import\s*\{([^}]*)\}\s*from\s*'\./([^']+)'")
NORMAL = re.compile(r'(?<![.\w$])([A-Za-z_$][\w$]*)')
SPREAD = re.compile(r'\.\.\.\s*([A-Za-z_$][\w$]*)')


def _strip_comments_strings(code):
    """Quita comentarios y el contenido de las cadenas para no contar
    identificadores que sólo aparecen en texto/comentarios."""
    code = re.sub(r'/\*.*?\*/', ' ', code, flags=re.S)      # bloque
    code = re.sub(r'//[^\n]*', ' ', code)                    # línea
    code = re.sub(r'"(?:\\.|[^"\\])*"', '""', code)          # "…"
    code = re.sub(r"'(?:\\.|[^'\\])*'", "''", code)          # '…'
    code = re.sub(r'`(?:\\.|[^`\\])*`', '``', code)          # `…` (aprox.)
    return code


def _load():
    files = [f for f in sorted(glob.glob(os.path.join(JS_DIR, '*.js')))
             if os.path.basename(f) != 'main.js']
    raw = {f: open(f, encoding='utf-8').read() for f in files}
    decls = {f: set(DECL.findall(raw[f])) for f in files}
    provider = {}
    for f in files:
        for n in decls[f]:
            provider[n] = f
    return files, raw, decls, provider


class TestEsmImports(unittest.TestCase):
    def test_sin_imports_faltantes(self):
        files, raw, decls, provider = _load()
        problems = []
        for f in files:
            imported = set()
            for grp, _mod in IMPORT.findall(raw[f]):
                imported |= {x.strip() for x in grp.split(',') if x.strip()}
            code = _strip_comments_strings(raw[f])
            used = set(NORMAL.findall(code)) | set(SPREAD.findall(code))
            for n in used:
                if n in provider and provider[n] != f and n not in decls[f] and n not in imported:
                    problems.append(f'{os.path.basename(f)} usa {n} '
                                    f'(de {os.path.basename(provider[n])}) sin importarlo')
        self.assertEqual(sorted(problems), [],
                         'imports ES faltantes:\n  ' + '\n  '.join(sorted(problems)) + '\n' + FIX_HINT)

    def test_main_reexporta_todos_los_modulos(self):
        main = os.path.join(JS_DIR, 'main.js')
        self.assertTrue(os.path.exists(main), 'falta main.js')
        content = open(main, encoding='utf-8').read()
        files = [os.path.basename(f) for f in sorted(glob.glob(os.path.join(JS_DIR, '*.js')))
                 if os.path.basename(f) != 'main.js']
        for f in files:
            self.assertIn(f"'./{f}'", content, f'main.js no reexporta {f}')


if __name__ == '__main__':
    unittest.main(verbosity=2)
