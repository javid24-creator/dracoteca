import { ACQ_LABELS, PLATFORM_LABELS, STATUS_BY_ID, STORE_LABELS, icon } from './01-const.js';
import { G, byId, coverOf, save, snapshot, undoToast } from './02-state.js';
import { $, esc, toast } from './03-utils.js';
import { apiJSON } from './04-api.js';
import { DF } from './06-dashboard.js';
import { renderAll } from './07-library.js';
import { openModal } from './13-app.js';
import { looseName, titleKeys, withLinks } from './21-manage.js';
/* ═══════════════════════════════════════════════════════════════════════════
   REVISAR · lo que la app puede actualizar por ti (siempre preguntando)

     · Trofeos sin marcar: platinos / 100 % sincronizados (PSN, Xbox, Steam)
       cuyo juego de la biblioteca no lo tiene marcado en "Logros".
     · ¿Sigues jugando?: juegos en "Jugando" cuyo último trofeo es de hace
       más de STALE_DAYS días. Se proponen como Pendiente.
     · Datos que faltan: una cola de 5 en 5 con sólo los campos vacíos.

   Lo que desmarcas o saltas se recuerda (localStorage) y no vuelve a salir,
   salvo que cambie algo (otro trofeo, por ejemplo).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const STALE_DAYS = 90;
const DAY_MS = 864e5;
const REV_PAGE = 5;
const SYNC_SRC = ['psn', 'xbox', 'steam'];
const SRC_NAME = { psn: 'PlayStation', xbox: 'Xbox', steam: 'Steam' };

/* ── Lógica pura (se prueba sin DOM) ────────────────────────────────────── */

/** ¿Puede el juego de la biblioteca ser el de esa cuenta? (por plataforma) */
function platformFits(src, p) {
  if (!p) return true;
  if (src === 'psn') return /^ps/.test(p);
  if (src === 'steam') return p === 'pc';
  if (src === 'xbox') return p === 'pc' || p === 'xbox';
  return false;
}

/** Juego de la biblioteca que corresponde a un título sincronizado, o null.
    Si lo vinculaste a mano (t.gameId), sólo ese juego. */
function matchLibrary(t, src, games) {
  if (t.gameId) return (games || []).find(g => String(g.id) === String(t.gameId)) || null;
  const names = new Set(titleKeys(t));
  if (!names.size) return null;
  const hits = (games || []).filter(g => names.has(looseName(g.name)) && platformFits(src, g.platform));
  return hits.find(g => g.platform) || hits[0] || null;
}

const titlesOf = (platforms, src) => (((platforms || {})[src] || {}).titles || []);

/** Platinos / 100 % sincronizados que la biblioteca no tiene marcados. */
function trophySuggestions(games, platforms, dismissed = new Set()) {
  const out = new Map();
  SYNC_SRC.forEach(src => titlesOf(platforms, src).forEach(t => {
    if (!t.platinum && !t.complete) return;
    const g = matchLibrary(t, src, games);
    if (!g) return;
    const want = t.platinum ? 'platinum' : 'complete';
    if (g.ach === 'platinum' || g.ach === want) return;
    const key = `ach:${g.id}:${want}`;
    if (dismissed.has(key)) return;
    const prev = out.get(g.id);
    if (!prev || (want === 'platinum' && prev.want !== 'platinum')) {
      out.set(g.id, { id: g.id, name: g.name, want, src, title: t.name, key });
    }
  }));
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Juegos en "Jugando" sin trofeos desde hace más de `days` días. */
function stalePlaying(games, platforms, now = Date.now(), days = STALE_DAYS, dismissed = new Set()) {
  return (games || []).filter(g => g.status === 'playing').map(g => {
    let last = null;
    SYNC_SRC.forEach(src => titlesOf(platforms, src).forEach(t => {
      if (t.last && String(t.last) > String(last || '') && matchLibrary(t, src, [g])) last = t.last;
    }));
    if (!last) return null;
    const ago = Math.floor((now - new Date(last).getTime()) / DAY_MS);
    const key = `stale:${g.id}:${String(last).slice(0, 10)}`;
    return ago > days && !dismissed.has(key) ? { id: g.id, name: g.name, last, ago, key } : null;
  }).filter(Boolean).sort((a, b) => b.ago - a.ago);
}

/** Juegos que no se "terminan" (multijugador / servicio). Nombre suelto exacto,
    con número opcional al final ("Overwatch 2", "FIFA 23"). Los que tienen
    campaña (Battlefield 6, Halo Infinite…) no están: esos sí se terminan. */
const ENDLESS_RE = new RegExp('^(' + [
  'fortnite', 'rocket league', 'valorant', 'the finals', 'fall guys', 'apex legends', 'overwatch',
  'counter strike', 'counter strike global offensive', 'cs2', 'league of legends', 'dota', 'pubg',
  'pubg battlegrounds', 'playerunknown s battlegrounds', 'marvel rivals', 'destiny', 'warframe',
  'rainbow six siege', 'tom clancy s rainbow six siege', 'brawlhalla', 'call of duty', 'call of duty warzone',
  'call of duty hq', 'warzone', 'ea sports fc', 'fifa', 'efootball', 'nba 2k\\d*', 'roblox', 'minecraft',
  'minecraft java', 'minecraft bedrock', 'genshin impact', 'honkai star rail', 'zenless zone zero',
  'sea of thieves', 'dead by daylight', 'multiversus', 'xdefiant', 'splitgate', 'team fortress',
  'paladins', 'smite', 'brawl stars', 'clash royale', 'clash of clans', 'among us', 'gta online',
  'grand theft auto online', 'hearthstone', 'marvel snap', 'world of warcraft', 'final fantasy xiv',
  'final fantasy xiv online', 'lost ark', 'path of exile', 'delta force', 'arc raiders', 'deadlock',
  'stumble guys', 'free fire', 'pubg mobile', 'call of duty mobile', 'clash mini', 'teamfight tactics',
].join('|') + ')( \\d+)?$');

const isEndlessName = name => ENDLESS_RE.test(looseName(name));

/** Juegos en Jugando / sin estado / Pendiente que parecen no tener final. */
function endlessSuggestions(games, dismissed = new Set()) {
  return (games || []).filter(g => (!g.status || ['playing', 'backlog'].includes(g.status)) && !g.date
      && isEndlessName(g.name) && !dismissed.has(`endless:${g.id}`))
    .map(g => ({ id: g.id, name: g.name, from: g.status, key: `endless:${g.id}` }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Campos vacíos de un juego que merece la pena rellenar. */
function missingFields(g) {
  const done = g.status === 'done' || (!g.status && g.date);
  const m = [];
  if (!g.status && !g.date) m.push('status');
  if (!g.platform) m.push('platform');
  if (g.platform === 'pc' && !g.store && g.acq !== 'sinlicencia') m.push('store');   // sin licencia: no hay tienda
  if (!g.acq) m.push('acq');
  if (done && !g.date) m.push('date');
  if (done && (g.score == null || g.score === '')) m.push('score');
  return m;
}

/** Prioridad en la cola: terminados sin fecha/nota, luego otros terminados, luego el resto. */
const queueRank = x => (x.miss.includes('date') || x.miss.includes('score') ? 0 : DF.statusOf(x.g) === 'done' ? 1 : 2);

/** Cola de juegos con datos por completar, lo más importante primero. */
function missingQueue(games, skipped = new Set()) {
  return (games || []).filter(g => !skipped.has(g.id)).map(g => ({ g, miss: missingFields(g) }))
    .filter(x => x.miss.length)
    .sort((a, b) => queueRank(a) - queueRank(b) || a.g.name.localeCompare(b.g.name));
}

/* ── Memoria de lo descartado ───────────────────────────────────────────── */

const storeSet = k => { try { return new Set(JSON.parse(localStorage.getItem(k) || '[]')); } catch (e) { return new Set(); } };
const keepSet = (k, s) => localStorage.setItem(k, JSON.stringify([...s].slice(-2000)));
const DISMISS_KEY = 'gt_revDismiss', SKIP_KEY = 'gt_revSkip';

/* ── Interfaz ───────────────────────────────────────────────────────────── */

const REV = { tab: 'trophies', platforms: {}, ach: [], stale: [], endless: [], queue: [], page: [] };

async function loadReview() {
  const d = await apiJSON('/api/trophies').catch(() => null);
  REV.platforms = withLinks((d && d.ok && d.platforms) || {}, d && d.ok && d.prefs, G);
  computeReview();
}

function computeReview() {
  const dis = storeSet(DISMISS_KEY);
  REV.ach = trophySuggestions(G, REV.platforms, dis);
  REV.endless = endlessSuggestions(G, dis);
  const endlessIds = new Set(REV.endless.map(s => s.id));
  // Un juego sin fin no está "parado": se propone como Sin fin, no como Pendiente
  REV.stale = stalePlaying(G, REV.platforms, Date.now(), STALE_DAYS, dis).filter(s => !endlessIds.has(s.id));
  REV.queue = missingQueue(G, storeSet(SKIP_KEY));
}

/** Botón "Revisar" de la cabecera: sólo cuenta lo que se resuelve con un clic. */
function updateReviewBadge() {
  const n = REV.ach.length + REV.stale.length + REV.endless.length;
  const btn = $('reviewBtn'), cnt = $('reviewCount');
  if (btn) btn.classList.toggle('hidden', !n);
  if (cnt) cnt.textContent = n;
}

async function refreshReviewBadge() {
  try { await loadReview(); updateReviewBadge(); } catch (e) { /* sin servidor: nada que avisar */ }
}

async function openReview(tab) {
  await loadReview();
  REV.tab = ['data', 'stale', 'endless'].includes(tab) ? tab
    : (REV.ach.length ? 'trophies' : REV.stale.length ? 'stale' : REV.endless.length ? 'endless' : 'data');
  renderReview();
  openModal('reviewModal');
}

function revTab(t) { REV.tab = t; renderReview(); }

function renderReview() {
  const tabs = [['trophies', 'Trofeos sin marcar', REV.ach.length], ['stale', '¿Sigues jugando?', REV.stale.length],
    ['endless', '¿Sin fin?', REV.endless.length], ['data', 'Datos que faltan', REV.queue.length]];
  $('revTabs').innerHTML = tabs.map(([k, l, n]) =>
    `<button class="tr-tab${REV.tab === k ? ' on' : ''}" role="tab" aria-selected="${REV.tab === k}" data-action="revTab:${k}">${esc(l)} <span class="df-n">${n}</span></button>`).join('');
  const body = $('revBody');
  if (REV.tab === 'trophies') body.innerHTML = renderTrophyTab();
  else if (REV.tab === 'stale') body.innerHTML = renderStaleTab();
  else if (REV.tab === 'endless') body.innerHTML = renderEndlessTab();
  else body.innerHTML = renderDataTab();
  updateReviewBadge();
}

const ACH_TXT = { platinum: 'Platino', complete: '100 %' };

function renderTrophyTab() {
  const synced = SYNC_SRC.filter(s => REV.platforms[s]);
  if (!synced.length) return '<div class="sd-empty">Conecta y sincroniza PlayStation, Xbox o Steam en Trofeos para ver esto.</div>';
  if (!REV.ach.length) return '<div class="sd-empty">Todo al día: cada platino y 100 % sincronizado ya está marcado en tu biblioteca.</div>';
  return '<p class="rev-intro">Completaste estos juegos según tu cuenta, pero en la biblioteca no lo tienen marcado en «Logros».</p>'
    + REV.ach.map((s, i) => `<label class="sd-row"><input type="checkbox" data-rev="${i}" checked>`
      + `<span class="sd-name">${esc(s.name)}</span><span class="rev-tag ${s.want}">${ACH_TXT[s.want]}</span>`
      + `<span class="sd-match">${esc(SRC_NAME[s.src])}${s.title !== s.name ? ` · ${esc(s.title)}` : ''}</span></label>`).join('')
    + '<div class="sd-tip">Los que desmarques no te los volveré a proponer.</div>'
    + '<div class="modal-footer" style="margin-top:12px"><button class="btn btn-primary" data-action="revApply:trophies" data-icon="check">Marcar en la biblioteca</button></div>';
}

function agoText(days) {
  if (days < 60) return `hace ${days} días`;
  const m = Math.round(days / 30);
  return m < 24 ? `hace ${m} meses` : `hace ${Math.round(days / 365)} años`;
}

function renderStaleTab() {
  const playing = G.filter(g => g.status === 'playing').length;
  if (!REV.stale.length) {
    return `<div class="sd-empty">Nada parado: de tus ${playing} juegos en «Jugando», ninguno lleva más de ${Math.round(STALE_DAYS / 30)} meses sin trofeos.</div>`
      + '<div class="sd-tip">Sólo puedo saberlo de los juegos que están en tus cuentas sincronizadas.</div>';
  }
  return `<p class="rev-intro">Están en «Jugando», pero tu último trofeo en ellos es de hace más de ${Math.round(STALE_DAYS / 30)} meses. Los marcados pasarán a <b>Pendiente</b>.</p>`
    + REV.stale.map((s, i) => `<label class="sd-row"><input type="checkbox" data-rev="${i}" checked>`
      + `<span class="sd-name">${esc(s.name)}</span><span class="sd-match">último trofeo ${agoText(s.ago)}</span></label>`).join('')
    + '<div class="sd-tip">Los que desmarques no saldrán otra vez, salvo que vuelvas a ganar trofeos y luego lo dejes.</div>'
    + '<div class="modal-footer" style="margin-top:12px"><button class="btn btn-primary" data-action="revApply:stale" data-icon="check">Pasar a Pendiente</button></div>';
}

function renderEndlessTab() {
  if (!REV.endless.length) {
    return '<div class="sd-empty">Nada que proponer. Puedes marcar cualquier juego como «Sin fin» en su ficha o con la edición rápida.</div>';
  }
  return '<p class="rev-intro">Parecen juegos sin final (multijugador o como servicio): no se terminan, así que en <b>Sin fin</b> dejan de contar como pendientes en el backlog, en «Elige por mí» y en los datos que faltan. Desmarca los que sí tengan una historia que quieras acabar.</p>'
    + REV.endless.map((s, i) => `<label class="sd-row"><input type="checkbox" data-rev="${i}" checked>`
      + `<span class="sd-name">${esc(s.name)}</span><span class="sd-match">ahora: ${esc((STATUS_BY_ID[s.from || ''] || STATUS_BY_ID['']).label)}</span></label>`).join('')
    + '<div class="sd-tip">Los que desmarques no te los volveré a proponer.</div>'
    + '<div class="modal-footer" style="margin-top:12px"><button class="btn btn-primary" data-action="revApply:endless" data-icon="check">Pasar a Sin fin</button></div>';
}

/** Control para un campo vacío. `i` = fila de la página, `f` = campo. */
function fieldCtl(i, f, g) {
  const sel = (map, empty) => `<select class="form-input" data-change="revField:${i}:${f}:$el"><option value="">${esc(empty)}</option>`
    + Object.entries(map).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('') + '</select>';
  const lbl = { status: 'Estado', platform: 'Plataforma', store: 'Tienda', acq: 'Adquisición', date: 'Terminado el', score: 'Nota' }[f];
  let ctl = '';
  if (f === 'status') ctl = sel(Object.fromEntries(['playing', 'done', 'backlog', 'wish', 'endless'].map(s => [s, STATUS_BY_ID[s].label])), '—');
  else if (f === 'platform') ctl = sel(PLATFORM_LABELS, '—');
  else if (f === 'store') ctl = sel(STORE_LABELS, '—');
  else if (f === 'acq') ctl = sel(ACQ_LABELS, '—');
  else if (f === 'date') ctl = `<input type="date" class="form-input" data-change="revField:${i}:date:$el">`;
  else if (f === 'score') ctl = `<input type="number" class="form-input" min="0" max="10" step="0.5" placeholder="0-10" data-change="revField:${i}:score:$el">`;
  return `<label class="rev-f"><span>${lbl}</span>${ctl}</label>`;
}

function renderDataTab() {
  if (!REV.queue.length) return '<div class="sd-empty">No falta nada: todos tus juegos tienen sus datos.</div>';
  REV.page = REV.queue.slice(0, REV_PAGE).map(x => x.g.id);
  const counts = {};
  REV.queue.forEach(x => x.miss.forEach(f => { counts[f] = (counts[f] || 0) + 1; }));
  const NAMES = { status: 'sin estado', platform: 'sin plataforma', store: 'PC sin tienda', acq: 'sin adquisición', date: 'terminados sin fecha', score: 'terminados sin nota' };
  return `<p class="rev-intro">${REV.queue.length} juegos con algo vacío (${Object.entries(counts).map(([k, n]) => `${n} ${NAMES[k]}`).join(' · ')}). Rellena lo que sepas; se guarda al momento.</p>`
    + REV.page.map((id, i) => {
      const g = byId(id), miss = missingFields(g), c = coverOf(g);
      return `<div class="rev-item">${c ? `<img src="${esc(c)}" alt="" loading="lazy">` : `<span class="add-res-ph">${icon('gamepad')}</span>`}`
        + `<div class="rev-main"><div class="rev-name">${esc(g.name)}<span class="sd-match">${esc(PLATFORM_LABELS[g.platform] || '')}</span></div>`
        + `<div class="rev-fields">${miss.length ? miss.map(f => fieldCtl(i, f, g)).join('') : '<span class="rev-ok">✓ Completo</span>'}</div></div>`
        + `<button class="btn btn-ghost btn-sm" data-action="revSkip:${i}" title="No volver a preguntar por este juego">Saltar</button></div>`;
    }).join('')
    + `<div class="modal-footer" style="margin-top:12px"><button class="btn btn-primary" data-action="revNext" data-icon="chevron">Siguientes ${REV_PAGE}</button></div>`;
}

function revField(i, f, el) {
  const g = byId(REV.page[+i]);
  if (!g || !el) return;
  const v = el.value;
  if (f === 'score') {
    const n = parseFloat(v);
    if (v === '' || isNaN(n) || n < 0 || n > 10) { toast('La nota va de 0 a 10'); return; }
  }
  if (!['score', 'status', 'platform', 'store', 'acq', 'date'].includes(f)) return;
  snapshot(`completar «${g.name}»`, [g.id]);
  if (f === 'score') g.score = parseFloat(v);
  else if (f === 'status') g.status = v || null;
  else if (f === 'platform') { g.platform = v || null; if (v !== 'pc') g.store = null; }
  else if (f === 'store') g.store = g.platform === 'pc' ? (v || null) : null;
  else if (f === 'acq') g.acq = v || null;
  else if (f === 'date') { g.date = v || null; if (v && !g.status) g.status = 'done'; }
  save();
  el.closest('.rev-f').classList.add('saved');
  undoToast('Guardado', 3000);
}

/** Pasa a la siguiente tanda (lo rellenado sale de la cola; lo que siga vacío, al final). */
function revNext() {
  const shown = new Set(REV.page);
  renderAll(); DF.buildFacets();
  REV.queue = missingQueue(G, storeSet(SKIP_KEY));
  REV.queue.sort((a, b) => shown.has(a.g.id) - shown.has(b.g.id));
  renderReview();
}

function revSkip(i) {
  const id = REV.page[+i];
  if (!id) return;
  const s = storeSet(SKIP_KEY); s.add(id); keepSet(SKIP_KEY, s);
  REV.queue = REV.queue.filter(x => x.g.id !== id);
  renderReview();
}

function revApply(which) {
  const list = which === 'stale' ? REV.stale : which === 'endless' ? REV.endless : REV.ach;
  const dis = storeSet(DISMISS_KEY);
  let n = 0;
  const picked = [...document.querySelectorAll('#revBody [data-rev]:checked')].map(cb => (list[+cb.dataset.rev] || {}).id).filter(Boolean);
  snapshot({ stale: 'pasar a Pendiente', endless: 'pasar a Sin fin' }[which] || 'marcar trofeos', picked);
  document.querySelectorAll('#revBody [data-rev]').forEach(cb => {
    const s = list[+cb.dataset.rev], g = s && byId(s.id);
    if (!s) return;
    if (!cb.checked) { dis.add(s.key); return; }
    if (!g) return;
    if (which === 'stale') g.status = 'backlog';
    else if (which === 'endless') g.status = 'endless';
    else g.ach = s.want;
    n++;
  });
  keepSet(DISMISS_KEY, dis);
  if (n) { save(); renderAll(); DF.buildFacets(); }
  computeReview();
  renderReview();
  const pl = n !== 1 ? 's' : '';
  const done = { stale: `${n} juego${pl} pasado${pl} a Pendiente`, endless: `${n} juego${pl} pasado${pl} a Sin fin` }[which]
    || `${n} juego${pl} marcado${pl}`;
  (n ? undoToast : toast)(n ? done : 'Hecho: no te los volveré a proponer');
}

export {
  REV, STALE_DAYS, endlessSuggestions, isEndlessName, matchLibrary, missingFields, missingQueue, openReview, platformFits, refreshReviewBadge,
  revApply, revField, revNext, revSkip, revTab, stalePlaying, trophySuggestions, updateReviewBadge,
};
