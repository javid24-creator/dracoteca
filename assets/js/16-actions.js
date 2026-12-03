import { toast } from './03-utils.js';
import { createBackup } from './04-api.js';
import { setChartType } from './05-charts.js';
import { editGoal } from './06-dashboard-render.js';
import { DF } from './06-dashboard.js';
import { fillPickGenres, openPickModal, pickRandomGame } from './07-library-views.js';
import { bulkDelete, bulkSetAcq, bulkSetPlatform, bulkSetStatus, bulkSetStore, openAddGame, openMergeModal, resetLibFilters, saveGame, setView, toggleBulkMode, toggleLibFilters, toggleSort } from './07-library.js';
import { addPendingToLibrary } from './08-detail-discovery.js';
import { applyIGDBOverride, clearSagaOverride, deleteFromDetail, editFromDetail, searchIGDBFromDetail } from './08-detail.js';
import { toggleSourceEditor } from './09-sources.js';
import { applyHltbOverride } from './10-hltb.js';
import { autoTranslatePending, downloadCoversIndividual, openCoverDownload, renderDLGrid, setDLRange, smartEnrich, smartLoadCovers } from './12-io-covers.js';
import { cleanupOrphanCovers, exportJSON, exportSelectionJSON, exportSelectionXLSX, exportShowcase, exportXLSX, importJSON, importXLSX, renderBackups } from './12-io.js';
import { closeModal, closeSidebar, cycleTextSize, discoverTab, openModal, openSidebarSmart, saveIGDB, switchTab, toggleSidebarCollapse, toggleTheme } from './13-app.js';
import { downloadWrapped, openTasteProfile, openWrapped } from './14-wrapped.js';
import { autoRecommend, loadRecommendations, renderRecBasis } from './15-recommend.js';
import { discoverUpcoming, refreshCalendar } from './17-upcoming.js';
import { openPalette } from './18-palette.js';
import { openAchModal, openGameFromTrophy, openTrophy, saveAchConfig, syncAch, syncAllAch, taGame, taGameTab, taLayout, taMore, taSet, tlSet, trCapture, trGroup, taGameGroup, trHide, trLinkClose, trLinkOpen, trLinkPick, trPart, trPick, trReset, trUnlink, trSet, trNextN, trTab, trToggleAll, trToggleGroup, trView, yearCollage } from './19-achievements.js';
import { capChoose, capCopy, capDownload, capFmt, capOpt, capSrc, openCapture } from './20-capture.js';
import { openReview, revApply, revField, revNext, revSkip, revTab } from './22-review.js';
import { applyStoreSuggestions, closeQuickEdit, openStoreDetect, peekAdd, pickAdd, qeDetail, qeEdit, qeField, qeStatus, unpickAdd } from './21-manage.js';
/* ═══════════════════════════════════════════════════════════════════════════
   DELEGACIÓN DE EVENTOS · registro de acciones

   Antes cada control llevaba su JavaScript incrustado (onclick="…"). Ahora lleva
   data-action="clave[:arg[:arg]]" y toda la lógica vive aquí. Ventajas:
     · el HTML deja de contener código (permite endurecer la CSP, quitar
       'unsafe-inline' de script-src en el futuro);
     · un único sitio con el mapa de "qué hace cada control".

   Formato del atributo:
     data-action="fn"                 → ACT.fn()
     data-action="fn:games"           → ACT.fn('games')
     data-action="fn:a:b"             → ACT.fn('a','b')
     data-action="fn:año:$el"         → ACT.fn('año', <elemento>)   ($el = el propio nodo)
     data-action="fn:games;otra"      → ejecuta las dos, en orden (';' separa)
   Igual para data-change en <select>/<input>.

   La escucha es en fase de CAPTURA sobre document, así que funciona con nodos
   añadidos dinámicamente y es inmune a un stopPropagation en burbuja.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const ACT = {
  // ── Navegación / barra lateral ──────────────────────────────────────────
  switchTab:                (a) => switchTab(a),
  discoverTab:              (a) => discoverTab(a),
  closeSidebar:             () => closeSidebar(),
  openSidebarSmart:         () => openSidebarSmart(),
  toggleSidebarCollapse:    () => toggleSidebarCollapse(),
  toggleTheme:              () => toggleTheme(),
  cycleTextSize:            () => cycleTextSize(),
  openPalette:              () => openPalette(),
  openModal:                (a) => openModal(a),
  closeModal:               (a) => closeModal(a),
  reload:                   () => window.location.reload(),

  // ── Biblioteca ──────────────────────────────────────────────────────────
  openAddGame:              () => openAddGame(),
  saveGame:                 () => saveGame(),
  setView:                  (a) => setView(a),
  toggleSort:               (a) => toggleSort(a),
  toggleLibFilters:         () => toggleLibFilters(),
  resetLibFilters:          () => resetLibFilters(),
  toggleBulkMode:           () => toggleBulkMode(),
  bulkSetStatus:            (el) => bulkSetStatus(el),
  bulkSetPlatform:          (el) => bulkSetPlatform(el),
  bulkSetStore:             (el) => bulkSetStore(el),
  bulkSetAcq:               (el) => bulkSetAcq(el),
  openStoreDetect:          () => openStoreDetect(),
  openReview:               (a) => openReview(a),
  revTab:                   (a) => revTab(a),
  revApply:                 (a) => revApply(a),
  revField:                 (a, b, el) => revField(a, b, el),
  revNext:                  () => revNext(),
  revSkip:                  (a) => revSkip(a),
  applyStoreSuggestions:    () => applyStoreSuggestions(),
  addPick:                  (a) => pickAdd(a),
  addUnpick:                () => unpickAdd(),
  addPeek:                  () => peekAdd(),
  qeStatus:                 (a) => qeStatus(a),
  qeField:                  (a, el) => qeField(a, el),
  qeClose:                  () => closeQuickEdit(),
  qeDetail:                 () => qeDetail(),
  qeEdit:                   () => qeEdit(),
  bulkDelete:               () => bulkDelete(),
  pickRandomGame:           () => pickRandomGame(),
  openPickModal:            () => openPickModal(),
  fillPickGenres:           () => fillPickGenres(),

  // ── Ficha / detalle ─────────────────────────────────────────────────────
  searchIGDBFromDetail:     () => searchIGDBFromDetail(),
  editFromDetail:           () => editFromDetail(),
  deleteFromDetail:         () => deleteFromDetail(),
  clearSagaOverride:        () => clearSagaOverride(),
  applyIGDBOverride:        () => applyIGDBOverride(),
  applyHltbOverride:        () => applyHltbOverride(),
  toggleSourceEditor:       (a) => toggleSourceEditor(a),
  addPendingToLibrary:      () => addPendingToLibrary(),

  // ── IGDB / credenciales ─────────────────────────────────────────────────
  saveIGDB:                 () => saveIGDB(),

  // ── Logros / trofeos ────────────────────────────────────────────────────
  openAchModal:             () => openAchModal(),
  saveAchConfig:            (a) => saveAchConfig(a),
  syncAch:                  (a) => syncAch(a),
  syncAllAch:               () => syncAllAch(),
  trSet:                    (a, b) => trSet(a, b),
  openTrophy:               (a) => openTrophy(a),
  trToggleAll:              () => trToggleAll(),
  trTab:                    (a) => trTab(a),
  trGroup:                  (a) => trGroup(a),
  taGameGroup:              (a) => taGameGroup(a),
  trNextN:                  (a) => trNextN(a),
  openGameFromTrophy:       (a) => openGameFromTrophy(a),
  trPick:                   (a) => trPick(a),
  trPart:                   (a) => trPart(a),
  trHide:                   (a) => trHide(a),
  trLinkOpen:               () => trLinkOpen(),
  trLinkClose:              () => trLinkClose(),
  trLinkPick:               (a) => trLinkPick(a),
  trUnlink:                 () => trUnlink(),
  trView:                   (a) => trView(a),
  trToggleGroup:            () => trToggleGroup(),
  taSet:                    (a, b) => taSet(a, b),
  taMore:                   () => taMore(),
  taLayout:                 (m) => taLayout(m),
  taGame:                   (a) => taGame(a),
  taGameTab:                (a) => taGameTab(a),
  trCapture:                () => trCapture(),
  yearCollage:              () => yearCollage(document.getElementById('wrapYear').value),
  capFmt:                   (a) => capFmt(a),
  capSrc:                   (a) => capSrc(a),
  capChoose:                (a) => capChoose(a),
  openCapture:              (a) => openCapture(a),
  trReset:                  () => trReset(),
  tlSet:                    (a, b) => tlSet(a, b),
  capOpt:                   (a) => capOpt(a),
  capDownload:              () => capDownload(),
  capCopy:                  () => capCopy(),

  // ── Descubrir ───────────────────────────────────────────────────────────
  loadRecommendations:      () => loadRecommendations({ force: true }),
  autoRecommend:            () => autoRecommend(),
  renderRecBasis:           () => renderRecBasis(),
  discoverUpcoming:         () => discoverUpcoming(),
  refreshCalendar:          () => refreshCalendar(),

  // ── Portadas ────────────────────────────────────────────────────────────
  smartLoadCovers:          () => smartLoadCovers(),
  smartEnrich:              () => smartEnrich(),
  downloadCoversIndividual: () => downloadCoversIndividual(),
  setDLRange:               (a, el) => setDLRange(a, el),
  openCoverDownload:        (a) => openCoverDownload(a),
  renderDLGrid:             () => renderDLGrid(),

  // ── Dashboard: gráficos y meta ──────────────────────────────────────────
  setChartType:             (a, b, el) => setChartType(a, b, el),
  editGoal:                 () => editGoal(),

  // ── Wrapped / perfil ────────────────────────────────────────────────────
  openWrapped:              () => openWrapped(),
  downloadWrapped:          () => downloadWrapped(),
  openTasteProfile:         () => openTasteProfile(),

  // ── Fusionar duplicados ─────────────────────────────────────────────────
  openMergeModal:           () => openMergeModal(),

  // ── Datos / respaldo / mantenimiento ────────────────────────────────────
  exportXLSX:               () => exportXLSX(),
  exportJSON:               () => exportJSON(),
  exportShowcase:           () => exportShowcase(),
  exportSelectionXLSX:      () => exportSelectionXLSX(),
  exportSelectionJSON:      () => exportSelectionJSON(),
  pickXlsx:                 () => document.getElementById('xlsxIn').click(),
  pickJson:                 () => document.getElementById('jsonIn').click(),
  importXLSX:               (el) => importXLSX(el),
  importJSON:               (el) => importJSON(el),
  autoTranslatePending:     () => autoTranslatePending({ limit: 60 }),
  renderBackups:            () => renderBackups(),
  backupNow:                () => createBackup().then(() => { toast('Copia de seguridad creada'); renderBackups(); }),
  cleanupOrphanCovers:      () => cleanupOrphanCovers(),

  // ── Filtro del dashboard (objeto DF): conservan su `this` ────────────────
  'DF.toggleBody':          () => DF.toggleBody(),
  'DF.toggleMore':          () => DF.toggleMore(),
  'DF.toggleMode':          (a) => DF.toggleMode(a),
  'DF.quickFilter':         (a, b) => DF.quickFilter(a, b),
  'DF.clearAll':            () => DF.clearAll(),
  'DF.applyTopSaga':        () => DF.applyTopSaga(),
  'DF.openInLibrary':       () => DF.openInLibrary(),
  scrollToHours:            () => { const c = document.getElementById('cHours'); const card = c && c.closest('.cc'); if (card) { card.scrollIntoView({ behavior: 'smooth', block: 'center' }); card.classList.add('flash'); setTimeout(() => card.classList.remove('flash'), 1200); } },
};

/** Ejecuta un token "clave[:arg…]" resolviendo $el al elemento. */
function runActionToken(token, el) {
  const parts = String(token || '').trim().split(':');
  const key = parts.shift();
  if (!key) return;
  const fn = ACT[key];
  if (typeof fn !== 'function') {
    if (typeof console !== 'undefined') console.warn('[GT] acción sin registrar:', key);
    return;
  }
  fn(...parts.map(p => (p === '$el' ? el : p)));
}

function _delegate(attr, ev) {
  const t = ev.target;
  const el = t && t.closest ? t.closest('[' + attr + ']') : null;
  if (!el) return;
  (el.getAttribute(attr) || '').split(';').forEach(tok => runActionToken(tok, el));
}

function handleDelegatedAction(ev) { _delegate('data-action', ev); }
function handleDelegatedChange(ev) { _delegate('data-change', ev); }

if (typeof document !== 'undefined' && document.addEventListener) {
  // Captura: se ejecuta antes que cualquier stopPropagation en burbuja.
  document.addEventListener('click', handleDelegatedAction, true);
  document.addEventListener('change', handleDelegatedChange, true);
}

export {
  ACT, _delegate, handleDelegatedAction, handleDelegatedChange, runActionToken,
};
