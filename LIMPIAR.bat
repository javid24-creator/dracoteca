@echo off
setlocal enabledelayedexpansion
title Dracoteca - Limpieza
cd /d "%~dp0"

echo.
echo  =========================================
echo     LIMPIEZA DE DRACOTECA
echo  =========================================
echo.
echo  Sirve para liberar espacio o arreglar una instalacion que da
echo  errores raros. Se va a borrar:
echo.
echo    1. .venv\           el entorno de Python con sus dependencias.
echo                        Se vuelve a crear solo la proxima vez que abras
echo                        ABRIR_DRACOTECA.bat (tarda un par de minutos y
echo                        necesita internet).
echo.
echo    2. __pycache__\     archivos temporales de Python. Se regeneran solos.
echo.
echo  NO se toca nada de esto:
echo    data\               (tu biblioteca, copias de seguridad y cache)
echo    covers\             (portadas descargadas)
echo    config.json         (tus claves)
echo    el codigo de la app
echo.
set /p RESP="  Continuar? (S/N): "
if /i not "%RESP%"=="S" goto cancelado
echo.

rem ---------- 1. Entorno virtual ----------
if not exist ".venv" goto sin_venv
echo  [1/2] Borrando .venv ... (puede tardar unos segundos)
rmdir /s /q ".venv"
if exist ".venv" (
  echo        AVISO: no se pudo borrar del todo. Cierra cualquier ventana
  echo        de Dracoteca o del editor que lo este usando y reintenta.
) else (
  echo        .venv borrado.
)
goto pycache

:sin_venv
echo  [1/2] No hay .venv, nada que borrar.

rem ---------- 2. Caches de Python ----------
:pycache
echo  [2/2] Borrando __pycache__ ...
set /a PC=0
for /d /r %%D in (__pycache__) do (
  if exist "%%D" (
    rd /s /q "%%D"
    set /a PC+=1
  )
)
echo        !PC! carpeta(s) de cache borrada(s).

echo.
echo  =========================================
echo   Listo. Abre ABRIR_DRACOTECA.bat cuando
echo   quieras: el entorno se reinstala solo.
echo  =========================================
echo.
pause
goto :eof

:cancelado
echo.
echo  Cancelado. No se ha borrado nada.
echo.
pause
