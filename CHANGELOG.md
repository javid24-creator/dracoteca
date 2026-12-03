# Cambios

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/);
las versiones siguen [SemVer](https://semver.org/lang/es/).

## [Sin publicar]

### Añadido

- Código de conducta (`CODE_OF_CONDUCT.md`), enlazado desde la guía de
  contribución.
- `NOTICE.md` con las licencias y avisos de terceros: fuentes, SheetJS, logo y
  marcas de juegos y servicios.

### Cambiado

- `LICENSE` vuelve al texto MIT estándar, para que GitHub reconozca la licencia.
  Los avisos de terceros que estaban al final pasan a `NOTICE.md`.

## [1.0.0] - 2026-12-03

Primera versión pública.

- Biblioteca con estados (jugando, terminado, pendiente, deseado, sin fin),
  nota, horas, plataforma, tienda y forma de obtención.
- Dashboard con meta anual, gráficos, mapa de calor y «Elige por mí».
- Datos de IGDB (portadas, sinopsis, géneros, fechas y notas de la crítica) y
  duraciones de HowLongToBeat.
- Trofeos, logros y horas jugadas de Steam, PlayStation y Xbox (opcional).
- Importar y exportar Excel; respaldos automáticos y restauración desde JSON.
- Modo demo con una biblioteca de ejemplo (`ABRIR_DEMO.bat`).
- Pantalla de bienvenida con la biblioteca vacía.
- Extensiones locales en `extensions/` (no se publican con el proyecto).
- Tema claro y oscuro, tamaño de texto ajustable y contraste AA.

[Sin publicar]: https://github.com/javid24-creator/dracoteca/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/javid24-creator/dracoteca/releases/tag/v1.0.0
