import { APP_VERSION, STATUSES, icon } from './01-const.js';
import { G, LIB, hasUndo, load, loadLocalCoverIndex, serialize, setDetailId, setViewMode, undoDelete, viewMode } from './02-state.js';
import { $, $$, achOptions, acqOptions, debounce, fillSelect, platformOptions, setText, statusOptions, storeOptions, toast } from './03-utils.js';
import { API, migrateStoredCredentials, needsTranslation, pingServer, saveIgdbCredentials } from './04-api.js';
import { DF } from './06-dashboard.js';
import { openAddGame, populateSagaFilter, populateYears, renderAll, renderLib, setView, showSkeletons, syncStoreField, updateScorePreview } from './07-library.js';
import { onSagaInput, saveDetailField, searchIGDBFromDetail, setPendingGame } from './08-detail.js';
import { applySourceOverride } from './09-sources.js';
import { autoTranslatePending } from './12-io-covers.js';
import { renderDataHealth } from './12-io.js';
import { autoRecommend, renderRecBasis } from './15-recommend.js';
import { renderUpcoming } from './17-upcoming.js';
import { renderTrophies } from './19-achievements.js';
import { bindAddSearch } from './21-manage.js';
import { refreshReviewBadge } from './22-review.js';
import { loadPlaytime } from './23-playtime.js';
import { loadExtensions } from './24-extensions.js';
/* ═══════════════════════════════════════════════════════════════════════════
   ARRANQUE, NAVEGACIÓN, MODALES, TEMA Y ATAJOS DE TECLADO
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const TAB_LABELS = {
  dashboard: 'Dashboard', games: 'Biblioteca',
  descubrir: 'Descubrir', trofeos: 'Trofeos',
};

/* ── Barra lateral ──────────────────────────────────────────────────────── */

function openSidebar() {
  $('sidebar').classList.add('open');
  $('sidebarBackdrop').classList.add('open');
  document.body.style.overflow = 'hidden';
}
function closeSidebar() {
  $('sidebar').classList.remove('open');
  $('sidebarBackdrop').classList.remove('open');
  document.body.style.overflow = '';
}

/**
 * Pliega o despliega la barra lateral en escritorio.
 * En pantallas estrechas la barra ya es un panel superpuesto, así que ahí el
 * botón hamburguesa hace lo de siempre.
 */
function toggleSidebarCollapse() {
  const collapsed = document.body.classList.toggle('sidebar-collapsed');
  localStorage.setItem('gt_sidebarCollapsed', collapsed ? '1' : '0');
  const btn = document.querySelector('.sidebar-collapse');
  if (btn) btn.setAttribute('aria-label', collapsed ? 'Desplegar el menú' : 'Plegar el menú');
}

function applySidebarState() {
  if (localStorage.getItem('gt_sidebarCollapsed') === '1') {
    document.body.classList.add('sidebar-collapsed');
  }
}

/** El hamburguesa: despliega si está plegada (escritorio) o abre el panel. */
function openSidebarSmart() {
  if (document.body.classList.contains('sidebar-collapsed')) toggleSidebarCollapse();
  else openSidebar();
}

/**
 * Lleva la barra de filtros compartida (#gtFilterBar) al hueco de la pestaña
 * que toca. Es un único nodo del DOM que se mueve: por eso hay una sola
 * selección activa y un solo juego de ids, sin nada que sincronizar.
 */
function moveFilterBar(name) {
  const bar = $('gtFilterBar');
  const mount = $(name === 'games' ? 'libMount' : name === 'dashboard' ? 'dfMount' : '');
  if (bar && mount && bar.parentNode !== mount) mount.appendChild(bar);
}

function switchTab(name, btn) {
  $$('.view').forEach(v => v.classList.remove('active'));
  $$('.nav-tab').forEach(t => { t.classList.remove('active'); t.setAttribute('aria-current', 'false'); });
  const view = $('view-' + name);
  if (view) view.classList.add('active');

  const tab = $('stab-' + name) || btn;
  if (tab) { tab.classList.add('active'); tab.setAttribute('aria-current', 'page'); }
  setText('pageTitle', TAB_LABELS[name] || name);
  localStorage.setItem('gt_tab', name);

  moveFilterBar(name);

  // Las facetas se reconstruyen en ambas pestañas: los recuentos son los de la
  // biblioteca entera y pueden haber cambiado desde la última vez.
  if (name === 'games')  { DF.buildFacets(); DF.renderChips(); renderLib(); }
  if (name === 'descubrir') discoverTab(localStorage.getItem('gt_dscTab') || 'rec');
  if (name === 'trofeos') renderTrophies();
  if (name === 'dashboard') DF.render();
}

/** Descubrir tiene dos partes: 'rec' (recomendados) y 'up' (próximos). */
function discoverTab(which) {
  const up = which === 'up';
  localStorage.setItem('gt_dscTab', up ? 'up' : 'rec');
  [['rec', !up], ['up', up]].forEach(([k, on]) => {
    const b = $('dscTab-' + k);
    if (b) { b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false'); }
  });
  const rec = $('dscRec'), upc = $('dscUp');
  if (rec) rec.classList.toggle('hidden', up);
  if (upc) upc.classList.toggle('hidden', !up);
  if (up) renderUpcoming(); else { renderRecBasis(); autoRecommend(); }
}

/* ── Modales con trampa de foco ─────────────────────────────────────────── */

let _modalStack = [];

function openModal(id) {
  const el = $(id);
  if (!el) return;
  if (id === 'dataModal') {
    const n = G.filter(needsTranslation).length;
    setText('pendingTransCount', n ? `${n} pendiente${n !== 1 ? 's' : ''}` : 'Todas en español');
    renderDataHealth();
  }
  _modalStack.push({ id, lastFocus: document.activeElement });
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  const focusable = getFocusable(el);
  setTimeout(() => (focusable[0] || el.querySelector('.modal')).focus(), 60);
}

function closeModal(id) {
  const el = $(id);
  if (!el) return;
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
  const entry = _modalStack.filter(m => m.id === id).pop();
  _modalStack = _modalStack.filter(m => m.id !== id);
  if (!_modalStack.length) document.body.style.overflow = '';
  if (entry && entry.lastFocus && entry.lastFocus.focus) {
    try { entry.lastFocus.focus(); } catch (e) { /* el elemento ya no existe */ }
  }
  if (id === 'detailModal') { setDetailId(null); setPendingGame(null); }
}

function topModal() {
  return _modalStack.length ? $(_modalStack[_modalStack.length - 1].id) : null;
}

function getFocusable(root) {
  return Array.from(root.querySelectorAll(
    'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
  )).filter(el => el.offsetParent !== null);
}

/* El foco no se escapa del modal abierto (Tab y Shift+Tab hacen bucle). */
document.addEventListener('keydown', ev => {
  if (ev.key !== 'Tab') return;
  const modal = topModal();
  if (!modal || !modal.classList.contains('open')) return;
  const f = getFocusable(modal);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
  else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
});

// Clic en el fondo cierra el modal
document.addEventListener('click', ev => {
  if (ev.target.classList && ev.target.classList.contains('modal-overlay') && ev.target.id) {
    closeModal(ev.target.id);
  }
});

/* ── Errores no capturados → aviso visible ──────────────────────────────────
   Antes, un fallo de JavaScript (p.ej. un import roto) dejaba la app a medias
   sin decir nada. Ahora se muestra un aviso y se registra en consola. */
let _lastErrorToast = 0;
function reportUncaught(detail) {
  const now = Date.now();
  console.error('[GT] error no capturado:', detail);
  if (now - _lastErrorToast < 4000) return;   // no repetir el aviso a cada error
  _lastErrorToast = now;
  try { toast('⚠ Ocurrió un error inesperado. Si algo dejó de funcionar, recarga la página (Ctrl+Shift+R).', 7000); } catch (e) { /* toast aún no disponible */ }
}
window.addEventListener('error', ev => reportUncaught(ev.message || ev.error));
window.addEventListener('unhandledrejection', ev => reportUncaught((ev.reason && ev.reason.message) || ev.reason));

/* ── Atajos de teclado ──────────────────────────────────────────────────── */

function isTyping(el) {
  return el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
}

document.addEventListener('keydown', ev => {
  // Escape cierra el modal de arriba, si no la barra lateral
  if (ev.key === 'Escape') {
    const modal = topModal();
    if (modal) { closeModal(modal.id); return; }
    if ($('sidebar').classList.contains('open')) closeSidebar();
    return;
  }
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  if (isTyping(document.activeElement)) return;
  if (topModal()) return;

  switch (ev.key) {
    case '/': ev.preventDefault(); focusSearch(); break;
    case 'n': ev.preventDefault(); openAddGame(); break;
    case 'g': ev.preventDefault(); setView('grid'); break;
    case 'l': ev.preventDefault(); setView('list'); break;
    case 'b': ev.preventDefault(); toggleSidebarCollapse(); break;
    case 't': ev.preventDefault(); toggleTheme(); break;
    case '+': ev.preventDefault(); stepTextSize(1); break;
    case '-': ev.preventDefault(); stepTextSize(-1); break;
    case 'z': if (hasUndo()) { ev.preventDefault(); undoDelete(); } break;
    case '?': ev.preventDefault(); openModal('helpModal'); break;
    case '1': switchTab('dashboard'); break;
    case '2': switchTab('games'); break;
    case '3': switchTab('descubrir'); break;
    case '4': switchTab('trofeos'); break;
  }
});

function focusSearch() {
  const active = document.querySelector('.view.active');
  if (!active) return;
  // Dashboard y Biblioteca comparten la misma caja de búsqueda (#dfSearch).
  const id = { 'view-dashboard': 'dfSearch', 'view-games': 'dfSearch' }[active.id];
  if (id === undefined) {
    switchTab('games');
    setTimeout(() => { const e = $('dfSearch'); if (e) e.focus(); }, 80);
    return;
  }
  const el = $(id);
  if (el) { el.focus(); el.select(); }
}

/* ── Tamaño del texto (A− / A / A+ / A++) ───────────────────────────────────
   Toda la interfaz está en rem: cambiar el tamaño de la raíz la escala entera
   (texto, espaciados y controles), como el zoom pero recordado por la app.   */

const TEXT_SIZES = [
  { scale: 0.9,  label: 'pequeño' },
  { scale: 1,    label: 'normal' },
  { scale: 1.12, label: 'grande' },
  { scale: 1.25, label: 'muy grande' },
];

function textSizeIndex() {
  const i = parseInt(localStorage.getItem('gt_textSize'), 10);
  return i >= 0 && i < TEXT_SIZES.length ? i : 1;
}

function applyTextSize(i) {
  const s = TEXT_SIZES[i];
  document.documentElement.style.fontSize = s.scale === 1 ? '' : (s.scale * 100) + '%';
  const btn = $('textSizeBtn');
  if (btn) {
    btn.setAttribute('aria-label', `Tamaño del texto: ${s.label}. Pulsa para cambiarlo`);
    btn.title = `Tamaño del texto: ${s.label} (teclas + y −)`;
  }
  localStorage.setItem('gt_textSize', String(i));
}

function stepTextSize(delta) {
  const i = Math.max(0, Math.min(TEXT_SIZES.length - 1, textSizeIndex() + delta));
  applyTextSize(i);
  toast(`Texto ${TEXT_SIZES[i].label}`);
}

/** El botón recorre los tamaños en ciclo. */
function cycleTextSize() {
  const i = (textSizeIndex() + 1) % TEXT_SIZES.length;
  applyTextSize(i);
  toast(`Texto ${TEXT_SIZES[i].label}`);
}

/* ── Tema ───────────────────────────────────────────────────────────────── */

function toggleTheme() {
  const root = document.documentElement;
  const isLight = root.getAttribute('data-theme') === 'light';
  applyTheme(isLight ? 'dark' : 'light');
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : '');
  const btn = $('themeBtn');
  if (btn) {
    btn.innerHTML = icon(theme === 'light' ? 'sun' : 'moon');
    btn.setAttribute('aria-label', theme === 'light' ? 'Cambiar a tema oscuro' : 'Cambiar a tema claro');
  }
  localStorage.setItem('jg_theme', theme);
}

/* ── Configuración de IGDB ──────────────────────────────────────────────── */

function setIGDBDot(state, text) {
  const dot = $('igdbDot'), txt = $('igdbTxt');
  if (dot) dot.className = 'igdb-dot ' + (state === 'ok' ? 'ok' : state === 'loading' ? 'loading' : 'err');
  if (txt) txt.textContent = text;
  // Paso «Conecta IGDB» de la bienvenida
  const ok = state === 'ok', step = $('welcomeIgdb');
  if (step) {
    step.classList.toggle('done', ok);
    $('welcomeIgdbDone').hidden = !ok;
    $('welcomeIgdbBtn').hidden = ok;
  }
}

async function saveIGDB() {
  const cid = $('igdbCID').value.trim();
  const cs  = $('igdbCSec').value.trim();
  if (!cid || !cs) { toast('Completa ambos campos'); return; }
  setIGDBDot('loading', 'IGDB: conectando…');
  const d = await saveIgdbCredentials(cid, cs);
  if (d.connected) {
    setIGDBDot('ok', 'IGDB: conectado');
    toast('IGDB conectado — las credenciales quedan en config.json, no en el navegador');
    closeModal('igdbModal');
    $('igdbCSec').value = '';
  } else {
    setIGDBDot('err', 'IGDB: credenciales inválidas');
    toast('Verifica el Client ID y el Secret en dev.twitch.tv', 6000);
  }
}

/* ── Generación de los <select> desde los catálogos ─────────────────────── */

/* Sólo quedan los <select> de los formularios (alta/edición y ficha). Los que
   eran filtros de la Biblioteca ya no existen: esos valores se eligen ahora en
   las facetas de la barra compartida, que los construye DF.buildFacets con su
   recuento. */
function buildSelects() {
  ['mPlatform', 'dPlatform'].forEach(id => fillSelect(id, platformOptions(), { empty: '—' }));
  ['mStatus', 'dStatus'].forEach(id => fillSelect(id, statusOptions(), { empty: 'Sin estado' }));
  ['mAcq', 'dAcq'].forEach(id => fillSelect(id, acqOptions(), { empty: '—' }));
  ['mAch', 'dAch'].forEach(id => fillSelect(id, achOptions(), { empty: 'Sin completar' }));
  ['mStore', 'dStore'].forEach(id => fillSelect(id, storeOptions(), { empty: 'Sin tienda / otra' }));
}

/* ── Enlaces de la interfaz que dependen de datos ───────────────────────── */

function bindUI() {
  // Una sola búsqueda para toda la app: la de la barra compartida. DF.render
  // repinta la pestaña que esté delante, sea el Dashboard o la Biblioteca.
  const dfSearch = $('dfSearch');
  if (dfSearch) dfSearch.addEventListener('input', debounce(() => DF.render(), 250));

  ['dfScoreMin', 'dfScoreMax'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('input', debounce(() => DF.render(), 300));
  });

  // Orden y modo de vista: lo único que es sólo de la Biblioteca.
  ['gViewMode', 'gSort'].forEach(id => {
    const el = $(id);
    if (el) el.addEventListener('change', renderLib);
  });

  const mScore = $('mScore');
  if (mScore) mScore.addEventListener('input', updateScorePreview);

  bindAddSearch();

  // Dashboard: los gráficos plegados se pintan al abrir "Más gráficos"
  const more = $('dashMore');
  if (more) more.addEventListener('toggle', () => { if (more.open) DF.render(); });

  // Menú Herramientas: se cierra al elegir algo o al hacer clic fuera
  document.addEventListener('click', ev => {
    document.querySelectorAll('details.tools-menu[open]').forEach(d => {
      if (!d.contains(ev.target) || ev.target.closest('.tools-list button')) d.open = false;
    });
  });

  // Campos del detalle: guardado en línea
  const bindField = (id, field, ev = 'change') => {
    const el = $(id);
    if (el) el.addEventListener(ev, () => saveDetailField(field, el.value));
  };
  bindField('dStatus', 'status');   bindField('dAcq', 'acq');
  bindField('dAch', 'ach');
  bindField('dStore', 'store');
  // El selector de tienda aparece sólo con plataforma PC
  const mPlat = $('mPlatform');
  if (mPlat) mPlat.addEventListener('change', () => syncStoreField('m'));
  bindField('dPlatform', 'platform'); bindField('dDateInput', 'date');
  bindField('dScore', 'score', 'input');
  bindField('dHours', 'hours');
  const saga = $('dSagaInput');
  if (saga) saga.addEventListener('input', () => onSagaInput(saga.value));

  // Overrides de fuentes externas
  [['pcgw', 'pcgwOverride', 'PCGamingWiki'], ['gg', 'ggOverride', 'GG.deals'],
   ['steam', 'steamOverride', 'Steam'], ['metacritic', 'metaOverride', 'Metacritic']]
    .forEach(([field, inputId, label]) => {
      const btn = document.querySelector(`[data-src-apply="${field}"]`);
      if (btn) btn.onclick = () => applySourceOverride(field, inputId, label);
    });

  const q = $('dSearchQuery');
  if (q) q.addEventListener('keydown', ev => { if (ev.key === 'Enter') searchIGDBFromDetail(); });

  // Guardar antes de cerrar la pestaña. Mandamos baseSavedAt: si otra pestaña
  // guardó algo más nuevo, el servidor lo rechaza y no se pisan sus cambios.
  window.addEventListener('beforeunload', () => {
    if (navigator.sendBeacon) {
      try {
        const payload = serialize();
        payload.baseSavedAt = LIB.savedAt || 0;
        navigator.sendBeacon('/api/data', new Blob([JSON.stringify(payload)], { type: 'application/json' }));
      } catch (e) { /* no crítico */ }
    }
  });
}

/* ── Arranque ───────────────────────────────────────────────────────────── */

window.addEventListener('DOMContentLoaded', async () => {
  applyTheme(localStorage.getItem('jg_theme') === 'light' ? 'light' : 'dark');
  applyTextSize(textSizeIndex());
  applySidebarState();
  buildSelects();
  bindUI();
  renderIconSlots();

  const savedView = localStorage.getItem('gt_viewMode');
  if (savedView === 'list') setViewMode('list');

  showSkeletons('gGrid', 18);

  // 1. ¿Está vivo el servidor?
  const info = await pingServer();
  if (!info) {
    $('serverWarn').style.display = 'flex';
    setIGDBDot('err', 'Servidor no activo');
  } else {
    $('serverWarn').style.display = 'none';
    setText('appVersion', 'v' + (info.version || APP_VERSION));
    if (info.demo) $('demoBadge').classList.remove('hidden');
  }

  // 2. Cargar la biblioteca (y saber qué portadas hay descargadas)
  await Promise.all([load(), loadLocalCoverIndex()]);
  populateYears();
  setView(viewMode);
  renderAll();

  // 3. Credenciales de IGDB (migrando las que quedaran en el navegador)
  if (info) {
    if (!API.igdbReady) await migrateStoredCredentials();
    setIGDBDot(API.igdbReady ? 'ok' : 'err',
               API.igdbReady ? 'IGDB: conectado' : 'IGDB: sin credenciales');
    if (!API.hltbOk) {
      console.info('[GT] howlongtobeatpy no instalado: los tiempos de juego no estarán disponibles.');
    }
  }

  // 4. Restaurar la última pestaña
  const tab = localStorage.getItem('gt_tab');
  // Pestañas que ya no existen: se llevan a donde quedó su contenido
  const moved = { poster: 'games', buscar: 'games', recomendados: 'descubrir', proximos: 'descubrir' };
  if (tab === 'proximos') localStorage.setItem('gt_dscTab', 'up');
  const dest = moved[tab] || tab;
  if (dest && $('view-' + dest)) switchTab(dest);

  // 4b. ¿Hay algo que revisar? (platinos sin marcar, juegos parados)
  if (info) setTimeout(refreshReviewBadge, 1500);
  // 4c. Tiempo jugado real de tus cuentas (para las horas del Dashboard)
  if (info) loadPlaytime().then(() => DF.render()).catch(() => {});

  // 5. Traducir en segundo plano lo que siga en inglés (sin molestar)
  if (API.igdbReady) {
    setTimeout(() => autoTranslatePending({ silent: true }), 3000);
  }

  // 6. Extensiones locales (carpeta extensions/, fuera del repositorio)
  if (info && (info.extensions || []).length) loadExtensions(info.extensions);

  // 7. Registrar el service worker (PWA instalable + arranque sin conexión)
  registerServiceWorker();
});

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // Sólo tiene sentido servido por el servidor local (no con file://)
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
  navigator.serviceWorker.register('/sw.js').catch(e => {
    console.info('[GT] Service worker no registrado:', e.message);
  });
}

/** Rellena los huecos marcados con data-icon en el HTML estático. */
function renderIconSlots() {
  $$('[data-icon]').forEach(el => {
    if (el.dataset.iconDone) return;
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
    el.dataset.iconDone = '1';
  });
}

export {
  TAB_LABELS, _lastErrorToast, _modalStack, applySidebarState, applyTheme, bindUI, buildSelects, closeModal, discoverTab, closeSidebar, focusSearch, getFocusable, isTyping, openModal, openSidebar, openSidebarSmart, registerServiceWorker, renderIconSlots, reportUncaught, saveIGDB, setIGDBDot, switchTab, toggleSidebarCollapse, toggleTheme, topModal,
  TEXT_SIZES, applyTextSize, cycleTextSize, stepTextSize, textSizeIndex,
};
