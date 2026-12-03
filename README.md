# Dracoteca

Tu colección de videojuegos, en tu ordenador. Apunta lo que juegas, lo que
terminas y lo que quieres jugar; ponles nota; mira tus estadísticas y descubre
qué jugar después. **Sin cuentas ni nube:** tus datos se quedan en tu equipo.

![Dashboard](docs/capturas/dashboard.jpg)

[![Tests](https://github.com/javid24-creator/dracoteca/actions/workflows/tests.yml/badge.svg)](https://github.com/javid24-creator/dracoteca/actions/workflows/tests.yml)
![Sin compilación](https://img.shields.io/badge/build-no%20hace%20falta-2ecc71)
![PWA](https://img.shields.io/badge/PWA-instalable-6c5ce7)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-lightgrey)](LICENSE)

<details>
<summary><b>🇬🇧 English summary</b></summary>

**Dracoteca** is a self-hosted video game library that runs on your own
computer. Log what you play, finish and want to play; rate games; see your
stats; and get ideas for what to play next. No accounts, no cloud: your data
stays in a JSON file on your machine.

- **Library** with statuses (playing, finished, backlog, wishlist, endless),
  your score, hours, platform and store; grid or table view, filters, sagas
  and a timeline.
- **Metadata from [IGDB](https://www.igdb.com)** (covers, synopsis, genres,
  release dates, critic scores) and play times from HowLongToBeat.
- **Achievements and playtime** from Steam, PlayStation and Xbox (optional).
- **Dashboard** with yearly goals, charts and a "pick for me" helper.
- Installable as a PWA, works offline, light/dark theme, adjustable text size.

**Try it:** install Python 3.9+, download the ZIP, and run `ABRIR_DEMO.bat`
(Windows) or `./abrir_dracoteca.sh --demo` (macOS/Linux) to open a sample library.
The server only listens on `localhost`. It uses the Python standard library
(plus one optional package for HowLongToBeat) and plain ES modules in the
browser, with no build step. The interface is in Spanish; issues and
pull requests in English are welcome.

</details>

## Pruébalo en dos minutos

1. Instala **Python 3.9 o superior** desde [python.org](https://www.python.org).
   En Windows, marca la casilla **"Add Python to PATH"** durante la instalación.
2. Descarga este proyecto (botón verde **Code → Download ZIP**) y descomprímelo.
3. Abre la **demo**, una biblioteca de ejemplo con 32 juegos:
   - **Windows:** doble clic en `ABRIR_DEMO.bat`
   - **macOS / Linux:** `./abrir_dracoteca.sh --demo`

Se abre en el navegador, con una etiqueta **DEMO** arriba. Toca lo que quieras:
nada de lo que hagas ahí afecta a tu biblioteca real. Para empezar la demo de
cero, borra la carpeta `demo-data/`.

Cuando quieras usar la tuya, abre `ABRIR_DRACOTECA.bat` (o `./abrir_dracoteca.sh`)
y pulsa **+ Juego**.

> La primera vez el lanzador prepara un entorno de Python e instala lo
> necesario. Tarda un minuto; después arranca al momento.

## Qué puedes hacer

| | |
|---|---|
| ![Biblioteca](docs/capturas/biblioteca.jpg) | ![Ficha de un juego](docs/capturas/ficha.jpg) |
| **Biblioteca** en cuadrícula o lista, con filtros por estado, plataforma, año, género o saga. | **Ficha** de cada juego: tus datos, tu nota frente a la de la crítica, capturas, estudio y duración. |

- **Estados** para saber en qué punto está cada juego: *Jugando*, *Terminado*,
  *Pendiente*, *Deseado* y *Sin fin* (ver el glosario).
- **Dashboard** con tus cifras: juegos terminados por año y mes, horas, notas,
  géneros favoritos, racha y una meta anual.
- **Descubrir**: recomendaciones según los géneros que más te gustan, próximos
  lanzamientos y "elige un juego al azar" para cuando no te decides.
- **Trofeos y logros**: conecta Steam, PlayStation o Xbox para traer tus
  platinos y 100 %, o márcalos a mano.
- **Resumen del año** e imágenes para compartir.
- **Importar y exportar** a Excel y JSON, y **copias de seguridad** automáticas.
- **Tema claro y oscuro**, **tamaño de texto ajustable** (botón **Aa** o teclas
  `+` y `−`) y uso completo con teclado (pulsa `?` para ver los atajos).
- Se puede **instalar como app** (PWA) desde el navegador.

![Tema claro](docs/capturas/tema-claro.jpg)

## Primeros pasos

### 1. Portadas y datos de los juegos (opcional, recomendado)

Sin configurar nada, la app funciona, pero los juegos salen sin portada ni
descripción. Para tenerlas, la app usa **IGDB**, la base de datos de juegos de
Twitch. Es gratis y se configura una sola vez:

1. Entra en [dev.twitch.tv](https://dev.twitch.tv) con tu cuenta de Twitch (o
   créala) y activa la verificación en dos pasos, que Twitch la exige.
2. Ve a **Your Console → Applications → Register Your Application**.
   - Nombre: el que quieras (por ejemplo, *Mi Dracoteca*).
   - OAuth Redirect URL: `http://localhost`
   - Categoría: *Application Integration*.
3. Abre la aplicación creada, copia el **Client ID**, pulsa **New Secret** y
   copia el **Client Secret**.
4. En Dracoteca, pulsa el indicador **IGDB: sin credenciales** (abajo en el menú lateral), pega
   los dos valores y guarda.

Las claves se guardan solo en `config.json`, en tu equipo.

### 2. Tus cuentas (opcional)

En la pestaña **Trofeos → Conexiones** puedes conectar:

| Plataforma | Qué necesitas | Notas |
|---|---|---|
| **Steam** | Una [clave de la API de Steam](https://steamcommunity.com/dev/apikey) y tu perfil público | API oficial. |
| **Xbox** | Una clave gratuita de [OpenXBL](https://xbl.io) | Servicio de terceros. Incluye PC Game Pass. |
| **PlayStation** | Tu *NPSSO* (la app explica cómo copiarlo) | Ver el aviso de abajo. |

> **Aviso sobre PlayStation.** Sony no ofrece una API pública de trofeos. Esta
> conexión usa la misma que su app móvil, de forma no oficial, como hacen
> otros proyectos abiertos. El NPSSO es la llave de tu sesión de PlayStation:
> se guarda solo en tu `config.json` y únicamente se envía a Sony, pero **no
> lo compartas nunca**. Sony podría cambiar o bloquear este acceso.

Epic Games y Google Play no tienen API usable: sus logros se marcan a mano.

## Glosario

| Término | Qué significa |
|---|---|
| **Pendiente** (*backlog*) | Lo tienes y aún no lo has empezado. |
| **Deseado** | Aún no lo tienes, pero te interesa. |
| **Sin fin** | Juegos online o "como servicio" (Fortnite, Rocket League…) que no se terminan. No cuentan como pendientes ni en las estadísticas de terminados, pero sus horas sí. |
| **Platino** | En PlayStation, el trofeo que se gana al conseguir todos los demás. |
| **100 %** | Todos los logros de un juego (Steam, Xbox…). |
| **Saga** | Serie a la que pertenece un juego (*God of War*, *Zelda*…). Se detecta sola. |
| **IGDB** | Base de datos de videojuegos de Twitch: portadas, géneros, sinopsis, notas. |
| **HLTB** | [HowLongToBeat](https://howlongtobeat.com): cuánto se tarda en terminar un juego (historia principal, con extras o completarlo todo). |
| **Nota de la crítica / de usuarios** | Medias de IGDB, pasadas a escala de 10 para compararlas con la tuya. |
| **Game Pass** | Suscripción de Microsoft que da acceso a un catálogo de juegos. |

## Privacidad

Tu biblioteca es tuya. La app es un pequeño servidor que corre en tu equipo
(`http://localhost:8765`), solo acepta conexiones de tu propio ordenador y
guarda todo en `data/`. No hay cuentas, analíticas ni publicidad, y la interfaz
(código, estilos y fuentes) se sirve entera desde tu equipo.

Para traer datos de juegos sí se conecta a algunos servicios. Esto es
exactamente lo que sale de tu equipo:

| Servicio | Cuándo | Qué recibe |
|---|---|---|
| **IGDB / Twitch** | Al buscar o completar datos de un juego | El nombre o ID del juego y tus claves de IGDB |
| **HowLongToBeat** | Al ver la duración de un juego | El nombre del juego |
| **MyMemory** (y Google Translate como respaldo) | Al traducir sinopsis al español | El texto de la sinopsis (y tu correo, si lo pusiste en `translate_email`) |
| **Steam, PlayStation, OpenXBL** | Solo si los conectas y pulsas *Sincronizar* | Tus claves de esa plataforma |
| **Servidores de imágenes** (IGDB, PlayStation, Steam, Xbox) | Al mostrar portadas, capturas e iconos de trofeos | Las ve tu navegador directamente: esos servidores reciben tu IP, como al visitar cualquier web. Con **Descargar portadas** se guardan en tu equipo. |

Las consultas a servicios pasan por el servidor local, que es quien guarda las
claves: nunca llegan al navegador. Los enlaces a webs externas (Steam,
Metacritic, gg.deals…) solo se abren si los pulsas.

`config.json`, `data/` y `covers/` están en `.gitignore`: tus claves y tu
biblioteca nunca se suben a ningún repositorio.

## Copias de seguridad

Se guarda una copia al arrancar, cada ~10 minutos de uso y siempre antes de
borrar varios juegos o restaurar. Se conservan las 10 últimas en
`data/backups/`, y se pueden ver y restaurar desde **Datos** en el menú. Para
guardar una copia fuera del equipo: **Datos → Descargar respaldo** (un JSON
con todo). Además, `z` deshace el último cambio.

## Si algo falla

| Problema | Solución |
|---|---|
| "Servidor local no detectado" | Abre `ABRIR_DRACOTECA.bat` (o `./abrir_dracoteca.sh`) y recarga la página. |
| No salen portadas | Configura IGDB (ver *Primeros pasos*). |
| No salen los tiempos de HowLongToBeat | `pip install -r requirements.txt` |
| Comprobar la instalación | `python servidor.py --check`, o `DIAGNOSTICO.bat` en Windows. |
| El puerto 8765 está ocupado | La app usa el siguiente libre y lo indica en la consola. También se puede fijar en `config.json` (`port`). |

## Para desarrolladores

Python estándar en el servidor y módulos ES en el navegador, **sin paso de
compilación**. Estructura, principios y "dónde tocar cada cosa":
[`docs/DESARROLLO.md`](docs/DESARROLLO.md).

```
python servidor.py [--demo] [--no-browser] [--check]
python -m unittest discover tests
node tests/frontend/run.mjs
```

Las contribuciones son bienvenidas: lee [`CONTRIBUTING.md`](CONTRIBUTING.md).
Para añadir algo solo a tu copia, sin tocar el proyecto, usa una
[extensión local](extensions/README.md).

## Créditos y licencia

Resumen; el detalle está en [`NOTICE.md`](NOTICE.md).

- Código, logo e iconos: [MIT](LICENSE). El logo es obra del autor, creada con
  ayuda de IA.
- Fuentes **Bebas Neue** y **DM Sans**: SIL Open Font License
  ([`assets/fonts/OFL.txt`](assets/fonts/OFL.txt)).
- Lectura y escritura de Excel: [SheetJS Community Edition](https://sheetjs.com),
  licencia Apache 2.0 ([`assets/vendor/sheetjs/LICENSE.txt`](assets/vendor/sheetjs/LICENSE.txt)).
- Datos de juegos: [IGDB](https://www.igdb.com) (Twitch). Tiempos:
  [HowLongToBeat](https://howlongtobeat.com), mediante la librería no oficial
  [`howlongtobeatpy`](https://github.com/ScrappyCocco/HowLongToBeat-PythonAPI).
  Traducciones: [MyMemory](https://mymemory.translated.net).
- Las portadas y capturas que se ven en la app y en este README pertenecen a
  sus editoras y se muestran a través de IGDB.

Dracoteca no está afiliado a Twitch, IGDB, HowLongToBeat, Valve, Sony ni
Microsoft. Todas las marcas pertenecen a sus dueños.
