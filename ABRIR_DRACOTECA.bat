@echo off
title Dracoteca
cd /d "%~dp0"

echo.
echo  =========================================
echo     DRACOTECA
echo  =========================================
echo.

rem ---------- 1. Localizar Python ----------
set "PY="

where py >nul 2>&1
if errorlevel 1 goto probar_python
set "PY=py -3"
goto tengo_python

:probar_python
where python >nul 2>&1
if errorlevel 1 goto probar_python3
set "PY=python"
goto tengo_python

:probar_python3
where python3 >nul 2>&1
if errorlevel 1 goto sin_python
set "PY=python3"

:tengo_python
echo  Python encontrado: %PY%
echo.

rem ---------- 2. Entorno virtual ----------
if exist ".venv\Scripts\python.exe" goto usar_venv

echo  Primera ejecucion: creando el entorno virtual...
echo  (esto solo pasa una vez y puede tardar un par de minutos)
echo.
%PY% -m venv .venv
if errorlevel 1 goto sin_venv
if not exist ".venv\Scripts\python.exe" goto sin_venv

echo  Instalando dependencias...
".venv\Scripts\python.exe" -m pip install --upgrade pip --quiet
".venv\Scripts\python.exe" -m pip install -r requirements.txt --quiet
echo  Dependencias instaladas.
echo.

:usar_venv
if not exist ".venv\Scripts\python.exe" goto arrancar
set "PY=.venv\Scripts\python.exe"
goto arrancar

:sin_venv
echo.
echo  AVISO: no se pudo crear el entorno virtual.
echo  Se usara el Python del sistema. Si faltan dependencias, ejecuta:
echo     pip install -r requirements.txt
echo.

:arrancar
echo  Usando: %PY%
echo  Para detener el servidor: cierra esta ventana o pulsa Ctrl+C
echo  =========================================
echo.

%PY% servidor.py %*
set "CODIGO=%ERRORLEVEL%"

echo.
echo  =========================================
if "%CODIGO%"=="0" goto fin
echo  El servidor termino con un error (codigo %CODIGO%).
echo  Lee el mensaje de arriba: suele decir exactamente que falta.
echo  Si no se entiende, ejecuta DIAGNOSTICO.bat y comparte el resultado.
goto fin

:sin_python
echo.
echo  ERROR: no se encontro Python en este equipo.
echo.
echo  Instala Python 3.9 o superior desde https://www.python.org
echo  IMPORTANTE: marca la casilla "Add Python to PATH" al instalarlo,
echo  luego cierra esta ventana y vuelve a intentarlo.
echo.

:fin
echo.
pause
