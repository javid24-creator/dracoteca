import { ACHIEVEMENTS, ACQUISITIONS, PLATFORMS, STATUSES, STORES } from './01-const.js';
/* ═══════════════════════════════════════════════════════════════════════════
   UTILIDADES: escape, formatos, avisos, debounce, búsqueda difusa
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const $  = id => document.getElementById(id);
const $$ = sel => Array.from(document.querySelectorAll(sel));

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function setText(id, v) { const el = $(id); if (el) el.textContent = v; }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function fmtDate(d) {
  if (!d) return '—';
  const dt = new Date(d + 'T12:00:00');
  if (isNaN(dt)) return '—';
  return dt.toLocaleDateString('es-CO', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtHours(h) {
  if (h == null || h === '') return null;
  const n = parseFloat(h);
  if (isNaN(n) || n <= 0) return null;
  return (n % 1 ? n.toFixed(1) : String(n)) + 'h';
}

function todayISO() { return new Date().toISOString().split('T')[0]; }

/** Agrupa llamadas seguidas: la función sólo corre `ms` tras el último aviso. */
function debounce(fn, ms) {
  let t = null;
  return function (...args) {
    clearTimeout(t);
    t = setTimeout(() => fn.apply(this, args), ms);
  };
}

/* ── Avisos (toast) ─────────────────────────────────────────────────────── */

function toast(msg, ms, action) {
  const old = document.querySelector('.toast');
  if (old) old.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.setAttribute('role', 'status');
  t.setAttribute('aria-live', 'polite');

  const span = document.createElement('span');
  span.textContent = msg;
  t.appendChild(span);

  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-action';
    b.textContent = action.label;
    b.onclick = () => { t.remove(); action.onClick(); };
    t.appendChild(b);
  }

  document.body.appendChild(t);
  const life = ms || 3000;
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transition = 'opacity 0.3s';
    setTimeout(() => t.remove(), 300);
  }, life);
  return t;
}

/* ── Búsqueda difusa ────────────────────────────────────────────────────────
   Tolera erratas y palabras sueltas. Devuelve 0 (no coincide) o una
   puntuación: exacto > prefijo > subcadena > todas las palabras > subsecuencia.
                                                                             */
function normalizeText(s) {
  return String(s || '').toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function fuzzyScore(query, text) {
  const q = normalizeText(query);
  const t = normalizeText(text);
  if (!q) return 1;
  if (!t) return 0;

  if (t === q) return 1000;
  if (t.startsWith(q)) return 900;
  if (t.includes(q)) return 800;

  const words = q.split(' ').filter(Boolean);
  if (words.length > 1 && words.every(w => t.includes(w))) return 700;

  // Subsecuencia: "gowr" encuentra "God of War Ragnarök"
  let i = 0, gaps = 0;
  for (const ch of t) {
    if (ch === q[i]) { i++; if (i === q.length) break; }
    else if (i > 0) gaps++;
  }
  if (i === q.length) return Math.max(300 - gaps, 100);

  // Una errata: distancia de edición 1 sobre alguna palabra
  if (q.length >= 4 && t.split(' ').some(w => editDistance1(q, w))) return 250;
  return 0;
}

/** ¿Se pasa de `a` a `b` con como mucho una edición? */
function editDistance1(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++diff > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else { i++; j++; }
  }
  return diff + (a.length - i) + (b.length - j) <= 1;
}

function matchesSearch(query, text) { return fuzzyScore(query, text) > 0; }

/* ── Limpieza de nombres para enlaces externos ──────────────────────────── */

const EDITION_TAIL = /\s*[-–:]?\s*(?:deluxe|gold|platinum|goty|game of the year|complete|definitive|ultimate|enhanced|remastered|director'?s? cut|special|premium|anniversary|legendary|collector'?s?|standard|digital|bundle|pack|edition|apex)\s*(?:edition)?\s*$/gi;

function cleanGameName(name) {
  return String(name || '')
    .replace(EDITION_TAIL, '')
    .replace(/\s*[-–:]\s*(?:season pass|dlc pack|expansion)\s*$/gi, '')
    .replace(/\s*[-–:]\s*\d{4}\s*$/g, '')
    .trim() || String(name || '');
}

function hltbCleanName(n) {
  return String(n || '')
    .replace(/\s*[:\-–]\s*(deluxe|gold|complete|ultimate|definitive|premium|standard|goty|game of the year|special|collector|digital|enhanced|remastered|anniversary|legendary|royal|champion|director.?s cut|the old hunters)(\s+edition)?/gi, '')
    .replace(/\s*(deluxe|gold|complete|ultimate|definitive|premium|standard|goty|special|collector|digital|enhanced|remastered|anniversary|legendary)(\s+edition)$/gi, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim() || String(n || '');
}

function safeFileName(name) {
  return String(name || 'juego').replace(/[\\/:*?"<>|]/g, '').trim().replace(/\s+/g, '_').slice(0, 80);
}

/* ── Rellenar <select> desde los catálogos ──────────────────────────────── */

function fillSelect(id, options, { empty = null, keep = true } = {}) {
  const sel = $(id);
  if (!sel) return;
  const cur = keep ? sel.value : '';
  sel.innerHTML =
    (empty !== null ? `<option value="">${esc(empty)}</option>` : '') +
    options.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
  if (cur && options.some(o => String(o.value) === cur)) sel.value = cur;
}

const platformOptions = () => PLATFORMS.map(p => ({ value: p.id, label: p.label }));
const statusOptions   = () => STATUSES.filter(s => s.id).map(s => ({ value: s.id, label: s.label }));
const acqOptions      = () => ACQUISITIONS.map(a => ({ value: a.id, label: a.label }));
const achOptions      = () => ACHIEVEMENTS.map(a => ({ value: a.id, label: a.label }));
const storeOptions    = () => STORES.map(s => ({ value: s.id, label: s.label }));

export {
  $, $$, EDITION_TAIL, achOptions, acqOptions, storeOptions, cleanGameName, debounce, editDistance1, esc, fillSelect, fmtDate, fmtHours, fuzzyScore, hltbCleanName, matchesSearch, normalizeText, platformOptions, safeFileName, setText, sleep, statusOptions, toast, todayISO,
};
