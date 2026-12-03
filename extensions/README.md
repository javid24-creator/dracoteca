# Extensiones locales

Esta carpeta es para **tus** complementos: cosas que quieres en tu copia de
Dracoteca pero que no forman parte del proyecto. Todo lo que pongas aquí
(salvo este README) está en `.gitignore` y nunca se sube al repositorio.

La app funciona igual sin ninguna extensión.

## Estructura

```
extensions/
  mi-extension/        nombre en minúsculas: a-z, 0-9, - y _
    client.js          módulo ES con export function setup(ctx)   (opcional)
    style.css          estilos                                     (opcional)
    server.py          rutas del servidor                          (opcional)
```

Hace falta al menos `client.js` o `server.py`. Reinicia el servidor después de
añadir o quitar una extensión.

Por HTTP sólo se sirven `client.js` y `style.css`. `server.py` y cualquier otro
fichero de la carpeta nunca se exponen al navegador.

## client.js

```js
// Puedes importar módulos de la app por su ruta absoluta:
import { metaOf } from '/assets/js/02-state.js';

export function setup(ctx) {
  // Se llama al abrir la ficha de un juego. En una ficha de descubrimiento
  // (juego que aún no tienes) llega { id: null, name, platform: null }.
  ctx.onDetailOpen(game => {
    const slot = ctx.detailSlot();      // hueco en la pestaña Enlaces
    slot.innerHTML = `<button data-action="miAccion">Hola ${game.name}</button>`;
  });

  // Acciones para data-action="…" (no puede pisar una que ya exista)
  ctx.registerActions({ miAccion: () => alert('¡hola!') });

  // URL de una ruta de tu server.py: /api/ext/<nombre>/<sub>
  fetch(ctx.apiUrl('datos')).then(r => r.json()).then(console.log);
}
```

## server.py

```python
def _datos(handler, query):          # query: dict con los parámetros de la URL
    handler.send_json({'ok': True, 'eco': query})

GET = {'datos': _datos}              # GET /api/ext/<nombre>/datos
```

`handler` es el `Handler` de `gt/server.py`: usa `send_json`,
`send_error_json` o `_finish`. Si `server.py` tiene un error, la extensión se
carga sin rutas y el resto de la app sigue funcionando (mira el log).

## Seguridad

Una extensión es código que se ejecuta en tu equipo con los mismos permisos
que la app. Instala sólo las que hayas escrito tú o hayas leído entera.
