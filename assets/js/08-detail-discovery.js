import { G, META, detailId, igdbIdOf, newId, save, setDetailId } from './02-state.js';
import { $, hltbCleanName, normalizeText, setText, toast } from './03-utils.js';
import { API, hltbFetch, igdbSearch } from './04-api.js';
import { populateYears, renderAll } from './07-library.js';
import { DETAIL_FIELDS, buildScreenshots, hideScreenshots, openDetail, pendingGame, renderCompanies, renderExtraInfo, renderMetaChips, renderRatingsDetail, setCover, setDetailMode, setPendingGame, syncInfoLayout } from './08-detail.js';
import { closeAllSourceEditors, setSourceLinks } from './09-sources.js';
import { renderHltbPanel, setHltbLink } from './10-hltb.js';
import { closeModal, openModal } from './13-app.js';
import { runDetailHooks } from './24-extensions.js';
/* ═══════════════════════════════════════════════════════════════════════════
   FICHA · MODO DESCUBRIMIENTO

   La ficha de un juego que aún NO tienes (pestaña Buscar / Recomendados) y el
   alta desde ahí. Separado de 08-detail.js (ficha de la biblioteca) para
   acotar el tamaño. Ámbito global; se carga después de 08-detail.js, del que
   reutiliza el estado (detailId, pendingGame…) en tiempo de ejecución.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   MODO DESCUBRIMIENTO (pestaña Buscar): ficha de un juego que aún no tienes
   ═══════════════════════════════════════════════════════════════════════════ */

async function openDiscoveryDetail(igdbId, igdbName) {
  // Si ya está en la biblioteca, abrimos la ficha normal
  const existing = G.find(g => String(igdbIdOf(g)) === String(igdbId)
                            || normalizeText(g.name) === normalizeText(igdbName));
  if (existing) return openDetail(existing.id);

  setDetailId(null);
  setPendingGame({ igdbId, name: igdbName, meta: {}, data: null });
  closeAllSourceEditors();
  openModal('detailModal');

  setText('dName', igdbName || `Juego #${igdbId}`);
  $('dDate').textContent = 'Buscando información…';
  $('dMeta').innerHTML = '';
  $('dSynopsis').textContent = 'Cargando datos de IGDB…';
  setCover(null);
  hideScreenshots();
  $('dResultsPicker').classList.add('hidden');
  $('dResultsList').innerHTML = '';
  $('igdbOverrideId').value = igdbId;
  $('dSearchQuery').value = igdbName || '';

  // Botones: mostrar "Agregar", ocultar editar/eliminar
  $('dAddBtn').classList.remove('hidden');
  $('dEditBtn').classList.add('hidden');
  $('dDelBtn').classList.add('hidden');

  // Este juego todavía no es tuyo: los campos editables no aplican.
  // Se vacían (si no, conservan los del último juego abierto) y se ocultan.
  clearDetailFields();
  $('dExtraPanel').classList.add('hidden');
  // Los paneles de las fuentes también arrastraban datos del juego anterior
  $('hltbOverrideId').value = '';
  $('hltbTimesBadge').innerHTML = '';

  setDetailMode('discovery');       // sin pestañas: capturas, ficha y enlaces seguidos
  $('dRatingCompare').innerHTML = '';
  $('dCompanies').innerHTML = '';
  $('dRatingsDetail').innerHTML = '';
  $('dExtraInfo').innerHTML = '';

  const searchUrl = 'https://www.igdb.com/search?q=' + encodeURIComponent(igdbName || '');
  setSourceLinks(null, null, searchUrl);

  runDetailHooks({ id: null, name: igdbName, platform: null });

  if (!API.igdbReady) { $('dDate').textContent = 'Configura IGDB para ver la ficha completa.'; return; }
  try {
    const d = await igdbSearch(igdbName || '', igdbId, true);
    if (!pendingGame || pendingGame.igdbId !== igdbId) return;
    if (!d.ok) { $('dDate').textContent = 'No se pudo cargar la información.'; return; }

    pendingGame.data = d;
    pendingGame.name = d.igdbName || igdbName;
    Object.assign(pendingGame.meta, {
      cover: d.coverUrl, coverLocal: d.cover, igdbId: d.igdbId,
      summary: d.summary, summaryEn: d.summaryEn, genres: d.genres, genresEn: d.genresEn,
      releaseYear: d.year, igdbUrl: d.igdbUrl, igdbName: d.igdbName,
      // Estudio y notas: antes se perdían aquí y la ficha salía vacía, con lo
      // que la columna de la derecha quedaba en blanco. Además se guardan, así
      // que al agregarlo a la biblioteca ya vienen puestos.
      developer: d.developer, developers: d.developers,
      publisher: d.publisher, publishers: d.publishers,
      criticRating: d.criticRating, criticCount: d.criticCount,
      userRating: d.userRating, userCount: d.userCount,
      screenshots: d.screenshots, igdbSaga: d.saga,
    });

    setText('dName', pendingGame.name);
    $('dDate').textContent = 'Encontrado en IGDB · aún no está en tu biblioteca';
    setCover(d.cover || d.coverUrl);
    renderMetaChips(pendingGame.meta);
    $('dSynopsis').textContent = d.summary || 'Sin descripción disponible.';
    if ((d.screenshots || []).length) buildScreenshots(d.screenshots);
    // La ficha también aquí: estudio, notas y datos de lanzamiento. Lo único
    // que no aplica es "tu nota", porque el juego todavía no es tuyo.
    renderCompanies(pendingGame.meta);
    renderRatingsDetail(pendingGame.meta);
    renderExtraInfo(null, pendingGame.meta);
    syncInfoLayout();
    setSourceLinks(null, d.igdbUrl || (d.igdbId ? `https://www.igdb.com/games/${d.igdbId}` : null), searchUrl);
    runDetailHooks({ id: null, name: pendingGame.name, platform: null });
    loadHltbDiscovery(pendingGame.name);
  } catch (e) {
    $('dDate').textContent = 'Error al cargar los datos de IGDB.';
  }
}

async function loadHltbDiscovery(name) {
  const content = $('hltbContent');
  setHltbLink(null, hltbCleanName(name));
  if (!API.hltbOk) { content.innerHTML = '<div class="hltb-loading">Instala howlongtobeatpy para ver los tiempos.</div>'; return; }
  content.innerHTML = '<div class="hltb-loading">Buscando en HowLongToBeat…</div>';
  try {
    const d = await hltbFetch(name);
    if (!pendingGame) return;
    if (d.ok) {
      pendingGame.meta.hltb = d;
      pendingGame.meta.hltbId = d.id;
      renderHltbPanel({ id: null, name }, d);
    } else {
      content.innerHTML = '<div class="hltb-loading">No encontrado.</div>';
    }
  } catch (e) {
    content.innerHTML = '<div class="hltb-loading">Sin conexión.</div>';
  }
}

function addPendingToLibrary() {
  if (!pendingGame) return;
  const name = pendingGame.name;
  if (G.some(g => normalizeText(g.name) === normalizeText(name))) {
    toast(`"${name}" ya está en tu biblioteca`);
    return;
  }
  const game = {
    id: newId(), name, date: null, status: null,
    acq: null, platform: null, score: null,
  };
  G.push(game);
  META[game.id] = { ...pendingGame.meta };
  save(); populateYears(); renderAll();
  toast(`"${name}" agregado a la biblioteca`);
  setPendingGame(null);
  closeModal('detailModal');
  setTimeout(() => openDetail(game.id), 180);
}

/** Vacía los campos editables del detalle (evita arrastrar el juego anterior). */
function clearDetailFields() {
  DETAIL_FIELDS.forEach(id => { const el = $(id); if (el) el.value = ''; });
  const badge = $('dScoreBadge'); if (badge) badge.innerHTML = '';
  const hint  = $('dSagaAutoHint'); if (hint) hint.textContent = '';
  const saga  = $('dSagaInput'); if (saga) saga.placeholder = '';
}

/** Devuelve el modal a su estado normal (tras el modo descubrimiento). */
function restoreModalState() {
  DETAIL_FIELDS.forEach(id => { const el = $(id); if (el) { el.disabled = false; el.style.opacity = ''; } });
  setDetailMode('library');
  $('dExtraPanel').classList.remove('hidden');
  $('dAddBtn').classList.add('hidden');
  $('dEditBtn').classList.remove('hidden');
  $('dDelBtn').classList.remove('hidden');
  setPendingGame(null);
}

export {
  addPendingToLibrary, clearDetailFields, loadHltbDiscovery, openDiscoveryDetail, restoreModalState,
};
