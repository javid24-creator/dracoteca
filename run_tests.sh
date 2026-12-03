#!/usr/bin/env bash
# Ejecuta toda la batería de tests (backend Python + frontend Node).
# Uso:  ./run_tests.sh
set -u
cd "$(dirname "$0")"

fail=0

# Mismo Python que usa la app: el del entorno virtual si existe.
PY=python3
[ -x ".venv/bin/python" ] && PY=".venv/bin/python"

echo "== Backend (Python: $PY) =="
if "$PY" -m unittest discover -s tests -v; then
  echo "  backend OK"
else
  echo "  backend FALLÓ"; fail=1
fi

echo
echo "== Frontend (Node) =="
if command -v node >/dev/null 2>&1; then
  if node tests/frontend/run.mjs; then
    echo "  frontend OK"
  else
    echo "  frontend FALLÓ"; fail=1
  fi
else
  echo "  (node no encontrado — se omiten los tests del frontend)"
fi

echo
[ "$fail" -eq 0 ] && echo "TODO OK" || echo "HAY FALLOS"
exit "$fail"
