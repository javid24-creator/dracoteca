import { ACHIEVEMENTS, ACH_LABELS, ACQUISITIONS, ACQ_LABELS, PLATFORM_LABELS, STATUS_BY_ID, STATUS_LABELS, STORE_LABELS, icon } from './01-const.js';
import { G, byId, coverOf, libraryUnavailable, editId, gameIndex, getSagaName, metaOf, newId, rememberDeleted, save, setEditId, setG, setViewMode, snapshot, snapshotCreated, undoDelete, undoToast, viewMode } from './02-state.js';
import { $, $$, esc, fmtDate, fmtHours, fuzzyScore, normalizeText, setText, toast } from './03-utils.js';
import { renderDashboardStatic } from './06-dashboard-render.js';
import { DF } from './06-dashboard.js';
import { renderIncomplete, renderSagasInLib, renderTimeline, renderWishlist } from './07-library-views.js';
import { openDetail } from './08-detail.js';
import { closeModal, openModal } from './13-app.js';
import { addSearchNow, applyAddPick, openQuickEdit, resetAddSearch } from './21-manage.js';
import { fmtPlayHours, realHours } from './23-playtime.js';
/* ═══════════════════════════════════════════════════════════════════════════
   BIBLIOTECA · cuadrícula, tabla, filtros y CRUD

   Núcleo de la pestaña Biblioteca: tarjetas, filtros, render principal, alta/
   edición/borrado y renderAll(). Las vistas alternativas (Sagas, Incompletos,
   Lista de deseos, Línea de tiempo) y el picker viven en 07-library-views.js.

   Los clics de las tarjetas se resuelven por delegación (data-id / data-act),
   no con onclick incrustado. Son focalizables y responden a Enter/Espacio.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── Tarjeta de juego ───────────────────────────────────────────────────── */

/* La adquisición que tiene más de la mitad de la biblioteca es "lo normal" y su
   icono no se pinta: repetido en casi todas las tarjetas no dice nada. Sólo se
   ve el icono cuando un juego se sale de lo habitual. */
let _commonAcq = { n: -1, id: null };
function commonAcq() {
  if (_commonAcq.n === G.length) return _commonAcq.id;
  const c = {};
  G.forEach(g => { if (g.acq) c[g.acq] = (c[g.acq] || 0) + 1; });
  const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
  _commonAcq = { n: G.length, id: top && top[1] > G.length / 2 ? top[0] : null };
  return _commonAcq.id;
}

function makeCard(g) {
  const div = document.createElement('div');
  div.className = 'game-card';
  div.dataset.id = g.id;
  div.setAttribute('role', 'button');
  div.setAttribute('tabindex', '0');
  div.setAttribute('aria-label', `${g.name}. ${statusLabelOf(g)}${g.score ? `. Nota ${g.score}` : ''}`);

  const cover = coverOf(g);
  const st = STATUS_BY_ID[g.status || ''] || STATUS_BY_ID[''];
  const showBadge = g.status || !g.date;
  const topBadge = showBadge
    ? `<div class="card-badges"><div class="cbadge cbadge-${st.badge}">${icon(st.icon)}${esc(st.short.toUpperCase())}</div></div>`
    : '';

  const acq = g.acq !== commonAcq() ? ACQUISITIONS.find(a => a.id === g.acq) : null;
  const ach = ACHIEVEMENTS.find(a => a.id === g.ach);
  const bar = `<div class="game-card-bar">
      ${g.score ? `<div class="cbadge-score" title="Tu nota">${esc(g.score)}</div>` : '<span></span>'}
      <div class="cbadge-right">
        ${ach ? `<div class="cbadge-ach cbadge-ach-${ach.id}" title="Logros: ${esc(ach.label)}" aria-label="Logros: ${esc(ach.label)}">${icon(ach.icon)}</div>` : ''}
        ${acq ? `<div class="cbadge-acq" title="Cómo lo conseguiste: ${esc(acq.label)}" aria-label="${esc(acq.label)}">${icon(acq.icon)}</div>` : ''}
      </div>
    </div>`;

  const played = realHours(g);
  const dateStr = (g.date ? fmtDate(g.date) : st.short) + (played > 0 ? ` · ${fmtPlayHours(played)}` : '');

  div.innerHTML = (cover
      ? `<img class="game-cover" src="${esc(cover)}" alt="" loading="lazy" decoding="async">`
      : placeholderHTML(g.name))
    + topBadge + bar
    + `<button type="button" class="card-quick" data-act="quick" aria-label="Edición rápida de ${esc(g.name)}" title="Edición rápida: estado, nota, tienda">${icon('pencil')}</button>`
    + `<div class="game-overlay"><div class="go-name">${esc(g.name)}</div><div class="go-date">${esc(dateStr)}</div></div>`;

  // Si la imagen falla: intenta el CDN y, sólo si eso también falla, el marcador
  const img = div.querySelector('img.game-cover');
  if (img) {
    const cdn = metaOf(g).cover;
    img.onerror = () => {
      if (cdn && img.src !== cdn) { img.src = cdn; return; }
      img.outerHTML = placeholderHTML(g.name);
    };
  }
  return div;
}

function makePlayingCard(g) {
  const div = makeCard(g);
  div.className = 'playing-card';
  div.insertAdjacentHTML('beforeend', '<div class="playing-pulse"></div>');
  return div;
}

function placeholderHTML(name) {
  return `<div class="game-placeholder"><div class="ph-icon">${icon('gamepad', 'ic-lg')}</div><div class="ph-name">${esc(name)}</div></div>`;
}

function statusLabelOf(g) {
  return (STATUS_BY_ID[g.status || ''] || STATUS_BY_ID['']).short;
}

function statusBadge(g) {
  const st = STATUS_BY_ID[g.status || ''] || STATUS_BY_ID[''];
  const eff = (!g.status && g.date) ? STATUS_BY_ID.done : st;
  return `<span class="badge badge-${eff.badge}">${icon(eff.icon)}${esc(eff.short)}</span>`;
}

/* ── Delegación de clics de tarjetas ────────────────────────────────────── */

function bindCardClicks(container) {
  if (!container || container.dataset.bound) return;
  container.dataset.bound = '1';
  const open = ev => {
    const card = ev.target.closest('[data-id]');
    if (!card || !container.contains(card)) return;
    // En modo selección, un clic marca/desmarca en vez de abrir la ficha.
    if (bulkMode) { ev.preventDefault(); bulkToggle(card.dataset.id, card); return; }
    const btn = ev.target.closest('[data-act]');
    if (btn) {
      ev.stopPropagation();
      const act = btn.dataset.act;
      if (act === 'edit')   return openEditGame(card.dataset.id);
      if (act === 'delete') return deleteGame(card.dataset.id);
      if (act === 'view')   return openDetail(card.dataset.id);
      if (act === 'quick')  return openQuickEdit(card.dataset.id, btn);
      return;
    }
    openDetail(card.dataset.id);
  };
  container.addEventListener('click', open);
  container.addEventListener('keydown', ev => {
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[data-id]')) {
      ev.preventDefault();
      open(ev);
    }
  });
}

/* ── Filtros de la biblioteca ───────────────────────────────────────────── */

/* Los años y las sagas ya no son desplegables propios de la Biblioteca: son
   facetas del motor compartido, con su recuento. Estas dos funciones se quedan
   con el nombre de siempre —las llaman el alta, el borrado y el cambio de
   pestaña— pero ahora lo que hacen es refrescar las facetas de DF. */

function populateYears() { populateSagaFilter(); }

function populateSagaFilter() { DF.buildFacets(); }

/* ── Orden ──────────────────────────────────────────────────────────────────
   El orden es lo ÚNICO que pone la Biblioteca por su cuenta: el qué se ve lo
   decide DF (el motor compartido con el Dashboard). Se aplica en todas las
   vistas, también en Jugando, Deseados, Sagas, Línea de tiempo e Incompletos
   —antes esas cinco se saltaban el orden por completo—.                     */

const DEFAULT_SORT = 'added-d';

/** Posición de cada juego en G = el orden en que los fuiste añadiendo. */
function addedPos() {
  const m = new Map();
  G.forEach((g, i) => m.set(g.id, i));
  return m;
}

/**
 * Ordena una lista ya filtrada.
 *
 * Si hay búsqueda y NO has tocado el orden, manda la relevancia difusa (lo que
 * más se parece a lo que escribiste, arriba). En cuanto eliges un orden a mano,
 * ese orden manda siempre: era justo lo que fallaba —filtrar y luego pedir A-Z
 * no hacía nada—.
 */
function sortGames(list, sort, search) {
  const arr = list.slice();
  const s = sort || DEFAULT_SORT;

  if (search && s === DEFAULT_SORT) {
    return arr.sort((a, b) => fuzzyScore(search, b.name) - fuzzyScore(search, a.name)
      || a.name.localeCompare(b.name, 'es'));
  }

  const byName = (a, b) => a.name.localeCompare(b.name, 'es');
  if (s === 'added-d') {
    const pos = addedPos();
    return arr.sort((a, b) => (pos.get(b.id) ?? 0) - (pos.get(a.id) ?? 0));
  }
  if (s === 'name')    return arr.sort(byName);
  if (s === 'name-a')  return arr.sort((a, b) => -byName(a, b));
  if (s === 'score-d') return arr.sort((a, b) => (b.score || 0) - (a.score || 0) || byName(a, b));
  if (s === 'score-a') return arr.sort((a, b) => (a.score || 0) - (b.score || 0) || byName(a, b));
  if (s === 'date-d')  return arr.sort((a, b) => (b.date || '0000').localeCompare(a.date || '0000') || byName(a, b));
  if (s === 'date-a')  return arr.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || byName(a, b));
  // Horas reales de tus cuentas; los que no tienen dato, al final y por nombre.
  if (s === 'played-d' || s === 'played-a') {
    const h = new Map(arr.map(g => [g.id, realHours(g)]));
    const dir = s === 'played-d' ? 1 : -1;
    return arr.sort((a, b) => (!h.get(a.id)) - (!h.get(b.id)) || dir * (h.get(b.id) - h.get(a.id)) || byName(a, b));
  }
  return arr.sort(byName);
}

/* ── Panel de filtros ───────────────────────────────────────────────────────
   Ya no hay panel propio: la barra de filtros (#gtFilterBar) es la misma que
   la del Dashboard y switchTab la mueve aquí. Estos dos envoltorios se quedan
   porque el botón "Filtros" y "Restablecer" de la Biblioteca siguen existiendo
   y ahora hablan directamente con DF.                                        */

function toggleLibFilters(force) { DF.toggleBody(force); }

function resetLibFilters() {
  const sort = $('gSort'); if (sort) sort.value = DEFAULT_SORT;
  const view = $('gViewMode'); if (view) view.value = 'normal';
  DF.clearAll();          // clearAll ya repinta la vista visible
}

/* ── Render principal ───────────────────────────────────────────────────── */

function renderLib() {
  const val = id => ($(id) ? $(id).value : '');
  const sort    = val('gSort') || DEFAULT_SORT;
  const viewSel = val('gViewMode') || 'normal';

  // El QUÉ se ve lo decide el motor compartido; el CÓMO se ordena, esta vista.
  const search = DF.state.search;
  const base   = DF.filtered();

  const wraps = {
    sagas:      $('sagasLibWrap'),
    timeline:   $('timelineWrap'),
    incomplete: $('incompleteWrap'),
    playing:    $('playingLibWrap'),
    wish:       $('wishLibWrap'),
    grid:       $('gridWrap'),
    list:       $('listWrap'),
  };
  Object.values(wraps).forEach(el => el && el.classList.add('hidden'));

  /* Vistas especiales.
     Todas reciben ya la selección filtrada y el orden elegido: antes hacían
     return aquí mismo y se quedaban sin filtros y sin orden. */
  if (viewSel === 'incomplete') {
    wraps.incomplete.classList.remove('hidden');
    setText('libCnt', renderIncomplete(base, sort, search));
    return;
  }
  if (viewSel === 'timeline') {
    wraps.timeline.classList.remove('hidden');
    setText('libCnt', renderTimeline(base, sort, search));
    return;
  }
  if (viewSel === 'sagas') {
    wraps.sagas.classList.remove('hidden');
    setText('libCnt', renderSagasInLib(base, sort, search));
    return;
  }
  if (viewSel === 'playing') {
    wraps.playing.classList.remove('hidden');
    const games = sortGames(base.filter(g => g.status === 'playing'), sort, search);
    const grid = $('playingLibGrid');
    if (grid) {
      const frag = document.createDocumentFragment();
      games.forEach(g => frag.appendChild(makePlayingCard(g)));
      grid.innerHTML = '';
      grid.appendChild(frag);
      bindCardClicks(grid);
    }
    const empty = $('playingLibEmpty');
    if (empty) empty.classList.toggle('hidden', games.length > 0);
    setText('libCnt', games.length);
    return;
  }
  if (viewSel === 'wish') {
    wraps.wish.classList.remove('hidden');
    setText('libCnt', renderWishlist(base, sort, search));
    return;
  }

  const gs = sortGames(base, sort, search);
  setText('libCnt', gs.length);

  if (viewMode === 'grid') {
    wraps.grid.classList.remove('hidden');
    const grid = $('gGrid');
    const frag = document.createDocumentFragment();
    gs.forEach(g => frag.appendChild(makeCard(g)));
    grid.innerHTML = '';
    grid.appendChild(frag);
    bindCardClicks(grid);
    if (!gs.length) grid.innerHTML = emptyStateHTML('No hay juegos que coincidan con estos filtros.');
  } else {
    wraps.list.classList.remove('hidden');
    renderTable(gs);
  }
}

function renderTable(gs) {
  const tbody = $('gTableBody');
  if (!tbody) return;
  tbody.innerHTML = gs.map(g => {
    const c = coverOf(g);
    const played = realHours(g), est = DF.hoursOf(g);
    const hours = played > 0
      ? `<b style="color:var(--cyan)">${esc(fmtPlayHours(played))}</b>` + (est ? ` <span style="color:var(--text3)">(${esc(fmtHours(est))})</span>` : '')
      : (est ? `<span style="color:var(--text3)" title="Lo que dura según HowLongToBeat: no tienes tiempo registrado">(${esc(fmtHours(est))})</span>` : '');
    const scoreHtml = g.score
      ? `<span class="badge ${g.score >= 9 ? 'badge-greatgame' : g.score >= 7 ? 'badge-goodgame' : ''}">${esc(g.score)}</span>`
      : '—';
    return `<tr data-id="${esc(g.id)}">
      <td>${c ? `<img class="g-thumb" src="${esc(c)}" alt="" loading="lazy">` : `<div class="g-thumb-ph">${icon('gamepad')}</div>`}</td>
      <td><button class="tbl-name" data-act="view">${esc(g.name)}</button></td>
      <td style="color:var(--text2)">${g.date ? fmtDate(g.date) : '—'}</td>
      <td>${statusBadge(g)}</td>
      <td style="color:var(--text2);font-size:0.75rem">${g.platform ? esc(platformText(g)) : '—'}</td>
      <td style="color:var(--text2);font-size:0.75rem">${g.acq ? esc(ACQ_LABELS[g.acq] || g.acq) : '—'}${g.ach ? ` <span class="ach-inline ach-inline-${esc(g.ach)}" title="${esc(ACH_LABELS[g.ach] || g.ach)}">${icon(g.ach === 'platinum' ? 'trophy' : 'medal')}</span>` : ''}</td>
      <td>${scoreHtml}</td>
      <td style="color:var(--text2);font-size:0.75rem">${hours || '—'}</td>
      <td><div style="display:flex;gap:4px">
        <button class="btn btn-ghost btn-sm btn-icon" data-act="view"   aria-label="Ver ${esc(g.name)}">${icon('eye')}</button>
        <button class="btn btn-ghost btn-sm btn-icon" data-act="edit"   aria-label="Editar ${esc(g.name)}">${icon('pencil')}</button>
        <button class="btn btn-danger btn-sm btn-icon" data-act="delete" aria-label="Eliminar ${esc(g.name)}">${icon('trash')}</button>
      </div></td>
    </tr>`;
  }).join('') || `<tr><td colspan="9">${emptyStateHTML('Sin resultados.')}</td></tr>`;
  bindCardClicks(tbody);
}

function emptyStateHTML(msg) {
  // Sin ningún juego, el problema no son los filtros: se dice y se ofrece empezar
  if (!G.length && !libraryUnavailable) {
    return `<div class="empty-state es-first" style="grid-column:1/-1">
    <div class="es-ic">${icon('library', 'ic-lg')}</div>
    <div>Tu biblioteca está vacía.</div>
    <div class="es-actions">
      <button type="button" class="btn btn-primary btn-sm" data-action="openAddGame">${icon('plus')}Añadir tu primer juego</button>
      <button type="button" class="btn btn-ghost btn-sm" data-action="switchTab:dashboard">Ver cómo empezar</button>
    </div></div>`;
  }
  return `<div class="empty-state" style="grid-column:1/-1">
    <div class="es-ic">${icon('search', 'ic-lg')}</div><div>${esc(msg)}</div></div>`;
}

/** Esqueletos mientras se cargan datos, para que el grid no “salte”. */
function showSkeletons(containerId, n) {
  const el = $(containerId);
  if (!el) return;
  el.innerHTML = Array.from({ length: n }, () => '<div class="skel-card"></div>').join('');
}

/* ── Vista y orden ──────────────────────────────────────────────────────── */

function setView(m) {
  setViewMode(m);
  ['vGrid', 'vList'].forEach(id => {
    const b = $(id);
    if (!b) return;
    const on = (id === 'vGrid') === (m === 'grid');
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  localStorage.setItem('gt_viewMode', m);
  renderLib();
}

/** Clic en una cabecera de la tabla: ordena por esa columna y alterna sentido. */
/* Sólo las columnas que el desplegable de orden sabe representar: si toggleSort
   pusiera un valor que no está entre sus opciones, el <select> se quedaría en
   blanco y el orden se caería al de por defecto sin avisar. */
const SORT_FLIP = {
  name:  ['name', 'name-a'],
  date:  ['date-d', 'date-a'],
  score: ['score-d', 'score-a'],
  played: ['played-d', 'played-a'],
};

function toggleSort(by) {
  const s = $('gSort');
  const flip = SORT_FLIP[by];
  if (!s || !flip) return;
  s.value = s.value === flip[0] ? flip[1] : flip[0];
  renderLib();
}

/* ── Alta, edición y borrado ────────────────────────────────────────────── */

const ADD_FIELDS = ['mName', 'mDate', 'mStatus', 'mAcq', 'mAch', 'mPlatform', 'mStore', 'mScore', 'mSaga'];

/** Alta. `name` precarga el buscador (p. ej. desde la paleta de comandos). */
function openAddGame(name) {
  setEditId(null);
  setText('addModalTitle', 'Agregar juego');
  ADD_FIELDS.forEach(id => { const e = $(id); if (e) e.value = ''; });
  resetAddSearch(true);
  const more = $('mMore'); if (more) more.open = false;
  syncStoreField('m'); syncDoneFields();
  $('mScorePreview').textContent = '';
  openModal('addModal');
  if (typeof name === 'string' && name.trim()) { $('mName').value = name.trim(); addSearchNow(); }
}

/** Nota y fecha sólo cuando tienen sentido: terminado, o si ya hay datos. */
function syncDoneFields() {
  const box = $('mDoneFields');
  if (!box) return;
  const show = ($('mStatus').value === 'done') || !!$('mDate').value || $('mScore').value !== '';
  box.classList.toggle('hidden', !show);
}

function openEditGame(id) {
  const g = byId(id);
  if (!g) return;
  setEditId(id);
  setText('addModalTitle', 'Editar juego');
  const set = (i, v) => { const e = $(i); if (e) e.value = v == null ? '' : v; };
  set('mName', g.name);     set('mDate', g.date);    set('mStatus', g.status);
  set('mAcq', g.acq);       set('mPlatform', g.platform);  set('mScore', g.score);
  set('mAch', g.ach);       set('mStore', g.store);
  syncStoreField('m');
  set('mSaga', g.sagaOverride === 'Sin Saga' ? '' : g.sagaOverride);
  resetAddSearch(false);              // editando no se busca en IGDB: ya tiene su ficha
  syncDoneFields();
  const more = $('mMore');
  if (more) more.open = !!(g.acq || g.ach || (g.sagaOverride && g.sagaOverride !== 'Sin Saga'));
  updateScorePreview();
  openModal('addModal');
}

/** Muestra el selector de tienda sólo cuando la plataforma es PC.
    `p` = prefijo de los ids: 'm' (alta/edición) o 'd' (ficha). */
function syncStoreField(p) {
  const plat = $(p + 'Platform'), box = $(p + 'StoreField');
  if (plat && box) box.classList.toggle('hidden', plat.value !== 'pc');
}

/** "PC · Steam" o la plataforma sola. */
function platformText(g) {
  if (!g.platform) return '';
  const base = PLATFORM_LABELS[g.platform] || g.platform;
  return g.platform === 'pc' && g.store ? `${base} · ${STORE_LABELS[g.store] || g.store}` : base;
}

function updateScorePreview() {
  const v = parseFloat($('mScore').value);
  const el = $('mScorePreview');
  if (!el) return;
  el.textContent = isNaN(v) ? ''
    : v >= 9 ? 'Juegazo' : v >= 7 ? 'Buen juego' : v >= 5 ? 'Decente' : 'No tan bueno';
}

function saveGame() {
  const name = $('mName').value.trim();
  if (!name) { toast('El nombre es obligatorio'); $('mName').focus(); return; }

  // Si la nota y la fecha están ocultas (no terminado) no se leen: así no se
  // cuela lo que escribiste antes de cambiar de estado.
  const doneOn = !$('mDoneFields').classList.contains('hidden');
  const date  = doneOn ? ($('mDate').value || null) : null;
  const num = (id, min, max) => {
    if (!doneOn) return null;
    const v = parseFloat($(id).value);
    return (!isNaN(v) && v >= min && v <= max) ? v : null;
  };
  const fields = {
    name,
    date,
    status:   $('mStatus').value || (date ? 'done' : null),
    acq:      $('mAcq').value || null,
    ach:      $('mAch').value || null,
    platform: $('mPlatform').value || null,
    score:    num('mScore', 0, 10),
  };
  // La tienda sólo tiene sentido en PC
  fields.store = fields.platform === 'pc' ? ($('mStore').value || null) : null;
  const sagaRaw = $('mSaga').value.trim();

  if (editId) {
    const g = byId(editId);
    snapshot(`editar «${g.name}»`, [g.id]);
    const oldName = g.name;
    Object.assign(g, fields);
    g.sagaOverride = sagaRaw || 'Sin Saga';   // vacío = sin saga (la automática se recupera en la ficha con ↻)
    if (oldName !== name) toast(`Renombrado a "${name}" — portada y datos conservados`);
  } else {
    // Aviso de duplicado, sin bloquear (puede haberlo en dos plataformas)
    const dup = G.find(x => normalizeText(x.name) === normalizeText(name));
    const game = { id: newId(), ...fields };
    if (sagaRaw) game.sagaOverride = sagaRaw;
    G.push(game);
    snapshotCreated(`añadir «${name}»`, game.id);
    // El juego elegido en la lista de IGDB: portada, géneros, saga, estudio…
    applyAddPick(game);
    if (dup) toast(`Ojo: "${dup.name}" ya estaba en la biblioteca`, 5000);
  }

  save(); populateYears(); closeModal('addModal'); renderAll();
  undoToast('Guardado');
}

function deleteGame(id) {
  const g = byId(id);
  if (!g) return;
  const idx = gameIndex(id);
  if (!confirm(`¿Eliminar "${g.name}"?\n\nPodrás deshacerlo desde el aviso que aparecerá.`)) return;
  rememberDeleted(g, idx);
  G.splice(idx, 1);
  save(); populateYears(); renderAll();
  toast(`Eliminado: ${g.name}`, 8000, { label: 'Deshacer', onClick: undoDelete });
}

/* ── Edición en lote (selección múltiple) ───────────────────────────────────
   En modo selección, clicar una tarjeta la marca en vez de abrir la ficha; una
   barra flotante aplica estado/plataforma o borra a todas las marcadas. */
let bulkMode = false;
const bulkSel = new Set();

function toggleBulkMode() {
  bulkMode = !bulkMode;
  document.body.classList.toggle('bulk-mode', bulkMode);
  const bar = $('bulkBar'); if (bar) bar.classList.toggle('open', bulkMode);
  const btn = $('bulkToggleBtn'); if (btn) btn.classList.toggle('active', bulkMode);
  if (bulkMode) fillBulkSelects(); else clearBulkSel();
  updateBulkBar();
}

function fillBulkSelects() {
  const st = $('bulkStatus');
  if (st && st.options.length <= 1) {
    st.innerHTML = '<option value="">Cambiar estado…</option>' +
      ['playing', 'done', 'backlog', 'wish', 'endless', 'nd'].map(k => `<option value="${k}">${esc(STATUS_LABELS[k] || k)}</option>`).join('');
  }
  const pl = $('bulkPlatform');
  if (pl && pl.options.length <= 1) {
    pl.innerHTML = '<option value="">Cambiar plataforma…</option>' +
      Object.entries(PLATFORM_LABELS).map(([id, lbl]) => `<option value="${esc(id)}">${esc(lbl)}</option>`).join('');
  }
  const stSel = $('bulkStore');
  if (stSel && stSel.options.length <= 1) {
    stSel.innerHTML = '<option value="">Tienda (PC)…</option>' +
      Object.entries(STORE_LABELS).map(([id, lbl]) => `<option value="${esc(id)}">${esc(lbl)}</option>`).join('') +
      '<option value="none">Sin tienda</option>';
  }
  const aq = $('bulkAcq');
  if (aq && aq.options.length <= 1) {
    aq.innerHTML = '<option value="">Adquisición…</option>' +
      Object.entries(ACQ_LABELS).map(([id, lbl]) => `<option value="${esc(id)}">${esc(lbl)}</option>`).join('') +
      '<option value="none">Sin indicar</option>';
  }
}

function bulkToggle(id, cardEl) {
  if (bulkSel.has(id)) { bulkSel.delete(id); if (cardEl) cardEl.classList.remove('bulk-selected'); }
  else { bulkSel.add(id); if (cardEl) cardEl.classList.add('bulk-selected'); }
  updateBulkBar();
}

function clearBulkSel() {
  bulkSel.clear();
  $$('[data-id].bulk-selected').forEach(el => el.classList.remove('bulk-selected'));
}

function reapplyBulkSel() {
  if (!bulkMode || !bulkSel.size) return;
  $$('[data-id]').forEach(c => { if (bulkSel.has(c.dataset.id)) c.classList.add('bulk-selected'); });
}

function updateBulkBar() {
  setText('bulkCount', `${bulkSel.size} seleccionado${bulkSel.size !== 1 ? 's' : ''}`);
}

function bulkSetStatus(sel) {
  const v = sel.value; sel.value = '';
  if (!v || !bulkSel.size) return;
  const n = bulkSel.size;
  snapshot(`estado de ${n} juego${n !== 1 ? 's' : ''}`, [...bulkSel]);
  bulkSel.forEach(id => { const g = byId(id); if (g) g.status = (v === 'nd') ? null : v; });
  save(); renderAll(); reapplyBulkSel(); updateBulkBar();
  undoToast(`Estado aplicado a ${n} juego${n !== 1 ? 's' : ''}`);
}

function bulkSetPlatform(sel) {
  const v = sel.value; sel.value = '';
  if (!v || !bulkSel.size) return;
  const n = bulkSel.size;
  snapshot(`plataforma de ${n} juego${n !== 1 ? 's' : ''}`, [...bulkSel]);
  bulkSel.forEach(id => { const g = byId(id); if (g) { g.platform = v; if (v !== 'pc') g.store = null; } });
  save(); renderAll(); reapplyBulkSel(); updateBulkBar();
  undoToast(`Plataforma aplicada a ${n} juego${n !== 1 ? 's' : ''}`);
}

function bulkSetAcq(sel) {
  const v = sel.value; sel.value = '';
  if (!v || !bulkSel.size) return;
  const n = bulkSel.size;
  snapshot(`adquisición de ${n} juego${n !== 1 ? 's' : ''}`, [...bulkSel]);
  bulkSel.forEach(id => { const g = byId(id); if (g) g.acq = v === 'none' ? null : v; });
  save(); renderAll(); reapplyBulkSel(); updateBulkBar();
  undoToast(`Adquisición aplicada a ${n} juego${n !== 1 ? 's' : ''}`);
}

/** Tienda en lote. Sólo se aplica a los seleccionados que sean de PC. */
function bulkSetStore(sel) {
  const v = sel.value; sel.value = '';
  if (!v || !bulkSel.size) return;
  let n = 0, skipped = 0;
  snapshot('tienda en lote', [...bulkSel].filter(id => { const g = byId(id); return g && g.platform === 'pc'; }));
  bulkSel.forEach(id => {
    const g = byId(id);
    if (!g) return;
    if (g.platform !== 'pc') { skipped++; return; }
    g.store = v === 'none' ? null : v; n++;
  });
  save(); renderAll(); reapplyBulkSel(); updateBulkBar();
  undoToast(`Tienda aplicada a ${n} juego${n !== 1 ? 's' : ''}` + (skipped ? ` (${skipped} no son de PC)` : ''));
}

function bulkDelete() {
  if (!bulkSel.size) return;
  const n = bulkSel.size;
  if (!confirm(`¿Eliminar ${n} juego${n !== 1 ? 's' : ''}? Podrás deshacerlo desde el aviso.`)) return;
  const ids = new Set(bulkSel);
  snapshot(`borrar ${n} juego${n !== 1 ? 's' : ''}`, [...ids]);
  setG(G.filter(g => !ids.has(g.id)));
  bulkSel.clear();
  save(); populateYears(); renderAll(); updateBulkBar();
  undoToast(`${n} juego${n !== 1 ? 's' : ''} eliminado${n !== 1 ? 's' : ''}`, 8000);
}

/* ── Fusionar duplicados ─────────────────────────────────────────────────────
   Agrupa fichas con el mismo nombre (normalizado) y las une en una: se queda
   con la más completa y rellena sus huecos con las demás. */
function findDuplicateGroups() {
  const map = {};
  G.forEach(g => { const k = normalizeText(g.name); if (!k) return; (map[k] = map[k] || []).push(g); });
  return Object.values(map).filter(a => a.length > 1);
}

function mergeGroup(ids) {
  const games = ids.map(byId).filter(Boolean);
  if (games.length < 2) return 0;
  const completeness = g => {
    const m = metaOf(g);
    return (g.date ? 2 : 0) + ((g.score != null && g.score !== '') ? 2 : 0) +
      (m.cover ? 1 : 0) + (m.igdbId ? 1 : 0) + ((m.hltb && m.hltb.mainStory) ? 1 : 0) + ((m.genres || []).length ? 1 : 0);
  };
  games.sort((a, b) => completeness(b) - completeness(a));
  const primary = games[0], pm = metaOf(primary);
  games.slice(1).forEach(g => {
    const m = metaOf(g);
    if (primary.date == null && g.date) primary.date = g.date;
    if ((primary.score == null || primary.score === '') && g.score != null && g.score !== '') primary.score = g.score;
    if (!primary.status && g.status) primary.status = g.status;
    if (!primary.platform && g.platform) primary.platform = g.platform;
    if (!primary.acq && g.acq) primary.acq = g.acq;
    if (!primary.store && g.store) primary.store = g.store;
    if (g.ach === 'platinum' || (!primary.ach && g.ach)) primary.ach = g.ach;
    if (g.hours > 0) primary.hours = Math.round(((primary.hours || 0) + g.hours) * 10) / 10;   // fichas de dos plataformas: se suman
    if (primary.sagaOverride === undefined && g.sagaOverride !== undefined) primary.sagaOverride = g.sagaOverride;
    Object.keys(m).forEach(k => {
      const cur = pm[k];
      if (cur === undefined || cur === null || cur === '' || (Array.isArray(cur) && !cur.length)) pm[k] = m[k];
    });
  });
  const remove = new Set(games.slice(1).map(g => g.id));
  setG(G.filter(g => !remove.has(g.id)));
  return remove.size;
}

function renderMergeModal() {
  const box = $('mergeBody');
  if (!box) return;
  const groups = findDuplicateGroups();
  if (!groups.length) { box.innerHTML = '<div class="merge-empty">No hay fichas duplicadas por nombre. ✓</div>'; return; }
  box.innerHTML = groups.map((grp, i) => {
    const sub = grp.map(g => esc(g.name) + (g.platform ? ` · ${esc(PLATFORM_LABELS[g.platform] || g.platform)}` : '')).join('  |  ');
    return `<div class="merge-row">
      <div class="merge-info"><div class="merge-name">${esc(grp[0].name)}</div><div class="merge-sub">${grp.length} fichas — ${sub}</div></div>
      <button class="btn btn-ghost btn-sm" data-merge="${i}">Fusionar</button>
    </div>`;
  }).join('') +
    `<div class="merge-all"><button class="btn btn-primary btn-sm" data-merge="all">Fusionar todas (${groups.length})</button></div>`;
  box.querySelectorAll('[data-merge]').forEach(b => {
    b.onclick = () => {
      let removed = 0;
      const grps = b.dataset.merge === 'all' ? groups : [groups[parseInt(b.dataset.merge, 10)]];
      snapshot(grps.length > 1 ? `fusionar ${grps.length} grupos` : `fusionar «${grps[0][0].name}»`, grps.flat().map(g => g.id));
      if (b.dataset.merge === 'all') groups.forEach(grp => { removed += mergeGroup(grp.map(g => g.id)); });
      else removed = mergeGroup(groups[parseInt(b.dataset.merge, 10)].map(g => g.id));
      save(); populateYears(); renderAll(); renderMergeModal();
      (removed ? undoToast : toast)(removed ? `${removed} ficha${removed !== 1 ? 's' : ''} fusionada${removed !== 1 ? 's' : ''}` : 'Nada que fusionar');
    };
  });
}

function openMergeModal() { renderMergeModal(); openModal('mergeModal'); }

function renderAll() {
  DF.init();
  DF.render();
  renderDashboardStatic();   // backlog + mapa de calor: solo al cambiar la biblioteca
  populateSagaFilter();
  renderLib();
}

export {
  DEFAULT_SORT, SORT_FLIP, addedPos, bindCardClicks, bulkDelete, bulkMode, bulkSel, bulkSetAcq, bulkSetPlatform, bulkSetStatus, bulkSetStore, bulkToggle, platformText, syncDoneFields, syncStoreField, clearBulkSel, deleteGame, emptyStateHTML, fillBulkSelects, findDuplicateGroups, makeCard, makePlayingCard, mergeGroup, openAddGame, openEditGame, openMergeModal, placeholderHTML, populateSagaFilter, populateYears, reapplyBulkSel, renderAll, renderLib, renderMergeModal, renderTable, resetLibFilters, saveGame, setView, showSkeletons, sortGames, statusBadge, statusLabelOf, toggleBulkMode, toggleLibFilters, toggleSort, updateBulkBar, updateScorePreview,
};
