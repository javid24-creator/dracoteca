import { ACQ_LABELS, STATUS_BY_ID, STORE_LABELS, icon } from './01-const.js';
import { G, byId, editId, igdbIdOf, save, snapshot, undoToast } from './02-state.js';
import { $, debounce, esc, normalizeText, toast } from './03-utils.js';
import { API, apiJSON, applyIgdbToGame, igdbSearch } from './04-api.js';
import { DF } from './06-dashboard.js';
import { openEditGame, renderAll, syncDoneFields } from './07-library.js';
import { openDiscoveryDetail } from './08-detail-discovery.js';
import { openDetail } from './08-detail.js';
import { closeModal, openModal } from './13-app.js';
/* ═══════════════════════════════════════════════════════════════════════════
   GESTIÓN SENCILLA DE LA BIBLIOTECA

   Tres piezas pensadas para tocar menos menús:
     · Alta en un paso: el nombre del modal "+ Juego" busca en IGDB y, al
       elegir un resultado, el juego se guarda con portada, géneros y saga.
       Sustituye a la antigua pestaña "Buscar juego".
     · Detectar tiendas: cruza los juegos de PC sin tienda con lo sincronizado
       de Steam y Xbox en Trofeos y propone la tienda de cada uno.
     · Edición rápida: el lápiz de cada tarjeta cambia estado, nota, tienda y
       adquisición sin abrir la ficha.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── Alta en un paso ────────────────────────────────────────────────────── */

const ADDQ = { results: [], pick: null, seq: 0, searching: false };

/** Vacía la búsqueda. `show` = false la esconde (al editar un juego). */
function resetAddSearch(show = true) {
  ADDQ.results = []; ADDQ.pick = null; ADDQ.seq++;
  const box = $('mIgdb'), picked = $('mPicked');
  if (box) box.classList.toggle('hidden', !show);
  if (picked) { picked.classList.add('hidden'); picked.innerHTML = ''; }
  const grid = $('mIgdbGrid'); if (grid) grid.innerHTML = '';
  const st = $('mIgdbStatus');
  if (st) st.textContent = show && !API.igdbReady ? 'IGDB no está configurado: se guardará sólo con lo que escribas.' : '';
  const saga = $('mSaga'); if (saga) saga.placeholder = 'Vacío = automático';
}

const addSearchSoon = debounce(() => addSearchNow(), 500);

function bindAddSearch() {
  const name = $('mName');
  if (name) {
    name.addEventListener('input', () => {
      if (editId) return;
      // Si cambias el nombre del juego elegido, se vuelve a buscar
      if (ADDQ.pick && name.value.trim() !== ADDQ.pick.name) unpickAdd(false);
      addSearchSoon();
    });
    name.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' && !editId && ADDQ.results.length && !ADDQ.pick) { ev.preventDefault(); pickAdd(0); }
    });
  }
  const st = $('mStatus');
  if (st) st.addEventListener('change', syncDoneFields);
  ['mDate', 'mScore'].forEach(id => { const e = $(id); if (e) e.addEventListener('input', syncDoneFields); });
}

async function addSearchNow() {
  if (editId || ADDQ.pick) return;
  const q = ($('mName').value || '').trim();
  const st = $('mIgdbStatus'), grid = $('mIgdbGrid');
  if (!API.igdbReady || !st || !grid) return;
  if (q.length < 3) { grid.innerHTML = ''; st.textContent = ''; ADDQ.results = []; return; }
  const seq = ++ADDQ.seq;
  st.textContent = 'Buscando en IGDB…';
  try {
    const d = await igdbSearch(q, null, false);
    if (seq !== ADDQ.seq) return;            // llegó tarde: ya se escribió otra cosa
    const res = (d.allResults && d.allResults.length) ? d.allResults
      : (d.igdbId ? [{ id: d.igdbId, name: d.igdbName, coverUrl: d.coverUrl }] : []);
    ADDQ.results = res.filter(r => r && r.id).slice(0, 8);
    if (!ADDQ.results.length) { st.textContent = 'Sin resultados en IGDB. Puedes guardarlo igual, sólo con el nombre.'; grid.innerHTML = ''; return; }
    st.textContent = 'Elige el juego correcto (Enter = el primero), o guarda sin elegir:';
    grid.innerHTML = ADDQ.results.map((r, i) => {
      const own = inLibrary(r);
      return `<button type="button" class="add-res${own ? ' own' : ''}" data-action="addPick:${i}" title="${esc(r.name || '')}">`
        + (r.coverUrl ? `<img src="${esc(r.coverUrl)}" alt="" loading="lazy">` : `<span class="add-res-ph">${icon('gamepad')}</span>`)
        + `<span class="add-res-name">${esc(r.name || '—')}</span>`
        + (own ? '<span class="add-res-own">Ya la tienes</span>' : '')
        + '</button>';
    }).join('');
  } catch (e) {
    if (seq === ADDQ.seq) st.textContent = 'No se pudo buscar en IGDB (¿servidor apagado?).';
  }
}

const inLibrary = r => G.some(g => String(igdbIdOf(g)) === String(r.id) || normalizeText(g.name) === normalizeText(r.name || ''));

/** Elige un resultado: pone el nombre oficial y trae los datos completos. */
function pickAdd(i) {
  const r = ADDQ.results[+i];
  if (!r) return;
  const pick = { id: r.id, name: r.name || '', cover: r.coverUrl || null, data: null, loading: null };
  ADDQ.pick = pick;
  $('mName').value = pick.name;
  $('mIgdbGrid').innerHTML = '';
  $('mIgdbStatus').textContent = '';
  renderPicked('Cargando portada, géneros y saga…');
  pick.loading = igdbSearch(pick.name, pick.id, true).then(d => {
    if (d && d.ok) {
      pick.data = d;
      if (ADDQ.pick === pick) {
        const saga = $('mSaga'); if (saga && d.saga) saga.placeholder = `Automático: ${d.saga}`;
        renderPicked([d.year, (d.genres || []).slice(0, 3).join(', ')].filter(Boolean).join(' · ') || 'Datos de IGDB listos');
      }
    } else if (ADDQ.pick === pick) renderPicked('IGDB no devolvió datos; se guardará con el nombre.');
    return d;
  }).catch(() => { if (ADDQ.pick === pick) renderPicked('Sin conexión con IGDB.'); return null; });
  if (inLibrary(r)) toast(`"${pick.name}" ya está en tu biblioteca (puedes tenerlo en otra plataforma)`, 5000);
  const st = $('mStatus'); if (st) st.focus();
}

function renderPicked(note) {
  const box = $('mPicked'), p = ADDQ.pick;
  if (!box || !p) return;
  box.classList.remove('hidden');
  box.innerHTML = (p.cover ? `<img src="${esc(p.cover)}" alt="">` : `<span class="add-res-ph">${icon('gamepad')}</span>`)
    + `<div class="add-picked-txt"><b>${esc(p.name)}</b><span>${esc(note || '')}</span></div>`
    + `<button type="button" class="btn btn-ghost btn-sm" data-action="addPeek" title="Ver la ficha completa sin añadirlo">Ver ficha</button>`
    + `<button type="button" class="btn btn-ghost btn-sm" data-action="addUnpick">Cambiar</button>`;
}

function unpickAdd(search = true) {
  ADDQ.pick = null;
  const box = $('mPicked'); if (box) { box.classList.add('hidden'); box.innerHTML = ''; }
  const saga = $('mSaga'); if (saga) saga.placeholder = 'Vacío = automático';
  if (search) { $('mName').focus(); addSearchNow(); }
}

/** "Ver ficha": la ficha de descubrimiento (lo que hacía la pestaña Buscar). */
function peekAdd() {
  const p = ADDQ.pick;
  if (!p) return;
  closeModal('addModal');
  openDiscoveryDetail(parseInt(p.id, 10) || 0, p.name);
}

/** Al guardar un alta: vuelca lo de IGDB en el juego nuevo (aunque llegue después). */
function applyAddPick(game) {
  const p = ADDQ.pick;
  ADDQ.pick = null;
  if (!p || !game) return;
  if (p.data) { applyIgdbToGame(game, p.data); return; }
  if (p.loading) p.loading.then(d => { if (d && d.ok && byId(game.id)) { applyIgdbToGame(game, d); save(); renderAll(); } });
}

/* ── Detectar la tienda de los juegos de PC ─────────────────────────────── */

/** Nombre "suelto" para cruzar catálogos: sin (PC), ™, ediciones… */
function looseName(s) {
  return normalizeText(String(s || '').replace(/\((pc|windows)\)/ig, ' ').replace(/[™®©]/g, ''))
    .replace(/\b(game of the year|goty|definitive|enhanced|remastered|complete|edition|for windows( 10)?)\b/g, ' ')
    .replace(/\s+/g, ' ').trim()
    // Coletillas de edición sólo al final ("Mortal Kombat 11: Ultimate" ↔ "Mortal Kombat 11"),
    // para no romper nombres que empiezan así ("Ultimate Spider-Man"). "Anniversary" no:
    // "Tomb Raider: Anniversary" es otro juego que "Tomb Raider".
    .replace(/(.)\s+(digital deluxe|ultimate|deluxe|gold|premium|standard|special|legendary|collector s?)$/, '$1');
}

/** Nombres (sueltos) por los que se reconoce un título sincronizado. */
const titleKeys = t => [...new Set([t.name, t.storeName, t.libName].filter(Boolean).map(looseName).filter(Boolean))];

/**
 * Vínculos a mano (Trofeos → «Vincular con juego de la biblioteca»): para cuando
 * el nombre de la cuenta no se parece al de tu biblioteca ("NARUTO STORM 3" ↔
 * "Naruto Shippuden: Ultimate Ninja Storm 3 Full Burst"). Viven en
 * trophy_prefs.json ('psn:NPWR…' → {lib: '<id del juego>'}) y no tocan la biblioteca.
 * Devuelve una copia de las plataformas en la que cada título vinculado lleva
 * `libName` (el nombre de tu juego) y `gameId`. Pura.
 */
function withLinks(platforms, prefs, games) {
  if (!platforms || !prefs) return platforms || {};
  const byGame = new Map((games || []).map(g => [String(g.id), g]));
  const out = { ...platforms };
  ['psn', 'xbox', 'steam'].forEach(src => {
    const p = platforms[src];
    if (!p) return;
    let changed = false;
    // Vale para títulos con logros y también para lo que sólo trae tiempo jugado
    // (p. ej. "Minecraft para Android" en Xbox, sin logros).
    const link = list => (Array.isArray(list) ? list.map(t => {
      const g = byGame.get(String((prefs[`${src}:${t.id}`] || {}).lib || ''));
      if (!g) return t;
      changed = true;
      return { ...t, libName: g.name, gameId: g.id };
    }) : list);
    const titles = link(p.titles), playtime = link(p.playtime);
    if (changed) out[src] = { ...p, titles, playtime };
  });
  return out;
}

/**
 * Juegos de PC sin tienda que aparecen en Steam o Xbox. Pura (se prueba sin DOM).
 * Steam tiene prioridad; si sale en las dos, se indica en `also`.
 * @returns {{id, name, store, title, also: string[]}[]}
 */
function suggestStores(games, platforms) {
  const idx = new Map();
  [['steam', 'steam'], ['xbox', 'xbox']].forEach(([src, store]) => {
    ((platforms || {})[src] || {}).titles?.forEach(t => {
      [t.name, t.storeName].filter(Boolean).forEach(n => {
        const k = looseName(n);
        if (!k) return;
        const cur = idx.get(k);
        if (!cur) idx.set(k, { store, title: t.name, all: [store] });
        else if (!cur.all.includes(store)) cur.all.push(store);
      });
    });
  });
  return (games || []).filter(g => g.platform === 'pc' && !g.store).map(g => {
    const hit = idx.get(looseName(g.name));
    return hit && { id: g.id, name: g.name, store: hit.store, title: hit.title, also: hit.all.filter(s => s !== hit.store) };
  }).filter(Boolean).sort((a, b) => a.store.localeCompare(b.store) || a.name.localeCompare(b.name));
}

let SD_LIST = [];

async function openStoreDetect() {
  const d = await apiJSON('/api/trophies').catch(() => null);
  const plats = (d && d.ok && d.platforms) || {};
  SD_LIST = suggestStores(G, plats);
  const body = $('storeBody'), btn = $('storeApplyBtn');
  const synced = ['steam', 'xbox'].filter(s => plats[s]);
  const pcNone = G.filter(g => g.platform === 'pc' && !g.store).length;
  if (!SD_LIST.length) {
    body.innerHTML = `<div class="sd-empty">${synced.length
      ? `No encontré coincidencias entre tus ${pcNone} juegos de PC sin tienda y lo sincronizado de ${synced.map(s => STORE_LABELS[s]).join(' y ')}.`
      : 'Primero sincroniza Steam o Xbox en Trofeos → Conexiones.'}</div>`
      + '<div class="sd-tip">Para el resto: Biblioteca → Seleccionar → marca varios → «Tienda (PC)…».</div>';
    if (btn) btn.classList.add('hidden');
  } else {
    const groups = {};
    SD_LIST.forEach((s, i) => (groups[s.store] = groups[s.store] || []).push([s, i]));
    body.innerHTML = `<div class="sd-sum">${SD_LIST.length} de ${pcNone} juegos de PC sin tienda tienen coincidencia.</div>`
      + Object.entries(groups).map(([store, rows]) => `<div class="sd-group"><div class="sd-ghdr">${esc(STORE_LABELS[store] || store)} <span class="df-n">${rows.length}</span></div>`
        + rows.map(([s, i]) => `<label class="sd-row"><input type="checkbox" data-sd="${i}" checked>`
          + `<span class="sd-name">${esc(s.name)}</span>`
          + (looseName(s.title) !== looseName(s.name) || s.title !== s.name ? `<span class="sd-match">= ${esc(s.title)}</span>` : '')
          + (s.also.length ? `<span class="sd-match">también en ${esc(s.also.map(x => STORE_LABELS[x] || x).join(', '))}</span>` : '')
          + '</label>').join('') + '</div>').join('')
      + '<div class="sd-tip">Xbox en PC suele ser Game Pass: si es tu caso, márcalo luego con Seleccionar → «Adquisición…».</div>';
    if (btn) btn.classList.remove('hidden');
  }
  openModal('storeModal');
}

function applyStoreSuggestions() {
  let n = 0;
  const picked = [...document.querySelectorAll('#storeBody [data-sd]:checked')].map(cb => (SD_LIST[+cb.dataset.sd] || {}).id).filter(Boolean);
  snapshot('tiendas detectadas', picked);
  document.querySelectorAll('#storeBody [data-sd]').forEach(cb => {
    const s = SD_LIST[+cb.dataset.sd], g = s && byId(s.id);
    if (cb.checked && g && g.platform === 'pc' && !g.store) { g.store = s.store; n++; }
  });
  if (!n) { toast('No marcaste ninguno'); return; }
  save(); DF.buildFacets(); renderAll();
  closeModal('storeModal');
  undoToast(`Tienda puesta a ${n} juego${n !== 1 ? 's' : ''}`);
}

/* ── Edición rápida desde la tarjeta ────────────────────────────────────── */

const QE_STATUSES = ['playing', 'done', 'backlog', 'wish', 'endless'];
let QE = { id: null, anchor: null };

function qePop() {
  let el = $('qePop');
  if (el) return el;
  el = document.createElement('div');
  el.id = 'qePop'; el.className = 'qe-pop'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Edición rápida');
  document.body.appendChild(el);
  document.addEventListener('mousedown', ev => {
    if (!QE.id) return;
    if (el.contains(ev.target) || (ev.target.closest && ev.target.closest('.card-quick'))) return;
    closeQuickEdit();
  });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && QE.id) { ev.stopPropagation(); closeQuickEdit(); } }, true);
  window.addEventListener('resize', () => closeQuickEdit());
  return el;
}

function openQuickEdit(id, anchor) {
  if (QE.id === id) { closeQuickEdit(); return; }
  QE = { id, anchor: anchor ? anchor.getBoundingClientRect() : null };
  renderQuickEdit();
  const first = qePop().querySelector('button, select, input');
  if (first) first.focus();
}

function renderQuickEdit() {
  const g = byId(QE.id), el = qePop();
  if (!g) { closeQuickEdit(); return; }
  const opt = (map, cur, empty) => `<option value="">${esc(empty)}</option>`
    + Object.entries(map).map(([k, v]) => `<option value="${esc(k)}"${k === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  el.innerHTML = `<div class="qe-hdr"><b title="${esc(g.name)}">${esc(g.name)}</b><button type="button" class="qe-x" data-action="qeClose" aria-label="Cerrar">${icon('x')}</button></div>`
    + `<div class="qe-lbl">Estado</div><div class="qe-sts">${QE_STATUSES.map(s => {
      const st = STATUS_BY_ID[s];
      return `<button type="button" class="df-opt${g.status === s ? ' on' : ''}" aria-pressed="${g.status === s}" data-action="qeStatus:${s}">${icon(st.icon)}${esc(st.short)}</button>`;
    }).join('')}</div>`
    + `<div class="qe-row"><label class="qe-lbl" for="qeScore">Nota</label><input id="qeScore" class="form-input" type="number" min="0" max="10" step="0.5" value="${g.score ?? ''}" placeholder="—" data-change="qeField:score:$el"></div>`
    + (g.platform === 'pc' ? `<div class="qe-row"><label class="qe-lbl" for="qeStore">Tienda</label><select id="qeStore" class="form-input" data-change="qeField:store:$el">${opt(STORE_LABELS, g.store, 'Sin tienda')}</select></div>` : '')
    + `<div class="qe-row"><label class="qe-lbl" for="qeAcq">Adquisición</label><select id="qeAcq" class="form-input" data-change="qeField:acq:$el">${opt(ACQ_LABELS, g.acq, 'Sin indicar')}</select></div>`
    + `<div class="qe-foot"><button type="button" class="btn btn-ghost btn-sm" data-action="qeDetail">Ficha</button><button type="button" class="btn btn-ghost btn-sm" data-action="qeEdit">Editar todo</button></div>`;
  placeQuickEdit(el);
}

function placeQuickEdit(el) {
  el.classList.add('open');
  const r = QE.anchor, w = el.offsetWidth || 260, h = el.offsetHeight || 260;
  const vw = window.innerWidth, vh = window.innerHeight;
  // Debajo del lápiz y hacia la tarjeta; si no cabe, se recoloca en pantalla.
  let x = r ? r.right - w : (vw - w) / 2, y = r ? r.bottom + 6 : (vh - h) / 2;
  const card = r && document.elementFromPoint(r.left + 1, r.top + 1);
  const cardBox = card && card.closest && card.closest('[data-id]');
  if (cardBox) x = Math.max(x, cardBox.getBoundingClientRect().left);   // no tapar el menú lateral
  if (y + h > vh - 8) y = Math.max(8, (r ? r.top - h - 6 : vh - h - 8));
  x = Math.max(8, Math.min(x, vw - w - 8));
  el.style.left = x + 'px'; el.style.top = y + 'px';
}

function closeQuickEdit() {
  const el = $('qePop');
  if (el) el.classList.remove('open');
  QE = { id: null, anchor: null };
}

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function qeStatus(s) {
  const g = byId(QE.id);
  if (!g) return;
  const was = g.status;
  snapshot(`estado de «${g.name}»`, [g.id]);
  g.status = was === s ? null : s;
  let msg = g.status ? `${g.name}: ${STATUS_BY_ID[g.status].label}` : `${g.name}: sin estado`;
  if (g.status === 'done' && !g.date) { g.date = todayISO(); msg += ' · terminado hoy (la fecha se cambia en la ficha)'; }
  save(); renderAll(); renderQuickEdit();
  undoToast(msg, 5000);
}

function qeField(field, el) {
  const g = byId(QE.id);
  if (!g || !el) return;
  if (!['score', 'store', 'acq'].includes(field)) return;
  const v = parseFloat(el.value);
  if (field === 'score' && el.value !== '' && (isNaN(v) || v < 0 || v > 10)) { toast('La nota va de 0 a 10'); el.value = g.score ?? ''; return; }
  snapshot(`${{ score: 'nota', store: 'tienda', acq: 'adquisición' }[field]} de «${g.name}»`, [g.id]);
  if (field === 'score') {
    g.score = el.value === '' ? null : v;
  } else if (field === 'store') g.store = g.platform === 'pc' ? (el.value || null) : null;
  else if (field === 'acq') g.acq = el.value || null;
  else return;
  save(); DF.buildFacets(); renderAll();
  undoToast('Guardado', 4000);
}

function qeDetail() { const id = QE.id; closeQuickEdit(); if (id) openDetail(id); }
function qeEdit()   { const id = QE.id; closeQuickEdit(); if (id) openEditGame(id); }

export {
  ADDQ, addSearchNow, applyAddPick, applyStoreSuggestions, bindAddSearch, closeQuickEdit, looseName, openQuickEdit, openStoreDetect,
  peekAdd, pickAdd, qeDetail, qeEdit, qeField, qeStatus, resetAddSearch, suggestStores, titleKeys, unpickAdd, withLinks,
};
