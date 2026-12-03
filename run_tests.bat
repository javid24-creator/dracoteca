@echo off
REM Ejecuta toda la bateria de tests (backend Python + frontend Node).
setlocal
cd /d "%~dp0"
set FAIL=0

rem Mismo Python que usa la app: el del entorno virtual si existe.
set "PY="
if exist ".venv\Scripts\python.exe" set "PY=.venv\Scripts\python.exe"
if not defined PY (
  where py >nul 2>nul
  if not errorlevel 1 set "PY=py -3"
)
if not defined PY set "PY=python"

echo == Backend (Python: %PY%) ==
%PY% -m unittest discover -s tests -v
if errorlevel 1 set FAIL=1

echo.
echo == Frontend (Node) ==
where node >nul 2>nul
if errorlevel 1 (
  echo   (node no encontrado - se omiten los tests del frontend^)
) else (
  node tests\frontend\run.mjs
  if errorlevel 1 set FAIL=1
)

echo.
if "%FAIL%"=="0" (
  echo TODO OK
) else (
  echo HAY FALLOS
)
exit /b %FAIL%
