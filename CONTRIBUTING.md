# Cómo contribuir

¡Gracias por querer ayudar! Dracoteca es un proyecto pequeño. Estas pautas
sirven para que cada cambio sea fácil de revisar. Al participar aceptas el
[código de conducta](CODE_OF_CONDUCT.md).

## Antes de empezar

- **¿Un error?** Abre un *issue* con la plantilla de error: qué hiciste, qué
  esperabas y qué pasó. Si puedes, reprodúcelo en el **modo demo**
  (`python servidor.py --demo`), así no hace falta compartir tu biblioteca.
- **¿Una idea?** Abre un *issue* con la plantilla de idea antes de programar
  algo grande. Así lo hablamos primero.
- **Nunca pegues** tu `config.json`, tu NPSSO, tus claves de API ni tu
  `data/userdata.json` en un issue.

## Preparar el entorno

```
git clone https://github.com/javid24-creator/dracoteca.git
cd dracoteca
python servidor.py --demo        # abre la demo en http://localhost:8775
```

No hay paso de compilación: edita `assets/js/*.js` o `assets/css/app.css` y
recarga el navegador. La estructura está en [`docs/DESARROLLO.md`](docs/DESARROLLO.md).

## Reglas del código

- **Sin dependencias nuevas** salvo que sea imprescindible: el servidor usa la
  librería estándar de Python y la interfaz no usa frameworks ni npm.
- **Sin JavaScript en el HTML:** nada de `onclick=""`. Usa
  `data-action="miAccion:arg"` y regístrala en `assets/js/16-actions.js`.
- **El navegador solo habla con el servidor local.** Una API externa nueva
  pasa por `gt/server.py`, y sus claves se quedan en `config.json`.
- **Accesibilidad:**
  - el texto debe tener un contraste mínimo de 4,5:1 en los dos temas;
  - nada por debajo de 0,75rem;
  - todo debe poder usarse con teclado;
  - los campos llevan `<label>` o `aria-label`;
  - los títulos son `h1`/`h2`/`h3`.
- **Textos en español, claros y sin jerga.** Si hace falta un término técnico,
  explícalo (tooltip o glosario del README).
- **Respeta los datos del usuario:** nada se borra o se cambia sin que lo
  confirme, y los borrados masivos hacen copia antes.

## Antes de abrir el pull request

```
python -m unittest discover tests
node tests/frontend/run.mjs
```

Los dos deben pasar; GitHub Actions los vuelve a ejecutar. Si cambias lógica,
añade o actualiza su test. Si cambias algo visible, incluye una captura hecha
con el modo demo.

## Licencia

Al contribuir aceptas que tu aportación se publique bajo la [licencia MIT](LICENSE)
del proyecto.
