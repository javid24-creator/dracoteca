# Guía de desarrollo

Cómo está hecho Dracoteca y dónde tocar para cambiar cosas. Para usar la
app, mira el [README](../README.md).

## Estructura

```
servidor.py              Punto de entrada (python servidor.py [--demo] [--no-browser] [--check])
config.json              Tus credenciales (se crea solo; NUNCA se sube: ver config.example.json)
requirements.txt         Dependencias opcionales de Python
index.html               Estructura de la interfaz
sw.js                    Service worker (PWA, arranque sin conexión)
descargar_fuentes.py     Vuelve a descargar las fuentes de assets/fonts/

gt/                      Servidor (Python estándar, sin frameworks)
  config.py                Rutas, catálogos, credenciales y modo demo
  server.py                Rutas HTTP, seguridad (Host/Origin, CSP), gzip/ETag
  storage.py               Guardado atómico, validación, copias, migraciones
  igdb.py                  Cliente de IGDB + limitador de tasa
  hltb.py                  Cliente de HowLongToBeat
  achievements.py          Logros y trofeos: Steam, PlayStation, Xbox
  covers.py                Descarga de portadas
  translate.py             Traducción EN→ES con caché en disco
  matching.py              Coincidencia de nombres
  extensions.py            Extensiones locales (carpeta extensions/)
  log.py                   Registro en consola y en data/dracoteca.log

assets/css/app.css       Todos los estilos (variables de tema al principio)
assets/fonts/            Bebas Neue y DM Sans (OFL, ver OFL.txt)
assets/vendor/sheetjs/   Librería de Excel (Apache 2.0). Se carga sólo al importar/exportar
assets/js/               Interfaz: módulos ES numerados, sin paso de compilación
  01-const.js              Catálogos (plataformas, estados, tiendas…) e iconos  ← EDITA AQUÍ
  02-state.js              Estado, persistencia y deshacer
  03-utils.js              Utilidades y búsqueda difusa
  04-api.js                Llamadas al servidor
  05-charts.js             Gráficos (SVG propio)
  06-dashboard*.js         Motor de filtros único (Dashboard + Biblioteca) y métricas
  07-library*.js           Biblioteca: tarjetas, orden, vistas, sagas, línea de tiempo
  08-detail*.js            Ficha del juego (de tu biblioteca y de descubrimiento)
  09-sources.js            Enlaces a webs externas
  10-hltb.js               HowLongToBeat
  12-io*.js                Importar/exportar, portadas, traducción
  13-app.js                Arranque, navegación, modales, atajos, tema y tamaño de texto
  14-wrapped.js            Resumen del año
  15-recommend.js          Recomendaciones
  16-actions.js            Registro de acciones (data-action → función)
  17-upcoming.js           Lanzamientos
  18-palette.js            Paleta de comandos (Ctrl+K)
  19-achievements.js       Pestaña Trofeos
  20-capture.js            Imágenes para compartir
  21-manage.js             Alta rápida y edición rápida
  22-review.js             "Revisar": cambios sugeridos
  23-playtime.js           Horas jugadas de tus cuentas
  24-extensions.js         Carga de extensiones locales
  main.js                  Punto de entrada: importa todos los módulos

demo/userdata.json       Biblioteca de ejemplo del modo demo
docs/                    Esta guía y las capturas del README
extensions/              Tus complementos locales (no se suben; ver su README)
tests/                   Tests de Python (unittest) y de la interfaz (Node, tests/frontend)

data/                    Tus datos (no se suben): biblioteca, trofeos, cachés, copias, log
covers/                  Portadas descargadas (no se suben)
demo-data/               Datos del modo demo (no se suben; se regeneran)
```

## Principios

- **Sin compilación.** Módulos ES servidos tal cual; nada de npm en tiempo de uso.
- **Nada desde CDN.** Scripts, estilos y fuentes van en el repositorio y la CSP
  sólo permite el propio origen (`script-src 'self'`). Una librería nueva va a
  `assets/vendor/<nombre>/` con su licencia.
- **Sin JavaScript en el HTML.** Los controles llevan `data-action="fn:arg"` y
  la lógica vive en `16-actions.js`. Eso permite una CSP sin `'unsafe-inline'`
  en `script-src`.
- **El navegador sólo habla con el servidor local** (`connect-src 'self'`). Las
  APIs externas pasan por el servidor, que guarda las claves.
- **Nada se borra sin red de seguridad.** Copias al arrancar, cada ~10 minutos
  y antes de borrados masivos; deshacer con `z`.
- **Accesibilidad.** Contraste AA (≥ 4,5:1) en los dos temas, texto ≥ 12 px,
  todo usable con teclado, títulos `h1`/`h2`/`h3` reales y campos con etiqueta.
  Si añades colores o texto, mantén esas reglas.

## Dónde modificar cosas comunes

| Quiero… | Dónde |
|---|---|
| Añadir una plataforma | `assets/js/01-const.js`, lista `PLATFORMS`. Los `<select>` se regeneran solos. |
| Añadir o cambiar un estado | `assets/js/01-const.js`, lista `STATUSES`. |
| Añadir una saga al detector automático | `assets/js/01-const.js`, lista `SAGAS` (último recurso: IGDB ya trae la saga oficial). |
| Cambiar colores del tema | `assets/css/app.css`, bloque `:root` y `:root[data-theme="light"]`. Comprueba el contraste. |
| Cambiar el puerto | `config.json`, campo `port`. |
| Traducción de géneros | `gt/config.py`, `GENRE_MAP`. |
| Subir el cupo diario del traductor | `config.json`, `translate_email` (MyMemory pasa de 5.000 a 50.000 caracteres/día). |
| Qué cuenta como juego "incompleto" | `assets/js/07-library-views.js`, `INCOMPLETE_CHECKS`. |
| Mínimo de juegos para que un género sea "favorito" | `assets/js/15-recommend.js`, `REC_MIN_GAMES`. |
| Añadir algo solo para ti | Una extensión local: [`extensions/README.md`](../extensions/README.md). |

## Tests

```
python -m unittest discover tests      # servidor
node tests/frontend/run.mjs            # interfaz (Node 20+, sin dependencias)
```

`run_tests.bat` / `run_tests.sh` ejecutan los dos. GitHub Actions también, en
cada push y pull request.

Los tests nunca tocan tu biblioteca: usan carpetas temporales.

## Modo demo

`python servidor.py --demo` usa `demo-data/` en lugar de `data/` y `covers/`,
la crea a partir de `demo/userdata.json` y prefiere el puerto 8775 para no
chocar con tu biblioteca. No carga extensiones locales: enseña la app tal como
se publica. Las capturas de `docs/capturas/` están hechas con ella.
