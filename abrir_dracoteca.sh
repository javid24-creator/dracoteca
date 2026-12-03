#!/usr/bin/env bash
# Dracoteca — lanzador para Linux y macOS
set -euo pipefail
cd "$(dirname "$0")"

echo
echo " ========================================="
echo "    DRACOTECA"
echo " ========================================="
echo

PY=""
for c in python3 python; do
  if command -v "$c" >/dev/null 2>&1; then PY="$c"; break; fi
done

if [ -z "$PY" ]; then
  echo " ERROR: no se encontró Python 3."
  echo " Instálalo con tu gestor de paquetes (apt install python3 / brew install python)."
  exit 1
fi

# Entorno virtual (se crea la primera vez)
if [ ! -x ".venv/bin/python" ]; then
  echo " Primera ejecución: creando entorno virtual…"
  if "$PY" -m venv .venv 2>/dev/null; then
    .venv/bin/python -m pip install --upgrade pip --quiet
    .venv/bin/python -m pip install -r requirements.txt --quiet
    echo " Listo."
    echo
  else
    echo " No se pudo crear el entorno virtual; se usará el Python del sistema."
  fi
fi

[ -x ".venv/bin/python" ] && PY=".venv/bin/python"

echo " Usando: $PY"
echo " Para detener: Ctrl+C"
echo " ========================================="
echo

exec "$PY" servidor.py "$@"
