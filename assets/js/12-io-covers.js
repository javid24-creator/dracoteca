import { icon } from './01-const.js';
import { G, LOCAL_COVERS, baseName, byId, coverOf, coverSourceOf, igdbIdOf, loadLocalCoverIndex, metaOf, save } from './02-state.js';
import { $, $$, esc, safeFileName, setText, sleep, toast } from './03-utils.js';
import { API, applyIgdbToGame, fetchCoverBlob, igdbBatch, igdbEnrich, igdbSearch, needsTranslation } from './04-api.js';
import { DF } from './06-dashboard.js';
import { bulkSel, renderAll, renderLib } from './07-library.js';
import { openModal } from './13-app.js';
/* ═══════════════════════════════════════════════════════════════════════════
   PORTADAS · descarga en lote, enriquecido de datos y traducción
   Separado de 12-io.js (import/export, backups, salud) para acotar tamaños.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── Portadas ───────────────────────────────────────────────────────────── */

/** Carga en lote las portadas de los juegos indicados (por nombre). */
async function fetchCoversFor(names) {
  if (!API.igdbReady) { toast('Configura IGDB primero'); openModal('igdbModal'); return; }
  if (!names.length) return;
  toast(`Cargando portadas de ${names.length} juegos…`);
  const d = await igdbBatch(names);
  if (!d.ok) { toast('Error al cargar portadas'); return; }
  applyBatchResults(d.results);
  save(); renderAll();
  toast('Portadas cargadas');
}

function applyBatchResults(results) {
  (results || []).forEach(res => {
    if (!res.ok) return;
    const g = G.find(x => x.name === res.name);
    if (!g) return;
    const m = metaOf(g);
    if (res.coverUrl) m.cover = res.coverUrl;
    if (res.cover)  { m.coverLocal = res.cover; LOCAL_COVERS.add(baseName(res.cover)); }
    if (res.igdbId)   m.igdbId = res.igdbId;
  });
}

/** Descarga las portadas que falten, en lotes, con barra de progreso. */
async function refreshMissingCovers() {
  if (!API.igdbReady) { toast('Configura IGDB primero'); openModal('igdbModal'); return; }
  // Refresca el índice por si se han borrado ficheros de covers/ desde el arranque
  await loadLocalCoverIndex();
  const missing = G.filter(g => g.name && !coverOf(g)).map(g => g.name);
  if (!missing.length) {
    renderAll();
    toast('Todos los juegos tienen portada');
    return;
  }

  const prog = $('fetchProgress'), bar = $('fetchBar'), txt = $('fetchTxt');
  if (prog) prog.classList.remove('hidden');

  const CHUNK = 24;
  let done = 0, loaded = 0;
  for (let i = 0; i < missing.length; i += CHUNK) {
    const chunk = missing.slice(i, i + CHUNK);
    try {
      const d = await igdbBatch(chunk);
      if (d.ok) {
        applyBatchResults(d.results);
        loaded += d.results.filter(r => r.ok).length;
        save();
      }
    } catch (e) {
      if (prog) prog.classList.add('hidden');
      toast('Error de servidor. ¿Está corriendo servidor.py?');
      return;
    }
    done += chunk.length;
    const pct = Math.round(done / missing.length * 100);
    if (bar) bar.style.width = pct + '%';
    if (txt) txt.textContent = `Portadas: ${done}/${missing.length} (${pct}%)`;
    renderLib();
  }
  if (prog) prog.classList.add('hidden');
  save(); renderAll();
  toast(`${loaded} portadas nuevas cargadas`);
}

function smartLoadCovers() {
  const btn = $('coverBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = icon('refresh') + ' Cargando…'; }
  refreshMissingCovers().finally(() => {
    if (btn) { btn.disabled = false; btn.innerHTML = icon('image') + ' Portadas'; }
  });
}

/* ── Completar datos de IGDB en lote (A1) ───────────────────────────────────
   Antes, el desarrollador y las notas de la crítica sólo se rellenaban al
   abrir cada ficha. Esto los trae de golpe para toda la biblioteca.          */

/** ¿A este juego le faltan datos que IGDB puede aportar? */
function needsEnrich(g) {
  const m = metaOf(g);
  return !m.developer || m.criticRating === undefined || !(m.genres || []).length;
}

function enrichPendingCount() { return G.filter(needsEnrich).length; }

async function enrichLibrary({ onlyMissing = true } = {}) {
  if (!API.igdbReady) { toast('Configura IGDB primero'); openModal('igdbModal'); return 0; }

  const pending = onlyMissing ? G.filter(needsEnrich) : G.slice();
  if (!pending.length) { toast('Todos los juegos ya tienen sus datos'); return 0; }

  const prog = $('fetchProgress'), bar = $('fetchBar'), txt = $('fetchTxt');
  if (prog) prog.classList.remove('hidden');

  const CHUNK = 24;
  let done = 0, filled = 0;
  for (let i = 0; i < pending.length; i += CHUNK) {
    const chunk = pending.slice(i, i + CHUNK);
    try {
      const d = await igdbEnrich(chunk.map(g => ({ id: g.id, name: g.name, igdbId: igdbIdOf(g) })));
      if (d.ok) {
        (d.results || []).forEach(res => {
          if (!res.ok) return;
          const g = byId(res.id);
          if (!g) return;
          applyIgdbToGame(g, res);
          filled++;
        });
        save();
      }
    } catch (e) {
      if (prog) prog.classList.add('hidden');
      toast('Error de servidor al completar datos');
      return filled;
    }
    done += chunk.length;
    const pct = Math.round(done / pending.length * 100);
    if (bar) bar.style.width = pct + '%';
    if (txt) txt.textContent = `Completando datos: ${done}/${pending.length} (${pct}%)`;
  }

  if (prog) prog.classList.add('hidden');
  save(); renderAll();
  toast(`${filled} juegos completados con datos de IGDB`, 5000);
  return filled;
}

function smartEnrich() {
  const btn = $('enrichBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = icon('refresh') + ' Completando…'; }
  enrichLibrary().finally(() => {
    if (btn) { btn.disabled = false; btn.innerHTML = icon('sliders') + ' Completar datos'; }
  });
}

/* ── Traducción automática en segundo plano ─────────────────────────────────
   Sin botón: al arrancar (y tras importar) la app busca las descripciones que
   siguen en inglés y las va traduciendo poco a poco, sin bloquear nada.
   Va despacio a propósito para no agotar el cupo diario del traductor.       */

let _autoTranslating = false;

async function autoTranslatePending({ silent = false, limit = 40 } = {}) {
  if (_autoTranslating || !API.igdbReady) return 0;

  const pending = G.filter(needsTranslation);
  if (!pending.length) {
    if (!silent) toast('Todas las descripciones están en español');
    return 0;
  }

  _autoTranslating = true;
  const total = Math.min(pending.length, limit);
  let done = 0, failed = 0;
  if (!silent) toast(`Traduciendo ${total} descripciones en segundo plano…`, 5000);

  for (const g of pending.slice(0, limit)) {
    try {
      const d = await igdbSearch(g.name, igdbIdOf(g), true);
      if (d.ok) {
        applyIgdbToGame(g, d);
        if (d.translated === false) failed++; else done++;
      }
    } catch (e) { failed++; }

    // Si el traductor empieza a fallar, paramos: no tiene sentido insistir.
    if (failed >= 3 && done === 0) {
      console.warn('[GT] El traductor no responde; se reintentará más tarde.');
      break;
    }
    await sleep(400);
  }

  if (done) { save(); renderLib(); }
  _autoTranslating = false;

  if (!silent || done) {
    const quedan = G.filter(needsTranslation).length;
    toast(done
      ? `${done} descripciones traducidas${quedan ? ` · quedan ${quedan}` : ''}`
      : 'El traductor no está disponible ahora mismo; se reintentará luego.', 5000);
  }
  return done;
}

/* ── Descargar portadas (modal) ─────────────────────────────────────────────
   Antes era una pestaña propia. Ahora se abre desde la Biblioteca: con los
   terminados del año, lo que muestra la Biblioteca, unas fechas o la
   selección del modo "Seleccionar".                                          */

let dlRange = 'year';

function openCoverDownload(mode) {
  const selBtn = $('dlPillSel');
  if (selBtn) {
    selBtn.classList.toggle('hidden', !bulkSel.size);
    selBtn.textContent = `Selección (${bulkSel.size})`;
  }
  if (mode === 'sel' && !bulkSel.size) { toast('Selecciona antes algún juego'); mode = 'year'; }
  const dlBtn = mode === 'sel' ? selBtn : $$('#dlPills .pill').find(b => (b.dataset.action || '').includes(':' + (mode || dlRange) + ':'));
  setDLRange(mode || dlRange, dlBtn || null);
  openModal('dlModal');
}

function setDLRange(t, btn) {
  dlRange = t;
  $$('#dlPills .pill').forEach(b => { b.classList.remove('active'); b.setAttribute('aria-pressed', 'false'); });
  if (btn) { btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true'); }
  const dates = $('dlDates');
  if (dates) dates.style.display = t === 'custom' ? 'flex' : 'none';
  renderDLGrid();
}

function getDLGames() {
  if (dlRange === 'sel') return G.filter(g => bulkSel.has(g.id));
  if (dlRange === 'view') return DF.filtered();
  const now = new Date();
  let gs = G.filter(g => g.date);
  if (dlRange === 'year') gs = gs.filter(g => new Date(g.date).getFullYear() === now.getFullYear());
  else if (dlRange === 'custom') {
    const fr = $('dlFrom').value, to = $('dlTo').value;
    if (fr) gs = gs.filter(g => g.date >= fr);
    if (to) gs = gs.filter(g => g.date <= to);
  }
  return gs.sort((a, b) => a.date.localeCompare(b.date));
}

/** Tira de miniaturas: basta para comprobar qué se va a descargar. */
function renderDLGrid() {
  const games = getDLGames();
  setText('dlCount', games.length);
  const grid = $('dlGrid');
  if (!grid) return;
  grid.innerHTML = games.slice(0, 120).map(g => {
    const c = coverOf(g);
    return `<div class="dl-thumb" title="${esc(g.name)}">${c ? `<img src="${esc(c)}" alt="" loading="lazy">` : `<span>${esc(g.name)}</span>`}</div>`;
  }).join('') + (games.length > 120 ? `<div class="dl-more">+${games.length - 120}</div>` : '');
}
async function fetchMissingCoversForDL(games, txt, bar, pct) {
  const need = games.filter(g => !coverSourceOf(g)).map(g => g.name);
  if (!need.length) return;
  txt.textContent = `Obteniendo portadas de IGDB (${need.length})…`;
  const CHUNK = 24;
  for (let i = 0; i < need.length; i += CHUNK) {
    try {
      const d = await igdbBatch(need.slice(i, i + CHUNK));
      if (d.ok) applyBatchResults(d.results);
      save();
    } catch (e) { /* seguimos */ }
    const p = Math.round((i + CHUNK) / need.length * 45);
    bar.style.width = Math.min(p, 45) + '%';
    pct.textContent = Math.min(p, 45) + '%';
  }
}

async function downloadCoversIndividual() {
  const games = getDLGames();
  if (!games.length) { toast('No hay juegos que descargar'); return; }
  if (!API.igdbReady) { toast('Configura IGDB primero'); return; }

  const btn = $('dlBtnOne'), prog = $('dlProgress');
  const txt = $('dlProgressTxt'), pct = $('dlProgressPct'), bar = $('dlProgressBar');
  btn.disabled = true;
  prog.classList.remove('hidden');

  await fetchMissingCoversForDL(games, txt, bar, pct);

  const withCovers = games.filter(g => coverSourceOf(g));
  if (!withCovers.length) {
    toast('Sin portadas disponibles');
    btn.disabled = false; prog.classList.add('hidden');
    return;
  }

  let done = 0;
  for (const g of withCovers) {
    const blob = await fetchCoverBlob(g);
    if (blob) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = safeFileName(g.name) + '.webp';
      a.click();
      URL.revokeObjectURL(a.href);
      await sleep(150);
    }
    done++;
    const p = 50 + Math.round(done / withCovers.length * 50);
    bar.style.width = p + '%'; pct.textContent = p + '%';
    txt.textContent = `${done}/${withCovers.length}: ${g.name.slice(0, 40)}…`;
  }

  btn.disabled = false;
  prog.classList.add('hidden');
  save(); renderDLGrid();
  toast(`${done} portadas descargadas`);
}

export {
  _autoTranslating, applyBatchResults, autoTranslatePending, dlRange, downloadCoversIndividual, openCoverDownload, enrichLibrary, enrichPendingCount, fetchCoversFor, fetchMissingCoversForDL, getDLGames, needsEnrich, refreshMissingCovers, renderDLGrid, setDLRange, smartEnrich, smartLoadCovers,
};
