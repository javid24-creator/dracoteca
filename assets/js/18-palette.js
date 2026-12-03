import { icon } from './01-const.js';
import { G, save } from './02-state.js';
import { $, esc, fuzzyScore } from './03-utils.js';
import { openPickModal } from './07-library-views.js';
import { openAddGame, openMergeModal } from './07-library.js';
import { openDetail } from './08-detail.js';
import { discoverTab, openModal, switchTab } from './13-app.js';
import { openTasteProfile, openWrapped } from './14-wrapped.js';
import { openCoverDownload } from './12-io-covers.js';
import { openStoreDetect } from './21-manage.js';
import { openReview } from './22-review.js';
/* ═══════════════════════════════════════════════════════════════════════════
   PALETA DE COMANDOS (Ctrl/⌘ + K)

   Un buscador rápido para saltar a cualquier juego o lanzar una acción sin usar
   el ratón. Escribe, navega con ↑/↓ y pulsa Enter. Esc cierra.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const COMMANDS = [
  { label: 'Ir a Dashboard', icon: 'dashboard', run: () => switchTab('dashboard') },
  { label: 'Ir a Biblioteca', icon: 'library', run: () => switchTab('games') },
  { label: 'Ir a Descubrir: recomendados', icon: 'star', run: () => { switchTab('descubrir'); discoverTab('rec'); } },
  { label: 'Ir a Descubrir: próximos lanzamientos', icon: 'calendar', run: () => { switchTab('descubrir'); discoverTab('up'); } },
  { label: 'Ir a Trofeos', icon: 'trophy', run: () => switchTab('trofeos') },
  { label: 'Descargar portadas', icon: 'download', run: () => openCoverDownload() },
  { label: 'Detectar tiendas de PC (Steam / Xbox)', icon: 'download', run: () => openStoreDetect() },
  { label: 'Revisar: platinos sin marcar y juegos parados', icon: 'check', run: () => openReview() },
  { label: 'Completar datos que faltan', icon: 'pencil', run: () => openReview('data') },
  { label: 'Añadir un juego', icon: 'plus', run: () => openAddGame() },
  { label: 'Elegir un juego al azar', icon: 'star', run: () => openPickModal() },
  { label: 'Perfil de gustos', icon: 'target', run: () => openTasteProfile() },
  { label: 'Resumen del año', icon: 'trophy', run: () => openWrapped() },
  { label: 'Datos y respaldos', icon: 'save', run: () => openModal('dataModal') },
  { label: 'Fusionar duplicados', icon: 'layers', run: () => openMergeModal() },
  { label: 'Atajos de teclado', icon: 'keyboard', run: () => openModal('helpModal') },
];

let cmdItems = [];
let cmdActive = 0;
let cmdOpen = false;
let cmdLastFocus = null;   // a quién devolver el foco al cerrar

function paletteResults(q) {
  const query = (q || '').trim();
  const cmds = COMMANDS
    .map(c => ({ c, s: query ? fuzzyScore(query, c.label) : 0.5 }))
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map(x => ({ type: 'cmd', label: x.c.label, icon: x.c.icon, run: x.c.run }));
  let games = [];
  if (query) {
    games = G.map(g => ({ g, s: fuzzyScore(query, g.name) }))
      .filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 8)
      .map(x => ({ type: 'game', label: x.g.name, icon: 'gamepad', run: () => openDetail(x.g.id) }));
  }
  return query ? [...games, ...cmds.slice(0, 6)] : cmds;
}

function renderPalette(q) {
  cmdItems = paletteResults(q);
  cmdActive = 0;
  const list = $('cmdList');
  if (!list) return;
  if (!cmdItems.length) { list.innerHTML = '<div class="cmdk-empty">Sin resultados</div>'; return; }
  list.innerHTML = cmdItems.map((it, i) =>
    `<button class="cmdk-item${i === 0 ? ' active' : ''}" data-i="${i}" role="option">
      <span class="cmdk-ic">${icon(it.icon)}</span>
      <span class="cmdk-lbl">${esc(it.label)}</span>
      <span class="cmdk-kind">${it.type === 'game' ? 'juego' : 'acción'}</span>
    </button>`).join('');
  list.querySelectorAll('[data-i]').forEach(b => {
    const i = parseInt(b.dataset.i, 10);
    b.onclick = () => runPaletteItem(i);
    b.onmousemove = () => setActive(i);
  });
}

function setActive(i) {
  cmdActive = i;
  const items = $('cmdList').querySelectorAll('.cmdk-item');
  items.forEach((el, idx) => el.classList.toggle('active', idx === i));
  const el = items[i];
  if (el) el.scrollIntoView({ block: 'nearest' });
}

function runPaletteItem(i) {
  const it = cmdItems[i];
  if (!it) return;
  closePalette();
  try { it.run(); } catch (e) { /* la acción falló, no bloquea la paleta */ }
}

function openPalette() {
  const ov = $('cmdPalette');
  if (!ov) return;
  cmdLastFocus = document.activeElement;
  cmdOpen = true;
  ov.classList.add('open');
  ov.setAttribute('aria-hidden', 'false');
  const inp = $('cmdInput');
  if (inp) { inp.value = ''; }
  renderPalette('');
  setTimeout(() => { if (inp) inp.focus(); }, 30);
}

function closePalette() {
  const ov = $('cmdPalette');
  if (!ov) return;
  cmdOpen = false;
  ov.classList.remove('open');
  ov.setAttribute('aria-hidden', 'true');
  // Devuelve el foco a quien abrió la paleta (accesibilidad).
  if (cmdLastFocus && cmdLastFocus.focus) { try { cmdLastFocus.focus(); } catch (e) { /* ya no existe */ } }
  cmdLastFocus = null;
}

function initPalette() {
  const inp = $('cmdInput'), ov = $('cmdPalette');
  if (!inp || !ov) return;
  inp.addEventListener('input', () => renderPalette(inp.value));
  inp.addEventListener('keydown', ev => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); setActive(Math.min(cmdActive + 1, cmdItems.length - 1)); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); setActive(Math.max(cmdActive - 1, 0)); }
    else if (ev.key === 'Enter') { ev.preventDefault(); runPaletteItem(cmdActive); }
    else if (ev.key === 'Escape') { ev.preventDefault(); closePalette(); }
  });
  ov.addEventListener('click', ev => { if (ev.target === ov) closePalette(); });
  // Trampa de foco: Tab no se escapa de la paleta (vuelve al buscador).
  ov.addEventListener('keydown', ev => {
    if (ev.key === 'Tab') { ev.preventDefault(); inp.focus(); }
  });
}

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('keydown', ev => {
    if ((ev.ctrlKey || ev.metaKey) && (ev.key === 'k' || ev.key === 'K')) {
      ev.preventDefault();
      if (cmdOpen) closePalette(); else openPalette();
    }
  });
  if (document.readyState !== 'loading') initPalette();
  else document.addEventListener('DOMContentLoaded', initPalette);
}

export {
  COMMANDS, closePalette, cmdActive, cmdItems, cmdLastFocus, cmdOpen, initPalette, openPalette, paletteResults, renderPalette, runPaletteItem, setActive,
};
