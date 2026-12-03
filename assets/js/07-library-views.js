import { MONTHS, PLATFORM_LABELS, STATUS_BY_ID, icon } from './01-const.js';
import { G, byId, coverOf, getSagaName, isDone, metaOf, save } from './02-state.js';
import { $, esc, fmtHours, toast } from './03-utils.js';
import { DF } from './06-dashboard.js';
import { DEFAULT_SORT, bindCardClicks, emptyStateHTML, makeCard, populateYears, renderLib, sortGames } from './07-library.js';
import { openDetail, scheduleDashboard } from './08-detail.js';
import { closeModal, openModal } from './13-app.js';
/* ═══════════════════════════════════════════════════════════════════════════
   BIBLIOTECA · VISTAS ALTERNATIVAS Y PICKER

   Vistas no-cuadrícula de la biblioteca (Sagas, Incompletos, Lista de deseos,
   Línea de tiempo) y el modal "elige un juego al azar". Se separaron de
   07-library.js (que se quedó con la cuadrícula, los filtros y el CRUD) para
   que ninguno de los dos ficheros sea inmanejable. Todo sigue en ámbito global
   y se carga después de 07-library.js.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── Vista por sagas ────────────────────────────────────────────────────── */

/**
 * Agrupa por saga la selección activa. Antes recorría G entera y se saltaba
 * los filtros; ahora recibe `base` (ya filtrada) y `sort` (el orden elegido),
 * que se aplica dentro de cada saga.
 */
function renderSagasInLib(base = G, sort, search = '') {
  const wrap = $('sagasLibContent');
  if (!wrap) return 0;
  const map = {};
  base.forEach(g => {
    const saga = getSagaName(g) || '__nosaga__';
    const key = saga === 'Sin Saga' ? '__nosaga__' : saga;
    (map[key] = map[key] || []).push(g);
  });

  const entries = Object.entries(map).filter(([k]) => k !== '__nosaga__')
    .sort((a, b) => b[1].length - a[1].length);
  if (map.__nosaga__) entries.push(['Sin Saga', map.__nosaga__]);

  let total = 0;
  const frag = document.createDocumentFragment();
  entries.forEach(([sagaName, games]) => {
    total += games.length;
    const section = document.createElement('div');
    section.className = 'saga-section';
    // Progreso: cuántos terminados de la saga (B7)
    const doneN = games.filter(isDone).length;
    const pct = Math.round(doneN / games.length * 100);
    const bar = sagaName === 'Sin Saga' ? '' : `<div class="saga-progress" title="${doneN} de ${games.length} terminados">
        <div class="saga-progress-bar"><div class="saga-progress-fill" style="width:${pct}%"></div></div>
        <span class="saga-progress-txt">${doneN}/${games.length}</span>
      </div>`;
    section.innerHTML = `<div class="saga-header">
      <div class="saga-name">${esc(sagaName)}</div>
      <div class="saga-count">${games.length} juego${games.length !== 1 ? 's' : ''}</div>
      ${bar}</div>`;
    const grid = document.createElement('div');
    grid.className = 'game-grid';
    sortGames(games, sort, search).forEach(g => grid.appendChild(makeCard(g)));
    section.appendChild(grid);
    frag.appendChild(section);
  });

  wrap.innerHTML = '';
  wrap.appendChild(frag);
  if (!wrap.children.length) wrap.innerHTML = emptyStateHTML('No se encontraron sagas con estos filtros.');
  bindCardClicks(wrap);
  return total;
}

/* ── Vista "Incompletos" (A2) ───────────────────────────────────────────────
   Lista lo que le falta a cada juego y deja arreglarlo aquí mismo, sin abrir
   la ficha. Los "huecos" que se comprueban están en INCOMPLETE_CHECKS.       */

const INCOMPLETE_CHECKS = [
  { key: 'date',   label: 'Sin fecha',   test: g => !g.date && (g.status === 'done' || !g.status) },
  { key: 'score',  label: 'Sin nota',    test: g => g.score == null || g.score === '' },
  { key: 'cover',  label: 'Sin portada', test: g => !coverOf(g) },
  { key: 'igdb',   label: 'Sin datos',   test: g => !metaOf(g).developer && !(metaOf(g).genres || []).length },
];

let incFilter = 'all';

function incompleteGaps(g) {
  return INCOMPLETE_CHECKS.filter(c => c.test(g));
}

function setIncompleteFilter(key) {
  incFilter = key;
  renderLib();
}

function renderIncomplete(base = G, sort, search = '') {
  const wrap = $('incompleteContent');
  if (!wrap) return 0;

  let games = base.filter(g => incompleteGaps(g).length);

  // Barra de filtros con el recuento de cada carencia
  const bar = $('incFilters');
  if (bar) {
    const counts = { all: games.length };
    INCOMPLETE_CHECKS.forEach(c => { counts[c.key] = games.filter(g => c.test(g)).length; });
    bar.innerHTML = [{ key: 'all', label: 'Todos' }, ...INCOMPLETE_CHECKS]
      .map(c => `<button class="inc-chip${incFilter === c.key ? ' on' : ''}" data-inc="${c.key}">${esc(c.label)} <span class="inc-n">${counts[c.key] || 0}</span></button>`)
      .join('');
    bar.querySelectorAll('[data-inc]').forEach(b => { b.onclick = () => setIncompleteFilter(b.dataset.inc); });
  }

  if (incFilter !== 'all') {
    const check = INCOMPLETE_CHECKS.find(c => c.key === incFilter);
    if (check) games = games.filter(check.test);
  }

  // Con el orden por defecto manda "a quién le falta más"; si eliges un orden
  // a mano, manda el tuyo.
  games = (sort && sort !== DEFAULT_SORT)
    ? sortGames(games, sort, search)
    : games.slice().sort((a, b) => incompleteGaps(b).length - incompleteGaps(a).length
      || a.name.localeCompare(b.name, 'es'));

  wrap.innerHTML = games.length ? `<div class="inc-list">${games.map(g => {
    const gaps = incompleteGaps(g);
    const cover = coverOf(g);
    return `<div class="inc-row" data-id="${esc(g.id)}">
      ${cover ? `<img class="inc-cover" src="${esc(cover)}" alt="" loading="lazy">` : `<div class="inc-cover inc-cover-ph">${icon('gamepad')}</div>`}
      <div class="inc-main">
        <button class="inc-name" data-act="view">${esc(g.name)}</button>
        <div class="inc-gaps">${gaps.map(x => `<span class="inc-gap">${esc(x.label)}</span>`).join('')}</div>
      </div>
      <div class="inc-fix">
        <input type="date" class="def-input inc-date" data-fix="date" value="${esc(g.date || '')}" aria-label="Fecha de ${esc(g.name)}" title="Fecha de terminado">
        <input type="number" class="def-input inc-score" data-fix="score" min="0" max="10" step="0.5" placeholder="Nota" value="${g.score ?? ''}" aria-label="Nota de ${esc(g.name)}">
      </div>
    </div>`;
  }).join('')}</div>` : emptyStateHTML('Nada que completar aquí. 🎉');

  // Edición rápida en línea
  wrap.querySelectorAll('.inc-row').forEach(row => {
    const g = byId(row.dataset.id);
    if (!g) return;
    row.querySelectorAll('[data-fix]').forEach(inp => {
      inp.addEventListener('change', () => {
        if (inp.dataset.fix === 'date') {
          g.date = inp.value || null;
          if (inp.value && !g.status) g.status = 'done';
        } else {
          const v = parseFloat(inp.value);
          g.score = (!isNaN(v) && v >= 0 && v <= 10) ? v : null;
        }
        save();
        populateYears();
        scheduleDashboard();
        toast(`${g.name}: guardado`);
        renderLib();
      });
    });
  });
  bindCardClicks(wrap);
  return games.length;
}

/* ── Lista de deseos ordenable por prioridad (D13) ──────────────────────────
   Cada deseado guarda un `wishRank`. Se arrastra para reordenar y se persiste.
   Nº 1 = lo que más quieres jugar.                                           */

function wishlistGames(base = G) {
  const wish = base.filter(g => g.status === 'wish');
  // Asigna rango a los que no lo tengan (recién marcados), al final.
  let maxR = wish.reduce((m, g) => Math.max(m, g.wishRank || 0), 0);
  wish.forEach(g => { if (g.wishRank == null) g.wishRank = ++maxR; });
  return wish.sort((a, b) => (a.wishRank || 0) - (b.wishRank || 0));
}

/**
 * Deseados. Respeta los filtros y el orden como cualquier otra vista.
 *
 * Con el orden por defecto se ve TU prioridad (la que arrastraste) y se puede
 * seguir arrastrando. Si eliges otro orden —alfabético, puntuación…—, se ve
 * ordenado así y el arrastre se apaga mientras tanto, para no reescribir sin
 * querer la prioridad que ya tenías. Vuelves al orden por defecto y tu
 * prioridad sigue intacta.
 */
function renderWishlist(base = G, sort, search = '') {
  const grid = $('wishLibGrid');
  const empty = $('wishLibEmpty');
  const porPrioridad = !sort || sort === DEFAULT_SORT;
  const games = porPrioridad
    ? wishlistGames(base)
    : sortGames(wishlistGames(base), sort, search);

  if (empty) empty.classList.toggle('hidden', games.length > 0);

  const hint = $('wishHint');
  if (hint) {
    hint.textContent = porPrioridad
      ? 'Arrastra las portadas para ordenar por prioridad. El nº 1 es lo próximo que quieres jugar.'
      : 'Viendo con el orden que elegiste arriba. Vuelve a «Añadidos recientemente» para reordenar tu prioridad arrastrando.';
  }
  if (!grid) return games.length;

  const frag = document.createDocumentFragment();
  games.forEach((g, i) => {
    const card = makeCard(g);
    card.draggable = porPrioridad;
    card.classList.add('wish-card');
    card.dataset.wishId = g.id;
    if (porPrioridad) {
      const rank = document.createElement('div');
      rank.className = 'wish-rank';
      rank.textContent = i + 1;
      card.appendChild(rank);
    }
    frag.appendChild(card);
  });
  grid.innerHTML = '';
  grid.appendChild(frag);
  bindCardClicks(grid);
  if (porPrioridad) bindWishDrag(grid);
  return games.length;
}

let _wishDragEl = null;

function bindWishDrag(grid) {
  if (grid.dataset.dragBound) return;
  grid.dataset.dragBound = '1';

  grid.addEventListener('dragstart', ev => {
    const card = ev.target.closest('.wish-card');
    if (!card) return;
    _wishDragEl = card;
    card.classList.add('dragging');
    ev.dataTransfer.effectAllowed = 'move';
    try { ev.dataTransfer.setData('text/plain', card.dataset.wishId); } catch (e) { /* Firefox */ }
  });

  grid.addEventListener('dragend', () => {
    if (_wishDragEl) _wishDragEl.classList.remove('dragging');
    _wishDragEl = null;
    grid.querySelectorAll('.drop-before').forEach(c => c.classList.remove('drop-before'));
  });

  grid.addEventListener('dragover', ev => {
    ev.preventDefault();
    if (!_wishDragEl) return;
    const after = wishCardAfter(grid, ev.clientX, ev.clientY);
    grid.querySelectorAll('.drop-before').forEach(c => c.classList.remove('drop-before'));
    if (after) after.classList.add('drop-before');
    if (after == null) grid.appendChild(_wishDragEl);
    else if (after !== _wishDragEl) grid.insertBefore(_wishDragEl, after);
  });

  grid.addEventListener('drop', ev => {
    ev.preventDefault();
    grid.querySelectorAll('.drop-before').forEach(c => c.classList.remove('drop-before'));
    // Reasigna rangos según el orden visible
    [...grid.querySelectorAll('.wish-card')].forEach((card, i) => {
      const g = byId(card.dataset.wishId);
      if (g) g.wishRank = i + 1;
    });
    save();
    renderWishlist();
    toast('Orden de deseados guardado');
  });
}

/**
 * Tarjeta ante la que soltar (o null = al final). Elige la más cercana al
 * cursor cuyo centro quede después del puntero (a la derecha o más abajo).
 */
function wishCardAfter(grid, x, y) {
  const cards = [...grid.querySelectorAll('.wish-card:not(.dragging)')];
  let best = null, bestDist = Infinity;
  for (const c of cards) {
    const r = c.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const afterPointer = (y < cy - 4) || (Math.abs(y - cy) <= r.height / 2 && x <= cx);
    if (!afterPointer) continue;
    const dist = Math.hypot(x - cx, y - cy);
    if (dist < bestDist) { bestDist = dist; best = c; }
  }
  return best;
}

/* ── Línea de tiempo (D12) ──────────────────────────────────────────────────
   Juegos con fecha de terminado, del más reciente al más antiguo, agrupados
   por mes y año.                                                             */

function renderTimeline(base = G, sort, search = '') {
  const wrap = $('timelineContent');
  if (!wrap) return 0;

  // Los meses siempre van del más reciente al más antiguo (es una línea de
  // tiempo); el orden elegido decide cómo se colocan los juegos DENTRO del mes.
  const games = base.filter(g => g.date);
  const dentroDelMes = (sort && sort !== DEFAULT_SORT)
    ? list => sortGames(list, sort, search)
    : list => list.slice().sort((a, b) => b.date.localeCompare(a.date));

  const groups = {};
  games.forEach(g => {
    const d = new Date(g.date + 'T12:00:00');
    const key = `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`;
    (groups[key] = groups[key] || { label: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, games: [] }).games.push(g);
  });

  const frag = document.createDocumentFragment();
  Object.keys(groups).sort().reverse().forEach(key => {
    const grp = groups[key];
    const section = document.createElement('div');
    section.className = 'tl-section';
    section.innerHTML = `<div class="tl-head"><span class="tl-dot"></span><span class="tl-label">${esc(grp.label)}</span><span class="tl-count">${grp.games.length}</span></div>`;
    const grid = document.createElement('div');
    grid.className = 'game-grid tl-grid';
    dentroDelMes(grp.games).forEach(g => grid.appendChild(makeCard(g)));
    section.appendChild(grid);
    frag.appendChild(section);
  });

  wrap.innerHTML = '';
  wrap.appendChild(frag);
  if (!wrap.children.length) wrap.innerHTML = emptyStateHTML('No hay juegos con fecha de terminado que encajen con estos filtros.');
  bindCardClicks(wrap);
  return games.length;
}

/* ── Elige un juego al azar (B6) ─────────────────────────────────────────── */

function openPickModal() {
  $('pickResult').innerHTML = '';
  fillPickGenres();
  openModal('pickModal');
}

/** Géneros de un juego: el español si lo hay, si no el original de IGDB. */
function genresOfGame(g) {
  const m = metaOf(g);
  return (m.genres && m.genres.length) ? m.genres : (m.genresEn || []);
}

/**
 * Rellena el desplegable de géneros con los que de verdad existen entre los
 * candidatos, y con cuántos hay de cada uno.
 *
 * Se recalcula al cambiar el origen: no tiene sentido ofrecer "Estrategia" si
 * al filtrar por "Solo jugando" no queda ninguno. Si el género elegido deja de
 * tener candidatos se cae a "Cualquiera" en vez de dejar un sorteo imposible.
 */
function fillPickGenres() {
  const sel = $('pickGenre');
  if (!sel) return;
  const previo = sel.value;
  const cuenta = {};
  pickCandidates($('pickSource') ? $('pickSource').value : 'all')
    .forEach(g => genresOfGame(g).forEach(gn => { cuenta[gn] = (cuenta[gn] || 0) + 1; }));

  const filas = Object.entries(cuenta)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'));

  sel.innerHTML = '<option value="">Cualquiera</option>' + filas
    .map(([gn, n]) => `<option value="${esc(gn)}">${esc(gn)} (${n})</option>`).join('');
  // Explícito a propósito: no damos por hecho que reescribir las opciones
  // vacíe la selección. Si el género elegido ya no tiene candidatos, se cae a
  // "Cualquiera" en vez de dejar un sorteo que no puede dar ningún resultado.
  sel.value = (previo && cuenta[previo]) ? previo : '';

  const hint = $('pickGenreHint');
  if (hint) {
    hint.textContent = filas.length
      ? `${filas.length} disponibles`
      : 'sin datos de IGDB';
  }
  sel.disabled = !filas.length;
}

/** Conjunto de candidatos según el origen elegido. */
function pickCandidates(source) {
  const is = (g, ...st) => st.includes(g.status);
  return G.filter(g => {
    if (source === 'backlog') return is(g, 'backlog');
    if (source === 'wish')    return is(g, 'wish');
    if (source === 'playing') return is(g, 'playing');
    if (source === 'both')    return is(g, 'backlog', 'wish');
    // 'all' (por defecto): todo lo que puedes jugar ahora mismo
    return is(g, 'backlog', 'wish', 'playing');
  });
}

/**
 * Candidatos tras aplicar origen, género y tope de horas.
 * Separado de pickRandomGame para poder probarlo sin DOM.
 */
function pickPool(source, genre, maxH) {
  let pool = pickCandidates(source);
  if (genre) pool = pool.filter(g => genresOfGame(g).includes(genre));
  if (maxH > 0) pool = pool.filter(g => { const h = DF.hoursOf(g); return h > 0 && h <= maxH; });
  return pool;
}

function pickRandomGame() {
  const source = $('pickSource').value;
  const maxH = parseInt($('pickHours').value) || 0;
  const genre = $('pickGenre') ? $('pickGenre').value : '';
  const pool = pickPool(source, genre, maxH);

  const out = $('pickResult');
  if (!pool.length) {
    // Decir cuál de los dos filtros vació la lista ahorra ir probando a ciegas
    const sinHoras = pickPool(source, genre, 0).length;
    const pista = sinHoras === 0
      ? (genre ? `Ninguno de tus candidatos es de ${genre}.` : 'Prueba a cambiar el origen.')
      : 'Es el límite de horas: muchos juegos aún no tienen dato de HowLongToBeat.';
    out.innerHTML = `<div class="pick-empty">${icon('search')} Nada encaja con esos filtros. ${esc(pista)}</div>`;
    return;
  }
  const g = pool[Math.floor(Math.random() * pool.length)];
  const cover = coverOf(g);
  const hours = fmtHours(DF.hoursOf(g));
  out.innerHTML = `<div class="pick-card" data-id="${esc(g.id)}" role="button" tabindex="0">
      ${cover ? `<img src="${esc(cover)}" alt="" loading="lazy">` : `<div class="pick-ph">${icon('gamepad', 'ic-lg')}</div>`}
      <div class="pick-info">
        <div class="pick-name">${esc(g.name)}</div>
        <div class="pick-meta">${esc((STATUS_BY_ID[g.status || ''] || STATUS_BY_ID['']).short)}${hours ? ' · ' + hours + ' de historia' : ''}${g.platform ? ' · ' + esc(PLATFORM_LABELS[g.platform] || g.platform) : ''}</div>
        <div class="pick-hint">Toca para ver la ficha · Sortear otra vez para cambiar</div>
      </div>
    </div>
    <div style="text-align:center;margin-top:8px;font-size:0.75rem;color:var(--text3)">${pool.length} candidato${pool.length !== 1 ? 's' : ''} posibles</div>`;
  const card = out.querySelector('.pick-card');
  const open = () => { closeModal('pickModal'); openDetail(g.id); };
  card.onclick = open;
  card.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } };
}

export {
  INCOMPLETE_CHECKS, _wishDragEl, bindWishDrag, fillPickGenres, genresOfGame, incFilter, incompleteGaps, openPickModal, pickCandidates, pickPool, pickRandomGame, renderIncomplete, renderSagasInLib, renderTimeline, renderWishlist, setIncompleteFilter, wishCardAfter, wishlistGames,
};
