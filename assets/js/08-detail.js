import { STATUS_BY_ID, icon } from './01-const.js';
import { G, META, byId, coverOf, currentGame, detailId, getSagaName, igdbIdOf, metaOf, save, setDetailId } from './02-state.js';
import { $, $$, debounce, esc, fmtDate, setText, sleep, toast, todayISO } from './03-utils.js';
import { API, applyIgdbToGame, igdbSearch } from './04-api.js';
import { DF } from './06-dashboard.js';
import { deleteGame, openEditGame, populateSagaFilter, renderAll, renderLib, syncStoreField } from './07-library.js';
import { openDiscoveryDetail, restoreModalState } from './08-detail-discovery.js';
import { closeAllSourceEditors, setSourceLinks } from './09-sources.js';
import { loadHltbForGame } from './10-hltb.js';
import { closeModal, openModal } from './13-app.js';
import { runDetailHooks } from './24-extensions.js';
import { accountPlaytimeFor, fmtPlayHours, manualHours, playtimeFor, playtimeSource, trophyFor } from './23-playtime.js';
import { looseName } from './21-manage.js';
/* ═══════════════════════════════════════════════════════════════════════════
   MODAL DE DETALLE · IGDB, HowLongToBeat y enlaces externos

   Todos los overrides (ID de IGDB/HLTB, términos de PCGW/GG/Steam/
   Metacritic) viven ahora en META[idDelJuego] y viajan en userdata.json, así
   que sobreviven a un renombrado y se respaldan con el resto de la biblioteca.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

let pendingGame = null;   // juego encontrado en "Buscar" y aún no añadido
function setPendingGame(v) { pendingGame = v; }


// Campos editables del detalle (sólo aplican a juegos que ya están en la biblioteca)
const DETAIL_FIELDS = ['dStatus', 'dAcq', 'dAch', 'dStore', 'dPlatform', 'dScore', 'dHours', 'dSagaInput', 'dDateInput'];

/* ── Apertura ───────────────────────────────────────────────────────────── */

async function openDetail(id) {
  const g = byId(id);
  if (!g) return;
  setDetailId(id);
  pendingGame = null;
  restoreModalState();
  closeAllSourceEditors();
  openModal('detailModal');

  const m = metaOf(g);

  setText('dName', g.name);
  renderDetailDate(g);
  $('dMeta').innerHTML = '';
  $('igdbOverrideId').value = m.igdbId || '';
  $('dSearchQuery').value = g.name;
  $('dResultsPicker').classList.add('hidden');
  $('dResultsList').innerHTML = '';
  hideScreenshots();

  // Campos editables
  const set = (i, v) => { const e = $(i); if (e) e.value = v == null ? '' : v; };
  set('dStatus', g.status); set('dAcq', g.acq); set('dPlatform', g.platform);
  set('dAch', g.ach);       set('dStore', g.store);
  syncStoreField('d');
  set('dScore', g.score);   set('dDateInput', g.date);
  set('dHours', g.hours);   renderHoursHint(g);

  const autoSaga = getSagaName(g, true);
  $('dSagaAutoHint').textContent = autoSaga ? `Auto: ${autoSaga}` : 'Auto: sin saga';
  const sagaInput = $('dSagaInput');
  sagaInput.value = (g.sagaOverride !== undefined && g.sagaOverride !== 'Sin Saga') ? g.sagaOverride : '';
  sagaInput.placeholder = g.sagaOverride === 'Sin Saga'
    ? (autoSaga ? `Sin saga (↻ para usar la automática: ${autoSaga})` : 'Sin saga')
    : (autoSaga ? `Auto: ${autoSaga}` : 'Escribe para asignar una saga…');

  updateScoreBadge('dScoreBadge', g.score);
  setCover(coverOf(g));

  const searchUrl = 'https://www.igdb.com/search?q=' + encodeURIComponent(g.name);
  const cachedPage = m.igdbUrl || (m.igdbId ? `https://www.igdb.com/games/${m.igdbId}` : null);
  setSourceLinks(g, cachedPage, searchUrl);

  // Sinopsis y chips desde la caché (instantáneo), luego se refresca
  const syn = $('dSynopsis');
  syn.textContent = m.summary || (API.igdbReady ? 'Cargando información…' : 'Configura IGDB para ver descripciones.');
  renderMetaChips(m);
  if ((m.screenshots || []).length) buildScreenshots(m.screenshots);

  setDetailMode('library');
  renderRatingCompare(g, m);
  renderCompanies(m);
  renderRatingsDetail(m);
  renderExtraInfo(g, m);
  renderSimilar(m);
  syncInfoLayout();          // ya se sabe si hay ficha: reparte el espacio

  // Integraciones en paralelo — ninguna bloquea a las demás
  runDetailHooks(g);         // extensiones locales, si hay
  loadHltbForGame(g);

  if (API.igdbReady) refreshIgdbInDetail(g, searchUrl);
}

/* ── Modo de la ficha ───────────────────────────────────────────────────── */

/**
 * La ficha se lee de arriba abajo, sin pestañas. Antes había tres (Datos /
 * Info / Enlaces) y obligaban a adivinar dónde estaba cada cosa: para ver las
 * capturas y los enlaces del mismo juego había que ir y volver.
 *
 *   'library'   → juego tuyo: datos + imágenes e información + enlaces.
 *   'discovery' → juego que aún no tienes: lo mismo sin el bloque de datos,
 *                 porque no hay nada que editar todavía.
 */
let detailMode = 'library';

function setDetailMode(mode) {
  detailMode = mode;
  const descubrir = mode === 'discovery';
  const overlay = $('detailModal');
  if (overlay) overlay.classList.toggle('modo-descubrir', descubrir);

  // Todo a la vista; en descubrimiento, todo menos los datos editables.
  $$('.detail-panel').forEach(p =>
    p.classList.toggle('hidden', descubrir && p.dataset.panel === 'datos'));

  const body = document.querySelector('#detailModal .detail-body-scroll');
  if (body) body.scrollTop = 0;
}

/** Lleva el foco a un campo concreto de la ficha (ya no hay pestañas). */
function focusDetailField(id) {
  const el = $(id);
  if (!el) return;
  if (el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.focus();
  if (el.select) el.select();
}

/* ── Tu nota vs. la crítica (A3) ────────────────────────────────────────── */

/**
 * Tres notas del mismo juego, TODAS sobre 10 para poder compararlas:
 *   · Tu nota   → la que le pusiste tú (0-10).
 *   · Crítica   → media de los medios especializados (IGDB la da sobre 100;
 *                 la dividimos entre 10 para igualar escala).
 *   · Usuarios  → media de los usuarios de IGDB, igual sobre 10.
 * Son clicables: la tuya te lleva a editarla; las de IGDB abren su ficha.
 */
function renderRatingCompare(g, m) {
  const el = $('dRatingCompare');
  if (!el) return;
  const mine   = (g && g.score) ? g.score : null;                    // ya está 0-10
  const critic = (typeof m.criticRating === 'number' && m.criticRating > 0) ? m.criticRating / 10 : null;
  const users  = (typeof m.userRating   === 'number' && m.userRating   > 0) ? m.userRating   / 10 : null;
  if (mine == null && critic == null && users == null) { el.innerHTML = ''; return; }

  const fmt = v => (v == null ? '—' : (v % 1 ? v.toFixed(1) : String(v)));
  const igdbUrl = m.igdbUrl || (m.igdbId ? `https://www.igdb.com/games/${m.igdbId}` : null);

  const box = (cls, val, lbl, sub, action, title) =>
    `<button class="rating-box ${cls}" data-rating="${action}" title="${esc(title)}">
       <div class="rb-val">${fmt(val)}</div>
       <div class="rb-lbl">${esc(lbl)}</div>
       <div class="rb-sub">${esc(sub)}</div>
     </button>`;

  const parts = [];
  parts.push(box('mine', mine, 'Tu nota', mine != null ? 'la tuya · /10' : 'sin puntuar',
                 'mine', 'Editar tu puntuación'));
  if (critic != null) parts.push(box('critic', critic, 'Crítica',
                 (m.criticCount ? m.criticCount + ' medios · /10' : 'medios · /10'),
                 igdbUrl ? 'igdb' : '', 'Nota de la crítica (fuente: IGDB). Clic para abrir la ficha.'));
  if (users != null) parts.push(box('users', users, 'Usuarios',
                 (m.userCount ? m.userCount + ' votos · /10' : 'usuarios · /10'),
                 igdbUrl ? 'igdb' : '', 'Nota de usuarios de IGDB. Clic para abrir la ficha.'));

  el.innerHTML = `<div class="rating-caption">Todas sobre 10, para compararlas de un vistazo</div>`
    + `<div class="rating-row">${parts.join('')}</div>`;

  el.querySelectorAll('[data-rating]').forEach(b => {
    b.onclick = () => {
      if (b.dataset.rating === 'mine') focusDetailField('dScore');
      else if (b.dataset.rating === 'igdb' && igdbUrl) window.open(igdbUrl, '_blank', 'noopener');
    };
  });
}

/* ── Desarrollador y editor (A2) ────────────────────────────────────────── */

function renderCompanies(m) {
  const el = $('dCompanies');
  if (!el) return;
  const rows = [];
  if (m.developer) rows.push(['Desarrollador', (m.developers || [m.developer]).join(', ')]);
  if (m.publisher) rows.push(['Editor', (m.publishers || [m.publisher]).join(', ')]);
  if (!rows.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="info-title">${icon('gamepad')} Estudio</div><dl class="spec-grid">`
    + rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + '</dl>';
}

function renderRatingsDetail(m) {
  const el = $('dRatingsDetail');
  if (!el) return;
  // En tus juegos las notas ya están arriba (Tu nota · Crítica · Usuarios).
  if (detailMode === 'library') { el.innerHTML = ''; return; }
  const rows = [];
  if (typeof m.criticRating === 'number' && m.criticRating > 0)
    rows.push(['Nota de la crítica', `${m.criticRating}/100${m.criticCount ? ` · ${m.criticCount} medios` : ''}`]);
  if (typeof m.userRating === 'number' && m.userRating > 0)
    rows.push(['Nota de usuarios (IGDB)', `${m.userRating}/100${m.userCount ? ` · ${m.userCount} votos` : ''}`]);
  if (!rows.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="info-title">${icon('star')} Valoraciones</div><dl class="spec-grid">`
    + rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + '</dl>';
}

function renderExtraInfo(g, m) {
  const el = $('dExtraInfo');
  if (!el) return;
  // Año, géneros y saga ya salen en las etiquetas de arriba, y la duración en
  // la tarjeta de HowLongToBeat: aquí sólo lo que no está en otro sitio.
  const rows = [];
  if (m.releaseDate) {
    const rd = typeof m.releaseDate === 'number' ? new Date(m.releaseDate * 1000) : new Date(m.releaseDate);
    if (!isNaN(rd)) rows.push(['Lanzamiento', fmtDate(rd.toISOString().slice(0, 10))]);
  }
  if (!rows.length) { el.innerHTML = ''; return; }
  el.innerHTML = `<div class="info-title">${icon('book')} Ficha</div><dl class="spec-grid">`
    + rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') + '</dl>';
}

/** "Juegos similares" que sugiere IGDB. Abren la ficha de descubrimiento. */
function renderSimilar(m) {
  const panel = $('dSimilarPanel'), box = $('dSimilar');
  if (!panel || !box) return;
  let items = (m.similar || []).filter(s => s.coverUrl && s.name);
  if (!items.length) { panel.classList.add('hidden'); box.innerHTML = ''; return; }
  panel.classList.remove('hidden');

  const ownIds = new Set(G.map(igdbIdOf).filter(Boolean).map(String));
  const ownNames = new Set(G.map(x => looseName(x.name)));
  const owned = s => ownIds.has(String(s.igdbId)) || ownNames.has(looseName(s.name));
  const cardHtml = s =>
    `<button class="similar-card${owned(s) ? ' own' : ''}" data-igdb="${esc(String(s.igdbId))}" data-name="${esc(s.name)}" title="${esc(s.name)}${owned(s) ? ' · ya lo tienes' : ''}">
      ${owned(s) ? '<span class="up-own">Ya lo tienes</span>' : ''}<img src="${esc(s.coverUrl)}" alt="" loading="lazy">
      <span class="similar-name">${esc(s.name)}</span>
    </button>`;
  box.innerHTML = items.map(cardHtml).join('');

  // Reparto simétrico: si la última fila quedaría con un único huérfano, se
  // recorta ese elemento suelto (el nº de columnas real lo da el layout ya pintado).
  const cols = getComputedStyle(box).gridTemplateColumns.split(' ').filter(Boolean).length;
  if (cols > 1 && items.length > cols && items.length % cols === 1) {
    items = items.slice(0, -1);
    box.innerHTML = items.map(cardHtml).join('');
  }

  box.querySelectorAll('[data-igdb]').forEach(b => {
    b.onclick = () => openDiscoveryDetail(parseInt(b.dataset.igdb, 10), b.dataset.name);
  });
}

function renderDetailDate(g) {
  const st = STATUS_BY_ID[g.status || ''] || STATUS_BY_ID[''];
  const el = $('dDate');
  if (g.date) el.innerHTML = icon('calendar') + ' Terminado: ' + esc(fmtDate(g.date));
  else el.innerHTML = icon(st.icon) + ' ' + esc(g.status ? st.label : 'Jugado · fecha desconocida');
}

function setCover(url) {
  const img = $('dCover'), ph = $('dCoverPH'), hero = $('dHeroBg');
  if (url) {
    img.src = url; img.classList.remove('hidden'); ph.classList.add('hidden');
    hero.style.backgroundImage = `url('${url}')`; hero.style.opacity = '1';
  } else {
    img.classList.add('hidden'); ph.classList.remove('hidden');
    hero.style.opacity = '0';
  }
}

/** "hace 3 meses", "hace 5 días", "hoy". */
function agoText(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days < 1) return 'hoy';
  if (days < 30) return `hace ${days} día${days !== 1 ? 's' : ''}`;
  const mo = Math.round(days / 30.4);
  if (mo < 12) return `hace ${mo} mes${mo !== 1 ? 'es' : ''}`;
  const y = Math.floor(mo / 12);
  return `hace ${y} año${y !== 1 ? 's' : ''}`;
}

/** Etiqueta con el progreso de logros/trofeos de tu cuenta. */
function trophyChip(tr) {
  const src = playtimeSource(tr.src);
  const word = tr.src === 'psn' ? 'trofeos' : 'logros';
  const state = tr.platinum ? 'Platino' : tr.complete ? '100 %' : `${tr.pct || 0} %`;
  const when = tr.last ? agoText(tr.last) : '';
  return `<span class="detail-tag tr-tag${tr.platinum || tr.complete ? ' done' : ''}" title="Progreso en tu cuenta de ${esc(src)}${tr.last ? ' · último ' + esc(fmtDate(String(tr.last).slice(0, 10))) : ''}">`
    + `${icon('trophy')} ${esc(String(tr.earned || 0))}/${esc(String(tr.total))} ${word} · ${esc(state)}${when ? ` · último ${esc(when)}` : ''}</span>`;
}

function renderMetaChips(m) {
  const el = $('dMeta');
  const chips = [];
  // Lo tuyo, de tus cuentas (sólo en juegos de la biblioteca)
  const g = detailId ? byId(detailId) : null;
  const pt = playtimeFor(g);
  if (pt) {
    const story = m.hltb && m.hltb.mainStory;
    chips.push(`<span class="detail-tag pt-tag" title="${pt.src === 'manual' ? 'Horas que pusiste a mano' : `Tiempo jugado según tu cuenta de ${esc(playtimeSource(pt.src))}`}${story ? `. La historia dura ${story} h según HowLongToBeat` : ''}">`
      + `${icon('clock')} ${esc(fmtPlayHours(pt.min / 60))} jugadas · ${esc(playtimeSource(pt.src))}`
      + (story ? `<span class="pt-vs">historia ${esc(fmtPlayHours(story))}</span>` : '') + '</span>');
  }
  const tr = trophyFor(g);
  if (tr) chips.push(trophyChip(tr));
  if (m.releaseYear) chips.push(`<span class="detail-tag">${icon('calendar')} ${esc(m.releaseYear)}</span>`);
  (m.genres || []).forEach(gn => chips.push(`<span class="detail-tag">${esc(gn)}</span>`));
  if (m.igdbSaga) chips.push(`<span class="detail-tag">${icon('castle')} ${esc(m.igdbSaga)}</span>`);
  el.innerHTML = chips.join('');
}

/* ── Capturas y ficha, repartidas según lo que haya ─────────────────────── */

let detailShots = [];

function hideScreenshots() { detailShots = []; syncInfoLayout(); }

function buildScreenshots(urls) {
  detailShots = (urls || []).slice(0, 6);
  syncInfoLayout();
}

/**
 * Reparte el espacio de la pestaña Info según lo que haya de verdad:
 *
 *   capturas + ficha  → dos columnas, capturas de 2 en 2.
 *   sólo capturas     → ancho completo, de 3 en 3 (si no, quedaba media
 *                       pantalla vacía a la derecha).
 *   sólo ficha        → ancho completo para la ficha.
 *
 * Además recorta a filas completas: una captura suelta en la última fila
 * descuadra la rejilla.
 */
function syncInfoLayout() {
  const bar = $('dScreenshotsBar'), grid = $('dScreenshots'), layout = $('dInfoLayout');
  if (!bar || !grid || !layout) return;

  const hayFicha = ['dCompanies', 'dRatingsDetail', 'dExtraInfo']
    .some(id => { const e = $(id); return !!(e && e.innerHTML.trim()); });
  const hayFotos = detailShots.length > 0;

  bar.classList.toggle('hidden', !hayFotos);
  layout.classList.toggle('solo-ficha', !hayFotos);
  layout.classList.toggle('sin-ficha', hayFotos && !hayFicha);

  if (!hayFotos) { grid.innerHTML = ''; return; }

  const cols = hayFicha ? 2 : 3;
  const total = detailShots.length;
  const lista = detailShots.slice(0, total >= cols ? total - (total % cols) : total);

  grid.innerHTML = lista.map(s =>
    `<img class="detail-screenshot" src="${esc(s)}" loading="lazy" alt="Captura del juego" data-full="${esc(s)}">`).join('');
  grid.querySelectorAll('img').forEach(img => {
    img.onclick = () => window.open(img.dataset.full, '_blank', 'noopener');
    img.onerror = () => { img.style.display = 'none'; };
  });
}

async function refreshIgdbInDetail(g, searchUrl) {
  try {
    const d = await igdbSearch(g.name, igdbIdOf(g), true);
    if (detailId !== g.id) return;          // el usuario ya cambió de juego
    if (!d.ok) {
      if (!metaOf(g).summary) $('dSynopsis').textContent = 'No encontrado en IGDB. Usa el buscador o pon el ID a mano.';
      return;
    }
    applyIgdbToGame(g, d);
    save();
    const m = metaOf(g);
    if (coverOf(g)) setCover(coverOf(g));
    renderMetaChips(m);
    $('dSynopsis').textContent = m.summary || 'Sin descripción disponible.';
    if ((m.screenshots || []).length) buildScreenshots(m.screenshots);
    renderRatingCompare(g, m);
    renderCompanies(m);
    renderRatingsDetail(m);
    renderExtraInfo(g, m);
    syncInfoLayout();
    setSourceLinks(g, m.igdbUrl || (m.igdbId ? `https://www.igdb.com/games/${m.igdbId}` : null), searchUrl);
    if (d.allResults && d.allResults.length > 1) renderIgdbPicker(d.allResults, m.igdbId);
    const hint = $('dSagaAutoHint');
    const auto = getSagaName(g, true);
    if (hint) hint.textContent = auto ? `Auto: ${auto}` : 'Auto: sin saga';
    renderLib();
  } catch (e) {
    if (!metaOf(g).summary) $('dSynopsis').textContent = 'Error al cargar IGDB. ¿Está el servidor activo?';
  }
}

function renderIgdbPicker(results, selectedId) {
  const picker = $('dResultsPicker'), list = $('dResultsList');
  picker.classList.remove('hidden');
  list.innerHTML = results.map(res => {
    const img = res.coverUrl;
    const sel = res.id === selectedId;
    return `<button class="hltb-pick-item${sel ? ' selected' : ''}" data-igdb-id="${esc(res.id)}" data-igdb-name="${esc(res.name || '')}" title="${esc(res.name)} (ID:${esc(res.id)})">
      <div class="hltb-pick-img">${img ? `<img src="${esc(img)}" loading="lazy" alt="">` : `<span style="font-size:0.75rem;padding:3px;text-align:center;color:var(--text3)">${esc((res.name || '').slice(0, 20))}</span>`}</div>
      <div class="hltb-pick-name">${esc((res.name || '').slice(0, 14))}</div>
    </button>`;
  }).join('');
  list.querySelectorAll('[data-igdb-id]').forEach(b => {
    b.onclick = () => pickIGDBResult(parseInt(b.dataset.igdbId), b.dataset.igdbName);
  });
}

/* ── Guardado en línea de los campos del detalle ────────────────────────── */

function saveDetailField(field, value) {
  const g = currentGame();
  if (!g) return;
  if (field === 'status') {
    g.status = value || null;
    if (value === 'done' && !g.date) g.date = todayISO();
    const di = $('dDateInput'); if (di) di.value = g.date || '';
    renderDetailDate(g);
  } else if (field === 'date') {
    g.date = value || null;
    if (value && !g.status) g.status = 'done';
    const ds = $('dStatus'); if (ds) ds.value = g.status || '';
    renderDetailDate(g);
  } else if (field === 'score') {
    const v = parseFloat(value);
    g.score = (!isNaN(v) && v >= 0 && v <= 10) ? v : null;
    updateScoreBadge('dScoreBadge', g.score);
  } else if (field === 'hours') {
    const v = parseFloat(String(value).replace(',', '.'));
    if (!isNaN(v) && v > 0 && v <= 20000) g.hours = Math.round(v * 10) / 10; else delete g.hours;
    renderHoursHint(g);
    renderMetaChips(metaOf(g));
  } else if (field === 'platform') {
    g.platform = value || null;
    if (g.platform !== 'pc') g.store = null;      // la tienda sólo aplica a PC
    syncStoreField('d');
  } else {
    g[field] = value || null;
  }
  save();
  renderLib();
  scheduleDashboard();
}

/** Junto a "Horas jugadas": qué dice tu cuenta, para comparar o saber si hace falta. */
function renderHoursHint(g) {
  const el = $('dHoursHint');
  if (!el) return;
  const acc = accountPlaytimeFor(g);
  el.textContent = acc ? `${playtimeSource(acc.src)}: ${fmtPlayHours(acc.min / 60)}${manualHours(g) ? ' (manda la tuya)' : ''}` : '';
}

// El dashboard es caro: se recalcula agrupando los cambios seguidos.
const scheduleDashboard = debounce(() => DF.render(), 350);

function updateScoreBadge(elId, score) {
  const el = $(elId);
  if (!el) return;
  if (!score) { el.innerHTML = ''; return; }
  const label = score >= 9 ? 'Juegazo' : score >= 7 ? 'Bueno' : '';
  const color = score >= 9 ? 'var(--gold)' : 'var(--green)';
  el.innerHTML = label ? `<span style="color:${color}">${label}</span>` : '';
}

function onSagaInput(val) {
  const g = currentGame();
  if (!g) return;
  // Vacío = "sin saga" a propósito (si no, vuelve la automática de IGDB, que a veces
  // se equivoca: "THE FINALS" → "Final Fantasy"). La automática se recupera con ↻.
  g.sagaOverride = val.trim() === '' ? 'Sin Saga' : val;
  save();
  debouncedSagaRefresh();
}
const debouncedSagaRefresh = debounce(() => { populateSagaFilter(); renderLib(); }, 400);

function clearSagaOverride() {
  const g = currentGame();
  if (!g) return;
  delete g.sagaOverride;
  const auto = getSagaName(g, true);
  $('dSagaInput').value = '';
  $('dSagaInput').placeholder = auto ? `Auto: ${auto}` : 'Escribe para asignar una saga…';
  $('dSagaAutoHint').textContent = auto ? `Auto: ${auto}` : 'Auto: sin saga';
  save(); renderAll();
  toast('Saga restablecida a automática');
}

/* ── Override / selección de IGDB ───────────────────────────────────────── */

async function searchIGDBFromDetail() {
  const query = $('dSearchQuery').value.trim();
  if (!query) { toast('Escribe un nombre para buscar'); return; }
  if (!API.igdbReady) { toast('Configura IGDB primero'); openModal('igdbModal'); return; }
  const picker = $('dResultsPicker'), list = $('dResultsList');
  picker.classList.remove('hidden');
  list.innerHTML = '<span style="font-size:0.75rem;color:var(--text3)">Buscando…</span>';
  try {
    const d = await igdbSearch(query, null, false);
    const results = d.allResults || [];
    if (!results.length) {
      list.innerHTML = '<span style="font-size:0.75rem;color:var(--red)">Sin resultados</span>';
      return;
    }
    renderIgdbPicker(results, igdbIdOf(currentGame() || {}));
  } catch (e) {
    list.innerHTML = '<span style="font-size:0.75rem;color:var(--red)">Error de conexión</span>';
  }
}

async function applyIGDBOverride() {
  const g = currentGame();
  if (!g) return;
  const raw = $('igdbOverrideId').value.trim();
  const m = metaOf(g);
  if (!raw) {
    ['igdbId', 'cover', 'coverLocal', 'summary', 'summaryEn', 'genres', 'genresEn',
     'releaseYear', 'igdbUrl', 'igdbName', 'screenshots', 'igdbSaga'].forEach(k => delete m[k]);
    save(); toast('Override eliminado — se volverá a buscar por nombre');
    return reopenDetail();
  }
  const id = parseInt(raw);
  if (isNaN(id)) { toast('El ID debe ser un número'); return; }
  m.igdbId = id;
  ['cover', 'coverLocal', 'summary', 'screenshots'].forEach(k => delete m[k]);
  save();
  toast('Recargando con el ID ' + id + '…');
  reopenDetail();
}

async function pickIGDBResult(igdbId, igdbName) {
  const g = currentGame();
  if (!g) {
    // Modo descubrimiento: cambia el juego mostrado
    if (pendingGame) return openDiscoveryDetail(igdbId, igdbName);
    return;
  }
  const m = metaOf(g);
  m.igdbId = igdbId;
  if (igdbName && igdbName !== g.name &&
      confirm(`¿Renombrar el juego?\n\nActual: "${g.name}"\nIGDB:   "${igdbName}"\n\nLos datos (portada, tiempos, notas) se conservan.`)) {
    g.name = igdbName;
  }
  ['cover', 'coverLocal', 'summary', 'screenshots'].forEach(k => delete m[k]);
  save();
  toast('Cargando la ficha seleccionada…');
  reopenDetail();
}

async function reopenDetail() {
  const id = detailId;
  closeModal('detailModal');
  await sleep(150);
  openDetail(id);
}

function editFromDetail() {
  // closeModal() pone detailId a null, así que hay que guardarlo ANTES.
  const id = detailId;
  closeModal('detailModal');
  openEditGame(id);
}
function deleteFromDetail() { const id = detailId; closeModal('detailModal'); deleteGame(id); }

export {
  DETAIL_FIELDS, applyIGDBOverride, buildScreenshots, clearSagaOverride, debouncedSagaRefresh, deleteFromDetail, detailMode, detailShots, editFromDetail, focusDetailField, hideScreenshots, onSagaInput, openDetail, pendingGame, pickIGDBResult, refreshIgdbInDetail, renderCompanies, renderDetailDate, renderExtraInfo, renderIgdbPicker, renderMetaChips, renderRatingCompare, renderRatingsDetail, renderSimilar, reopenDetail, saveDetailField, scheduleDashboard, searchIGDBFromDetail, setCover, setDetailMode, setPendingGame, syncInfoLayout, updateScoreBadge,
};
