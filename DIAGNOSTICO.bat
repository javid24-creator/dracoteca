@echo off
title Dracoteca - Diagnostico
cd /d "%~dp0"

echo.
echo  =========================================
echo     DIAGNOSTICO DE DRACOTECA
echo  =========================================
echo.
echo  Copia TODO lo que aparezca debajo.
echo.

echo  --- Carpeta actual ---
cd
echo.

echo  --- Archivos que deben existir ---
if exist "servidor.py"       (echo  [OK]    servidor.py)       else (echo  [FALTA] servidor.py)
if exist "index.html"        (echo  [OK]    index.html)        else (echo  [FALTA] index.html)
if exist "requirements.txt"  (echo  [OK]    requirements.txt)  else (echo  [FALTA] requirements.txt)
if exist "gt\server.py"      (echo  [OK]    gt\server.py)      else (echo  [FALTA] gt\server.py)
if exist "assets\js\main.js"  (echo  [OK]    assets\js)         else (echo  [FALTA] assets\js)
if exist "data\userdata.json"  (echo  [OK]    data\userdata.json) else (echo  [--]    data\userdata.json: aun no existe, es normal si todavia no has anadido juegos)
if exist ".venv\Scripts\python.exe" (echo  [OK]    entorno virtual) else (echo  [--]    sin entorno virtual)
echo.

echo  --- Versiones de Python detectadas ---
where py       2>nul && py -3 --version       2>&1
where python   2>nul && python --version      2>&1
where python3  2>nul && python3 --version     2>&1
echo.

echo  --- Comprobacion de dependencias ---
if exist ".venv\Scripts\python.exe" goto diag_venv
where py >nul 2>&1
if errorlevel 1 goto diag_python
py -3 servidor.py --check
goto diag_puerto

:diag_python
where python >nul 2>&1
if errorlevel 1 goto diag_nopy
python servidor.py --check
goto diag_puerto

:diag_venv
".venv\Scripts\python.exe" servidor.py --check
goto diag_puerto

:diag_nopy
echo  No hay Python disponible para comprobar.

:diag_puerto
echo.
echo  --- Puerto 8765 ---
netstat -ano ^| findstr ":8765" >nul 2>&1
if errorlevel 1 echo  Puerto 8765 libre.
if not errorlevel 1 echo  Puerto 8765 EN USO (el servidor buscara otro automaticamente):
netstat -ano | findstr ":8765"
echo.

echo  =========================================
echo  Fin del diagnostico.
echo.
pause
