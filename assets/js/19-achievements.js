import { MONTHS, PLATFORM_LABELS, icon } from './01-const.js';
import { G, coverOf } from './02-state.js';
import { $, debounce, esc, normalizeText, toast } from './03-utils.js';
import { apiJSON, apiPost } from './04-api.js';
import { openDetail } from './08-detail.js';
import { closeModal, openModal } from './13-app.js';
import { openCapture, setCaptureSources } from './20-capture.js';
import { looseName, titleKeys, withLinks } from './21-manage.js';
import { platformFits, refreshReviewBadge } from './22-review.js';
import { buildPlaytime, fmtPlayHours, loadPlaytime, manualHours } from './23-playtime.js';
import { DF } from './06-dashboard.js';
/* ═══════════════════════════════════════════════════════════════════════════
   TROFEOS · Steam, PlayStation (NPSSO), Xbox (OpenXBL) + marcas manuales

   Dos fuentes, y ninguna modifica la otra:
     · Sincronizadas: el servidor guarda cada plataforma en data/trophies.json.
       Esta pestaña sólo las lee: no marca, fusiona ni añade juegos.
     · Manuales: los juegos de tu biblioteca con "Logros / trofeos" = Platino
       o 100 %. Para lo que no se puede sincronizar (Epic, Google Play Games…).
   Preferencias propias (data/trophy_prefs.json, tampoco tocan la biblioteca):
     · el trofeo representativo que eliges para un juego,
     · los juegos ocultos ("sé que no lo voy a platinar"),
     · los vínculos a mano con un juego de la biblioteca, cuando el nombre de
       la cuenta no se parece al tuyo (ver withLinks en 21-manage.js).

   Tres vistas: "Juegos" (tarjetas + aviso de los que tienes casi), "Línea de
   tiempo" (cuándo completaste cada uno) y "Todos los trofeos" (lista plana,
   como el perfil de PSNProfiles). Además registra los tipos de captura.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const SRC_LABEL = {
  psn: 'PlayStation', xbox: 'Xbox', steam: 'Steam', epic: 'Epic Games',
  gplay: 'Google Play Games', gog: 'GOG', ea: 'EA app', ubisoft: 'Ubisoft Connect',
  bnet: 'Battle.net', nintendo: 'Nintendo', pc: 'PC', other: 'Otra',
};
const SRC_COLOR = { psn: '#0050d8', xbox: '#107c10', steam: '#2a475e', epic: '#3a3a3a', gplay: '#01875f',
  nintendo: '#e60012' };
const SYNCED = ['psn', 'xbox', 'steam'];
const SRC_ORDER = Object.keys(SRC_LABEL);
const TYPE_LABEL = { platinum: 'Platino', gold: 'Oro', silver: 'Plata', bronze: 'Bronce' };
const NEAR_PCT = 60;               // "te falta poco": a partir de este porcentaje…
const NEAR_LEFT = 5;               // …o si te quedan estos logros o menos

let STORE = {};                    // { psn: {syncedAt, titles, …}, xbox: …, steam: … }
let PREFS = {};                    // { 'psn:NPWR…': {hidden, key, lib}, 'lib:<id>': {…} }
let ALL = null;                    // todos los trofeos de todos los juegos, null = sin cargar
let CONFIGURED = {};
let CLICK = [];                    // juegos clicables de la vista actual (data-action="openTrophy:i")
let COVERS = new Map();            // nombre normalizado → portada de la biblioteca
let DETAIL = null;                 // { t, trophies, link } del modal abierto
const DEF = { kind: 'done', src: '', q: '' };
const TR = { view: 'games', ...DEF, sort: 'recent',
             group: typeof localStorage !== 'undefined' && localStorage.getItem('gt_trGroup') === '1' };
const TA = { earned: 'got', src: '', type: '', content: '', q: '', sort: 'recent', limit: 150 };
const TL = { src: '', only: '' };

/* ── Lógica pura (se prueba sin DOM) ────────────────────────────────────── */

/** Fuente de trofeos de un juego de la biblioteca según plataforma/tienda. */
function manualSrc(g) {
  const p = g.platform;
  if (p === 'pc') return SRC_LABEL[g.store] && g.store !== 'other' ? g.store : 'pc';
  if (['ps2', 'ps3', 'ps4', 'ps5', 'psp'].includes(p)) return 'psn';
  if (p === 'android') return 'gplay';
  if (p === 'nsw') return 'nintendo';
  if (p === 'xbox') return 'xbox';
  return 'other';
}

/** Juegos de la biblioteca marcados a mano como platino / 100 %. */
function libraryTrophies(games) {
  return (games || []).filter(g => g.ach === 'platinum' || g.ach === 'complete').map(g => ({
    src: manualSrc(g), id: 'lib:' + g.id, gameId: g.id, manual: true,
    name: g.name, platinum: g.ach === 'platinum', complete: g.ach === 'complete',
    earned: 0, total: 0, pct: 100, icon: coverOf(g), last: g.date || null,
  }));
}

/** Lista plana: sincronizados + manuales. El mismo juego en varias plataformas
    (p. ej. platino en PS3 marcado a mano y 100 % en Steam) sale UNA vez, con
    todas sus fuentes en `parts` y las horas de todas sumadas en `min`.
    Con `prefs`, los títulos que vinculaste a mano se unen a tu juego aunque
    el nombre no se parezca. */
function trophyList(store, games = [], prefs = null) {
  const linked = withLinks(store, prefs, games);
  const synced = SYNCED.flatMap(src => ((linked[src] || {}).titles || []).map(t => ({ ...t, src })));
  return mergeSame(synced.concat(libraryTrophies(games)), linked, games);
}

const entryKeys = titleKeys;
/** Cuál representa al grupo: completado > platino > sincronizado > más avanzado. */
const partRank = t => (isDone(t) ? 8 : 0) + (t.platinum ? 4 : 0) + (t.manual ? 0 : 2);

/** Agrupa por nombre (suelto) y une cada grupo en una entrada. Pura. */
function mergeSame(list, store = {}, games = []) {
  const groups = [], byKey = new Map();
  list.forEach(t => {
    const keys = entryKeys(t);
    let grp = keys.map(k => byKey.get(k)).find(Boolean);
    if (!grp) groups.push(grp = []);
    grp.push(t);
    keys.forEach(k => { if (!byKey.has(k)) byKey.set(k, grp); });
  });
  const pt = buildPlaytime(store);
  return groups.map(parts => {
    parts.sort((a, b) => partRank(b) - partRank(a) || (b.pct || 0) - (a.pct || 0) || (b.total || 0) - (a.total || 0));
    const p = parts[0];
    const t = parts.length > 1
      ? { ...p, parts, platinum: parts.some(x => x.platinum), complete: parts.some(x => x.complete) }
      : { ...p };
    t.srcs = [...new Set(parts.map(x => x.src))];
    const lib = parts.find(x => x.manual);
    if (lib && !t.gameId) t.gameId = lib.gameId;
    t.minBy = minutesBy(parts, pt, games);
    t.min = Object.values(t.minBy).reduce((a, b) => a + b, 0);
    return t;
  });
}

/** Minutos por fuente: { psn: 600, steam: 120, 'lib:<id>': 900 }. Las horas que
    pusiste a mano en un juego sustituyen a las de la cuenta de su misma
    plataforma (no se cuentan dos veces); las de otras plataformas se suman. */
function minutesBy(parts, pt, games) {
  const names = new Set(parts.flatMap(entryKeys));
  const by = {};
  names.forEach(k => ((pt && pt.get(k)) || []).forEach(p => { by[p.src] = Math.max(by[p.src] || 0, p.min); }));
  // Dos cuentas con exactamente los mismos minutos son la misma sesión contada
  // dos veces (p. ej. un juego de PC que Xbox refleja desde Steam): una sola vez.
  const seen = new Set();
  Object.keys(by).forEach(s => { if (seen.has(by[s])) delete by[s]; else seen.add(by[s]); });
  (games || []).forEach(g => {
    const h = manualHours(g);
    if (!h || !names.has(looseName(g.name))) return;
    const same = Object.keys(by).find(s => SYNCED.includes(s) && platformFits(s, g.platform));
    if (same) delete by[same];
    by['lib:' + g.id] = Math.round(h * 60);
  });
  return by;
}

const srcsOf = t => t.srcs || [t.src];
const partsOf = t => t.parts || [t];
const minLabel = k => (k.startsWith('lib:') ? 'A mano' : SRC_LABEL[k] || k);

const isDone = t => !!(t.platinum || t.complete);
/* Juego base / DLC: PSN separa los trofeos en grupos ('default' = juego base;
   '001'… = expansiones, Nueva partida+, niveles extra). El platino sólo pide
   los del juego base, así que mientras no esté completado la meta es ésa. */
const BASE_GROUP = 'default';
const hasGroups = t => Array.isArray(t.groups) && t.groups.length > 1;
/** Meta del juego: { earned, total, left, pct, plat } del juego base (sin contar
    el propio platino), o null si no tiene DLC, ya está completado o el base ya
    está entero (entonces la meta es el 100 %). Pura. */
function goalOf(t) {
  if (!hasGroups(t) || isDone(t)) return null;
  const b = t.groups.find(g => g.id === BASE_GROUP);
  if (!b || !b.total) return null;
  const total = b.total - (b.plat ? 1 : 0), earned = b.earned - (b.platGot ? 1 : 0);
  const left = Math.max(0, total - earned);
  if (!left || total <= 0) return null;
  return { earned, total, left, plat: !!b.plat, pct: Math.round(earned * 100 / total) };
}
const remaining = t => { const g = goalOf(t); return g ? g.left : Math.max(0, (t.total || 0) - (t.earned || 0)); };
const nearPct = t => { const g = goalOf(t); return g ? g.pct : t.pct; };
/** «Faltan 3 para el platino» / «Faltan 3 del juego base» / «Faltan 3». */
function leftLabel(t, lower = false) {
  const g = goalOf(t), n = remaining(t);
  return `${lower ? 'faltan' : 'Faltan'} ${n}${g ? (g.plat ? ' para el platino' : ' del juego base') : ''}`;
}
/** Le falta poco: sincronizado, empezado, sin completar y con NEAR_PCT % o más,
    o con NEAR_LEFT logros o menos por sacar. Antes era sólo el 80 % y casi nunca había ninguno.
    Con DLC cuenta sólo el juego base: «a 3 del platino» es casi, aunque falte el DLC. */
const isNear = t => !isDone(t) && !t.manual && t.total > 0 && t.earned > 0
  && (nearPct(t) >= NEAR_PCT || remaining(t) <= NEAR_LEFT);
/** Clave de preferencias de un juego de la pestaña. */
const prefKey = t => (t.manual ? t.id : `${t.src}:${t.id}`);
const isHidden = (t, prefs) => !!((prefs || {})[prefKey(t)] || {}).hidden;

/** Aplica tipo, fuente, ocultos, búsqueda y orden. */
function filterTrophies(list, st, prefs = {}) {
  const q = normalizeText(st.q || '');
  const out = list.filter(t => {
    const hid = isHidden(t, prefs);
    if (st.kind === 'hidden') { if (!hid) return false; }
    else if (hid) return false;
    if (st.src && !srcsOf(t).includes(st.src)) return false;
    if (st.kind === 'done'     && !isDone(t))                return false;
    if (st.kind === 'platinum' && !t.platinum)               return false;
    if (st.kind === 'complete' && !t.complete)               return false;
    if (st.kind === 'near'     && !isNear(t))                return false;
    if (st.kind === 'progress' && (isDone(t) || !t.earned))  return false;
    if (q && !normalizeText(t.name).includes(q))             return false;
    return true;
  });
  const by = {
    recent: (a, b) => String(b.last || '').localeCompare(String(a.last || '')),
    name:   (a, b) => a.name.localeCompare(b.name, 'es'),
    pct:    (a, b) => b.pct - a.pct || remaining(a) - remaining(b) || a.name.localeCompare(b.name, 'es'),
    left:   (a, b) => remaining(a) - remaining(b) || nearPct(b) - nearPct(a) || a.name.localeCompare(b.name, 'es'),
  }[st.kind === 'near' && (st.sort === 'recent' || st.sort === 'pct') ? 'left' : st.sort] || (() => 0);
  return out.sort(by);
}

/** Los que tienes casi: los que menos logros te faltan primero. */
function nearList(list, prefs = {}) {
  return filterTrophies(list, { kind: 'near', sort: 'pct' }, prefs);
}

/** Los `n` trofeos pendientes más fáciles (los que más jugadores tienen) de
    cada juego: [{ t, items, left }]. Los que no traen rareza, al final. Pura. */
function nextTrophies(all, games, n = 5) {
  const byGame = new Map();
  (all || []).forEach(x => {
    if (x.earned) return;
    const k = x.src + ':' + x.gid;
    if (!byGame.has(k)) byGame.set(k, []);
    byGame.get(k).push(x);
  });
  return (games || []).map(t => {
    // Con DLC y sin completar: sólo los del juego base (los que piden el platino)
    const onlyBase = !!goalOf(t);
    const pend = (byGame.get(t.src + ':' + t.id) || [])
      .filter(x => !onlyBase || !x.group || x.group === BASE_GROUP)
      .slice().sort((a, b) => (b.rarity ?? -1) - (a.rarity ?? -1) || String(a.name).localeCompare(String(b.name), 'es'));
    return { t, items: pend.slice(0, Math.max(0, n)), left: pend.length };
  }).filter(x => x.items.length);
}

/** [[fuente, juegos]] en el orden de SRC_ORDER, conservando el orden interno. */
function groupBySrc(list) {
  return SRC_ORDER.map(s => [s, list.filter(t => t.src === s)]).filter(([, l]) => l.length);
}

function trophyStats(list) {
  const s = { platinum: 0, complete: 0, done: 0, near: 0, bySrc: {}, doneMin: 0, doneWithMin: 0 };
  list.forEach(t => {
    if (t.platinum) s.platinum++;
    if (t.complete) s.complete++;
    if (isNear(t)) s.near++;
    if (isDone(t)) {
      s.done++; s.bySrc[t.src] = (s.bySrc[t.src] || 0) + 1;
      if (t.min > 0) { s.doneMin += t.min; s.doneWithMin++; }
    }
  });
  return s;
}

/** Trofeo representativo: el que elegiste; si no, el platino; si no, el último. */
function keyTrophy(trophies, chosenTid) {
  const got = (trophies || []).filter(x => x.earned);
  if (chosenTid) {
    const c = (trophies || []).find(x => String(x.tid) === String(chosenTid));
    if (c) return c;
  }
  return got.find(x => x.type === 'platinum')
      || got.slice().sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0]
      || null;
}

/** Fecha en que completaste un juego: la del platino, o la del último logro. */
function completionDate(t, byGame) {
  if (t.manual) return t.last || null;
  const mine = (byGame && byGame.get(t.src + ':' + t.id)) || [];
  const plat = mine.find(x => x.type === 'platinum' && x.earned && x.at);
  if (plat) return plat.at;
  let last = null;
  mine.forEach(x => { if (x.earned && x.at && String(x.at) > String(last || '')) last = x.at; });
  return last || t.last || null;
}

/** Completados con su fecha, del más reciente al más antiguo. */
function platinumTimeline(list, all, prefs = {}, st = {}) {
  const byGame = new Map();
  (all || []).forEach(x => {
    const k = x.src + ':' + x.gid;
    if (!byGame.has(k)) byGame.set(k, []);
    byGame.get(k).push(x);
  });
  return list.filter(t => isDone(t) && !isHidden(t, prefs))
    .filter(t => !st.src || srcsOf(t).includes(st.src))
    .filter(t => !st.only || (st.only === 'platinum' ? t.platinum : !t.platinum))
    .map(t => ({ t, at: completionDate(t, byGame) }))
    .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
}

const yearOf = iso => (iso && !isNaN(new Date(iso)) ? new Date(iso).getFullYear() : null);

/** Filtro de la vista "Todos los trofeos". Los ocultos no salen en pendientes. */
function filterAll(list, st, prefs = {}) {
  const q = normalizeText(st.q || '');
  const out = (list || []).filter(x => {
    if (st.earned === 'got' && !x.earned) return false;
    if (st.earned === 'no' && x.earned) return false;
    if (!x.earned && ((prefs[`${x.src}:${x.gid}`] || {}).hidden)) return false;
    if (st.src && x.src !== st.src) return false;
    if (st.type && x.type !== st.type) return false;
    if (st.content && ((x.group || BASE_GROUP) === BASE_GROUP) !== (st.content === 'base')) return false;
    if (q && !normalizeText(x.name).includes(q) && !normalizeText(x.game).includes(q)) return false;
    return true;
  });
  const rar = x => (x.rarity == null ? 1e9 : x.rarity);
  const by = {
    recent: (a, b) => String(b.at || '').localeCompare(String(a.at || '')),
    rare:   (a, b) => rar(a) - rar(b) || String(b.at || '').localeCompare(String(a.at || '')),
    game:   (a, b) => String(a.game).localeCompare(String(b.game), 'es') || String(b.at || '').localeCompare(String(a.at || '')),
  }[st.sort] || (() => 0);
  return out.sort(by);
}

/** Los trofeos conseguidos más raros; perGame limita cuántos de un mismo juego. */
function rarestTrophies(all, n = 12, perGame = 0) {
  const per = new Map();
  return (all || []).filter(x => x.earned && x.rarity != null)
    .sort((a, b) => a.rarity - b.rarity || String(a.at || '').localeCompare(String(b.at || '')))
    .filter(x => {
      if (!perGame) return true;
      const k = x.src + ':' + x.gid, c = per.get(k) || 0;
      per.set(k, c + 1);
      return c < perGame;
    })
    .slice(0, n);
}

/** Página externa para ver la lista completa. */
function externalLink(t) {
  const q = encodeURIComponent(t.name || '');
  return {
    psn:   `https://psnprofiles.com/search/games?q=${q}`,
    xbox:  `https://www.trueachievements.com/searchresults.aspx?search=${q}`,
    steam: `https://store.steampowered.com/search/?term=${q}`,
    epic:  `https://store.epicgames.com/es-ES/browse?q=${q}&sortBy=relevancy&sortDir=DESC&count=40`,
    gplay: `https://play.google.com/store/search?q=${q}&c=apps`,
    gog:   `https://www.gog.com/es/games?query=${q}`,
  }[t.src] || null;
}

/* ── Portadas ───────────────────────────────────────────────────────────── */
/* Todas las tarjetas usan la misma forma (vertical 3:4). Prioridad: la portada
   de tu biblioteca si el juego coincide por nombre (también con el nombre de
   la tienda de Steam), la portada vertical de Steam, y si no el icono de la
   plataforma. Las cuadradas o apaisadas se ven enteras sobre un fondo
   difuminado de sí mismas. */
const coverName = s => normalizeText(String(s || '').replace(/[™®©]/g, '').replace(/\((pc|ps[345]|xbox[^)]*|windows)\)/gi, ''));

function libCoverMap(games) {
  const m = new Map();
  (games || []).forEach(g => {
    const c = coverOf(g);
    const k = coverName(g.name);
    if (c && k && !m.has(k)) m.set(k, c);
  });
  return m;
}

/** {src, fb}: imagen a usar y alternativa si falla. */
function coverFor(t, covers) {
  if (t.manual) return { src: t.icon || null, fb: null };
  const lib = covers && ((t.libName && covers.get(coverName(t.libName))) || covers.get(coverName(t.name))
    || (t.storeName && covers.get(coverName(t.storeName))));
  if (lib) return { src: lib, fb: t.cover || t.icon || null };
  if (t.cover) return { src: t.cover, fb: t.icon || null };      // ruta real que da la tienda de Steam
  if (t.src === 'steam' && /^\d+$/.test(String(t.id))) {
    return { src: `https://cdn.cloudflare.steamstatic.com/steam/apps/${t.id}/library_600x900.jpg`, fb: t.icon || null };
  }
  return { src: t.icon || null, fb: null };
}

const WIDE = 0.9;        // ancho/alto por encima del cual la imagen no cabe en 3:4

function fallbackImgs(root) {
  root.querySelectorAll('img').forEach(img => {
    const fit = () => {
      const m = img.closest('.tr-media');
      if (!m || !img.naturalWidth) return;
      const wide = img.naturalWidth / img.naturalHeight > WIDE;
      m.classList.toggle('wide', wide);
      if (wide) m.style.setProperty('--bg', `url(${JSON.stringify(img.currentSrc || img.src)})`);
    };
    img.onload = fit;
    if (img.complete) fit();
    img.onerror = () => {
      if (img.dataset.fb) { const fb = img.dataset.fb; delete img.dataset.fb; img.src = fb; return; }
      img.replaceWith(Object.assign(document.createElement('div'), { className: img.className + ' tr-ph trd-ph', innerHTML: icon('trophy') }));
    };
  });
}

/* ── Utilidades de pintado ──────────────────────────────────────────────── */

function fmtDay(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return isNaN(d) ? '' : d.toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: 'numeric' });
}
const fmtPct = v => (v == null ? '' : `${String(v).replace('.', ',')} %`);
const tile = (n, label, cls) => `<div class="tr-tile ${cls || ''}"><b>${n}</b><span>${esc(label)}</span></div>`;
/** Botón de filtro con su recuento (los vacíos salen atenuados). */
const chipBtn = (action, on, label, n) =>
  `<button class="df-opt${on ? ' on' : ''}${n === 0 && !on ? ' zero' : ''}" aria-pressed="${on}" data-action="${action}">${esc(label)}${n != null ? ` <span class="df-n">${n}</span>` : ''}</button>`;
const filterRow = (label, html) => (html ? `<div class="tr-frow"><span class="tr-flbl">${esc(label)}</span><div class="df-opts">${html}</div></div>` : '');

function badgeHTML(t, cls = '') {
  return t.platinum ? `<span class="tr-badge plat ${cls}">${icon('trophy')} PLATINO</span>`
       : t.complete ? `<span class="tr-badge full ${cls}">${icon('medal')} 100 %</span>` : '';
}

const srcTag = (src, cls = '') => `<span class="tr-src ${cls} src-${esc(src)}">${esc(SRC_LABEL[src] || src)}</span>`;

/** Registra un juego clicable de la vista actual y devuelve su data-action. */
const clickable = t => `openTrophy:${CLICK.push(t) - 1}`;

/* ── Pestaña: carga y cambio de vista ───────────────────────────────────── */

async function loadTrophies() {
  const d = await apiJSON('/api/trophies').catch(() => ({}));
  STORE = (d && d.ok && d.platforms) || {};
  PREFS = (d && d.ok && d.prefs) || {};
  return STORE;
}

async function loadAll(force) {
  if (ALL && !force) return ALL;
  if (!SYNCED.some(s => STORE[s])) { ALL = []; return ALL; }
  const d = await apiPost('/api/trophies/all', {}).catch(() => ({ ok: false }));
  ALL = d.ok ? d.trophies : [];
  if (d.errorCount) toast(`${d.errorCount} juego(s) no se pudieron cargar: ${(d.errors || [])[0] || ''}`, 6000);
  return ALL;
}

async function renderTrophies(reload = true) {
  if (reload) await loadTrophies();
  bindTrophyInputs();
  COVERS = libCoverMap(G);
  if (TR.view === 'all') return renderAllView();
  if (TR.view === 'time') return renderTimelineView();
  return renderGamesView();
}

const VIEWS = { games: ['trGamesView', 'trTabGames'], time: ['trTimeView', 'trTabTime'], all: ['trAllView', 'trTabAll'] };

function trView(v) {
  TR.view = VIEWS[v] ? v : 'games';
  Object.entries(VIEWS).forEach(([k, [view, tab]]) => {
    const on = k === TR.view;
    $(view).classList.toggle('hidden', !on);
    const b = $(tab); if (b) { b.classList.toggle('on', on); b.setAttribute('aria-selected', on); }
  });
  renderTrophies(false);
}

/** Capturar según la vista en la que estás. */
function trCapture() {
  openCapture({ games: 'games', time: 'timeline', all: 'rare' }[TR.view] || 'games');
}

/* ── Vista "Juegos" ─────────────────────────────────────────────────────── */

function renderGamesView() {
  const all = trophyList(STORE, G, PREFS);
  CLICK = [];
  const vis = all.filter(t => !isHidden(t, PREFS));
  const st = trophyStats(vis);
  const nHidden = all.length - vis.length;
  const hiddenMode = TR.kind === 'hidden';

  $('trStats').innerHTML = all.length
    ? tile(st.platinum, 'Platinos', 'plat') + tile(st.complete, 'Al 100 %', 'full')
      + (st.doneMin ? tile(esc(fmtPlayHours(st.doneMin / 60)), `Jugadas en ${st.doneWithMin} completado${st.doneWithMin !== 1 ? 's' : ''}`, 'hours') : '')
      + (st.near ? tile(st.near, 'Te falta poco', 'near') : '') + tile(vis.length, 'Juegos con logros')
    : '';

  // Filtros: cada botón dice cuántos juegos verías al pulsarlo
  const countKind = k => filterTrophies(all, { ...TR, kind: k }, PREFS).length;
  const countSrc = s => filterTrophies(all, { ...TR, src: s }, PREFS).length;
  const kinds = [['done', 'Completados'], ['platinum', 'Platinos'], ['complete', '100 %'],
    ['near', 'Te falta poco'], ['progress', 'En progreso'], ['all', 'Todos']];
  const srcs = SRC_ORDER.filter(s => all.some(t => srcsOf(t).includes(s)));
  const srcCounts = srcs.map(s => [s, countSrc(s)]).filter(([s, n]) => n || TR.src === s);
  const dirty = TR.kind !== DEF.kind || TR.src || TR.q;
  $('trFilters').innerHTML = hiddenMode
    ? `<div class="tr-banner">${icon('ban')} Descartados (${nHidden}): juegos que marcaste como «no lo voy a completar». No salen en las listas ni en «Te falta poco». Abre uno para devolverlo a la lista.
        <button class="btn btn-ghost btn-sm" data-action="trSet:kind:done">Volver</button></div>`
    : filterRow('Mostrar', kinds.map(([v, l]) => chipBtn(`trSet:kind:${v}`, TR.kind === v, l, countKind(v))).join(''))
      + filterRow('Plataforma', srcCounts.length > 1 || TR.src
        ? chipBtn('trSet:src:', !TR.src, 'Todas', countSrc('')) + srcCounts.map(([s, n]) => chipBtn(`trSet:src:${s}`, TR.src === s, SRC_LABEL[s], n)).join('')
        : '');
  const gb = $('trGroupBtn');
  if (gb) { gb.classList.toggle('on', TR.group); gb.setAttribute('aria-pressed', TR.group); }

  const synced = SYNCED.filter(s => STORE[s]);
  $('trSynced').innerHTML = (synced.length ? 'Sincronizado: ' + synced.map(s =>
    `${esc(SRC_LABEL[s])} ${new Date(STORE[s].syncedAt * 1000).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' })}`).join(' · ') : '')
    + (dirty && !hiddenMode ? ` <button class="link-btn" data-action="trReset">Quitar filtros</button>` : '')
    + (nHidden && !hiddenMode ? ` <button class="link-btn" data-action="trSet:kind:hidden" title="Juegos que marcaste como «no lo voy a completar»">Descartados (${nHidden})</button>` : '');

  // Aviso: los que tienes casi
  const near = nearList(all, PREFS).filter(t => !TR.src || t.src === TR.src);
  const showNear = !hiddenMode && TR.kind !== 'near' && !TR.q && near.length;
  $('trNear').innerHTML = showNear ? `<div class="tr-near">
      <div class="tr-near-hdr">${icon('trophy')} Te falta poco <span>${near.length} juego${near.length !== 1 ? 's' : ''} al ${NEAR_PCT} % o más, o con ${NEAR_LEFT} logros o menos por sacar</span>
        ${near.length > 6 ? `<button class="link-btn" data-action="trSet:kind:near">Ver todos</button>` : ''}</div>
      <div class="tr-near-row">${near.slice(0, 6).map(nearCardHTML).join('')}</div></div>` : '';

  const list = filterTrophies(all, TR, PREFS);
  // Siguientes trofeos: de los que te falta poco o, con «En progreso», de esos
  const nextFor = hiddenMode || TR.q ? []
    : TR.kind === 'progress' ? list.slice(0, NEXT_MAX)
    : near.slice(0, TR.kind === 'near' ? NEXT_MAX : 6);
  renderNextBlock(nextFor);
  const groups = TR.group ? groupBySrc(list) : [['', list]];
  const grid = $('trGrid');
  if (!all.length) {
    grid.innerHTML = `<div class="up-empty">Aún no hay trofeos. Conecta una plataforma o marca un juego como
      Platino / 100 % en su ficha. <button class="btn btn-primary btn-sm" data-action="openAchModal" style="margin-left:8px">Conectar plataformas</button></div>`;
  } else if (!list.length) {
    grid.innerHTML = `<div class="up-empty">Nada con estos filtros. <button class="link-btn" data-action="trReset">Quitar filtros</button></div>`;
  } else {
    grid.innerHTML = groups.map(([src, l]) =>
      (src ? `<div class="tr-group-hdr">${esc(SRC_LABEL[src] || src)} <span class="section-count">${l.length}</span></div>` : '')
      + `<div class="tr-grid">${l.map(cardHTML).join('')}</div>`).join('');
  }
  fallbackImgs($('trGamesView'));
}

/** Etiquetas de plataforma: una, o todas las del juego si se unió de varias. */
const srcTags = t => (srcsOf(t).length > 1
  ? `<span class="tr-srcs">${srcsOf(t).map(s => srcTag(s, 'static')).join('')}</span>` : srcTag(t.src));

function cardHTML(t) {
  const meta = (t.manual ? 'A mano'
    : isNear(t) ? leftLabel(t)
    : t.total ? `${t.earned}/${t.total}` : `${t.pct} %`)
    + (t.min > 0 ? ` · ${fmtPlayHours(t.min / 60)}` : '');
  const day = t.last && !isNaN(new Date(t.last))
    ? new Date(t.last).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: '2-digit' }) : '';
  const cv = coverFor(t, COVERS);
  return `<button type="button" class="tr-card${isDone(t) ? ' done' : ''}${isNear(t) ? ' near' : ''}${isHidden(t, PREFS) ? ' hid' : ''}" data-action="${clickable(t)}" aria-label="${esc(t.name)}: ver trofeos">
    <div class="tr-media">
      ${cv.src ? `<img class="tr-img" src="${esc(cv.src)}"${cv.fb ? ` data-fb="${esc(cv.fb)}"` : ''} alt="" loading="lazy" decoding="async">`
               : `<div class="tr-img tr-ph">${icon('trophy', 'ic-lg')}</div>`}
      ${badgeHTML(t)}${srcTags(t)}
    </div>
    <div class="tr-body">
      <div class="tr-name" title="${esc(t.name)}">${esc(t.name)}</div>
      <div class="tr-bar"><i style="width:${Math.max(0, Math.min(100, t.pct))}%"></i></div>
      <div class="tr-meta"><span>${esc(meta)}</span><span>${esc(day)}</span></div>
    </div>
  </button>`;
}

function nearCardHTML(t) {
  const cv = coverFor(t, COVERS);
  const n = remaining(t);
  return `<button type="button" class="tr-ncard" data-action="${clickable(t)}" title="${esc(t.name)}">
    <div class="tr-media">${cv.src ? `<img class="tr-img" src="${esc(cv.src)}"${cv.fb ? ` data-fb="${esc(cv.fb)}"` : ''} alt="" loading="lazy">`
      : `<div class="tr-img tr-ph">${icon('trophy')}</div>`}</div>
    <div class="tr-ntxt">
      <div class="tr-name">${esc(t.name)}</div>
      <div class="tr-bar"><i style="width:${nearPct(t)}%"></i></div>
      <div class="tr-meta"><span><b>${esc(leftLabel(t))}</b>${goalOf(t) ? '' : ` ${n === 1 ? 'logro' : 'logros'}`}</span><span>${nearPct(t)} %</span></div>
      <div class="tr-meta">${srcTag(t.src, 'static')}</div>
    </div>
  </button>`;
}

/* ── Siguientes trofeos ─────────────────────────────────────────────────── */

const NEXT_OPTS = [1, 3, 5, 10];
const NEXT_MAX = 12;               // juegos como mucho en el bloque
const _ls = typeof localStorage !== 'undefined' ? localStorage : null;
let NEXT_N = (() => { const v = _ls && _ls.getItem('gt_trNext'); return v == null ? 5 : Math.max(0, parseInt(v, 10) || 0); })();
let NEXT_GAMES = [];

/** Cuántos ver por juego (0 = ocultar el bloque). Se recuerda. */
function trNextN(n) {
  NEXT_N = Math.max(0, parseInt(n, 10) || 0);
  if (_ls) _ls.setItem('gt_trNext', String(NEXT_N));
  renderNextBlock(NEXT_GAMES);
}

function nextRowHTML(x) {
  return `<div class="tr-next-row">
    ${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy">` : `<div class="trd-ph">${icon('trophy')}</div>`}
    <div class="tr-next-txt">
      <div class="tr-next-name">${x.type ? `<span class="ta-type t-${esc(x.type)}" title="${esc(TYPE_LABEL[x.type] || '')}"></span> ` : ''}${esc(x.name)}</div>
      ${x.desc ? `<div class="tr-next-desc" title="${esc(x.desc)}">${esc(x.desc)}</div>` : ''}
    </div>
    ${x.rarity != null ? `<span class="tr-next-rar" title="Porcentaje de jugadores que lo tienen">${fmtPct(x.rarity)}</span>` : ''}
  </div>`;
}

function renderNextBlock(games) {
  NEXT_GAMES = games || [];
  const box = $('trNext');
  if (!box) return;
  if (!NEXT_GAMES.length) { box.innerHTML = ''; return; }
  const chips = `<div class="df-opts">${NEXT_OPTS.map(n => chipBtn(`trNextN:${n}`, NEXT_N === n, String(n))).join('')}
    ${chipBtn('trNextN:0', NEXT_N === 0, NEXT_N === 0 ? 'Oculto' : 'Ocultar')}</div>`;
  const hdr = `<div class="tr-next-hdr">${icon('target')} Siguientes trofeos
      <span>${NEXT_N ? `los ${NEXT_N === 1 ? 'más fácil' : `${NEXT_N} más fáciles`} que te faltan en cada juego (los que más jugadores tienen)` : 'oculto: elige cuántos ver'}</span>${chips}</div>`;
  if (!NEXT_N) { box.innerHTML = `<div class="tr-next">${hdr}</div>`; return; }
  if (!ALL) {
    box.innerHTML = `<div class="tr-next">${hdr}<div class="ach-msg">${icon('refresh')} Cargando tus trofeos pendientes… la primera vez tarda unos segundos.</div></div>`;
    const want = NEXT_GAMES;
    loadAll().then(() => { if (TR.view === 'games' && NEXT_GAMES === want) renderNextBlock(want); });
    return;
  }
  const rows = nextTrophies(ALL, NEXT_GAMES, NEXT_N);
  if (!rows.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<div class="tr-next">${hdr}<div class="tr-next-grid">${rows.map(({ t, items, left }) => {
    const cv = coverFor(t, COVERS);
    return `<div class="tr-next-game">
      <button type="button" class="tr-next-ghdr" data-action="${clickable(t)}" title="Ver todos sus trofeos">
        ${cv.src ? `<img src="${esc(cv.src)}"${cv.fb ? ` data-fb="${esc(cv.fb)}"` : ''} alt="" loading="lazy">` : `<span class="trd-ph">${icon('trophy')}</span>`}
        <span style="min-width:0"><b>${esc(t.name)}</b><small>${srcTag(t.src, 'static')} ${esc(leftLabel(t))} · ${nearPct(t)} %</small></span>
      </button>
      ${items.map(nextRowHTML).join('')}
      ${left > items.length ? `<button class="link-btn" data-action="${clickable(t)}" style="font-size:0.75rem;margin-top:4px">y ${left - items.length} más…</button>` : ''}
    </div>`;
  }).join('')}</div></div>`;
  fallbackImgs(box);
}

let _bound = false;
function bindTrophyInputs() {
  if (_bound) return;
  const q = $('trSearch'), s = $('trSort'), aq = $('taSearch'), as = $('taSort');
  if (!q || !s || !aq || !as) return;
  _bound = true;
  q.addEventListener('input', debounce(() => { TR.q = q.value.trim(); renderGamesView(); }, 200));
  s.addEventListener('change', () => { TR.sort = s.value; renderGamesView(); });
  aq.addEventListener('input', debounce(() => { TA.q = aq.value.trim(); TA.limit = 150; renderAllView(); }, 200));
  as.addEventListener('change', () => { TA.sort = as.value; TA.limit = 150; renderAllView(); });
}

function trSet(key, val) {
  TR[key] = val || '';
  renderGamesView();
}

function trReset() {
  Object.assign(TR, DEF);
  const q = $('trSearch'); if (q) q.value = '';
  renderGamesView();
}

function trToggleGroup() {
  TR.group = !TR.group;
  localStorage.setItem('gt_trGroup', TR.group ? '1' : '0');
  renderGamesView();
}

/* ── Vista "Línea de tiempo" ────────────────────────────────────────────── */

async function renderTimelineView() {
  const list = trophyList(STORE, G, PREFS);
  CLICK = [];
  const box = $('tlList');
  if (!list.some(isDone)) {
    $('tlStats').innerHTML = ''; $('tlFilters').innerHTML = '';
    box.innerHTML = '<div class="up-empty">Cuando completes un juego (platino o 100 %) aparecerá aquí, en la fecha en que lo lograste.</div>';
    return;
  }
  if (!ALL && SYNCED.some(s => STORE[s])) {
    box.innerHTML = `<div class="ach-msg">${icon('refresh')} Buscando la fecha de cada platino… la primera vez tarda unos segundos.</div>`;
    await loadAll();
    if (TR.view !== 'time') return;
  }
  const base = platinumTimeline(list, ALL, PREFS);
  const entries = platinumTimeline(list, ALL, PREFS, TL);
  const thisYear = new Date().getFullYear();
  const inYear = base.filter(e => yearOf(e.at) === thisYear);
  $('tlStats').innerHTML = tile(base.filter(e => e.t.platinum).length, 'Platinos', 'plat')
    + tile(base.filter(e => !e.t.platinum).length, 'Al 100 %', 'full')
    + tile(inYear.length, `En ${thisYear}`);

  const cnt = st => platinumTimeline(list, ALL, PREFS, { ...TL, ...st }).length;
  const srcs = SRC_ORDER.filter(s => base.some(e => srcsOf(e.t).includes(s)));
  $('tlFilters').innerHTML =
    filterRow('Mostrar', [['', 'Todos'], ['platinum', 'Platinos'], ['complete', '100 %']]
      .map(([v, l]) => chipBtn(`tlSet:only:${v}`, TL.only === v, l, cnt({ only: v }))).join(''))
    + filterRow('Plataforma', srcs.length > 1
      ? chipBtn('tlSet:src:', !TL.src, 'Todas', cnt({ src: '' })) + srcs.map(s => chipBtn(`tlSet:src:${s}`, TL.src === s, SRC_LABEL[s], cnt({ src: s }))).join('')
      : '');

  if (!entries.length) { box.innerHTML = '<div class="up-empty">Nada con estos filtros.</div>'; return; }
  const { rows, noDate } = timelineGrid(entries);
  const now = new Date();
  const head = `<div class="tlv-hdr"><span></span>${MONTHS.map(m => `<span>${esc(m.slice(0, 3))}</span>`).join('')}<span>Año</span></div>`;
  const body = rows.map(r => `<div class="tlv-row${r.n ? '' : ' empty'}">
      <b class="tlv-y">${r.year}</b>
      ${r.months.map((es, m) => {
        const future = r.year > now.getFullYear() || (r.year === now.getFullYear() && m > now.getMonth());
        const cur = r.year === now.getFullYear() && m === now.getMonth();
        return `<div class="tlv-cell${future ? ' future' : ''}${cur ? ' now' : ''}${es.length ? ' has' : ''}">${es.map(tlItemHTML).join('')}</div>`;
      }).join('')}
      <div class="tlv-sum">${r.n
        ? `<b>${r.n}</b> completado${r.n !== 1 ? 's' : ''}<span>${r.plat} platino${r.plat !== 1 ? 's' : ''}${r.min > 0 ? ` · ${esc(fmtPlayHours(r.min / 60))}` : ''}</span>`
        : '<span>ninguno</span>'}</div>
    </div>`).join('');
  box.innerHTML = `<div class="tlv"><div class="tlv-grid">${head}${body}</div></div>`
    + (noDate.length ? `<div class="tlv-nodate"><span>Sin fecha</span>${noDate.map(tlItemHTML).join('')}</div>` : '')
    + '<p class="ach-note">Borde dorado: platino · azul: 100 %. Pasa el ratón por una carátula para ver el juego y la fecha; púlsala para ver sus trofeos.</p>';
  fallbackImgs(box);
}

/** Vitrina año × mes: una fila por año (del más reciente al más antiguo, sin
    saltarse los años vacíos) con 12 meses, y lo que no tiene fecha aparte. Pura. */
function timelineGrid(entries) {
  const years = new Map(), noDate = [];
  const row = y => {
    if (!years.has(y)) years.set(y, { year: y, months: Array.from({ length: 12 }, () => []), n: 0, plat: 0, min: 0 });
    return years.get(y);
  };
  (entries || []).forEach(e => {
    const d = e.at ? new Date(e.at) : null;
    if (!d || isNaN(d)) { noDate.push(e); return; }
    const r = row(d.getFullYear());
    r.months[d.getMonth()].push(e);
    r.n++;
    if (e.t.platinum) r.plat++;
    r.min += e.t.min || 0;
  });
  const ys = [...years.keys()];
  if (ys.length) for (let y = Math.min(...ys); y <= Math.max(...ys); y++) row(y);
  const rows = [...years.values()].sort((a, b) => b.year - a.year);
  rows.forEach(r => r.months.forEach(m => m.sort((a, b) => String(a.at).localeCompare(String(b.at)))));
  return { rows, noDate };
}

function tlItemHTML({ t, at }) {
  const d = at ? new Date(at) : null;
  const day = d && !isNaN(d) ? d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : 'sin fecha';
  const cv = coverFor(t, COVERS);
  const what = t.platinum ? 'Platino' : '100 %';
  const tip = `${t.name}\n${what} · ${day}${t.min > 0 ? ` · ${fmtPlayHours(t.min / 60)}` : ''}${t.manual ? ' (fecha en que lo terminaste)' : ''}`;
  return `<button type="button" class="tlv-item${t.platinum ? ' plat' : ' full'}" data-action="${clickable(t)}" title="${esc(tip)}" aria-label="${esc(`${t.name}: ${what}, ${day}`)}">
    ${cv.src ? `<img src="${esc(cv.src)}"${cv.fb ? ` data-fb="${esc(cv.fb)}"` : ''} alt="" loading="lazy">` : `<span class="trd-ph">${icon('trophy')}</span>`}
  </button>`;
}

function tlSet(key, val) {
  TL[key] = val || '';
  renderTimelineView();
}

/* ── Detalle de un juego (clic en una tarjeta) ──────────────────────────── */

function trophyRowHTML(x, opts = {}) {
  const typeCls = x.type ? ' t-' + esc(x.type) : '';
  const pick = opts.pickable
    ? `<button class="trd-pick${opts.chosen ? ' on' : ''}" data-action="trPick:${opts.idx}" title="Usar como trofeo representativo">${icon('star')} ${opts.chosen ? 'Elegido' : 'Elegir'}</button>` : '';
  return `<div class="trd-row${x.earned ? ' got' : ''}${opts.big ? ' big' : ''}${typeCls}">
    ${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy">` : `<div class="trd-ph">${icon('trophy')}</div>`}
    <div class="trd-txt">
      <div class="trd-name">${x.type ? `<span class="ta-type t-${esc(x.type)}" title="${esc(TYPE_LABEL[x.type] || '')}"></span> ` : ''}${esc(x.name)}</div>
      ${x.desc ? `<div class="trd-desc">${esc(x.desc)}</div>` : ''}
      <div class="trd-meta">${x.earned ? `${icon('check')} ${esc(fmtDay(x.at) || 'Conseguido')}` : 'Sin conseguir'}${x.rarity != null ? ` · ${fmtPct(x.rarity)} de jugadores` : ''}${opts.grp ? ` · <span class="trd-grp" title="${esc(opts.grp)}">${esc(opts.grp)}</span>` : ''}</div>
    </div>${pick}
  </div>`;
}

const linkBtn = (href) => href
  ? `<a class="btn btn-ghost btn-sm" href="${esc(href)}" target="_blank" rel="noopener">${icon('external')} Ver todos los trofeos</a>` : '';

function hideBtn(t) {
  const hid = isHidden(t, PREFS);
  return `<button class="btn btn-ghost btn-sm" data-action="trHide:${hid ? 0 : 1}">${icon(hid ? 'eye' : 'ban')} ${hid ? 'Volver a la lista' : 'No lo voy a completar'}</button>`;
}

/* ── Vincular a mano con un juego de la biblioteca ──────────────────────── */

const linkWords = s => looseName(s).split(' ').filter(w => w.length > 1 || /\d/.test(w));

/** Juegos de la biblioteca para vincular con un título sincronizado. Con
    búsqueda: los que tienen todas las palabras (o su comienzo). Sin ella: los
    que comparten al menos dos palabras con el nombre de la cuenta. Pura. */
function linkCandidates(t, games, q = '', n = 8) {
  const want = linkWords(q || t.name);
  if (!want.length) return [];
  const need = q ? want.length : Math.min(2, want.length);
  return (games || []).map(g => {
    const have = linkWords(g.name);
    const hits = want.filter(w => have.some(h => (q ? h.startsWith(w) : h === w))).length;
    return { g, hits, fit: platformFits(t.src, g.platform) ? 1 : 0 };
  }).filter(x => x.hits >= need)
    .sort((a, b) => b.hits - a.hits || b.fit - a.fit || a.g.name.localeCompare(b.g.name))
    .slice(0, n).map(x => x.g);
}

const linkedGame = part => {
  const id = (PREFS[prefKey(part)] || {}).lib;
  return id ? G.find(g => String(g.id) === String(id)) || null : null;
};

/** Botón del modal: vincular (si el juego no se encontró solo) o desvincular. */
function libLinkBtn(t, part) {
  if (part.manual) return '';
  const g = linkedGame(part);
  if (g) return `<button class="btn btn-ghost btn-sm" data-action="trUnlink" title="Vuelve a buscarse sólo por el nombre">${icon('x')} Desvincular de «${esc(g.name)}»</button>`;
  if (t.gameId) return '';
  return `<button class="btn btn-ghost btn-sm" data-action="trLinkOpen" title="Para cuando el nombre de la cuenta no se parece al de tu biblioteca">${icon('link')} Vincular con juego de la biblioteca</button>`;
}

let LINK_RES = [];

function linkBoxHTML() {
  if (!DETAIL || !DETAIL.linking) return '';
  return `<div class="trd-link">
      <div class="form-label">¿Qué juego de tu biblioteca es «${esc(DETAIL.part.name)}»?</div>
      <input class="form-input" id="trLinkQ" type="search" placeholder="Busca en tu biblioteca…" autocomplete="off">
      <div class="trd-link-res" id="trLinkRes"></div>
      <p class="ach-note">Se guarda en tus preferencias de Trofeos; la biblioteca no cambia.
        <button class="link-btn" data-action="trLinkClose">Cancelar</button></p>
    </div>`;
}

function renderLinkResults() {
  const box = $('trLinkRes');
  if (!box || !DETAIL) return;
  LINK_RES = linkCandidates(DETAIL.part, G, DETAIL.linkQ || '');
  box.innerHTML = LINK_RES.length
    ? LINK_RES.map((g, i) => {
      const c = coverOf(g);
      return `<button type="button" class="trd-link-opt" data-action="trLinkPick:${i}">
        ${c ? `<img src="${esc(c)}" alt="" loading="lazy">` : `<span class="trd-ph">${icon('gamepad')}</span>`}
        <span>${esc(g.name)}</span><span class="sd-match">${esc(PLATFORM_LABELS[g.platform] || '')}</span></button>`;
    }).join('')
    : `<p class="ach-note">${DETAIL.linkQ ? 'Nada con ese nombre en tu biblioteca.' : 'Escribe el nombre con el que lo tienes en la biblioteca.'}</p>`;
}

function bindLinkBox() {
  const q = $('trLinkQ');
  if (!q) return;
  q.value = DETAIL.linkQ || '';
  q.addEventListener('input', debounce(() => { if (DETAIL) { DETAIL.linkQ = q.value.trim(); renderLinkResults(); } }, 150));
  renderLinkResults();
}

function trLinkOpen() {
  if (!DETAIL) return;
  DETAIL.linking = true;
  DETAIL.linkQ = '';
  renderTrophyModal();
  const q = $('trLinkQ');
  if (q) q.focus();
}

function trLinkClose() {
  if (!DETAIL) return;
  DETAIL.linking = false;
  renderTrophyModal();
}

/** Tras vincular/desvincular: repinta todo y vuelve a abrir el juego ya unido (o separado). */
async function afterLinkChange(part) {
  renderTrophies(false);
  afterSync();                       // Revisar y horas jugadas también usan el vínculo
  const t = trophyList(STORE, G, PREFS).find(x => partsOf(x).some(p => p.src === part.src && p.id === part.id));
  if (!t) { closeModal('trModal'); return; }
  $('trModalTitle').textContent = t.name;
  await showPart(t, partsOf(t).find(p => p.src === part.src && p.id === part.id) || t);
}

async function trLinkPick(i) {
  const g = LINK_RES[+i];
  if (!DETAIL || !g) return;
  const part = DETAIL.part;
  if (await savePref(part, { lib: g.id })) {
    toast(`«${part.name}» vinculado con «${g.name}»`);
    await afterLinkChange(part);
  }
}

async function trUnlink() {
  if (!DETAIL) return;
  const part = DETAIL.part;
  if (await savePref(part, { lib: null })) {
    toast('Desvinculado: vuelve a buscarse por el nombre');
    await afterLinkChange(part);
  }
}

async function openTrophy(i) {
  const t = CLICK[+i];
  if (!t) return;
  $('trModalTitle').textContent = t.name;
  openModal('trModal');
  // Juego unido de varias plataformas: se enseñan los trofeos de la primera sincronizada
  await showPart(t, partsOf(t).find(x => !x.manual) || t);
}

/** Carga (o cambia a) los trofeos de una de las plataformas del juego abierto. */
async function showPart(t, part) {
  DETAIL = { t, part, trophies: null, link: externalLink(part) };
  renderTrophyModal();
  if (part.manual) return;
  const d = await apiPost('/api/trophies/detail', { src: part.src, id: part.id }).catch(() => ({ ok: false, error: 'Sin conexión con el servidor.' }));
  if (!DETAIL || DETAIL.part !== part) return;         // se abrió otro mientras tanto
  if (!d.ok) { DETAIL.error = d.error; }
  else { DETAIL.trophies = d.trophies; DETAIL.link = d.link || DETAIL.link; }
  renderTrophyModal();
}

function trPart(j) {
  if (!DETAIL) return;
  const part = partsOf(DETAIL.t)[+j];
  if (part && part !== DETAIL.part) showPart(DETAIL.t, part);
}

/** Bloque de horas y, si el juego se unió de varias plataformas, una fila por cada una. */
function partsHTML(t, shown) {
  const parts = partsOf(t);
  const by = Object.entries(t.minBy || {}).filter(([, m]) => m > 0);
  const hours = by.length
    ? `<div class="trd-hours">${icon('clock')} <b>${esc(fmtPlayHours(t.min / 60))}</b> jugadas${by.length > 1
        ? ` <span>(${by.map(([k, m]) => `${esc(minLabel(k))} ${esc(fmtPlayHours(m / 60))}`).join(' · ')})</span>` : by[0][0].startsWith('lib:') ? ' <span>(a mano)</span>' : ` <span>(${esc(minLabel(by[0][0]))})</span>`}</div>`
    : (t.gameId ? `<p class="ach-note">Sin horas: ninguna cuenta las da. Ponlas en «Horas jugadas» de la ficha.</p>` : '');
  if (parts.length < 2) return hours;
  return hours + `<div class="form-label">Unido de ${parts.length} plataformas</div><div class="trd-parts">`
    + parts.map((p, j) => `<div class="trd-part${p === shown ? ' on' : ''}">
        ${srcTag(p.src, 'static')}${badgeHTML(p, 'static')}
        <span class="trd-part-sum">${p.manual ? 'Marcado a mano' : `${p.total ? `${p.earned}/${p.total} · ` : ''}${p.pct} %`}</span>
        ${!p.manual && p !== shown ? `<button class="link-btn" data-action="trPart:${j}">Ver trofeos</button>` : ''}
      </div>`).join('') + '</div>';
}

function renderTrophyModal() {
  if (!DETAIL) return;
  const { t, part, trophies, link, error } = DETAIL;
  const body = $('trModalBody');
  let html = `<div class="trd-head">${badgeHTML(part, 'static')}${srcTag(part.src, 'static')}
    ${part.manual ? '' : `<span class="trd-sum">${part.total ? `${part.earned}/${part.total} · ` : ''}${part.pct} %${isNear(part) ? ` · ${esc(leftLabel(part, true))}` : ''}</span>`}</div>`
    + partsHTML(t, part);
  const fichaBtn = t.gameId ? `<button class="btn btn-${part.manual ? 'primary' : 'ghost'} btn-sm" data-action="openGameFromTrophy:${esc(t.gameId)}">${icon('eye')} Abrir ficha</button>` : '';

  if (part.manual) {
    html += `<p class="ach-note">Marcado a mano en tu biblioteca.${part.src === 'epic' || part.src === 'gplay'
      ? ` ${esc(SRC_LABEL[part.src])} no permite consultar tus logros desde fuera, así que el detalle se ve en su web.` : ''}</p>
      <div class="trd-actions">
        ${fichaBtn}
        ${linkBtn(link)} ${hideBtn(t)}
      </div>`;
    body.innerHTML = html;
    return;
  }
  if (error) {
    body.innerHTML = html + `<div class="ach-msg ach-err">${icon('alert')} ${esc(error)}</div><div class="trd-actions">${fichaBtn} ${libLinkBtn(t, part)} ${linkBtn(link)} ${hideBtn(t)}</div>${linkBoxHTML()}`;
    bindLinkBox();
    return;
  }
  if (!trophies) {
    body.innerHTML = html + `<div class="ach-msg">${icon('refresh')} Cargando trofeos…</div>`;
    return;
  }

  const chosen = (PREFS[prefKey(part)] || {}).key || null;
  const key = keyTrophy(trophies, chosen);
  const isChosen = !!(key && chosen && String(key.tid) === String(chosen));
  const label = !key ? '' : isChosen ? 'Trofeo representativo (elegido por ti)'
    : key.type === 'platinum' ? 'Trofeo de platino'
    : isDone(part) ? 'Trofeo representativo (automático: el último conseguido)' : 'Último conseguido';
  // Juego base / DLC: al abrir uno sin completar se ve sólo el juego base
  // (lo que pide el platino); se puede cambiar a cualquier grupo o a «Todo».
  const groups = trophyGroups(trophies, part.groups);
  if (DETAIL.grp === undefined) DETAIL.grp = groups.length && goalOf({ ...part, groups }) ? BASE_GROUP : '';
  if (DETAIL.grp && !groups.some(g => g.id === DETAIL.grp)) DETAIL.grp = '';
  const grpName = new Map(groups.map(g => [g.id, g.name]));
  const shown = DETAIL.grp ? trophies.filter(x => (x.group || BASE_GROUP) === DETAIL.grp) : trophies;
  // Igual que en «Todos los trofeos»: Conseguidos / Pendientes / Todos.
  // Completado → conseguidos; en progreso → lo que te falta.
  const got = shown.filter(x => x.earned).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  const no = shown.filter(x => !x.earned).sort((a, b) => (b.rarity ?? -1) - (a.rarity ?? -1));   // los más fáciles primero
  if (!DETAIL.tab) DETAIL.tab = isDone(part) || !no.length ? 'got' : 'no';
  const tab = DETAIL.tab;
  const list = tab === 'got' ? got : tab === 'no' ? no : got.concat(no);
  html += `${key ? `<div class="form-label" style="display:flex;align-items:center">${esc(label)}
      ${isChosen ? '<button class="btn btn-ghost btn-sm" data-action="trPick:" style="margin-left:auto">Volver al automático</button>' : ''}</div>
      ${trophyRowHTML(key, { big: true })}` : '<p class="ach-note">Aún no tienes ninguno.</p>'}
    ${key && !isChosen && key.type !== 'platinum' && isDone(part) ? '<p class="ach-note">¿No es el que representa el final? En «Conseguidos» pulsa <b>Elegir</b> en el que quieras.</p>' : ''}
    <div class="trd-actions">
      ${fichaBtn} ${libLinkBtn(t, part)} ${linkBtn(link)} ${hideBtn(t)}
    </div>
    ${linkBoxHTML()}
    ${groupsHTML(groups, DETAIL.grp)}
    <div class="df-opts ta-gtabs">
      ${chipBtn('trTab:got', tab === 'got', 'Conseguidos', got.length)}
      ${chipBtn('trTab:no', tab === 'no', 'Pendientes', no.length)}
      ${chipBtn('trTab:all', tab === 'all', 'Todos', shown.length)}
    </div>
    <div class="trd-list ta-glist${tab === 'no' ? ' only-no' : ''}" id="trdList">${list.length ? list.map(x =>
      trophyRowHTML(x, { pickable: x.earned, idx: trophies.indexOf(x),
                         chosen: isChosen && String(x.tid) === String(chosen),
                         grp: !DETAIL.grp && groups.length ? grpName.get(x.group || BASE_GROUP) : '' })).join('')
      : `<p class="ach-note">${tab === 'no' ? '¡No te falta ninguno!' : 'Aún no tienes ninguno.'}</p>`}</div>`;
  const scroll = $('trdList') && !DETAIL.tabChanged ? $('trdList').scrollTop : 0;
  DETAIL.tabChanged = false;
  body.innerHTML = html;
  if ($('trdList')) $('trdList').scrollTop = scroll;
  bindLinkBox();
  fallbackImgs(body);
}

function trToggleAll() {
  const l = $('trdList');
  if (l) l.classList.toggle('hidden');
}

/** Grupos de la lista de trofeos de un juego (juego base primero), con su
    nombre (de la sincronización) y cuántos llevas. [] si no tiene DLC. Pura. */
function trophyGroups(trophies, named = []) {
  const by = new Map();
  (trophies || []).forEach(x => {
    const id = x.group || BASE_GROUP;
    if (!by.has(id)) by.set(id, { id, earned: 0, total: 0, plat: false, platGot: false });
    const g = by.get(id);
    g.total++;
    if (x.earned) g.earned++;
    if (x.type === 'platinum') { g.plat = true; g.platGot = !!x.earned; }
  });
  if (by.size < 2) return [];
  const names = new Map((named || []).map(g => [g.id, g.name]));
  return [...by.values()]
    .sort((a, b) => (a.id === BASE_GROUP ? -1 : b.id === BASE_GROUP ? 1 : a.id.localeCompare(b.id)))
    .map((g, i) => ({ ...g, name: g.id === BASE_GROUP ? 'Juego base' : names.get(g.id) || `Contenido extra ${i}` }));
}

/** Tarjetas de «Contenido»: una por grupo; pulsar filtra la lista (otra vez, quita el filtro). */
function groupsHTML(groups, sel, action = 'trGroup') {
  if (!groups.length) return '';
  const all = groups.reduce((a, g) => ({ earned: a.earned + g.earned, total: a.total + g.total }), { earned: 0, total: 0 });
  const card = (id, name, g, extra = '') => {
    const pct = g.total ? Math.round(g.earned * 100 / g.total) : 0;
    const done = g.total > 0 && g.earned >= g.total;
    const forPlat = g.plat && !g.platGot ? g.total - g.earned - 1 : 0;
    const note = done ? 'completo' : forPlat > 0 ? `faltan ${forPlat} para el platino`
      : g.platGot ? 'platino conseguido' : `faltan ${g.total - g.earned}`;
    return `<button type="button" class="trd-group${sel === id ? ' on' : ''}${done || g.platGot ? ' done' : ''}${extra}" data-action="${action}:${esc(id)}" aria-pressed="${sel === id}">
      <span class="trd-group-name" title="${esc(name)}">${esc(name)}</span>
      <span class="trd-group-sum">${g.earned}/${g.total} · ${esc(note)}</span>
      <span class="tr-bar"><i style="width:${pct}%"></i></span></button>`;
  };
  return `<div class="form-label">Contenido · toca uno para ver sólo sus trofeos</div><div class="trd-groups">`
    + groups.map(g => card(g.id, g.name, g, g.id === BASE_GROUP ? ' base' : '')).join('')
    + card('', 'Todo (con DLC y extras)', all) + '</div>';
}

/** Filtra la lista del modal por grupo ('' = todos). */
function trGroup(id) {
  if (!DETAIL) return;
  DETAIL.grp = id || '';
  DETAIL.tabChanged = true;
  renderTrophyModal();
}

/** Pestaña de la lista del modal: Conseguidos / Pendientes / Todos. */
function trTab(tab) {
  if (!DETAIL) return;
  DETAIL.tab = ['got', 'no', 'all'].includes(tab) ? tab : 'got';
  DETAIL.tabChanged = true;
  renderTrophyModal();
}

async function savePref(t, changes) {
  const d = await apiPost('/api/trophies/prefs', { key: prefKey(t), ...changes }).catch(() => ({}));
  if (!d.ok) { toast('No se pudo guardar: ' + (d.error || 'sin conexión')); return false; }
  PREFS = d.prefs || {};
  return true;
}

/** Elige (por su posición; vacío = quitar) el trofeo representativo del juego abierto. */
async function trPick(idx) {
  if (!DETAIL || !DETAIL.trophies) return;
  const x = idx === '' || idx == null ? null : DETAIL.trophies[+idx];
  const tid = x ? x.tid : null;
  if (await savePref(DETAIL.part, { keyTrophy: tid })) {
    toast(tid ? `«${x.name}» será el trofeo representativo` : 'Vuelve a ser automático');
    renderTrophyModal();
  }
}

async function trHide(flag) {
  if (!DETAIL) return;
  const hide = flag === '1' || flag === 1;
  if (await savePref(DETAIL.t, { hidden: hide })) {
    toast(hide ? `«${DETAIL.t.name}» descartado: ya no sale en las listas. Lo encuentras en «Descartados».` : 'De vuelta en la lista');
    renderTrophyModal();
    renderTrophies(false);
  }
}

function openGameFromTrophy(id) {
  closeModal('trModal');
  openDetail(id);
}

/* ── Vista "Todos los trofeos" ──────────────────────────────────────────── */

async function renderAllView() {
  if (!SYNCED.some(s => STORE[s])) {
    $('taStats').innerHTML = ''; $('taFilters').innerHTML = '';
    $('taList').innerHTML = '<div class="up-empty">Sincroniza PlayStation, Xbox o Steam para ver aquí todos tus trofeos.</div>';
    return;
  }
  if (!ALL) {
    $('taList').innerHTML = `<div class="ach-msg">${icon('refresh')} Cargando los trofeos de todos tus juegos… la primera vez tarda unos segundos; luego es instantáneo.</div>`;
    await loadAll();
    if (TR.view !== 'all') return;
  }
  const all = ALL;
  const got = all.filter(x => x.earned);
  const byType = t => got.filter(x => x.type === t).length;
  $('taStats').innerHTML = tile(got.length, 'Conseguidos')
    + (got.some(x => x.type) ? ['platinum', 'gold', 'silver', 'bronze'].map(t => tile(byType(t), TYPE_LABEL[t], 't-' + t + (t === 'platinum' ? ' plat' : ''))).join('') : '')
    + tile(got.filter(x => x.rarity != null && x.rarity < 5).length, 'Ultra raros (< 5 %)', 'full');

  const cnt = st => filterAll(all, { ...TA, ...st }, PREFS).length;
  const srcs = SYNCED.filter(s => all.some(x => x.src === s));
  // El tipo (oro, plata…) sólo existe en PlayStation
  const typed = (!TA.src || TA.src === 'psn') && all.some(x => x.type);
  if (!typed) TA.type = '';
  $('taFilters').innerHTML =
    filterRow('Mostrar', [['got', 'Conseguidos'], ['no', 'Pendientes'], ['all', 'Todos']]
      .map(([v, l]) => chipBtn(`taSet:earned:${v}`, TA.earned === v, l, cnt({ earned: v }))).join(''))
    + filterRow('Plataforma', chipBtn('taSet:src:', !TA.src, 'Todas', cnt({ src: '' }))
      + srcs.map(s => chipBtn(`taSet:src:${s}`, TA.src === s, SRC_LABEL[s], cnt({ src: s }))).join(''))
    + (typed ? filterRow('Tipo', chipBtn('taSet:type:', !TA.type, 'Cualquiera', cnt({ type: '' }))
      + ['platinum', 'gold', 'silver', 'bronze'].map(t => chipBtn(`taSet:type:${t}`, TA.type === t, TYPE_LABEL[t], cnt({ type: t }))).join('')) : '')
    // Juego base / DLC: sólo PlayStation lo distingue (Steam y Xbox cuentan como juego base)
    + (all.some(x => x.group && x.group !== BASE_GROUP) ? filterRow('Contenido', chipBtn('taSet:content:', !TA.content, 'Todo', cnt({ content: '' }))
      + chipBtn('taSet:content:base', TA.content === 'base', 'Juego base', cnt({ content: 'base' }))
      + chipBtn('taSet:content:extra', TA.content === 'extra', 'DLC y extras', cnt({ content: 'extra' }))) : '');

  GROUP_NAMES = groupNames();
  const mode = applyTaLayout();
  const list = filterAll(all, TA, PREFS);
  if (mode === 'games') return renderAllByGame(list);
  const shown = list.slice(0, TA.limit);
  $('taList').innerHTML = shown.length
    ? shown.map(allRowHTML).join('') + (list.length > shown.length
      ? `<button class="btn btn-ghost btn-sm ta-more" data-action="taMore">Mostrar más (${list.length - shown.length})</button>` : '')
    : '<div class="up-empty">Nada con estos filtros.</div>';
  fallbackImgs($('taList'));
}

/** Nombre de cada grupo de DLC/extras: 'psn:NPWR…:001' → 'The Frozen Wilds - Misiones'. */
let GROUP_NAMES = new Map();
function groupNames() {
  const m = new Map();
  SYNCED.forEach(src => ((STORE[src] || {}).titles || []).forEach(t =>
    (t.groups || []).forEach(g => m.set(`${src}:${t.id}:${g.id}`, g.name))));
  return m;
}

function allRowHTML(x) {
  const ultra = x.rarity != null && x.rarity < 5;
  return `<div class="ta-row${x.earned ? '' : ' no'}">
    ${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy">` : `<div class="trd-ph">${icon('trophy')}</div>`}
    <div class="ta-txt">
      <div class="ta-name">${x.type ? `<span class="ta-type t-${esc(x.type)}" title="${esc(TYPE_LABEL[x.type] || '')}"></span>` : ''}${esc(x.name)}</div>
      ${x.desc ? `<div class="ta-desc" title="${esc(x.desc)}">${esc(x.desc)}</div>` : ''}
      <div class="ta-game">${srcTag(x.src, 'static')}${esc(x.game || '')}${x.group && x.group !== BASE_GROUP ? ` <span class="trd-grp" title="Contenido extra">${esc(GROUP_NAMES.get(`:${x.gid}:${x.group}`) || 'DLC / extra')}</span>` : ''}</div>
    </div>
    <div class="ta-side">
      ${x.rarity != null ? `<span class="ta-rar${ultra ? ' ultra' : ''}">${fmtPct(x.rarity)}</span>` : ''}
      <span>${x.earned ? esc(fmtDay(x.at)) : 'Pendiente'}</span>
    </div>
  </div>`;
}

function taSet(key, val) {
  TA[key] = val || '';
  TA.limit = 150;
  renderAllView();
}

/* ── "Todos los trofeos" agrupados por juego (carátulas) ────────────────── */

let TA_GAMES = [];                 // grupos pintados (data-action="taGame:i")
let TA_OPEN = null;                // { g, tab } del juego abierto en el modal

/** Agrupa trofeos por juego (src + gid), conservando el orden de llegada. Pura. */
function groupTrophiesByGame(list) {
  const m = new Map();
  (list || []).forEach(x => {
    const k = x.src + ':' + x.gid;
    if (!m.has(k)) m.set(k, { key: k, src: x.src, gid: x.gid, game: x.game || '', items: [] });
    m.get(k).items.push(x);
  });
  return [...m.values()];
}

/** Ordena los grupos según el orden elegido en la vista (reciente, raros, nombre). Pura. */
function sortGameGroups(groups, sort) {
  const lastAt = g => g.items.reduce((m, x) => (x.earned && String(x.at || '') > m ? String(x.at) : m), '');
  const rarest = g => g.items.reduce((m, x) => (x.rarity != null && x.rarity < m ? x.rarity : m), 1e9);
  const byName = (a, b) => String(a.game).localeCompare(String(b.game), 'es');
  const by = {
    recent: (a, b) => lastAt(b).localeCompare(lastAt(a)) || byName(a, b),
    rare:   (a, b) => rarest(a) - rarest(b) || byName(a, b),
    game:   byName,
  }[sort] || byName;
  return groups.slice().sort(by);
}

/** Entrada de la vista Juegos (y su parte) para un título sincronizado: portada, platino, ficha. */
function titleIndex() {
  const m = new Map();
  trophyList(STORE, G, PREFS).forEach(t => partsOf(t).forEach(p => {
    if (!p.manual) m.set(p.src + ':' + p.id, { t, p });
  }));
  return m;
}

function renderAllByGame(list) {
  const idx = titleIndex();
  const full = new Map(groupTrophiesByGame(ALL).map(g => [g.key, g.items]));
  const groups = sortGameGroups(groupTrophiesByGame(list), TA.sort).map(g => {
    const all = full.get(g.key) || g.items;
    const hit = idx.get(g.key) || null;
    return { ...g, all, t: hit && hit.t, p: hit && hit.p,
      earned: all.filter(x => x.earned).length, total: all.length };
  });
  CLICK = [];
  TA_GAMES = groups;
  const shown = groups.slice(0, TA.limit);
  const box = $('taList');
  box.innerHTML = shown.length
    ? `<div class="tr-grid">${shown.map(gameGroupHTML).join('')}</div>` + (groups.length > shown.length
      ? `<button class="btn btn-ghost btn-sm ta-more" data-action="taMore">Mostrar más juegos (${groups.length - shown.length})</button>` : '')
    : '<div class="up-empty">Nada con estos filtros.</div>';
  fallbackImgs(box);
}

/** Progreso del juego: el que da la plataforma (PlayStation pondera por tipo de
    trofeo, igual que en la vista Juegos); si no se conoce, conseguidos / total. */
const groupPct = g => (g.p && g.p.pct != null ? g.p.pct : g.total ? Math.round(g.earned * 100 / g.total) : 0);

function gameGroupHTML(g, i) {
  const p = g.p || { src: g.src, id: g.gid, name: g.game };
  const cv = coverFor(p, COVERS);
  const pct = groupPct(g);
  const what = TA.earned === 'no' ? `Faltan ${g.items.length}` : `${g.earned}/${g.total}`;
  const last = g.items.reduce((m, x) => (x.earned && String(x.at || '') > m ? String(x.at) : m), '');
  const day = last && !isNaN(new Date(last))
    ? new Date(last).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: '2-digit' }) : '';
  const done = pct === 100 || (g.p && isDone(g.p));
  return `<button type="button" class="tr-card${done ? ' done' : ''}" data-action="taGame:${i}" aria-label="${esc(g.game)}: ver sus trofeos">
    <div class="tr-media">
      ${cv.src ? `<img class="tr-img" src="${esc(cv.src)}"${cv.fb ? ` data-fb="${esc(cv.fb)}"` : ''} alt="" loading="lazy" decoding="async">`
               : `<div class="tr-img tr-ph">${icon('trophy', 'ic-lg')}</div>`}
      ${g.p ? badgeHTML(g.p) : ''}${srcTag(g.src)}
    </div>
    <div class="tr-body">
      <div class="tr-name" title="${esc(g.game)}">${esc(g.game)}</div>
      <div class="tr-bar"><i style="width:${pct}%"></i></div>
      <div class="tr-meta"><span>${esc(what)}</span><span>${esc(TA.earned === 'no' ? `${pct} %` : day)}</span></div>
    </div>
  </button>`;
}

/** Abre el modal con los trofeos del juego: conseguidos y pendientes. */
function taGame(i) {
  const g = TA_GAMES[+i];
  if (!g) return;
  DETAIL = null;                   // el modal pasa a ser de este juego
  TA_OPEN = { g, tab: TA.earned === 'no' ? 'no' : TA.earned === 'all' ? 'all' : 'got' };
  $('trModalTitle').textContent = g.game;
  renderGameTrophies();
  openModal('trModal');
}

function taGameGroup(id) {
  if (!TA_OPEN) return;
  TA_OPEN.grp = id || '';
  renderGameTrophies();
}

function taGameTab(tab) {
  if (!TA_OPEN) return;
  TA_OPEN.tab = ['got', 'no', 'all'].includes(tab) ? tab : 'got';
  renderGameTrophies();
}

function renderGameTrophies() {
  const { g, tab } = TA_OPEN;
  // Juego base / DLC, como en el detalle de la vista Juegos
  const groups = trophyGroups(g.all, (g.p && g.p.groups) || []);
  if (TA_OPEN.grp === undefined) TA_OPEN.grp = TA.content === 'base' && groups.length ? BASE_GROUP : '';
  const grpName = new Map(groups.map(x => [x.id, x.name]));
  const shown = TA_OPEN.grp ? g.all.filter(x => (x.group || BASE_GROUP) === TA_OPEN.grp) : g.all;
  const got = shown.filter(x => x.earned).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
  // Pendientes: primero los más comunes (los más fáciles de sacar)
  const no = shown.filter(x => !x.earned).sort((a, b) => (b.rarity ?? -1) - (a.rarity ?? -1));
  const list = tab === 'got' ? got : tab === 'no' ? no : got.concat(no);
  const pct = groupPct(g);
  CLICK = [];
  const more = g.t ? `<button class="btn btn-ghost btn-sm" data-action="${clickable(g.t)}" title="Trofeo representativo, vincular, descartar…">${icon('trophy')} Más opciones</button>` : '';
  const ficha = g.t && g.t.gameId ? `<button class="btn btn-ghost btn-sm" data-action="openGameFromTrophy:${esc(g.t.gameId)}">${icon('eye')} Abrir ficha</button>` : '';
  const body = $('trModalBody');
  body.innerHTML = `<div class="trd-head">${g.p ? badgeHTML(g.p, 'static') : ''}${srcTag(g.src, 'static')}
      <span class="trd-sum">${g.earned}/${g.total} · ${pct} %</span></div>
    <div class="tr-bar ta-gbar"><i style="width:${pct}%"></i></div>
    ${groupsHTML(groups, TA_OPEN.grp, 'taGameGroup')}
    <div class="df-opts ta-gtabs">
      ${chipBtn('taGameTab:got', tab === 'got', 'Conseguidos', got.length)}
      ${chipBtn('taGameTab:no', tab === 'no', 'Pendientes', no.length)}
      ${chipBtn('taGameTab:all', tab === 'all', 'Todos', shown.length)}
    </div>
    <div class="trd-list ta-glist${tab === 'no' ? ' only-no' : ''}">${list.length ? list.map(x => trophyRowHTML(x,
        { grp: !TA_OPEN.grp && groups.length ? grpName.get(x.group || BASE_GROUP) : '' })).join('')
      : `<p class="ach-note">${tab === 'no' ? '¡No te falta ninguno!' : 'Aún no tienes ninguno.'}</p>`}</div>
    ${ficha || more ? `<div class="trd-actions" style="margin-top:10px">${ficha} ${more}</div>` : ''}`;
  body.querySelector('.ta-glist').scrollTop = 0;
  fallbackImgs(body);
}

/** Carátulas por juego (por defecto), mosaico o lista de trofeos. Se recuerda. */
const TA_MODES = ['games', 'grid', 'list'];
function taLayout(mode) {
  const m = TA_MODES.includes(mode) ? mode : 'games';
  localStorage.setItem('gt_taView', m);
  TA.limit = 150;
  renderAllView();
}

function applyTaLayout() {
  const saved = localStorage.getItem('gt_taView');
  const m = TA_MODES.includes(saved) ? saved : 'games';
  const box = $('taList');
  if (box) { box.classList.toggle('ta-grid', m === 'grid'); box.classList.toggle('ta-games', m === 'games'); }
  [['taGamesBtn', 'games'], ['taGridBtn', 'grid'], ['taListBtn', 'list']].forEach(([id, v]) => {
    const b = $(id); if (!b) return;
    b.classList.toggle('active', m === v); b.setAttribute('aria-pressed', String(m === v));
  });
  return m;
}

function taMore() {
  TA.limit += 300;
  renderAllView();
}

/* ── Capturas: tipos disponibles en el modal (20-capture.js) ────────────── */

const KIND_LABEL = { done: 'Platinos y 100 %', platinum: 'Platinos', complete: 'Juegos al 100 %',
  near: 'Te falta poco', progress: 'En progreso', all: 'Todos mis juegos con logros', hidden: 'Descartados' };
const trBadge = t => (t.platinum ? 'platinum' : t.complete ? 'complete' : null);
const platChip = src => ({ label: SRC_LABEL[src] || src, color: SRC_COLOR[src] });

function finishedYears() {
  const set = new Set();
  G.forEach(g => { const y = yearOf(g.date); if (y && y > 1990) set.add(y); });
  const ys = [...set].sort((a, b) => b - a);
  return ys.length ? ys : [new Date().getFullYear()];
}

function finishedIn(year) {
  return G.filter(g => yearOf(g.date) === +year && (g.status === 'done' || !g.status))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
}

/** Platino / 100 % de los juegos sincronizados, por nombre (para el collage del año). */
function syncedDoneByName() {
  const m = new Map();
  trophyList(withLinks(STORE, PREFS, G)).filter(isDone).forEach(t => {
    partsOf(t).flatMap(p => [p.name, p.storeName, p.libName]).filter(Boolean).forEach(n => {
      const k = coverName(n);
      if (!m.has(k) || t.platinum) m.set(k, trBadge(t));
    });
  });
  return m;
}

const prepTrophies = async () => { await loadTrophies(); COVERS = libCoverMap(G); };
const prepAll = async () => { await prepTrophies(); await loadAll(); };
const timelineYears = () => {
  const ys = [...new Set(platinumTimeline(trophyList(STORE, G, PREFS), ALL, PREFS).map(e => yearOf(e.at)).filter(Boolean))].sort((a, b) => b - a);
  return [['all', 'Todos'], ...ys.map(y => [y, String(y)])];
};

setCaptureSources([
  {
    id: 'games', label: 'Mis trofeos', hint: 'Lo que ves en «Juegos», con los filtros que tengas puestos.',
    prepare: prepTrophies,
    toggles: [['group', 'Agrupar por plataforma', () => TR.group], ['chips', 'Plataforma', true]],
    build: (o) => {
      const list = filterTrophies(trophyList(STORE, G, PREFS), TR, PREFS);
      const st = trophyStats(list);
      const item = t => {
        const cv = coverFor(t, COVERS);
        return { name: t.name, cover: cv.src, fb: cv.fb, badge: trBadge(t),
                 sub: isNear(t) ? `${leftLabel(t)} · ${nearPct(t)} %` : null,
                 chip: o.group ? null : platChip(t.src) };
      };
      return {
        title: 'MIS TROFEOS',
        subtitle: `${KIND_LABEL[TR.kind] || ''}${TR.src ? ' · ' + SRC_LABEL[TR.src] : ''}`,
        stats: [[st.platinum, 'platinos', '#dbe6f5'], [st.complete, 'al 100 %', '#f5b642'],
                [list.length, list.length === 1 ? 'juego' : 'juegos', '#00d4ff']],
        groups: o.group ? groupBySrc(list).map(([s, l]) => [SRC_LABEL[s] || s, l.map(item)]) : [['', list.map(item)]],
        filename: 'mis-trofeos',
        empty: 'No hay juegos con los filtros de la pestaña «Juegos».',
      };
    },
  },
  {
    id: 'rare', label: 'Vitrina de raros', hint: 'Los trofeos conseguidos que menos jugadores tienen.',
    prepare: prepAll,
    choice: { key: 'top', label: 'Cuántos', options: [[6, 'Top 6'], [12, 'Top 12'], [24, 'Top 24']], def: 12 },
    toggles: [['variety', 'Máx. 2 por juego', true], ['chips', 'Plataforma', true]],
    build: (o) => {
      const list = rarestTrophies(ALL, +o.top || 12, o.variety ? 2 : 0);
      return {
        title: 'MIS TROFEOS MÁS RAROS',
        subtitle: `Top ${list.length} · porcentaje de jugadores que lo tienen`,
        stats: list.length ? [[fmtPct(list[0].rarity), 'el más raro', '#f5b642'],
          [(ALL || []).filter(x => x.earned && x.rarity != null && x.rarity < 5).length, 'por debajo del 5 %', '#dbe6f5']] : [],
        aspect: 1,
        groups: [['', list.map(x => ({ name: x.name, sub: x.game, cover: x.icon, fb: x.gameIcon,
          tag: fmtPct(x.rarity), badge: x.type === 'platinum' ? 'platinum' : null, chip: platChip(x.src) }))]],
        filename: 'mis-trofeos-raros',
        empty: 'Ninguno de tus trofeos sincronizados trae porcentaje de jugadores todavía.',
      };
    },
  },
  {
    id: 'timeline', label: 'Platinos por fecha', hint: 'Tus juegos completados en el orden en que los lograste.',
    prepare: prepAll,
    choice: { key: 'year', label: 'Año', options: timelineYears, def: 'all' },
    toggles: [['platOnly', 'Solo platinos', false], ['chips', 'Plataforma', true]],
    build: (o) => {
      let es = platinumTimeline(trophyList(STORE, G, PREFS), ALL, PREFS, { only: o.platOnly ? 'platinum' : '' });
      es = es.filter(e => e.at).reverse().concat(es.filter(e => !e.at));     // del primero al último; sin fecha, al final
      if (o.year !== 'all') es = es.filter(e => yearOf(e.at) === +o.year);
      const item = ({ t, at }) => { const cv = coverFor(t, COVERS);
        return { name: t.name, sub: fmtDay(at), cover: cv.src, fb: cv.fb, badge: trBadge(t), chip: platChip(t.src) }; };
      const groups = [];
      es.forEach(e => {
        const d = e.at ? new Date(e.at) : null;
        const lbl = !d || isNaN(d) ? 'Sin fecha' : o.year === 'all' ? String(d.getFullYear()) : MONTHS[d.getMonth()];
        let g = groups.find(x => x[0] === lbl);
        if (!g) groups.push(g = [lbl, []]);
        g[1].push(item(e));
      });
      return {
        title: o.platOnly ? 'MIS PLATINOS' : 'PLATINOS Y 100 %',
        subtitle: o.year === 'all' ? 'Línea de tiempo' : `En ${o.year}`,
        stats: [[es.filter(e => e.t.platinum).length, 'platinos', '#dbe6f5'],
                o.platOnly ? null : [es.filter(e => !e.t.platinum).length, 'al 100 %', '#f5b642']],
        groups, filename: `mis-platinos-${o.year}`,
        empty: 'No hay juegos completados con estas opciones.',
      };
    },
  },
  {
    id: 'year', label: 'Terminados del año', hint: 'Las portadas de los juegos que terminaste ese año, con tu nota.',
    prepare: prepTrophies,
    choice: { key: 'year', label: 'Año', options: () => finishedYears().map(y => [y, String(y)]),
              def: () => finishedYears()[0] },
    toggles: [['group', 'Por meses', () => finishedIn(finishedYears()[0]).length <= 36],
              ['scores', 'Notas', true], ['chips', 'Plataforma', false]],
    build: (o) => {
      const year = +o.year;
      const games = finishedIn(year);
      const synced = syncedDoneByName();
      const badgeOf = g => (g.ach === 'platinum' ? 'platinum' : g.ach === 'complete' ? 'complete'
        : synced.get(coverName(g.name)) || null);
      const item = g => ({ name: g.name, cover: coverOf(g), badge: badgeOf(g),
        score: g.score != null && g.score !== '' ? g.score : null,
        chip: { label: PLATFORM_LABELS[g.platform] || g.platform || '', color: 'rgba(0,0,0,0.75)' } });
      const scored = games.map(g => parseFloat(g.score)).filter(n => !isNaN(n));
      const plats = games.filter(g => badgeOf(g) === 'platinum').length;
      const full = games.filter(g => badgeOf(g) === 'complete').length;
      const byMonth = MONTHS.map((m, i) => [m, games.filter(g => new Date(g.date).getMonth() === i)]).filter(([, l]) => l.length);
      return {
        title: String(year),
        subtitle: `${games.length} juego${games.length !== 1 ? 's' : ''} terminado${games.length !== 1 ? 's' : ''}`,
        accent: '#be84ff', halo: 'rgba(124,45,232,0.40)',
        stats: [scored.length ? [(scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(1).replace('.', ','), 'nota media', '#f5b642'] : null,
                plats ? [plats, plats === 1 ? 'platino' : 'platinos', '#dbe6f5'] : null,
                full ? [full, 'al 100 %', '#f5b642'] : null],
        groups: o.group ? byMonth.map(([m, l]) => [m, l.map(item)]) : [['', games.map(item)]],
        filename: `mi-año-${year}`,
        empty: `No terminaste ningún juego en ${year}.`,
      };
    },
  },
]);

/** Desde el Resumen del año: collage de ese año. */
function yearCollage(year) {
  openCapture('year', { year: parseInt(year) || new Date().getFullYear() });
}

/* ── Modal de conexión ──────────────────────────────────────────────────── */

async function openAchModal() {
  openModal('achModal');
  $('achResult').innerHTML = '';
  await refreshAchStatus();
}

async function refreshAchStatus() {
  const d = await apiJSON('/api/achievements/status').catch(() => ({}));
  if (!d.ok) return d;
  SYNCED.forEach(plat => {
    const on = !!d[plat].configured;
    CONFIGURED[plat] = on;
    const el = $('achSt-' + plat);
    if (el) { el.textContent = on ? 'configurado' : 'sin configurar'; el.classList.toggle('on', on); }
    const btn = document.querySelector(`#achModal [data-action="syncAch:${plat}"]`);
    if (btn) btn.disabled = !on;
  });
  const sid = $('achSteamId');
  if (sid && !sid.value) sid.value = d.steam.steamId || '';
  [['achSteamKey', d.steam.configured], ['achNpsso', d.psn.configured], ['achXblKey', d.xbox.configured]]
    .forEach(([id, on]) => { const e = $(id); if (e) e.placeholder = on ? '•••••• (guardada; escribe para cambiarla)' : ''; });
  return d;
}

async function saveAchConfig(plat) {
  const val = id => { const e = $(id); return e ? e.value.trim() : ''; };
  const body = {
    steam: { api_key: val('achSteamKey'), steam_id: val('achSteamId') },
    psn:   { npsso: val('achNpsso') },
    xbox:  { openxbl_key: val('achXblKey') },
  }[plat];
  if (!body) return;
  const d = await apiPost('/api/achievements/config', { [plat]: body });
  if (!d.ok) { toast('No se pudo guardar: ' + (d.error || 'error')); return; }
  ['achSteamKey', 'achNpsso', 'achXblKey'].forEach(id => { const e = $(id); if (e) e.value = ''; });
  toast(`${SRC_LABEL[plat]}: credenciales guardadas en config.json`);
  await refreshAchStatus();
}

async function syncOne(plat) {
  try {
    const d = await apiPost('/api/achievements/sync', { platform: plat });
    if (d.ok) ALL = null;                      // las vistas que usan todos los trofeos se recargan
    return d;
  } catch (e) {
    return { ok: false, error: 'No hay conexión con el servidor local.' };
  }
}

const resultLine = (plat, d) => d.ok
  ? `<div class="ach-msg ach-ok">${icon('check')} ${esc(SRC_LABEL[plat])}: ${d.titles.length} juegos con logros · `
    + `${d.titles.filter(t => t.platinum).length} platinos · ${d.titles.filter(t => t.complete).length} al 100 %`
    + `${d.seconds != null ? ` · ${d.seconds} s` : ''}</div>`
  : `<div class="ach-msg ach-err">${icon('alert')} ${esc(SRC_LABEL[plat])}: ${esc(d.error || 'Error desconocido')}</div>`;

async function syncAch(plat) {
  const btn = document.querySelector(`#achModal [data-action="syncAch:${plat}"]`);
  const out = $('achResult');
  if (btn) btn.disabled = true;
  out.innerHTML = `<div class="ach-msg">${icon('refresh')} Sincronizando ${esc(SRC_LABEL[plat])}… `
    + (plat === 'steam' ? 'la primera vez puede tardar un minuto.' : '') + '</div>';
  const d = await syncOne(plat);
  if (btn) btn.disabled = false;
  out.innerHTML = resultLine(plat, d) + (d.ok
    ? '<button class="btn btn-primary btn-sm" data-action="closeModal:achModal;switchTab:trofeos">Ver en Trofeos</button>' : '');
  if (d.ok && isTrophiesVisible()) renderTrophies();
  if (d.ok) afterSync();
}

async function syncAllAch() {
  await refreshAchStatus();
  const plats = SYNCED.filter(p => CONFIGURED[p]);
  if (!plats.length) { openAchModal(); return; }
  const btn = $('trSyncAll');
  if (btn) btn.disabled = true;
  const msgs = [];
  for (const p of plats) {
    toast(`Sincronizando ${SRC_LABEL[p]}…`, 1500);
    const d = await syncOne(p);
    if (!d.ok) msgs.push(`${SRC_LABEL[p]}: ${d.error}`);
  }
  if (btn) btn.disabled = false;
  await renderTrophies();
  afterSync();
  toast(msgs.length ? msgs.join(' · ') : 'Trofeos al día', msgs.length ? 7000 : 2500);
}

/* ── Trofeos de un año (para el Resumen del año) ────────────────────────── */

/** Pura: completados del año (por su fecha real), trofeos ganados y el más raro. */
function trophyYearStats(list, all, year) {
  const y = String(year);
  const byGame = new Map();
  (all || []).forEach(x => {
    const k = x.src + ':' + x.gid;
    if (!byGame.has(k)) byGame.set(k, []);
    byGame.get(k).push(x);
  });
  const done = (list || []).filter(isDone).map(t => ({ t, at: completionDate(t, byGame) }))
    .filter(x => x.at && String(x.at).slice(0, 4) === y)
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const earned = (all || []).filter(x => x.earned && x.at && String(x.at).slice(0, 4) === y);
  return {
    platinum: done.filter(x => x.t.platinum).length,
    complete: done.filter(x => !x.t.platinum).length,
    games: done.map(x => x.t.name),
    earned: earned.length,
    rarest: rarestTrophies(earned, 1)[0] || null,
  };
}

/** Cifras de trofeos del año, cargando lo que haga falta. null si no hay datos. */
async function loadTrophyYear(year) {
  try {
    if (!Object.keys(STORE).length) await loadTrophies();
    const all = await loadAll();
    const s = trophyYearStats(trophyList(STORE, G, PREFS), all, year);
    return (s.platinum || s.complete || s.earned) ? s : null;
  } catch (e) { return null; }
}
/** Tras sincronizar: aviso de Revisar y horas jugadas del Dashboard al día. */
function afterSync() {
  refreshReviewBadge();
  loadPlaytime(true).then(() => DF.render()).catch(() => {});
}

function isTrophiesVisible() {
  const v = $('view-trofeos');
  return !!(v && v.classList.contains('active'));
}

export {
  completionDate, coverFor, loadTrophyYear, trophyYearStats, externalLink, filterAll, filterTrophies, groupBySrc, keyTrophy, libCoverMap,
  libraryTrophies, linkCandidates, manualSrc, nearList, openAchModal, openGameFromTrophy, openTrophy, platinumTimeline, timelineGrid,
  prefKey, rarestTrophies, refreshAchStatus, renderTrophies, saveAchConfig, syncAch, syncAllAch, taMore,
  taLayout, taSet, tlSet, trCapture, trGroup, taGameGroup, trHide, trPart, trPick, trReset, trSet, trTab, goalOf, trophyGroups, leftLabel, trToggleAll, trToggleGroup, trView, trophyList, mergeSame,
  trLinkClose, trLinkOpen, trLinkPick, trUnlink, trophyStats, yearCollage,
  groupTrophiesByGame, sortGameGroups, taGame, taGameTab, nextTrophies, trNextN,
};
