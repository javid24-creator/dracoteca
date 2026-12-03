import { SAGAS, normAcq } from './01-const.js';
import { $, toast } from './03-utils.js';
import { renderAll } from './07-library.js';
/* ═══════════════════════════════════════════════════════════════════════════
   ESTADO Y PERSISTENCIA

   Modelo de datos (v4):
     G     → [{ id, name, date, status, acq, platform, score, sagaOverride }]
     META  → { <id>: { cover, coverLocal, summary, summaryEn, genres[],
                genresEn[], releaseYear, igdbId, igdbUrl, igdbName,
                screenshots[], igdbSaga, hltbId, hltb{},
                pcgw, gg, steam, metacritic } }

   La clave es el `id` del juego, NO su nombre: renombrar un juego ya no
   pierde portada, sinopsis, tiempos de HLTB ni overrides de enlaces.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

let G     = [];    // juegos
let META  = {};    // metadatos indexados por id de juego
let LIB   = { version: 4 };

let detailId  = null;   // id del juego abierto en el modal de detalle
let editId    = null;   // id del juego en edición
let viewMode  = 'grid';
function setG(v) { G = v; }
function setMETA(v) { META = v; }
function setDetailId(v) { detailId = v; }
function setEditId(v) { editId = v; }
function setViewMode(v) { viewMode = v; }
function setLocalCovers(v) { LOCAL_COVERS = v; }


/* ── Accesores ──────────────────────────────────────────────────────────── */

function newId() {
  return (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2))
    .slice(0, 12);
}

/** Metadatos de un juego (los crea vacíos si no existen). */
function metaOf(g) {
  if (!g || !g.id) return {};
  if (!META[g.id]) META[g.id] = {};
  return META[g.id];
}

/* Nombres de fichero que existen de verdad en covers/. Se llena al arrancar
   desde /api/covers_list. Sin esto, una ruta local apuntando a un fichero
   borrado dejaba la tarjeta con el marcador de posición en vez de la portada. */
let LOCAL_COVERS = new Set();

function baseName(path) { return String(path || '').split('/').pop(); }

/** Ruta local que existe de verdad para esta portada (o null).
    Las portadas antiguas eran PNG y ahora son WebP: si la ruta guardada
    apunta a un .png que ya no está pero sí su .webp, se usa el .webp. */
function localCoverPath(m) {
  if (!m.coverLocal) return null;
  const f = baseName(m.coverLocal);
  if (LOCAL_COVERS.has(f)) return m.coverLocal;
  const webp = f.replace(/\.(png|jpe?g)$/i, '.webp');
  if (webp !== f && LOCAL_COVERS.has(webp)) return '/covers/' + webp;
  return null;
}

/** ¿Tenemos el fichero local de esta portada realmente en disco? */
function hasLocalCover(m) {
  return !!localCoverPath(m);
}

/** Portada a mostrar: el fichero local si existe, si no la del CDN. */
function coverOf(g) {
  const m = metaOf(g);
  return localCoverPath(m) || m.cover || null;
}

/** Pregunta al servidor qué portadas hay descargadas. */
async function loadLocalCoverIndex() {
  try {
    const r = await fetch('/api/covers_list');
    if (!r.ok) return;
    const d = await r.json();
    LOCAL_COVERS = new Set(d.files || []);
  } catch (e) { LOCAL_COVERS = new Set(); }
}

/** URL para descargar en alta: el CDN si lo hay, si no la copia local. */
function coverSourceOf(g) {
  const m = metaOf(g);
  return m.cover || m.coverLocal || null;
}

function byId(id)      { return G.find(g => g.id === id) || null; }
function gameIndex(id) { return G.findIndex(g => g.id === id); }
function currentGame() { return detailId ? byId(detailId) : null; }
function genresOf(g)   { return metaOf(g).genres || []; }
function igdbIdOf(g)   { return metaOf(g).igdbId || null; }
function hltbIdOf(g)   { return metaOf(g).hltbId || null; }
function developerOf(g){ return metaOf(g).developer || null; }
function criticOf(g)   { const v = metaOf(g).criticRating; return (typeof v === 'number' && v > 0) ? v : null; }

/** Estado normalizado para filtros y agrupaciones. */
function statusOf(g) {
  if (!g) return 'nd';
  if (g.status) return g.status;
  return g.date ? 'done' : 'nd';
}
function isDone(g) { return g.status === 'done' || (!!g.date && !g.status); }

/** Saga: manual → la que sugiere IGDB → detección por nombre → null. */
function getSagaName(g, ignoreOverride) {
  if (!g) return null;
  if (!ignoreOverride && g.sagaOverride !== undefined) {
    return (g.sagaOverride === '' || g.sagaOverride === null) ? null : g.sagaOverride;
  }
  const igdbSaga = metaOf(g).igdbSaga;
  if (igdbSaga) return igdbSaga;
  const low = (g.name || '').toLowerCase();
  for (const saga of SAGAS) {
    if (low.includes(saga.toLowerCase())) return saga;
  }
  return null;
}

/* ── Guardado ───────────────────────────────────────────────────────────────
   Debounce de 500 ms para no machacar el disco mientras se teclea.          */

let _saveTimer = null;
let _saveInFlight = false;
let _savePending = false;
let _conflictWarned = false;   // evita repetir el aviso de conflicto entre pestañas

function save() {
  clearTimeout(_saveTimer);
  _saveTimer = setTimeout(doSave, 500);
}

/** Guarda ya mismo (al cerrar la pestaña, tras importar, etc.).
 *  force=true se salta el control de versión (lo usa el import, que reemplaza
 *  la biblioteca a propósito). */
function saveNow(force) {
  clearTimeout(_saveTimer);
  return doSave(force);
}

/** Otra pestaña guardó una versión más nueva: no la pisamos. */
function handleSaveConflict() {
  try { localStorage.setItem('gt_emergency', JSON.stringify(serialize())); } catch (_) { /* cuota */ }
  if (!_conflictWarned) {
    _conflictWarned = true;
    toast('⚠ Tu biblioteca cambió en otra pestaña. Recarga la página para no sobrescribir esos cambios ' +
          '(tus ediciones actuales quedaron como copia de emergencia).', 10000);
  }
}

function serialize() {
  // Normaliza la saga antes de guardar para que el export sea explícito.
  G.forEach(g => {
    if (!g.id) g.id = newId();
    if (g.sagaOverride === undefined) {
      const auto = getSagaName(g, true);
      g.sagaOverride = auto || 'Sin Saga';
    }
  });
  // Limpia metadatos de juegos que ya no existen
  const live = new Set(G.map(g => g.id));
  Object.keys(META).forEach(k => { if (!live.has(k)) delete META[k]; });

  return { version: 4, games: G, meta: META };
}

async function doSave(force) {
  if (_saveInFlight) { _savePending = true; return; }
  _saveInFlight = true;
  const payload = serialize();
  // El control de versión: mandamos la versión que cargamos; el servidor
  // rechaza (409) si en disco hay una más nueva de otra pestaña. force lo salta.
  if (force) payload.force = true;
  else payload.baseSavedAt = LIB.savedAt || 0;
  try {
    const r = await fetch('/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (r.status === 409) { handleSaveConflict(); return; }
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      throw new Error(d.error || `HTTP ${r.status}`);
    }
    const d = await r.json().catch(() => ({}));
    if (d.savedAt) LIB.savedAt = d.savedAt;    // ancla la nueva versión base
    _conflictWarned = false;
    localStorage.setItem('gt_lastSaveOk', String(Date.now()));
  } catch (e) {
    // El servidor no responde: copia de emergencia en el navegador.
    try {
      localStorage.setItem('gt_emergency', JSON.stringify(payload));
      toast('⚠ Sin conexión al servidor — copia de emergencia en el navegador', 8000);
    } catch (_) { /* cuota de localStorage agotada */ }
  } finally {
    _saveInFlight = false;
    if (_savePending) { _savePending = false; doSave(); }
  }
}

/* ── Carga ──────────────────────────────────────────────────────────────── */

/* true si el servidor no devolvió la biblioteca: entonces «vacía» sólo
   significa «no cargada» y no se muestra la bienvenida de primera vez. */
let libraryUnavailable = false;

async function load() {
  let data = null;
  try {
    const r = await fetch('/api/data');
    if (r.ok) data = await r.json();
  } catch (e) { /* servidor apagado */ }

  libraryUnavailable = !(data && Array.isArray(data.games));
  if (data && Array.isArray(data.games)) {
    G    = data.games;
    META = data.meta || {};
    LIB  = { version: data.version || 4, savedAt: data.savedAt };
    // Si el servidor es antiguo y sólo trae los mapas por nombre, los volcamos.
    if (!data.meta && (data.covers || data.summaries)) {
      adoptLegacyMaps(data);
    }
  } else {
    // Sin servidor: copia de emergencia o migración desde la versión antigua.
    const emergency = localStorage.getItem('gt_emergency');
    const legacy    = localStorage.getItem('gt_games');
    if (emergency) {
      const d = JSON.parse(emergency);
      G = d.games || []; META = d.meta || {};
      toast('Recuperada la copia de emergencia del navegador', 6000);
    } else if (legacy) {
      G = JSON.parse(legacy);
      adoptLegacyMaps({
        covers:    JSON.parse(localStorage.getItem('gt_covers')    || '{}'),
        igdbIds:   JSON.parse(localStorage.getItem('gt_igdbids')   || '{}'),
        summaries: JSON.parse(localStorage.getItem('gt_summaries') || '{}'),
        hltbIds:   JSON.parse(localStorage.getItem('jg_hltbids')   || '{}'),
      });
      toast('Datos migrados desde el navegador a data/userdata.json', 6000);
    } else {
      G = [];
    }
  }

  normalizeGames();
  adoptLegacyOverrides();
}

/** Vuelca los mapas antiguos indexados por nombre al almacén por id. */
function adoptLegacyMaps(src) {
  const covers = src.covers || {}, igdbIds = src.igdbIds || {};
  const summaries = src.summaries || {}, hltbIds = src.hltbIds || {};
  G.forEach(g => {
    if (!g.id) g.id = newId();
    const m = metaOf(g), n = g.name, s = summaries[n] || {};
    if (covers[n]  && !m.cover)  m.cover  = covers[n];
    if (igdbIds[n] && !m.igdbId) m.igdbId = igdbIds[n];
    if (hltbIds[n] && !m.hltbId) m.hltbId = hltbIds[n];
    ['summary', 'summaryEn', 'genres', 'genresEn', 'releaseYear', 'igdbUrl',
     'igdbName', 'screenshots', 'coverLocal'].forEach(k => {
      if (m[k] === undefined && s[k] !== undefined) m[k] = s[k];
    });
    if (!m.igdbId && s.igdbId) m.igdbId = s.igdbId;
  });
}

/**
 * Los overrides de enlaces (PCGW, GG, Steam, Metacritic) y los datos de
 * HLTB vivían en localStorage indexados por nombre. Se mueven a META una sola
 * vez; a partir de ahí viajan en userdata.json y sobreviven a un renombrado.
 */
function adoptLegacyOverrides() {
  if (localStorage.getItem('gt_overrides_migrated')) return;
  const get = k => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch (e) { return {}; } };
  const maps = {
    pcgw:       get('gt_pcgwIds'),
    gg:         get('gt_ggIds'),
    steam:      get('gt_steamIds'),
    metacritic: get('gt_metaIds'),
    hltbId:     get('jg_hltbids'),
  };
  const hltbData = get('jg_hltbdata');
  let n = 0;
  G.forEach(g => {
    const m = metaOf(g);
    Object.entries(maps).forEach(([field, map]) => {
      if (map[g.name] !== undefined && m[field] === undefined) { m[field] = map[g.name]; n++; }
    });
    if (hltbData[g.name] && !m.hltb) m.hltb = hltbData[g.name];
  });
  localStorage.setItem('gt_overrides_migrated', '1');
  if (n) { save(); console.info(`[GT] ${n} overrides migrados a userdata.json`); }
}

function normalizeGames() {
  let renamedAcq = 0;
  G.forEach(g => {
    if (!g.id) g.id = newId();
    // Formas de obtención renombradas: el valor se conserva con su id nuevo
    if (g.acq && normAcq(g.acq) !== g.acq) { g.acq = normAcq(g.acq); renamedAcq++; }
    if (!g.status && g.date) g.status = 'done';
    if (g.status === undefined) g.status = null;
    // Normaliza las URLs de portada del CDN al tamaño canónico
    const m = metaOf(g);
    if (m.cover && m.cover.includes('images.igdb.com')) {
      m.cover = m.cover.replace(/\/t_(1080p|720p|original|cover_small|thumb)\//g, '/t_cover_big/');
    }
  });
  if (renamedAcq) { save(); console.info(`[GT] ${renamedAcq} juegos con la forma de obtención actualizada`); }
  return renamedAcq;
}

/* ── Deshacer ───────────────────────────────────────────────────────────────
   Una pila de los últimos UNDO_MAX cambios. Antes de tocar unos juegos se
   guarda una copia de cómo estaban (snapshot); deshacer los deja igual, los
   vuelve a poner si se borraron y quita los que se crearon. Lo usan la edición
   rápida, el lote, Revisar, Detectar tiendas, el alta/edición, fusionar y
   borrar. Tecla "z" o el botón "Deshacer" del aviso.                        */

const UNDO_MAX = 20;
const UNDO = [];
const _clone = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** Guarda el estado actual de esos juegos antes de cambiarlos. */
function snapshot(label, ids) {
  const entries = [...new Set(ids || [])].map(id => {
    const index = gameIndex(id);
    if (index < 0) return null;
    return { id, index, game: _clone(G[index]), meta: _clone(META[id]) };
  }).filter(Boolean);
  if (!entries.length) return null;
  const step = { label, entries, created: [], at: Date.now() };
  UNDO.push(step);
  if (UNDO.length > UNDO_MAX) UNDO.shift();
  return step;
}

/** Un juego recién creado: deshacer lo quita. */
function snapshotCreated(label, id) {
  UNDO.push({ label, entries: [], created: [id], at: Date.now() });
  if (UNDO.length > UNDO_MAX) UNDO.shift();
}

/** Deja los juegos de un paso como estaban. Sólo datos: no guarda ni pinta. */
function restoreStep(step) {
  step.created.forEach(id => {
    const i = gameIndex(id);
    if (i >= 0) G.splice(i, 1);
    delete META[id];
  });
  step.entries.slice().sort((a, b) => a.index - b.index).forEach(e => {
    const i = gameIndex(e.id);
    if (i >= 0) {
      // Mismo objeto (otras vistas lo tienen referenciado): se vacía y se rellena
      const g = G[i];
      Object.keys(g).forEach(k => { delete g[k]; });
      Object.assign(g, e.game);
    } else {
      G.splice(Math.min(e.index, G.length), 0, e.game);
    }
    if (e.meta !== undefined) META[e.id] = e.meta; else delete META[e.id];
  });
}

function undoLast() {
  const step = UNDO.pop();
  if (!step) { toast('No hay nada que deshacer'); return; }
  restoreStep(step);
  save(); renderAll();
  toast(`Deshecho: ${step.label}${UNDO.length ? ` · quedan ${UNDO.length}` : ''}`, 4000,
    UNDO.length ? { label: 'Deshacer otro', onClick: undoLast } : undefined);
}

/** Aviso con botón "Deshacer" para el último cambio. */
function undoToast(msg, ms = 6000) {
  toast(msg, ms, { label: 'Deshacer', onClick: undoLast });
}

function hasUndo() { return UNDO.length > 0; }

/* Nombres de antes (borrar un juego desde la ficha o la tarjeta). */
function rememberDeleted(game, index) {
  UNDO.push({ label: `borrar «${game.name}»`, entries: [{ id: game.id, index, game, meta: META[game.id] }], created: [], at: Date.now() });
  if (UNDO.length > UNDO_MAX) UNDO.shift();
}
const undoDelete = () => undoLast();
const _lastDeleted = null;          // se conserva el nombre exportado

export {
  G, LIB, LOCAL_COVERS, META, _conflictWarned, _lastDeleted, _saveInFlight, _savePending, _saveTimer, adoptLegacyMaps, adoptLegacyOverrides, baseName, byId, coverOf, coverSourceOf, criticOf, currentGame, detailId, developerOf, doSave, editId, gameIndex, genresOf, getSagaName, handleSaveConflict, hasLocalCover, hasUndo, hltbIdOf, igdbIdOf, isDone, libraryUnavailable, load, loadLocalCoverIndex, metaOf, newId, normalizeGames, rememberDeleted, restoreStep, save, saveNow, serialize, setDetailId, setEditId, setG, setLocalCovers, setMETA, setViewMode, snapshot, snapshotCreated, statusOf, UNDO, undoDelete, undoLast, undoToast, viewMode,
};
