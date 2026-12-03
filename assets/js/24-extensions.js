import { ACT } from './16-actions.js';
/* ═══════════════════════════════════════════════════════════════════════════
   EXTENSIONES LOCALES

   Complementos que viven en extensions/<nombre>/ (fuera del repositorio, ver
   extensions/README.md y gt/extensions.py). El servidor los anuncia en
   /api/version; aquí se cargan sus estilos y su client.js, y se llama a su
   setup(ctx) con lo que pueden usar:

     ctx.onDetailOpen(fn)       fn(game) al abrir una ficha. game es el juego de
                                la biblioteca o, en una ficha de descubrimiento,
                                { id: null, name, platform: null }.
     ctx.detailSlot()           contenedor de la ficha (pestaña Enlaces) donde la
                                extensión puede pintar su panel.
     ctx.registerActions(map)   añade acciones para data-action="…".
     ctx.apiUrl(sub)            '/api/ext/<nombre>/<sub>' (rutas de su server.py).

   Una extensión que falla nunca rompe la app: el error queda en la consola.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const detailHooks = [];
const loadedExtensions = [];

function runDetailHooks(game) {
  for (const fn of detailHooks) {
    try { fn(game); } catch (e) { console.warn('[GT] extensión: error al abrir la ficha', e); }
  }
}

function registerActions(map) {
  Object.entries(map || {}).forEach(([key, fn]) => {
    if (typeof fn !== 'function') return;
    if (ACT[key]) { console.warn(`[GT] extensión: la acción "${key}" ya existe; se ignora`); return; }
    ACT[key] = fn;
  });
}

function makeContext(name) {
  return {
    name,
    onDetailOpen: fn => { if (typeof fn === 'function') detailHooks.push(fn); },
    detailSlot: () => document.getElementById('detailExtSlot'),
    registerActions,
    apiUrl: sub => `/api/ext/${encodeURIComponent(name)}/${sub}`,
  };
}

/** list: [{ name, js?, css? }] tal como lo devuelve /api/version. */
async function loadExtensions(list) {
  for (const ext of list || []) {
    if (!ext || !ext.name || loadedExtensions.includes(ext.name)) continue;
    try {
      if (ext.css) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = ext.css;
        document.head.appendChild(link);
      }
      if (ext.js) {
        const mod = await import(ext.js);
        if (typeof mod.setup === 'function') await mod.setup(makeContext(ext.name));
      }
      loadedExtensions.push(ext.name);
    } catch (e) {
      console.warn(`[GT] no se pudo cargar la extensión "${ext.name}"`, e);
    }
  }
}

export {
  loadExtensions, loadedExtensions, registerActions, runDetailHooks,
};
