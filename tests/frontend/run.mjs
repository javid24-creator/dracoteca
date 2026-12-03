/* ═══════════════════════════════════════════════════════════════════════════
   TESTS DEL FRONTEND  (ES modules)

   Ejecutar:   node tests/frontend/run.mjs

   Carga la app como módulo ES real (import de main.js) en un entorno de
   navegador simulado y comprueba la lógica pura. Al ser ESM real, además caza
   imports/exports rotos: si un módulo usa algo que no importó, la carga falla.
   ═══════════════════════════════════════════════════════════════════════════ */
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

/* ── Entorno mínimo de navegador (en globalThis, ANTES de importar) ──────── */
const noop = () => {};
const fakeEl = () => {
  const cls = new Set();
  return {
    value: '', textContent: '', innerHTML: '', className: '', style: {}, dataset: {},
    classList: {
      add: (...c) => c.forEach(x => cls.add(x)),
      remove: (...c) => c.forEach(x => cls.delete(x)),
      toggle: (c, force) => { const on = force === undefined ? !cls.has(c) : !!force; if (on) cls.add(c); else cls.delete(c); return on; },
      contains: c => cls.has(c),
    },
    querySelectorAll: () => [], querySelector: () => null, appendChild: noop,
    addEventListener: noop, setAttribute: noop, getAttribute: () => null,
    insertAdjacentHTML: noop, focus: noop, select: noop, remove: noop, closest: () => null, click: noop,
  };
};
const els = {};    // id → elemento falso (stubEl)
const sels = {};   // selector → lista (stubSel)
const store = {};  // localStorage
const def = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
def('document', {
  getElementById: id => els[id] || null,
  querySelector: sel => (sels[sel] || [])[0] || null,
  querySelectorAll: sel => sels[sel] || [],
  createElement: fakeEl, createDocumentFragment: () => ({ appendChild: noop }),
  addEventListener: noop,
  documentElement: { setAttribute: noop, getAttribute: () => null, style: {} },
  body: { appendChild: noop, classList: { add: noop, remove: noop, toggle: () => false, contains: () => false }, style: {} },
});
def('window', { addEventListener: noop, location: { protocol: 'http:', reload: noop, href: '' }, open: noop, matchMedia: () => ({ matches: false, addEventListener: noop }) });
def('location', globalThis.window.location);
def('navigator', { serviceWorker: { register: () => Promise.resolve(), addEventListener: noop }, sendBeacon: () => true });
def('localStorage', { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } });
def('fetch', () => Promise.reject(new Error('sin red en tests')));
def('XLSX', { read: () => ({}), utils: {} });
def('self', globalThis);

/* ── Carga de la app como módulo ES ──────────────────────────────────────── */
const APP = await import(pathToFileURL(path.join(ROOT, 'assets', 'js', 'main.js')).href);
const APP_KEYS = Object.keys(APP);

/** Evalúa una expresión o secuencia de sentencias con TODOS los exports de la
 *  app en el ámbito. Usa eval directo para replicar la semántica del viejo
 *  vm.runInContext (devuelve el valor de la última expresión, admite ';'). */
const _runner = new Function(...APP_KEYS, `return eval(arguments[${APP_KEYS.length}]);`);
function run(expr) {
  return _runner(...APP_KEYS.map(k => APP[k]), expr);
}

/* ── Mini framework de aserciones ────────────────────────────────────────── */
let passed = 0, failed = 0;
const failures = [];
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; failures.push({ name, message: e.message }); console.log('  ✗ ' + name + '\n      ' + e.message); }
}
function eq(actual, expected, msg) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error((msg ? msg + ': ' : '') + `esperaba ${b}, obtuve ${a}`);
}
function ok(cond, msg) { if (!cond) throw new Error(msg || 'esperaba verdadero'); }
function group(title) { console.log('\n' + title); }

/* ── Helpers de estado (usan los setters exportados) ─────────────────────── */
function setLibrary(games, meta) { APP.setG(games); APP.setMETA(meta || {}); }
function stubEl(id, props) { const e = fakeEl(); Object.assign(e, props || {}); els[id] = e; return e; }
function stubSel(sel, elementos) { sels[sel] = elementos; return elementos; }
function clearEls() { Object.keys(els).forEach(k => delete els[k]); Object.keys(sels).forEach(k => delete sels[k]); }
function setLocalCovers(files) { APP.setLocalCovers(new Set(files || [])); }

console.log('TESTS DEL FRONTEND — Dracoteca');

/* ── Utilidades de texto ───────────────────────────────────────────────── */
group('Búsqueda y normalización de texto');

test('normalizeText quita acentos y puntuación', () => {
  eq(APP.normalizeText('God of War: Ragnarök!'), 'god of war ragnarok');
});

test('fuzzyScore: coincidencia exacta puntúa lo máximo', () => {
  ok(APP.fuzzyScore('halo', 'Halo') === 1000);
});

test('fuzzyScore: prefijo puntúa más que subcadena', () => {
  ok(APP.fuzzyScore('god', 'God of War') > APP.fuzzyScore('war', 'God of War'));
});

test('fuzzyScore: encuentra por palabras sueltas', () => {
  ok(APP.fuzzyScore('war god', 'God of War') > 0);
});

test('fuzzyScore: tolera una errata', () => {
  ok(APP.fuzzyScore('halo', 'Halp') > 0, 'debería tolerar 1 letra cambiada');
});

test('fuzzyScore: no casa cosas sin relación', () => {
  eq(APP.fuzzyScore('tetris', 'God of War'), 0);
});

test('matchesSearch acepta búsqueda vacía', () => {
  ok(APP.matchesSearch('', 'lo que sea'));
});

test('cleanGameName recorta sufijos de edición', () => {
  eq(APP.cleanGameName('Far Cry 5 - Gold Edition'), 'Far Cry 5');
});

test('cleanGameName no vacía un nombre que es sólo edición', () => {
  ok(APP.cleanGameName('Deluxe Edition').length > 0);
});

test('hltbCleanName normaliza para HowLongToBeat', () => {
  eq(APP.hltbCleanName('Assassin’s Creed: Deluxe Edition'), 'Assassin s Creed');
});

test('safeFileName elimina caracteres prohibidos', () => {
  eq(APP.safeFileName('A/B:C*D?'), 'ABCD');
});

test('fmtHours formatea y descarta valores inválidos', () => {
  eq(APP.fmtHours(12), '12h');
  eq(APP.fmtHours(8.5), '8.5h');
  eq(APP.fmtHours(0), null);
  eq(APP.fmtHours(null), null);
});

/* ── Estado y sagas ────────────────────────────────────────────────────── */
group('Estado, sagas y portadas');

test('statusOf deduce "done" si hay fecha', () => {
  eq(APP.statusOf({ date: '2024-01-01' }), 'done');
  eq(APP.statusOf({}), 'nd');
  eq(APP.statusOf({ status: 'playing' }), 'playing');
});

test('isDone distingue terminado de jugando', () => {
  ok(APP.isDone({ status: 'done' }));
  ok(APP.isDone({ date: '2024-01-01' }));
  ok(!APP.isDone({ status: 'playing', date: '2024-01-01' }));
});

test('getSagaName respeta el override manual', () => {
  setLibrary([], {});
  eq(APP.getSagaName({ id: 'x', name: 'Halo', sagaOverride: 'Mi Saga' }), 'Mi Saga');
});

test('getSagaName trata "" como sin saga', () => {
  eq(APP.getSagaName({ id: 'x', name: 'Halo', sagaOverride: '' }), null);
});

test('getSagaName detecta la saga por el nombre', () => {
  setLibrary([], {});
  eq(APP.getSagaName({ id: 'x', name: 'God of War Ragnarok' }), 'God of War');
});

test('getSagaName prefiere la saga de IGDB a la detección por texto', () => {
  const g = { id: 'g1', name: 'God of War Ragnarok' };
  setLibrary([g], { g1: { igdbSaga: 'Coleccion Oficial' } });
  eq(APP.getSagaName(g), 'Coleccion Oficial');
});

test('coverOf usa el CDN si el fichero local no existe', () => {
  const g = { id: 'g1', name: 'X' };
  setLibrary([g], { g1: { coverLocal: '/covers/no-existe.png', cover: 'http://cdn/x.webp' } });
  setLocalCovers([]);
  eq(APP.coverOf(g), 'http://cdn/x.webp');
});

test('coverOf prefiere el fichero local cuando sí existe', () => {
  const g = { id: 'g1', name: 'X' };
  setLibrary([g], { g1: { coverLocal: '/covers/abc.png', cover: 'http://cdn/x.webp' } });
  setLocalCovers(['abc.png']);
  eq(APP.coverOf(g), '/covers/abc.png');
});

/* ── Filtros del dashboard ─────────────────────────────────────────────── */
group('Filtros del dashboard');

function demoLibrary() {
  const games = [
    { id: 'a', name: 'Alpha',  status: 'done', date: '2024-03-01', score: 9,  platform: 'pc',  acq: 'comprado' },
    { id: 'b', name: 'Beta',   status: 'done', date: '2024-06-15', score: 6,  platform: 'ps5', acq: 'regalado' },
    { id: 'c', name: 'Gamma',  status: 'playing',                   score: 8,  platform: 'pc',  acq: 'comprado' },
    { id: 'd', name: 'Delta',  status: 'wish',                                 platform: null, acq: null },
  ];
  const meta = {
    a: { genres: ['RPG'], genresEn: ['Role-playing (RPG)'], releaseYear: 2020, criticRating: 80, developer: 'Estudio A', hltb: { mainStory: 40 } },
    b: { genres: ['Disparos'], genresEn: ['Shooter'], releaseYear: 2018, criticRating: 90, developer: 'Estudio B', hltb: { mainStory: 8 } },
    c: { genres: ['RPG'], genresEn: ['Role-playing (RPG)'], releaseYear: 2022, developer: 'Estudio A' },
    d: {},
  };
  setLibrary(games, meta);
  run('DF.clearAll && Object.keys(DF.state).forEach(k=>{const v=DF.state[k]; if(v&&v.clear)v.clear();});');
  run("DF.state.search=''; DF.state.scoreMin=DF.state.scoreMax=null; DF.state._noScore=false;");
  return games;
}

test('sin filtros pasan todos', () => {
  demoLibrary();
  eq(run('DF.filtered().length'), 4);
});

test('filtro por estado', () => {
  demoLibrary();
  run("DF.state.status.add('done')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a', 'b']);
});

test('filtro por plataforma', () => {
  demoLibrary();
  run("DF.state.platform.add('pc')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a', 'c']);
});

test('filtro por rango de nota', () => {
  demoLibrary();
  run('DF.state.scoreMin=8; DF.state.scoreMax=10');
  eq(run('DF.filtered().map(g=>g.id)'), ['a', 'c']);
});

test('filtro por género', () => {
  demoLibrary();
  run("DF.state.genre.add('RPG')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a', 'c']);
});

test('filtro por saga', () => {
  demoLibrary();
  run("DF.state.saga.add('Sin Saga')");
  eq(run('DF.filtered().length'), 4);
});

test('filtros combinados se cruzan (AND)', () => {
  demoLibrary();
  run("DF.state.platform.add('pc'); DF.state.status.add('done')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a']);
});

test('activeCount cuenta los filtros puestos', () => {
  demoLibrary();
  run("DF.state.platform.add('pc'); DF.state.genre.add('RPG'); DF.state.scoreMin=5");
  eq(run('DF.activeCount()'), 3);
});

test('filtro por año de terminado (deja fuera lo que no tiene fecha)', () => {
  demoLibrary();
  run("DF.state.doneYear.add('2024')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a', 'b']);
});

test('un año sin juegos no devuelve nada', () => {
  demoLibrary();
  run("DF.state.doneYear.add('1999')");
  eq(run('DF.filtered().map(g=>g.id)'), []);
});

test('el año de terminado cuenta como un filtro activo por cada año', () => {
  demoLibrary();
  run("DF.state.doneYear.add('2024'); DF.state.doneYear.add('2023')");
  eq(run('DF.activeCount()'), 2);
});

test('filtro por logros (platino / 100% / sin completar)', () => {
  demoLibrary();
  run("G.find(g=>g.id==='a').ach='platinum'; G.find(g=>g.id==='b').ach='complete'; G.find(g=>g.id==='c').ach='basura'");
  run("DF.state.ach.add('platinum')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a']);
  run("DF.state.ach.add('complete')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a', 'b']);
  run("DF.state.ach.clear(); DF.state.ach.add('none')");
  eq(run('DF.filtered().map(g=>g.id)'), ['c', 'd']);   // valor desconocido = sin completar
});

test('filtros de tienda (sólo PC) y de adquisición (Game Pass)', () => {
  demoLibrary();
  run("G.forEach(g=>{g.platform='ps4'; delete g.store; delete g.acq;})");
  run("Object.assign(G.find(g=>g.id==='a'),{platform:'pc',store:'epic'}); Object.assign(G.find(g=>g.id==='b'),{platform:'pc',store:'steam',acq:'gamepass'}); Object.assign(G.find(g=>g.id==='c'),{platform:'pc'}); G.find(g=>g.id==='d').acq='gamepass'");
  run("DF.clearAll(); DF.state.store.add('epic')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a']);
  run("DF.state.store.clear(); DF.state.store.add('none')");
  eq(run('DF.filtered().map(g=>g.id)'), ['c']);          // PC sin tienda; las consolas no cuentan
  run("DF.state.store.clear(); DF.state.acq.add('gamepass')");
  eq(run('DF.filtered().map(g=>g.id)'), ['b', 'd']);
  eq(run('DF.activeCount()'), 1);
  run('DF.clearAll()');
  eq(run('DF.state.acq.size + DF.state.store.size'), 0);
});

test('Game Pass existe como forma de adquisición', () => {
  eq(run("ACQ_LABELS.gamepass"), 'Game Pass');
});

/* ── Pestaña Trofeos (separada de la biblioteca) ───────────────────────── */
const TROPHY_STORE = {
  psn:   { syncedAt: 1, titles: [
    { id: 't1', name: 'Bloodborne', platinum: true,  complete: true,  earned: 41, total: 41, pct: 100, last: '2024-05-01' },
    { id: 't2', name: 'Astro Bot',  platinum: true,  complete: false, earned: 40, total: 45, pct: 92,  last: '2025-01-10' },
    { id: 't3', name: 'Ghost',      platinum: false, complete: false, earned: 10, total: 60, pct: 15,  last: '2023-01-01' },
  ] },
  xbox:  { syncedAt: 1, titles: [
    { id: 't4', name: 'Halo',       platinum: false, complete: true,  earned: 50, total: 50, pct: 100, last: '2022-02-02' },
    { id: 't5', name: 'Sin empezar', platinum: false, complete: false, earned: 0, total: 30, pct: 0,   last: null },
  ] },
};
const TF = (o) => APP.filterTrophies(APP.trophyList(TROPHY_STORE), { kind: 'done', src: '', q: '', sort: 'recent', ...o }).map(t => t.name);

test('trofeos: por defecto platinos + 100 %, recientes primero', () => {
  eq(TF(), ['Astro Bot', 'Bloodborne', 'Halo']);
});
test('trofeos: solo platinos / solo 100 %', () => {
  eq(TF({ kind: 'platinum', sort: 'name' }), ['Astro Bot', 'Bloodborne']);
  eq(TF({ kind: 'complete', sort: 'name' }), ['Bloodborne', 'Halo']);
});
test('trofeos: en progreso excluye completos y los no empezados', () => {
  eq(TF({ kind: 'progress' }), ['Ghost']);
});
test('trofeos: filtro de plataforma y búsqueda', () => {
  eq(TF({ src: 'xbox', kind: 'all', sort: 'name' }), ['Halo', 'Sin empezar']);
  eq(TF({ q: 'astro' }), ['Astro Bot']);
});
test('trofeos: recuentos', () => {
  const s = APP.trophyStats(APP.trophyList(TROPHY_STORE));
  eq([s.platinum, s.complete, s.done, s.bySrc.psn, s.bySrc.xbox], [2, 2, 3, 2, 1]);
});
test('trofeos: fuente de las marcas manuales (PC según tienda, Android = Google Play)', () => {
  eq([
    APP.manualSrc({ platform: 'pc', store: 'epic' }), APP.manualSrc({ platform: 'pc', store: 'steam' }),
    APP.manualSrc({ platform: 'pc' }), APP.manualSrc({ platform: 'pc', store: 'other' }),
    APP.manualSrc({ platform: 'android' }), APP.manualSrc({ platform: 'ps3' }), APP.manualSrc({ platform: 'nsw' }),
  ], ['epic', 'steam', 'pc', 'pc', 'gplay', 'psn', 'nintendo']);
});
test('trofeos: incluye lo marcado a mano en la biblioteca, sin duplicar lo sincronizado', () => {
  setLibrary([
    { id: 'e1', name: 'Alan Wake 2', platform: 'pc', store: 'epic', ach: 'platinum' },
    { id: 'p1', name: 'Bloodborne', platform: 'ps4', ach: 'platinum' },      // ya viene de PSN
    { id: 'g1', name: 'Juego móvil', platform: 'android', ach: 'complete' },
    { id: 'x1', name: 'Sin marca', platform: 'pc' },
  ], {});
  const l = APP.trophyList(TROPHY_STORE, APP.G);
  const man = l.filter(t => t.manual).map(t => [t.name, t.src, t.platinum]);
  eq(man, [['Alan Wake 2', 'epic', true], ['Juego móvil', 'gplay', false]]);
  eq(l.filter(t => t.name === 'Bloodborne').length, 1);
});
test('trofeos: el mismo juego en varias plataformas sale una vez y suma las horas', () => {
  setLibrary([
    { id: 'r1', name: 'Rocket League', platform: 'pc', store: 'epic', ach: 'complete', hours: 50 },   // Epic: a mano
    { id: 'd1', name: "Dante's Inferno", platform: 'ps3', ach: 'platinum' },
  ], {});
  const store = {
    psn: { syncedAt: 1, titles: [
      { id: 'p1', name: 'Rocket League', platinum: false, complete: false, earned: 5, total: 40, pct: 13 },
      { id: 'p2', name: "DANTE'S INFERNO", platinum: true, complete: false, earned: 40, total: 49, pct: 82 },
    ], playtime: [{ name: 'Rocket League', min: 600 }] },
    steam: { syncedAt: 1, titles: [], playtime: [{ name: "Dante's Inferno", min: 900 }] },
  };
  const l = APP.trophyList(store, APP.G);
  eq(l.length, 2);
  const rl = l.find(t => t.name === 'Rocket League');
  eq([rl.manual, rl.complete, rl.srcs, rl.min], [true, true, ['epic', 'psn'], 3600]);   // 50 h a mano + 10 h PSN
  const di = l.find(t => /dante/i.test(t.name));
  eq([!!di.manual, di.platinum, di.src, di.parts.length, di.min], [false, true, 'psn', 2, 900]);
  // Filtrar por PSN encuentra también el unido cuyo principal es de Epic
  eq(APP.filterTrophies(l, { kind: 'done', src: 'psn', q: '', sort: 'name' }).length, 2);
  const s = APP.trophyStats(l);
  eq([s.done, s.doneMin, s.doneWithMin], [2, 4500, 2]);
});
test('trofeos: las horas a mano sustituyen a las de la cuenta de la misma plataforma', () => {
  setLibrary([{ id: 'a1', name: 'Astro Bot', platform: 'ps5', ach: 'platinum', hours: 20 }], {});
  const store = { psn: { syncedAt: 1, titles: [{ id: 'x', name: 'ASTRO BOT', platinum: true, complete: true, earned: 45, total: 45, pct: 100 }],
                         playtime: [{ name: 'Astro Bot', min: 900 }] } };
  const t = APP.trophyList(store, APP.G)[0];
  eq([t.min, Object.keys(t.minBy)], [1200, ['lib:a1']]);
});
test('trofeos: un vínculo a mano une títulos con nombres distintos', () => {
  setLibrary([
    { id: 'n3', name: 'Naruto Shippuden: Ultimate Ninja Storm 3 Full Burst', platform: 'ps3', ach: 'platinum', hours: 40 },
    { id: 'n4', name: 'Naruto Shippuden: Ultimate Ninja Storm 4', platform: 'ps4' },
  ], {});
  const store = { psn: { syncedAt: 1, titles: [
    { id: 'NPWR03525_00', name: 'NARUTO STORM 3', platinum: true, complete: true, earned: 55, total: 55, pct: 100 },
  ] } };
  eq(APP.trophyList(store, APP.G).length, 2);                    // sin vínculo: dos juegos
  const prefs = { 'psn:NPWR03525_00': { lib: 'n3' } };
  const l = APP.trophyList(store, APP.G, prefs);
  eq(l.length, 1);
  eq([l[0].name, l[0].gameId, l[0].srcs, l[0].platinum, l[0].min], ['NARUTO STORM 3', 'n3', ['psn'], true, 2400]);
  eq(APP.trophyList(store, APP.G, { 'psn:NPWR03525_00': { lib: 'borrado' } }).length, 2);   // juego ya no existe
  // Revisar propone marcar el juego vinculado (aunque no se llame igual)
  const g4 = APP.G.find(g => g.id === 'n4'); g4.ach = null;
  const linked4 = APP.withLinks(store, { 'psn:NPWR03525_00': { lib: 'n4' } }, APP.G);
  eq(APP.trophySuggestions(APP.G, linked4).map(s => [s.id, s.want]), [['n4', 'platinum']]);
  eq(APP.trophySuggestions(APP.G, store), []);
});
test('trofeos: candidatos para vincular (sugeridos por palabras y por búsqueda)', () => {
  setLibrary([
    { id: 'n3', name: 'Naruto Shippuden: Ultimate Ninja Storm 3 Full Burst', platform: 'ps3' },
    { id: 'n4', name: 'Naruto Shippuden: Ultimate Ninja Storm 4', platform: 'ps4' },
    { id: 'h', name: 'Halo 3', platform: 'xbox' },
  ], {});
  const t = { src: 'psn', name: 'NARUTO STORM 3' };
  eq(APP.linkCandidates(t, APP.G).map(g => g.id), ['n3', 'n4']);
  eq(APP.linkCandidates(t, APP.G, 'full bur').map(g => g.id), ['n3']);
  eq(APP.linkCandidates(t, APP.G, 'zelda'), []);
});
test('tiempo jugado: el progreso vinculado a mano llega a la ficha', () => {
  setLibrary([{ id: 'n3', name: 'Naruto Shippuden: Ultimate Ninja Storm 3 Full Burst', platform: 'ps3' }], {});
  const store = APP.withLinks({ psn: { titles: [{ id: 'X', name: 'NARUTO STORM 3', earned: 55, total: 55, pct: 100 }],
                                       playtime: [{ name: 'NARUTO STORM 3', min: 300 }] } }, { 'psn:X': { lib: 'n3' } }, APP.G);
  APP.setPlaytime(store);
  eq(APP.trophyFor(APP.G[0]).pct, 100);
  eq(APP.playtimeFor(APP.G[0]), { src: 'psn', min: 300 });
  APP.setPlaytime({});
});
test('tiempo jugado: las horas a mano mandan sobre la cuenta', () => {
  run(`setPlaytime({ steam: { playtime: [{ name: 'Celeste', min: 300 }] } })`);
  eq(run(`playtimeFor({ name: 'Celeste', platform: 'pc', hours: 12.5 })`), { src: 'manual', min: 750 });
  eq(run(`playtimeFor({ name: 'Celeste', platform: 'pc' })`).min, 300);
  eq(run(`realHours({ name: 'Solo Epic', platform: 'pc', store: 'epic', hours: 8 })`), 8);
  run('setPlaytime({})');
});
test('tiempo jugado: también se encuentra por el nombre de la tienda', () => {
  run(`setPlaytime({ steam: { playtime: [{ id: '3813570', name: 'Pixel Combat Shooter', min: 1577 }],
    titles: [{ id: '3813570', name: 'Pixel Combat Shooter', storeName: 'Pixel Combat: Zombie Shooter', earned: 76, total: 76, pct: 100 }] } })`);
  eq(run(`playtimeFor({ name: 'Pixel Combat: Zombie Shooter', platform: 'pc' })`), { src: 'steam', min: 1577 });
  eq(run(`playtimeFor({ name: 'Pixel Combat Shooter', platform: 'pc' })`).min, 1577);
  run('setPlaytime({})');
});
test('tiempo jugado: un vínculo a mano vale aunque el juego no tenga logros', () => {
  const games = [{ id: 'mj', name: 'Minecraft: Java Edition', platform: 'pc' }];
  const linked = APP.withLinks({ xbox: { playtime: [{ id: '17', name: 'Minecraft para Android', min: 32503 }] } },
    { 'xbox:17': { lib: 'mj' } }, games);
  APP.setPlaytime(linked);
  eq(APP.playtimeFor(games[0]), { src: 'xbox', min: 32503 });
  eq(APP.playtimeFor({ id: 'otro', name: 'Minecraft: Java Edition', platform: 'pc' }), null);   // sólo el vinculado
  APP.setPlaytime({});
});
test('trofeos: trofeo clave = platino, si no el último conseguido', () => {
  eq(APP.keyTrophy([{ name: 'a', earned: true, at: '2024' }, { name: 'P', type: 'platinum', earned: true, at: '2023' }]).name, 'P');
  eq(APP.keyTrophy([{ name: 'a', earned: true, at: '2024-01' }, { name: 'b', earned: true, at: '2024-05' }, { name: 'c', earned: false }]).name, 'b');
  eq(APP.keyTrophy([{ name: 'c', earned: false }]), null);
});
test('trofeos: el trofeo elegido manda sobre el automático', () => {
  const trs = [{ tid: '1', name: 'Final', earned: true, at: '2024-01' }, { tid: '2', name: 'Último', earned: true, at: '2024-05' }];
  eq(APP.keyTrophy(trs).name, 'Último');
  eq(APP.keyTrophy(trs, '1').name, 'Final');
  eq(APP.keyTrophy(trs, 'no-existe').name, 'Último');      // elección caducada → automático
});
test('trofeos: ocultos fuera de la lista salvo en el filtro «Ocultos»', () => {
  const list = APP.trophyList(TROPHY_STORE);
  const ghost = list.find(t => t.name === 'Ghost');
  const prefs = { [APP.prefKey(ghost)]: { hidden: true } };
  const names = kind => APP.filterTrophies(list, { kind, src: '', q: '', sort: 'name' }, prefs).map(t => t.name);
  eq(names('progress'), []);
  eq(names('hidden'), ['Ghost']);
  ok(!names('all').includes('Ghost'));
});
test('trofeos: agrupar por plataforma conserva el orden', () => {
  const g = APP.groupBySrc(APP.filterTrophies(APP.trophyList(TROPHY_STORE), { kind: 'all', sort: 'name' }));
  eq(g.map(([s, l]) => [s, l.map(t => t.name)]), [['psn', ['Astro Bot', 'Bloodborne', 'Ghost']], ['xbox', ['Halo', 'Sin empezar']]]);
});
test('todos los trofeos: filtros, rareza y pendientes de juegos ocultos', () => {
  const all = [
    { src: 'psn', gid: 'A', game: 'Astro', name: 'Plati', type: 'platinum', earned: true, at: '2024-05', rarity: 13.3 },
    { src: 'psn', gid: 'A', game: 'Astro', name: 'Bronce1', type: 'bronze', earned: true, at: '2024-01', rarity: 80 },
    { src: 'xbox', gid: 'H', game: 'Halo', name: 'Difícil', earned: true, at: '2023-01', rarity: 2 },
    { src: 'psn', gid: 'G', game: 'Ghost', name: 'Pendiente', type: 'gold', earned: false },
  ];
  const f = (st, prefs) => APP.filterAll(all, { earned: 'got', src: '', type: '', q: '', sort: 'recent', ...st }, prefs || {}).map(x => x.name);
  eq(f({}), ['Plati', 'Bronce1', 'Difícil']);
  eq(f({ sort: 'rare' }), ['Difícil', 'Plati', 'Bronce1']);
  eq(f({ type: 'platinum' }), ['Plati']);
  eq(f({ q: 'halo' }), ['Difícil']);
  eq(f({ earned: 'no' }), ['Pendiente']);
  eq(f({ earned: 'no' }, { 'psn:G': { hidden: true } }), []);
  // Juego base / DLC: sin grupo (Steam, Xbox) cuenta como juego base
  all.push({ src: 'psn', gid: 'A', game: 'Astro', name: 'Nivel extra', type: 'bronze', earned: true, at: '2024-06', group: '001' });
  all[0].group = 'default';
  eq(f({ content: 'extra' }), ['Nivel extra']);
  eq(f({ content: 'base' }), ['Plati', 'Bronce1', 'Difícil']);
});
test('todos los trofeos por juego: agrupa por plataforma + juego y ordena', () => {
  const all = [
    { src: 'psn', gid: 'A', game: 'Astro', name: 'a1', earned: true, at: '2024-05', rarity: 13 },
    { src: 'xbox', gid: 'H', game: 'Halo', name: 'h1', earned: true, at: '2024-09', rarity: 2 },
    { src: 'psn', gid: 'A', game: 'Astro', name: 'a2', earned: false, rarity: 40 },
    { src: 'steam', gid: 'A', game: 'Astro', name: 's1', earned: true, at: '2020-01' },
  ];
  const g = APP.groupTrophiesByGame(all);
  eq(g.map(x => [x.key, x.items.map(i => i.name)]), [['psn:A', ['a1', 'a2']], ['xbox:H', ['h1']], ['steam:A', ['s1']]]);
  eq(APP.sortGameGroups(g, 'recent').map(x => x.key), ['xbox:H', 'psn:A', 'steam:A']);
  eq(APP.sortGameGroups(g, 'rare').map(x => x.key), ['xbox:H', 'psn:A', 'steam:A']);
  eq(APP.sortGameGroups(g, 'game').map(x => x.key), ['psn:A', 'steam:A', 'xbox:H']);
});

test('trofeos: portada uniforme (biblioteca > cápsula vertical de Steam > icono)', () => {
  const covers = new Map([['astro bot', '/covers/astro.webp']]);
  eq(APP.coverFor({ src: 'psn', id: 'N1', name: 'ASTRO BOT™', icon: 'https://psn/i.png' }, covers),
     { src: '/covers/astro.webp', fb: 'https://psn/i.png' });
  eq(APP.coverFor({ src: 'steam', id: '620', name: 'Portal 2', icon: 'https://h.jpg' }, covers).src,
     'https://cdn.cloudflare.steamstatic.com/steam/apps/620/library_600x900.jpg');
  eq(APP.coverFor({ src: 'xbox', id: '9', name: 'Halo', icon: 'https://x.png' }, covers), { src: 'https://x.png', fb: null });
  eq(APP.coverFor({ src: 'xbox', id: '9', name: 'GTA V (PC)', icon: 'https://x.png' }, new Map([['gta v', '/c.webp']])).src, '/c.webp');
});

test('captura: la rejilla llena el lienzo sin pasarse', () => {
  for (const [aw, ah, n, minCols] of [[968, 1070, 25, 3], [1792, 818, 25, 5], [968, 1070, 3, 3], [1792, 818, 60, 5]]) {
    const L = APP.layoutCollage(aw, ah, [n], { minCols });
    ok(L && L.shown === n, `caben ${n} en ${aw}x${ah}`);
    const rows = Math.ceil(n / L.cols);
    ok(rows * L.rowH - L.gap <= ah + 0.01, 'alto');
    ok(L.cols * L.cw + (L.cols - 1) * L.gap <= aw + 0.01, 'ancho');
    // con una columna menos ya no cabría (son las portadas más grandes posibles)
    if (L.cols > minCols) ok(!APP.layoutCollage(aw, ah, [n], { minCols: L.cols - 1 }) || APP.layoutCollage(aw, ah, [n], { minCols: L.cols - 1 }).cols >= L.cols);
  }
});
test('captura: si no cabe todo, recorta y lo dice', () => {
  const L = APP.layoutCollage(968, 1070, [400], { minCols: 3 });
  ok(L.shown < 400 && L.cw >= 64);
  eq(APP.trimCounts([5, 5, 5], 8), [5, 3]);
  const G2 = APP.layoutCollage(968, 1070, [4, 6, 2], { headers: true, minCols: 3 });
  ok(G2.hdrH > 0 && G2.shown === 12);
});
test('trofeos: portada de Steam con la ruta real y el nombre de la tienda', () => {
  const t = { src: 'steam', id: '3813570', name: 'Pixel Combat Shooter', storeName: 'Pixel Combat: Zombie Shooter',
              cover: 'https://shared.akamai.steamstatic.com/x/library_capsule.jpg', icon: 'https://h.jpg' };
  eq(APP.coverFor(t, new Map()).src, 'https://shared.akamai.steamstatic.com/x/library_capsule.jpg');
  eq(APP.coverFor(t, new Map([['pixel combat zombie shooter', '/covers/p.webp']])).src, '/covers/p.webp');
});

test('te falta poco: ≥60 % o ≤5 por sacar, sin completar, los que menos faltan primero', () => {
  const list = [
    { src: 'psn', id: 'a', name: 'A', earned: 45, total: 50, pct: 90 },   // faltan 5
    { src: 'psn', id: 'b', name: 'B', earned: 8, total: 10, pct: 80 },    // faltan 2
    { src: 'psn', id: 'c', name: 'C', earned: 30, total: 50, pct: 60 },   // faltan 20, pero 60 %
    { src: 'psn', id: 'd', name: 'D', earned: 10, total: 10, pct: 100, platinum: true },
    { src: 'xbox', id: 'e', name: 'E', earned: 19, total: 20, pct: 95 },  // falta 1
    { src: 'steam', id: 'f', name: 'F', earned: 4, total: 9, pct: 44 },   // faltan 5, aunque 44 %
    { src: 'steam', id: 'g', name: 'G', earned: 10, total: 50, pct: 20 }, // lejos
    { src: 'steam', id: 'h', name: 'H', earned: 0, total: 3, pct: 0 },    // sin empezar
  ];
  eq(APP.nearList(list).map(t => t.name), ['E', 'B', 'A', 'F', 'C']);
  eq(APP.nearList(list, { 'xbox:e': { hidden: true } }).map(t => t.name), ['B', 'A', 'F', 'C']);
  eq(APP.filterTrophies(list, { kind: 'near', sort: 'recent' }).map(t => t.name), ['E', 'B', 'A', 'F', 'C']);
});
test('juego base / DLC: «faltan 3 para el platino» aunque falte el DLC', () => {
  const hzd = { src: 'psn', id: 'h', name: 'HZD', earned: 52, total: 79, pct: 62, groups: [
    { id: 'default', earned: 52, total: 56, plat: true, platGot: false },
    { id: '001', earned: 0, total: 2 }, { id: '002', earned: 0, total: 9 }, { id: '003', earned: 0, total: 12 }] };
  eq(APP.goalOf(hzd), { earned: 52, total: 55, left: 3, plat: true, pct: 95 });
  eq(APP.leftLabel(hzd), 'Faltan 3 para el platino');
  eq(APP.nearList([hzd, { src: 'psn', id: 'x', name: 'X', earned: 8, total: 10, pct: 80 }]).map(t => t.name), ['X', 'HZD']);
  // Con el platino ya conseguido, el DLC pendiente no lo saca de «completados»
  eq(APP.goalOf({ ...hzd, platinum: true }), null);
  // Juego base entero pero DLC a medias: la meta vuelve a ser el 100 %
  const base100 = { ...hzd, groups: [{ id: 'default', earned: 10, total: 10 }, { id: '001', earned: 1, total: 4 }] };
  eq(APP.goalOf(base100), null);
  eq(APP.leftLabel(base100), 'Faltan 27');
  // Sin grupos: como siempre
  eq(APP.leftLabel({ earned: 8, total: 10, pct: 80 }), 'Faltan 2');
});
test('juego base / DLC: grupos de la lista de trofeos, base primero', () => {
  const tr = [{ group: '001', earned: false }, { group: 'default', type: 'platinum', earned: false },
              { group: 'default', earned: true }, { earned: true }];
  eq(APP.trophyGroups(tr, [{ id: '001', name: 'Frozen Wilds' }]), [
    { id: 'default', earned: 2, total: 3, plat: true, platGot: false, name: 'Juego base' },
    { id: '001', earned: 0, total: 1, plat: false, platGot: false, name: 'Frozen Wilds' }]);
  eq(APP.trophyGroups([{ earned: true }, { group: 'default' }]), []);   // sin DLC: no hay desglose
});
test('línea de tiempo: vitrina año × mes, con los años vacíos y lo sin fecha aparte', () => {
  const e = (name, at, platinum = true, min = 0) => ({ t: { name, platinum, min }, at });
  const { rows, noDate } = APP.timelineGrid([
    e('A', '2026-03-10T12:00:00Z', true, 600), e('B', '2026-03-02T12:00:00Z', false, 60),
    e('C', '2023-11-05T12:00:00Z'), e('Sin', null)]);
  eq(rows.map(r => r.year), [2026, 2025, 2024, 2023]);
  eq(rows[0].months[2].map(x => x.t.name), ['B', 'A']);              // dentro del mes, en orden
  eq([rows[0].n, rows[0].plat, rows[0].min], [2, 1, 660]);
  eq(rows[1].n, 0);
  eq(noDate.map(x => x.t.name), ['Sin']);
  eq(APP.timelineGrid([]).rows, []);
});
test('línea de tiempo: fecha del platino, o del último logro, o la de la biblioteca', () => {
  const list = [
    { src: 'psn', id: 'P', name: 'Plati', platinum: true, last: '2026-03-01' },
    { src: 'xbox', id: 'X', name: 'Cien', complete: true, last: '2026-01-01' },
    { src: 'epic', id: 'lib:1', manual: true, name: 'Manual', platinum: true, last: '2025-06-01' },
    { src: 'psn', id: 'Q', name: 'A medias', last: '2026-05-01' },
  ];
  const all = [
    { src: 'psn', gid: 'P', type: 'platinum', earned: true, at: '2026-02-10T10:00:00Z' },
    { src: 'psn', gid: 'P', type: 'bronze', earned: true, at: '2026-02-11T10:00:00Z' },
    { src: 'xbox', gid: 'X', earned: true, at: '2025-12-20T10:00:00Z' },
    { src: 'xbox', gid: 'X', earned: true, at: '2025-12-24T10:00:00Z' },
  ];
  eq(APP.platinumTimeline(list, all).map(e => [e.t.name, String(e.at).slice(0, 10)]),
     [['Plati', '2026-02-10'], ['Cien', '2025-12-24'], ['Manual', '2025-06-01']]);
  eq(APP.platinumTimeline(list, all, {}, { only: 'platinum' }).map(e => e.t.name), ['Plati', 'Manual']);
  eq(APP.platinumTimeline(list, all, {}, { src: 'xbox' }).map(e => e.t.name), ['Cien']);
});
test('vitrina: los conseguidos más raros', () => {
  const all = [{ name: 'a', earned: true, rarity: 30 }, { name: 'b', earned: true, rarity: 1.2 },
    { name: 'c', earned: false, rarity: 0.1 }, { name: 'd', earned: true, rarity: null }, { name: 'e', earned: true, rarity: 4 }];
  eq(APP.rarestTrophies(all, 2).map(x => x.name), ['b', 'e']);
  const mono = [1, 2, 3].map(r => ({ src: 'psn', gid: 'M', name: 'm' + r, earned: true, rarity: r }))
    .concat([{ src: 'psn', gid: 'O', name: 'otro', earned: true, rarity: 9 }]);
  eq(APP.rarestTrophies(mono, 3, 2).map(x => x.name), ['m1', 'm2', 'otro']);
});
test('detectar tiendas: cruza PC sin tienda con Steam/Xbox, Steam primero', () => {
  eq(APP.looseName('Grand Theft Auto V Enhanced (PC)'), APP.looseName('Grand Theft Auto V'));
  eq(APP.looseName('Mortal Kombat 11: Ultimate'), APP.looseName('Mortal Kombat 11'));
  eq(APP.looseName('Ultimate Spider-Man'), 'ultimate spider man');
  const games = [
    { id: '1', name: 'Borderlands 2', platform: 'pc' },
    { id: '2', name: 'Grand Theft Auto V', platform: 'pc' },
    { id: '3', name: 'Hades', platform: 'pc', store: 'epic' },     // ya tiene tienda
    { id: '4', name: 'Borderlands 2', platform: 'ps3' },           // no es PC
    { id: '5', name: 'Celeste', platform: 'pc' },                  // sin coincidencia
  ];
  const plats = {
    steam: { titles: [{ name: 'Borderlands 2' }, { name: 'Hades' }] },
    xbox: { titles: [{ name: 'Grand Theft Auto V Enhanced (PC)' }, { name: 'Borderlands 2' }] },
  };
  const s = APP.suggestStores(games, plats);
  eq(s.map(x => [x.id, x.store]), [['1', 'steam'], ['2', 'xbox']]);
  eq(s[0].also, ['xbox']);
  eq(APP.suggestStores(games, {}), []);
});

test('revisar: platinos sincronizados sin marcar, respetando plataforma', () => {
  const games = [
    { id: '1', name: 'Astro Bot', platform: 'ps5' },
    { id: '2', name: 'Astro Bot', platform: 'pc' },                    // la de PC no es la de PSN
    { id: '3', name: 'Hades', platform: 'pc', ach: 'complete' },       // ya marcado
    { id: '4', name: 'Celeste', platform: 'pc' },                      // en Steam sin completar
    { id: '5', name: 'Left 4 Dead 2', platform: 'pc' },
  ];
  const plats = {
    psn: { titles: [{ name: 'ASTRO BOT', platinum: true }] },
    steam: { titles: [{ name: 'Hades', complete: true }, { name: 'Left 4 Dead 2', complete: true }, { name: 'Celeste', pct: 50 }] },
  };
  const s = APP.trophySuggestions(games, plats);
  eq(s.map(x => [x.id, x.want]), [['1', 'platinum'], ['5', 'complete']]);
  eq(APP.trophySuggestions(games, plats, new Set([s[0].key])).map(x => x.id), ['5']);
});

test('revisar: "Jugando" sin trofeos en 90 días se propone como parado', () => {
  const now = Date.parse('2026-11-26T00:00:00Z');
  const games = [
    { id: 'a', name: 'Minecraft Dungeons', platform: 'pc', status: 'playing' },
    { id: 'b', name: 'Astro Bot', platform: 'ps5', status: 'playing' },
    { id: 'c', name: 'Sin cuenta', platform: 'pc', status: 'playing' },
  ];
  const plats = {
    xbox: { titles: [{ name: 'Minecraft Dungeons', last: '2026-03-01T10:00:00Z' }] },
    psn: { titles: [{ name: 'ASTRO BOT', last: '2026-11-01T10:00:00Z' }] },
  };
  const s = APP.stalePlaying(games, plats, now, 90);
  eq(s.map(x => x.id), ['a']);
  ok(s[0].ago > 200);
});

test('dashboard: no cuenta los «Sin fin» salvo que los filtres', () => {
  const games = [{ id: 'a', status: 'done' }, { id: 'b', status: 'endless' }, { id: 'c', status: 'playing' }];
  const r = APP.dashSelection(games, new Set());
  eq(r.sel.map(g => g.id), ['a', 'c']);
  eq(r.all.map(g => g.id), ['a', 'b', 'c']);     // las horas sí los cuentan
  eq(r.endless, 1);
  const f = APP.dashSelection([games[1]], new Set(['endless']));
  eq(f.sel.map(g => g.id), ['b']);
  eq(f.endless, 0);
});

test('revisar: propone «Sin fin» sólo para juegos sin final conocidos', () => {
  const games = [
    { id: '1', name: 'Fortnite', status: 'playing' },
    { id: '2', name: 'Rocket League®', status: null },
    { id: '3', name: 'THE FINALS', status: null },
    { id: '4', name: 'Battlefield 6', status: null },              // tiene campaña
    { id: '5', name: 'Minecraft: Java Edition', status: 'playing' },
    { id: '6', name: 'Minecraft Dungeons', status: 'playing' },     // sí se termina
    { id: '7', name: 'Overwatch 2', status: 'backlog' },
    { id: '8', name: 'Valorant', status: 'endless' },               // ya lo está
    { id: '9', name: 'Call of Duty: Modern Warfare II', status: null },
  ];
  eq(APP.endlessSuggestions(games).map(s => s.id), ['1', '5', '7', '2', '3']);
  eq(APP.endlessSuggestions(games, new Set(['endless:1'])).map(s => s.id), ['5', '7', '2', '3']);
  eq(APP.missingFields({ name: 'f', status: 'endless', platform: 'ps5', acq: 'comprado' }), []);   // ni fecha ni nota
});

test('calendario: recién salidos (nuevo primero) y próximos (cercano primero)', () => {
  const now = 1_000_000_000, d = 86400;
  const r = APP.splitCalendar({
    recent: [{ igdbId: 1, releaseDate: now - 10 * d }, { igdbId: 2, releaseDate: now - 2 * d }, { igdbId: 3, releaseDate: now - 60 * d }],
    upcoming: [{ igdbId: 4, releaseDate: now + 90 * d }, { igdbId: 5, releaseDate: now + 3 * d }, { igdbId: 2, releaseDate: now - 2 * d }],
  }, now, 30);
  eq(r.recent.map(x => x.igdbId), [2, 1]);       // el de hace 60 días ya no; sin duplicados
  eq(r.upcoming.map(x => x.igdbId), [5, 4]);
});

test('siguientes trofeos: los N pendientes más comunes de cada juego', () => {
  const all = [
    { src: 'psn', gid: 'A', name: 'raro', earned: false, rarity: 2 },
    { src: 'psn', gid: 'A', name: 'facil', earned: false, rarity: 60 },
    { src: 'psn', gid: 'A', name: 'medio', earned: false, rarity: 20 },
    { src: 'psn', gid: 'A', name: 'hecho', earned: true, rarity: 90 },
    { src: 'psn', gid: 'A', name: 'sin dato', earned: false },
    { src: 'steam', gid: 'A', name: 'otra plataforma', earned: false, rarity: 99 },
    { src: 'psn', gid: 'B', name: 'b1', earned: true, rarity: 5 },
  ];
  const r = APP.nextTrophies(all, [{ src: 'psn', id: 'A' }, { src: 'psn', id: 'B' }], 2);
  eq(r.length, 1);                                // B no tiene pendientes
  eq(r[0].items.map(x => x.name), ['facil', 'medio']);
  eq(r[0].left, 4);
});

test('forma de obtención: el id antiguo se convierte sin perder el valor', () => {
  eq(APP.normAcq('pirata'), 'sinlicencia');
  eq(APP.normAcq('comprado'), 'comprado');
  eq(APP.normAcq(null), null);
  eq(APP.ACQ_LABELS.sinlicencia, 'Sin licencia');
  setLibrary([
    { id: 'a1', name: 'Viejo', acq: 'pirata', status: 'done', date: '2024-01-01' },
    { id: 'a2', name: 'Otro', acq: 'regalado', status: 'backlog' },
    { id: 'a3', name: 'Nada', status: 'wish' },
  ]);
  eq(APP.normalizeGames(), 1);
  eq(APP.G.map(g => g.acq), ['sinlicencia', 'regalado', undefined]);
  eq(APP.normalizeGames(), 0);                                   // idempotente
});

test('Excel a mano: estado, plataforma y adquisición se reconocen por su nombre', () => {
  const m = APP.matchCatalog;
  eq(m('status', 'Terminado'), 'done');
  eq(m('status', 'done'), 'done');
  eq(m('status', 'Por empezar'), 'backlog');
  eq(m('status', 'jugando'), 'playing');
  eq(m('platform', 'PlayStation 5'), 'ps5');
  eq(m('platform', 'PS 4'), 'ps4');
  eq(m('platform', 'Nintendo Switch'), 'nsw');
  eq(m('platform', 'Xbox Series X'), 'xbox');
  eq(m('platform', 'pc'), 'pc');
  eq(m('acq', 'Comprado'), 'comprado');
  eq(m('acq', 'Game Pass'), 'gamepass');
  eq(m('acq', 'pirata'), 'sinlicencia');
  eq(m('acq', 'Sin licencia'), 'sinlicencia');
  eq(m('status', 'cosa rara'), null);          // lo desconocido no se guarda
  eq(m('platform', ''), null);
});

test('biblioteca vacía: el aviso invita a empezar en vez de culpar a los filtros', () => {
  setLibrary([]);
  const empty = APP.emptyStateHTML('No hay juegos que coincidan con estos filtros.');
  ok(empty.includes('Tu biblioteca está vacía'));
  ok(empty.includes('data-action="openAddGame"'));
  ok(!empty.includes('filtros'));
  setLibrary([{ id: 'e1', name: 'Algo', status: 'backlog' }]);
  ok(APP.emptyStateHTML('No hay juegos que coincidan con estos filtros.').includes('filtros'));
});

test('revisar: campos que faltan y cola con los terminados primero', () => {
  eq(APP.missingFields({ name: 'x', status: 'done', platform: 'pc', acq: 'comprado' }), ['store', 'date', 'score']);
  eq(APP.missingFields({ name: 'y', status: 'backlog', platform: 'ps5', acq: 'regalado' }), []);
  eq(APP.missingFields({ name: 'z', status: 'backlog', platform: 'pc', acq: 'sinlicencia' }), []);   // sin licencia: sin tienda
  const q = APP.missingQueue([
    { id: '1', name: 'B', status: 'backlog', platform: 'pc' },
    { id: '2', name: 'A', status: 'done', date: '2025-01-01', score: 8, platform: 'ps5' },
    { id: '3', name: 'C', status: 'done', date: '2025-01-01', score: 8, platform: 'ps5', acq: 'comprado' },
  ]);
  eq(q.map(x => x.g.id), ['2', '1']);
  eq(APP.missingQueue([{ id: '1', name: 'B', platform: 'pc' }], new Set(['1'])), []);
});

test('resumen del año: trofeos por la fecha en que se completaron', () => {
  const list = [
    { src: 'psn', id: 'P1', name: 'Astro Bot', platinum: true, last: '2025-02-01' },
    { src: 'steam', id: '9', name: 'Hades', complete: true, last: '2024-05-01' },
    { src: 'pc', id: 'lib:x', manual: true, name: 'Manual', complete: true, last: '2025-07-07' },
  ];
  const all = [
    { src: 'psn', gid: 'P1', name: 'Platino', type: 'platinum', earned: true, at: '2025-01-20', rarity: 3.1, game: 'Astro Bot' },
    { src: 'psn', gid: 'P1', name: 'Raro', type: 'gold', earned: true, at: '2025-01-10', rarity: 0.9, game: 'Astro Bot' },
    { src: 'steam', gid: '9', name: 'Viejo', earned: true, at: '2024-05-01', rarity: 0.1, game: 'Hades' },
  ];
  const s = APP.trophyYearStats(list, all, 2025);
  eq([s.platinum, s.complete, s.earned], [1, 1, 2]);
  eq(s.rarest.name, 'Raro');
  eq(s.games, ['Astro Bot', 'Manual']);
});

test('"Más filtros" cuenta sólo los filtros plegados', () => {
  demoLibrary();
  run('DF.clearAll()');
  eq(run('DF.moreCount()'), 0);
  run("DF.state.status.add('done'); DF.state.store.add('steam')");
  eq(run('DF.moreCount()'), 0);
  run("DF.state.genre.add('RPG'); DF.state.scoreMin = 9");
  eq(run('DF.moreCount()'), 2);
  run('DF.clearAll()');
});

test('captura: con nombres la rejilla deja sitio al texto; formato 1:1 disponible', () => {
  ok(APP.FORMATS.square.w === APP.FORMATS.square.h);
  const L1 = APP.layoutCollage(968, 1000, [20], { lines: 1 });
  const L2 = APP.layoutCollage(968, 1000, [20], { lines: 2, aspect: 1 });
  const L0 = APP.layoutCollage(968, 1000, [20], { lines: 0 });
  ok(L1.textH > 0 && L2.textH > L1.textH && L0.textH === 0);
  ok(L0.cw >= L1.cw);                                  // sin nombres, portadas iguales o más grandes
  ok(L1.cw >= 88);                                     // con nombres, nunca ilegible
});

test('Tienda: PC · Epic en el texto de plataforma', () => {
  eq(APP.platformText({ platform: 'pc', store: 'epic' }), 'PC · Epic Games');
  eq(APP.platformText({ platform: 'ps4', store: 'epic' }), 'PS4');
});

test('trofeos: no toca la biblioteca', () => {
  setLibrary([{ id: 'a', name: 'Bloodborne', platform: 'ps4' }], {});
  APP.filterTrophies(APP.trophyList(TROPHY_STORE), { kind: 'all' });
  eq(APP.G[0].ach, undefined);
  eq(APP.metaOf(APP.G[0]).achSync, undefined);
});

test('Xbox existe como plataforma', () => {
  eq(run("PLATFORM_LABELS.xbox"), 'Xbox');
});

test('los filtros retirados ya no existen en el estado', () => {
  demoLibrary();
  // 'acq' volvió (filtrar Game Pass); el resto siguen retirados
  eq(run("['developer','doneFrom','doneTo','relMin','relMax'].filter(k=>k in DF.state)"), []);
});

test('hoursOf devuelve las horas de HLTB', () => {
  demoLibrary();
  eq(run("DF.hoursOf(G.find(g=>g.id==='a'))"), 40);
  eq(run("DF.hoursOf(G.find(g=>g.id==='d'))"), 0);
});

/* ── Orden de la biblioteca ─────────────────────────────────────────────────
   Regresión del fallo reportado: con un filtro puesto (Jugando, Deseados…) el
   orden elegido no se aplicaba, porque renderLib hacía return antes de
   ordenar. Estas pruebas fijan que el orden mande SIEMPRE. */
group('Orden de la biblioteca');

test('orden alfabético', () => {
  demoLibrary();
  eq(run("sortGames(G, 'name').map(g=>g.name)"), ['Alpha', 'Beta', 'Delta', 'Gamma']);
});

test('orden alfabético inverso', () => {
  demoLibrary();
  eq(run("sortGames(G, 'name-a').map(g=>g.name)"), ['Gamma', 'Delta', 'Beta', 'Alpha']);
});

test('orden por añadido: el último que metiste va primero', () => {
  demoLibrary();
  eq(run("sortGames(G, 'added-d').map(g=>g.id)"), ['d', 'c', 'b', 'a']);
});

test('un orden que no existe cae al alfabético, no revienta', () => {
  demoLibrary();
  eq(run("sortGames(G, 'hours-d').map(g=>g.name)"), ['Alpha', 'Beta', 'Delta', 'Gamma']);
});

test('orden por puntuación, en ambos sentidos', () => {
  demoLibrary();
  eq(run("sortGames(G, 'score-d').map(g=>g.id)"), ['a', 'c', 'b', 'd']);
  eq(run("sortGames(G, 'score-a').map(g=>g.id)"), ['d', 'b', 'c', 'a']);
});

test('el orden elegido a mano gana a la relevancia de la búsqueda', () => {
  demoLibrary();
  // Con el orden por defecto manda la relevancia difusa…
  const porRelevancia = run("sortGames(G, 'added-d', 'gamma').map(g=>g.id)");
  eq(porRelevancia[0], 'c', 'lo más parecido debería ir primero');
  // …pero si pides A-Z, mandas tú. Esto es justo lo que no funcionaba.
  eq(run("sortGames(G, 'name', 'gamma').map(g=>g.name)"), ['Alpha', 'Beta', 'Delta', 'Gamma']);
});

test('ordenar una selección ya filtrada respeta el filtro', () => {
  demoLibrary();
  run("DF.state.platform.add('pc')");
  eq(run("sortGames(DF.filtered(), 'name').map(g=>g.id)"), ['a', 'c']);
});

test('sortGames no toca la lista que recibe', () => {
  demoLibrary();
  run("sortGames(G, 'name')");
  eq(run('G.map(g=>g.id)'), ['a', 'b', 'c', 'd']);
});

test('toggleSort alterna el sentido de la columna', () => {
  demoLibrary();
  stubEl('gSort', { value: 'added-d' });
  // renderLib pinta al final: le damos los huecos mínimos que toca.
  ['gViewMode', 'gridWrap', 'gGrid', 'libCnt'].forEach(id => stubEl(id));
  run("toggleSort('name')");
  eq(run("$('gSort').value"), 'name');
  run("toggleSort('name')");
  eq(run("$('gSort').value"), 'name-a');
  clearEls();
});

/* ── Comparativa con la crítica (B3) ───────────────────────────────────── */
group('Comparativa con la crítica');

test('biasPairs sólo empareja juegos con ambas notas', () => {
  demoLibrary();
  eq(run('biasPairs(G).map(p=>p.game.id)'), ['a', 'b']);
});

test('la diferencia usa la misma escala (crítica /10)', () => {
  demoLibrary();
  // a: tu 9 vs crítica 80/100 = 8  → +1
  // b: tu 6 vs crítica 90/100 = 9  → -3
  eq(run('biasPairs(G).map(p=>Math.round(p.diff*10)/10)'), [1, -3]);
});

/* ── Incompletos (A2) ──────────────────────────────────────────────────── */
group('Vista Incompletos');

test('detecta los huecos de cada juego', () => {
  demoLibrary();
  setLocalCovers([]);
  const gaps = run("incompleteGaps(G.find(g=>g.id==='d')).map(x=>x.key)");
  ok(gaps.includes('score'), 'debería avisar de que falta la nota');
  ok(gaps.includes('cover'), 'debería avisar de que falta la portada');
});

test('un juego completo no aparece como incompleto', () => {
  const g = { id: 'z', name: 'Completo', status: 'done', date: '2024-01-01', score: 8 };
  setLibrary([g], { z: { developer: 'X', genres: ['RPG'], cover: 'http://c/x.webp' } });
  setLocalCovers([]);
  eq(run('incompleteGaps(G[0]).length'), 0);
});

/* ── Enriquecimiento (A1) ──────────────────────────────────────────────── */
group('Completar datos');

test('needsEnrich detecta lo que le falta a IGDB', () => {
  demoLibrary();
  ok(run("needsEnrich(G.find(g=>g.id==='d'))"), 'sin datos → necesita');
  ok(!run("needsEnrich(G.find(g=>g.id==='a'))"), 'con datos → no necesita');
});

test('applyIgdbToGame guarda desarrollador y notas', () => {
  const g = { id: 'g1', name: 'X' };
  setLibrary([g], { g1: {} });
  run(`applyIgdbToGame(G[0], { ok:true, developer:'Dev', publisher:'Pub',
       criticRating:77, criticCount:5, userRating:81, userCount:9, genres:['RPG'] })`);
  eq(run('META["g1"].developer'), 'Dev');
  eq(run('META["g1"].criticRating'), 77);
  eq(run('META["g1"].userRating'), 81);
});

test('applyIgdbToGame no pisa una traducción buena con inglés', () => {
  const g = { id: 'g1', name: 'X' };
  setLibrary([g], { g1: { summary: 'Un juego de aventuras en el que debes luchar por el mundo.' } });
  run(`applyIgdbToGame(G[0], { ok:true, translated:false,
       summary:'The player must fight through the world and help his friends before the battle.' })`);
  ok(run('META["g1"].summary').startsWith('Un juego'), 'debería conservar el español');
});

/* ── Resumen del año (D9) ──────────────────────────────────────────────── */
group('Resumen del año');

test('wrappedStats cuenta sólo los terminados del año', () => {
  demoLibrary();
  const s = run('wrappedStats(2024)');
  eq(s.total, 2);
  eq(s.year, 2024);
});

test('wrappedStats suma horas reales y calcula la nota media', () => {
  demoLibrary();
  // Sin tiempo de tus cuentas no se inventa: la estimación de HLTB no cuenta.
  run('setPlaytime({})');
  eq(run('wrappedStats(2024)').hours, 0);
  // Alpha (PC) en Steam: 30 h. Beta (PS5) en Steam no encaja; en PSN: 12 h.
  run(`setPlaytime({ steam: { playtime: [{ name: 'Alpha', min: 1800 }, { name: 'Beta', min: 6000 }] }, psn: { playtime: [{ name: 'Beta', min: 720 }] } })`);
  const s = run('wrappedStats(2024)');
  eq(s.hours, 42);            // 30 + 12
  eq(s.hoursN, 2);
  run('setPlaytime({})');
  eq(Math.round(s.avg * 10) / 10, 7.5);   // (9 + 6) / 2
});

test('wrappedStats elige el juegazo del año', () => {
  demoLibrary();
  eq(run('wrappedStats(2024).best.id'), 'a');
});

test('wrappedStats de un año vacío no rompe', () => {
  demoLibrary();
  const s = run('wrappedStats(1999)');
  eq(s.total, 0);
  eq(s.best, null);
});

test('wrappedYears lista los años con juegos', () => {
  demoLibrary();
  eq(run('wrappedYears()'), [2024]);
});

/* ── Recomendaciones (D10) ─────────────────────────────────────────────── */
group('Recomendaciones');

/** Biblioteca sintética: `spec` es {género: [notas...]}. */
function libreriaPorGenero(spec) {
  const games = [], meta = {};
  let i = 0;
  Object.entries(spec).forEach(([genero, notas]) => {
    notas.forEach(score => {
      const id = 'g' + (i++);
      games.push({ id, name: 'Juego ' + id, score });
      meta[id] = { genresEn: [genero] };
    });
  });
  setLibrary(games, meta);
}

test('favouriteGenres usa los géneros en inglés que IGDB entiende', () => {
  libreriaPorGenero({ 'Role-playing (RPG)': [9, 8, 9] });
  const favs = run('favouriteGenres()');
  ok(favs.length > 0, 'debería salir algún género');
  eq(favs[0].genre, 'Role-playing (RPG)', 'debe ser el nombre de IGDB, no el traducido');
});

test('favouriteGenres ordena por lo que más te gusta', () => {
  libreriaPorGenero({ Puzzle: [10, 10, 9, 10], Racing: [3, 4, 3, 4] });
  eq(run('favouriteGenres()')[0].genre, 'Puzzle');
});

test('un género con 2 juegos ni siquiera entra', () => {
  // Era el caso real: "Card & Board Game" con 2 juegos a 9 encabezaba la lista.
  libreriaPorGenero({ 'Card & Board Game': [9, 9], Adventure: [8, 8, 9, 8, 9] });
  const favs = run('favouriteGenres()');
  ok(!favs.some(f => f.genre === 'Card & Board Game'), 'muy pocas muestras para fiarse');
  eq(favs[0].genre, 'Adventure');
});

test('a notas parecidas, gana el género con más recorrido', () => {
  // Sin ponderar, 3 juegos a 9.0 le ganaban a 100 juegos a 8.9. No tiene sentido.
  const muchos = Array(100).fill(8.9);
  libreriaPorGenero({ Adventure: muchos, Strategy: [9, 9, 9] });
  eq(run('favouriteGenres()')[0].genre, 'Adventure');
});

test('la media ponderada modera los géneros con pocas muestras', () => {
  libreriaPorGenero({ Shooter: Array(20).fill(5), Puzzle: [10, 10, 10] });
  const puzzle = run('favouriteGenres()').find(f => f.genre === 'Puzzle');
  ok(puzzle.score < puzzle.avg, 'con 3 juegos la nota se modera');
  ok(puzzle.score > 6, 'pero sigue destacando sobre la media global');
});

test('favouriteGenres informa de cuántos juegos sostienen cada género', () => {
  libreriaPorGenero({ Puzzle: [9, 8, 9, 10] });
  eq(run('favouriteGenres()')[0].n, 4);
});

test('sin juegos puntuados no hay géneros favoritos', () => {
  setLibrary([{ id: 'a', name: 'A' }], { a: { genresEn: ['Puzzle'] } });
  eq(run('favouriteGenres().length'), 0);
});

/* ── Elegir el género a mano ───────────────────────────────────────────── */

test('genreStats incluye también los géneros con pocas muestras', () => {
  libreriaPorGenero({ 'Card & Board Game': [9, 9], Adventure: [8, 8, 9, 8, 9] });
  const todos = run('genreStats().map(s=>s.genre)');
  ok(todos.includes('Card & Board Game'), 'el desplegable debe ofrecerlo aunque no sea favorito');
  ok(todos.includes('Adventure'));
});

test('genreStats enseña el nombre en español y guarda el de IGDB', () => {
  setLibrary(
    [{ id: 'a', name: 'A', score: 9 }, { id: 'b', name: 'B', score: 8 }],
    {
      a: { genresEn: ['Role-playing (RPG)'], genres: ['Rol (RPG)'] },
      b: { genresEn: ['Role-playing (RPG)'], genres: ['Rol (RPG)'] },
    });
  const s = run('genreStats()')[0];
  eq(s.genre, 'Role-playing (RPG)', 'a IGDB se le manda el inglés');
  eq(s.label, 'Rol (RPG)', 'al usuario se le enseña el español');
});

test('sin traducción, la etiqueta cae al nombre original', () => {
  libreriaPorGenero({ Puzzle: [9, 8, 9] });
  eq(run('genreStats()')[0].label, 'Puzzle');
});

test('en automático se buscan los géneros favoritos', () => {
  libreriaPorGenero({ Puzzle: [10, 10, 9], Racing: [3, 4, 3] });
  clearEls();
  stubEl('recGenre', { value: '' });
  eq(run('recGenresToUse().map(g=>g.genre)'), run('favouriteGenres().map(g=>g.genre)'));
  clearEls();
});

test('al elegir un género se busca sólo ese', () => {
  libreriaPorGenero({ Puzzle: [10, 10, 9], Racing: [3, 4, 3] });
  clearEls();
  stubEl('recGenre', { value: 'Racing' });
  eq(run('recGenresToUse().map(g=>g.genre)'), ['Racing'],
    'aunque Racing sea el que peor puntúas, mandas tú');
  clearEls();
});

test('un género elegido a mano no necesita el mínimo de juegos', () => {
  // Con 2 juegos no es "favorito", pero si lo pides expresamente vale.
  libreriaPorGenero({ Strategy: [9, 9], Adventure: [8, 8, 8, 8] });
  clearEls();
  stubEl('recGenre', { value: 'Strategy' });
  eq(run('recGenresToUse().map(g=>g.genre)'), ['Strategy']);
  clearEls();
});

test('el desplegable lista los géneros con su media y su recuento', () => {
  libreriaPorGenero({ Puzzle: [10, 10, 9, 10] });
  clearEls();
  const sel = stubEl('recGenre');
  run('fillRecGenres()');
  ok(sel.innerHTML.includes('Automático'), 'siempre debe existir el modo automático');
  ok(sel.innerHTML.includes('Puzzle · 9.8 (4)'), 'media y número de juegos a la vista');
  clearEls();
});

test('un género que desaparece de la biblioteca vuelve a automático', () => {
  libreriaPorGenero({ Puzzle: [9, 8, 9] });
  clearEls();
  const sel = stubEl('recGenre', { value: 'Racing' });   // ya no existe
  run('fillRecGenres()');
  eq(sel.value, '', 'no debe quedarse buscando un género inexistente');
  clearEls();
});

test('sin géneros el desplegable se desactiva', () => {
  setLibrary([{ id: 'a', name: 'A' }], { a: {} });
  clearEls();
  const sel = stubEl('recGenre');
  run('fillRecGenres()');
  eq(sel.disabled, true);
  clearEls();
});

/* ── Ficha: modo biblioteca vs. descubrimiento ─────────────────────────── */
group('Ficha del juego');

/** Monta un modal de detalle de mentira con sus tres bloques. */
function montarFicha() {
  clearEls();
  const overlay = stubEl('detailModal');
  const paneles = ['datos', 'info', 'enlaces'].map(n => {
    const p = fakeEl();
    p.dataset.panel = n;
    return p;
  });
  stubSel('.detail-panel', paneles);
  stubSel('#detailModal .detail-body-scroll', []);
  const visible = n => !paneles.find(p => p.dataset.panel === n).classList.contains('hidden');
  return { overlay, paneles, visible };
}

test('en tu biblioteca se ve todo de una: datos, imágenes y enlaces', () => {
  const f = montarFicha();
  run("setDetailMode('library')");
  ok(f.visible('datos'), 'lo que se edita');
  ok(f.visible('info'), 'las capturas y la ficha');
  ok(f.visible('enlaces'), 'y los enlaces, sin ir a buscarlos');
  clearEls();
});

test('en descubrimiento se esconden los datos editables', () => {
  const f = montarFicha();
  run("setDetailMode('discovery')");
  eq(f.visible('datos'), false, 'no hay nada que editar en un juego que no tienes');
  ok(f.visible('info'), 'lo demás sigue a la vista');
  ok(f.visible('enlaces'));
  ok(f.overlay.classList.contains('modo-descubrir'), 'el CSS necesita saberlo');
  clearEls();
});

test('al agregarlo a la biblioteca reaparecen los datos', () => {
  const f = montarFicha();
  run("setDetailMode('discovery')");
  run("setDetailMode('library')");
  ok(f.visible('datos'), 'ya es tuyo: se puede puntuar');
  ok(f.visible('info'), 'y sin perder lo que ya se veía');
  ok(!f.overlay.classList.contains('modo-descubrir'));
  clearEls();
});

test('ningún bloque se esconde al cambiar de modo salvo el de datos', () => {
  // Regresión: con pestañas, abrir una escondía las otras dos. Ya no.
  const f = montarFicha();
  run("setDetailMode('library')");
  eq(f.paneles.filter(p => p.classList.contains('hidden')).length, 0);
  run("setDetailMode('discovery')");
  eq(f.paneles.filter(p => p.classList.contains('hidden')).length, 1);
  clearEls();
});

/* ── Reparto de capturas y ficha ───────────────────────────────────────── */

/** Monta la pestaña Info de mentira. `ficha` = si hay datos a la derecha. */
function montarInfo(ficha) {
  clearEls();
  const bar = stubEl('dScreenshotsBar');
  const grid = stubEl('dScreenshots');
  const layout = stubEl('dInfoLayout');
  stubEl('dCompanies', { innerHTML: ficha ? '<dl>Gearbox</dl>' : '' });
  stubEl('dRatingsDetail', { innerHTML: '' });
  stubEl('dExtraInfo', { innerHTML: '' });
  return { bar, grid, layout, fotos: () => (grid.innerHTML.match(/<img/g) || []).length };
}

test('con ficha al lado, las capturas van de dos en dos', () => {
  const f = montarInfo(true);
  run('buildScreenshots(["1","2","3","4","5","6"])');
  eq(f.fotos(), 6, 'seis llenan tres filas de dos');
  ok(!f.layout.classList.contains('sin-ficha'));
  clearEls();
});

test('una captura suelta no descuadra la última fila', () => {
  const f = montarInfo(true);
  run('buildScreenshots(["1","2","3","4","5"])');
  eq(f.fotos(), 4, 'con 5 se enseñan 4: dos filas completas');
  clearEls();
});

test('sin ficha, las capturas ocupan el ancho completo de tres en tres', () => {
  const f = montarInfo(false);
  run('buildScreenshots(["1","2","3","4","5","6"])');
  ok(f.layout.classList.contains('sin-ficha'), 'no debe dejar medio panel vacío');
  eq(f.fotos(), 6, 'seis llenan dos filas de tres');
  clearEls();
});

test('sin ficha y con 4 capturas, se enseñan 3', () => {
  const f = montarInfo(false);
  run('buildScreenshots(["1","2","3","4"])');
  eq(f.fotos(), 3, 'una fila completa de tres');
  clearEls();
});

test('con menos capturas que columnas se enseñan todas', () => {
  const f = montarInfo(true);
  run('buildScreenshots(["1"])');
  eq(f.fotos(), 1, 'una sola captura no se descarta');
  clearEls();
});

test('sin capturas la ficha ocupa todo el ancho', () => {
  const f = montarInfo(true);
  run('hideScreenshots()');
  ok(f.layout.classList.contains('solo-ficha'));
  ok(f.bar.classList.contains('hidden'));
  eq(f.grid.innerHTML, '');
  clearEls();
});

test('al rellenar la ficha después, el reparto se recalcula', () => {
  // Es el orden real: primero llegan las capturas, luego los datos de IGDB.
  const f = montarInfo(false);
  run('buildScreenshots(["1","2","3","4","5","6"])');
  ok(f.layout.classList.contains('sin-ficha'), 'de momento no hay ficha');
  els.dCompanies.innerHTML = '<dl>Gearbox</dl>';
  run('syncInfoLayout()');
  ok(!f.layout.classList.contains('sin-ficha'), 'ya hay ficha: vuelve a dos columnas');
  clearEls();
});

/* ── Deseados ordenables (D13) ─────────────────────────────────────────── */
group('Lista de deseos');

test('wishlistGames asigna rango a los que no lo tienen', () => {
  setLibrary([
    { id: 'w1', name: 'Uno', status: 'wish' },
    { id: 'w2', name: 'Dos', status: 'wish' },
  ], {});
  const list = run('wishlistGames()');
  eq(list.length, 2);
  ok(list.every(g => g.wishRank > 0), 'todos deberían tener rango');
});

test('wishlistGames ordena por prioridad', () => {
  setLibrary([
    { id: 'w1', name: 'Uno', status: 'wish', wishRank: 2 },
    { id: 'w2', name: 'Dos', status: 'wish', wishRank: 1 },
  ], {});
  eq(run('wishlistGames().map(g=>g.id)'), ['w2', 'w1']);
});

test('Deseados respeta el orden elegido (antes lo ignoraba)', () => {
  setLibrary([
    { id: 'w1', name: 'Zelda',  status: 'wish', wishRank: 1 },
    { id: 'w2', name: 'Amnesia', status: 'wish', wishRank: 2 },
  ], {});
  // Con el orden por defecto manda TU prioridad arrastrada.
  eq(run("wishlistGames(G).map(g=>g.id)"), ['w1', 'w2']);
  // Pidiendo A-Z, manda el alfabeto.
  eq(run("sortGames(wishlistGames(G), 'name').map(g=>g.name)"), ['Amnesia', 'Zelda']);
});

test('Deseados solo mira la selección que le pasan', () => {
  setLibrary([
    { id: 'w1', name: 'Uno', status: 'wish' },
    { id: 'w2', name: 'Dos', status: 'wish' },
    { id: 'p1', name: 'Tres', status: 'playing' },
  ], {});
  eq(run("wishlistGames(G.filter(g=>g.id!=='w2')).map(g=>g.id)"), ['w1']);
});

/* ── Elegir al azar (B6) ───────────────────────────────────────────────── */
group('Elige por mí');

test('pickCandidates respeta el origen elegido', () => {
  demoLibrary();
  eq(run("pickCandidates('wish').map(g=>g.id)"), ['d']);
  eq(run("pickCandidates('playing').map(g=>g.id)"), ['c']);
});

test('por defecto entran pendientes, deseados y jugando', () => {
  demoLibrary();
  // en la biblioteca de prueba: c = jugando, d = deseado
  eq(run("pickCandidates('all').map(g=>g.id)"), ['c', 'd']);
});

test('los terminados nunca salen en la ruleta', () => {
  demoLibrary();
  const ids = run("pickCandidates('all').map(g=>g.id)");
  ok(!ids.includes('a') && !ids.includes('b'), 'no debería sugerir terminados');
});

/** Biblioteca pequeña con géneros, pensada para la ruleta. */
function libreriaRuleta() {
  setLibrary(
    [
      { id: 'p1', name: 'Uno',    status: 'backlog' },
      { id: 'p2', name: 'Dos',    status: 'backlog' },
      { id: 'p3', name: 'Tres',   status: 'wish' },
      { id: 'p4', name: 'Cuatro', status: 'playing' },
      { id: 'p5', name: 'Cinco',  status: 'done' },     // no debe contar nunca
    ],
    {
      p1: { genres: ['Disparos', 'Aventura'] },
      p2: { genres: ['Aventura'] },
      p3: { genres: ['Estrategia'] },
      p4: { genresEn: ['Platform'] },                    // sin traducir: respaldo
      p5: { genres: ['Disparos'] },
    });
}

test('genresOfGame usa el inglés si no hay traducción', () => {
  libreriaRuleta();
  eq(run("genresOfGame(byId('p4'))"), ['Platform']);
  eq(run("genresOfGame(byId('p2'))"), ['Aventura']);
});

test('la ruleta filtra por el género elegido', () => {
  libreriaRuleta();
  eq(run("pickPool('all','Aventura',0).map(g=>g.id)"), ['p1', 'p2']);
  eq(run("pickPool('all','Estrategia',0).map(g=>g.id)"), ['p3']);
});

test('sin género elegido salen todos los candidatos', () => {
  libreriaRuleta();
  eq(run("pickPool('all','',0).map(g=>g.id)"), ['p1', 'p2', 'p3', 'p4']);
});

test('el filtro de género no resucita los terminados', () => {
  libreriaRuleta();
  // p5 es de Disparos pero está terminado: sólo debe salir p1
  eq(run("pickPool('all','Disparos',0).map(g=>g.id)"), ['p1']);
});

test('el género se combina con el origen', () => {
  libreriaRuleta();
  eq(run("pickPool('wish','Estrategia',0).map(g=>g.id)"), ['p3']);
  eq(run("pickPool('backlog','Estrategia',0).map(g=>g.id)"), []);
});

test('el desplegable de géneros se llena con los del origen y su recuento', () => {
  libreriaRuleta();
  clearEls();
  stubEl('pickSource', { value: 'all' });
  const sel = stubEl('pickGenre');
  const hint = stubEl('pickGenreHint');
  run('fillPickGenres()');

  ok(sel.innerHTML.includes('Cualquiera'), 'siempre debe existir la opción neutra');
  ok(sel.innerHTML.includes('Aventura (2)'), 'debe indicar cuántos hay de cada género');
  ok(sel.innerHTML.includes('Platform (1)'), 'los géneros sin traducir también cuentan');
  ok(!sel.innerHTML.includes('Disparos (2)'), 'el terminado no debe sumar al recuento');
  eq(hint.textContent, '4 disponibles');
  clearEls();
});

test('cambiar de origen recalcula los géneros disponibles', () => {
  libreriaRuleta();
  clearEls();
  stubEl('pickSource', { value: 'playing' });
  const sel = stubEl('pickGenre');
  run('fillPickGenres()');
  ok(sel.innerHTML.includes('Platform (1)'), 'sólo el género del juego en curso');
  ok(!sel.innerHTML.includes('Aventura'), 'Aventura no tiene candidatos jugando');
  clearEls();
});

test('un género que se queda sin candidatos vuelve a «Cualquiera»', () => {
  libreriaRuleta();
  clearEls();
  stubEl('pickSource', { value: 'playing' });
  const sel = stubEl('pickGenre', { value: 'Estrategia' });   // elegido antes
  run('fillPickGenres()');
  eq(sel.value, '', 'no debe dejar un sorteo imposible seleccionado');
  clearEls();
});

test('sin géneros en la biblioteca el desplegable se desactiva', () => {
  setLibrary([{ id: 'x', name: 'Sin datos', status: 'backlog' }], { x: {} });
  clearEls();
  stubEl('pickSource', { value: 'all' });
  const sel = stubEl('pickGenre');
  const hint = stubEl('pickGenreHint');
  run('fillPickGenres()');
  eq(sel.disabled, true);
  eq(hint.textContent, 'sin datos de IGDB');
  clearEls();
});

/* ── Atajos y filtros del dashboard ────────────────────────────────────── */
group('Atajos del dashboard');

test('el atajo "Juegazos" filtra 9-10', () => {
  demoLibrary();
  run("DF.togglePreset('great')");
  eq(run('DF.filtered().map(g=>g.id)'), ['a']);
  ok(run("DF.presetActive('great')"), 'debería quedar marcado');
});

test('volver a pulsar el atajo lo desactiva', () => {
  demoLibrary();
  run("DF.togglePreset('great')");
  run("DF.togglePreset('great')");
  eq(run('DF.filtered().length'), 4);
  ok(!run("DF.presetActive('great')"));
});

test('los atajos no se acumulan entre sí', () => {
  demoLibrary();
  run("DF.togglePreset('great')");
  run("DF.togglePreset('playing')");
  ok(!run("DF.presetActive('great')"), 'el anterior debería soltarse');
  eq(run('DF.filtered().map(g=>g.id)'), ['c']);
});

test('el atajo "Sin puntuar" deja solo los que no tienen nota', () => {
  demoLibrary();
  run("DF.togglePreset('noscore')");
  eq(run('DF.filtered().map(g=>g.id)'), ['d']);
});

test('clearAll también limpia el atajo "sin puntuar"', () => {
  demoLibrary();
  run("DF.togglePreset('noscore')");
  run('DF.clearAll()');
  eq(run('DF.state._noScore'), false);
  eq(run('DF.filtered().length'), 4);
});

test('cada atajo tiene etiqueta y se sabe si está activo', () => {
  ok(run('DF.presets.every(p => p.key && p.label && typeof p.apply === "function")'));
  ok(run('DF.presets.every(p => typeof DF.presetActive(p.key) === "boolean")'));
});

/* ── Meta anual (B8) ───────────────────────────────────────────────────── */
group('Meta anual');

test('doneThisYear cuenta los terminados del año', () => {
  demoLibrary();
  eq(run('doneThisYear(2024)'), 2);
  eq(run('doneThisYear(2023)'), 0);
});

/* ── Catálogos ─────────────────────────────────────────────────────────── */
group('Catálogos y coherencia');

test('cada plataforma tiene id y etiqueta', () => {
  ok(run('PLATFORMS.every(p => p.id && p.label)'));
});

test('las etiquetas de plataforma se derivan de la lista', () => {
  eq(run('PLATFORM_LABELS.pc'), 'PC');
  eq(run('Object.keys(PLATFORM_LABELS).length'), run('PLATFORMS.length'));
});

test('los estados tienen icono y estilo definidos', () => {
  ok(run('STATUSES.every(s => s.icon && s.badge && s.short)'));
});

test('todos los iconos usados por los catálogos existen', () => {
  ok(run('STATUSES.every(s => !!ICON_PATHS[s.icon])'), 'icono de estado inexistente');
  ok(run('ACQUISITIONS.every(a => !!ICON_PATHS[a.icon])'), 'icono de adquisición inexistente');
});

test('icon() devuelve SVG para un icono conocido y vacío si no existe', () => {
  ok(run("icon('trophy')").startsWith('<svg'));
  eq(run("icon('no-existe')"), '');
});

test('esc() escapa HTML peligroso', () => {
  eq(run(`esc('<img src=x onerror=alert(1)>')`),
     '&lt;img src=x onerror=alert(1)&gt;');
});

/* ── Delegación de eventos (16-actions.js) ─────────────────────────────────
   Estos tests sustituyen a lo que antes “garantizaba” el onclick inline: que
   cada control apunta a una acción que existe y que el despachador la ejecuta
   con los argumentos correctos.                                              */
group('Delegación de eventos');

test('runActionToken parsea argumentos y sustituye $el', () => {
  const res = run(`(function () {
    let got = null;
    ACT.__t1 = (...a) => { got = a; };
    const el = { marker: 'EL' };
    runActionToken('__t1:año:$el', el);
    delete ACT.__t1;
    return { n: got.length, a0: got[0], elOk: got[1] === el };
  })()`);
  eq(res.n, 2, 'dos argumentos');
  eq(res.a0, 'año');
  ok(res.elOk, '$el debe resolverse al propio elemento');
});

test('handleDelegatedAction ejecuta varias acciones encadenadas con ";"', () => {
  const res = run(`(function () {
    const calls = [];
    ACT.__a = () => calls.push('a');
    ACT.__b = (x) => calls.push('b:' + x);
    const el = { getAttribute: () => '__a;__b:z' };
    handleDelegatedAction({ target: { closest: () => el } });
    delete ACT.__a; delete ACT.__b;
    return calls;
  })()`);
  eq(res, ['a', 'b:z']);
});

test('una acción sin registrar no lanza (solo avisa)', () => {
  const res = run(`(function () {
    try { runActionToken('noExisteAccion123', null); return 'ok'; }
    catch (e) { return 'throw:' + e.message; }
  })()`);
  eq(res, 'ok');
});

test('cada data-action/-change del HTML está registrada en ACT', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const keys = new Set(run('Object.keys(ACT)'));
  const missing = new Set();
  let m;
  const re = /data-(?:action|change)="([^"]+)"/g;
  while ((m = re.exec(html))) {
    m[1].split(';').forEach(tok => {
      const k = tok.split(':')[0].trim();
      if (k && !keys.has(k)) missing.add(k);
    });
  }
  eq([...missing], [], 'hay acciones en el HTML sin entrada en ACT');
});

test('el HTML ya no contiene handlers inline (onclick/onchange/…)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  ok(!/\son(click|change|input|submit|keydown|keyup)=/.test(html),
     'no debe quedar ningún on*= incrustado en index.html');
});

/* ── Próximos lanzamientos (17-upcoming.js) ────────────────────────────────── */
group('Próximos lanzamientos');

test('ownedUpcoming: solo juegos con fecha futura, ordenados por cercanía', () => {
  const now = Math.floor(Date.now() / 1000), d = 86400;
  setLibrary(
    [{ id: 'a', name: 'Cercano' }, { id: 'b', name: 'Lejano' }, { id: 'c', name: 'Ya salió' }, { id: 'd', name: 'Sin fecha' }],
    { a: { releaseDate: now + 2 * d }, b: { releaseDate: now + 9 * d }, c: { releaseDate: now - 2 * d }, d: {} },
  );
  eq(run('ownedUpcoming().map(x => x.g.id)'), ['a', 'b']);
  eq(run('ownedRecent().map(x => x.g.id)'), ['c']);
});

test('fechas aproximadas: "2026", trimestre, mes y por anunciar', () => {
  const ts = Date.UTC(2026, 11, 31) / 1000;                  // así guarda IGDB "2026" y "Q4 2026"
  eq(run(`fmtRelease(${ts}, 'year')`), '2026');
  eq(run(`fmtRelease(${ts}, 'q4')`), '4.º trim. 2026');
  eq(run(`fmtRelease(${Date.UTC(2027, 2, 31) / 1000}, 'month')`), 'Mar 2027');
  eq(run(`fmtRelease(${Date.UTC(2026, 11, 4) / 1000})`), '4 dic 2026');   // en UTC: no el día anterior
  eq(run(`whenText(${ts}, 'year')`), 'aprox. 2026');
  eq(run(`whenText(${ts}, 'tbd')`), 'por anunciar');
  eq(run(`monthKey(${ts}, 'q4').label`), '4.º trimestre 2026 · sin fecha exacta');
  eq(run(`monthKey(${ts}).label`), 'Dic 2026');
});

test('calendario: a igual fecha, lo exacto antes que lo aproximado', () => {
  const now = 1_000_000_000, d = 86400, t = now + 30 * d;
  const r = APP.splitCalendar({ upcoming: [
    { igdbId: 1, releaseDate: t, datePrecision: 'year' }, { igdbId: 2, releaseDate: t, datePrecision: 'q4' },
    { igdbId: 3, releaseDate: t, datePrecision: 'day' }, { igdbId: 4, releaseDate: now - 2 * d, datePrecision: 'month' },
  ] }, now, 30);
  eq(r.upcoming.map(x => x.igdbId), [3, 2, 1]);
  eq(r.recent.map(x => x.igdbId), []);          // un "noviembre" aproximado ya pasado no es "recién salido"
});

test('añadir a deseados desde un lanzamiento guarda su fecha y no duplica', () => {
  setLibrary([{ id: 'x', name: 'Ya Lo Tengo' }], { x: { igdbId: 9 } });
  const { game, meta } = APP.wishFromRelease({ igdbId: 7, name: 'Nuevo', coverUrl: 'http://c', releaseDate: 1800000000, datePrecision: 'q1' });
  eq(game.status, 'wish');
  eq(meta.releaseDate, 1800000000);
  eq(meta.datePrecision, 'q1');
  eq(meta.igdbId, 7);
  ok(APP.ownsUpcoming({ igdbId: 8, name: 'ya lo tengo' }));   // por nombre
  ok(APP.ownsUpcoming({ igdbId: 9, name: 'Otro nombre' }));   // por id de IGDB
  ok(!APP.ownsUpcoming({ igdbId: 7, name: 'Nuevo' }));
});

test('favGenres pondera más los juegos que puntúas alto', () => {
  setLibrary(
    [{ id: 'a', name: 'A', score: 9 }, { id: 'b', name: 'B', score: 3 }, { id: 'c', name: 'C' }],
    { a: { genresEn: ['RPG'] }, b: { genresEn: ['Shooter'] }, c: { genresEn: ['RPG'] } },
  );
  eq(run('favGenres(1)'), ['RPG']);   // RPG 2+1=3 vs Shooter 1
});

/* ── Salud de datos (12-io.js) ─────────────────────────────────────────────── */
group('Salud de datos');

test('dataHealth cuenta qué le falta a la biblioteca', () => {
  setLibrary(
    [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    {
      a: { cover: 'http://x/y.png', genres: ['RPG'], hltb: { mainStory: 10 }, summary: 'hola', igdbId: 5 },
      b: {},
    },
  );
  setLocalCovers([]);
  const h = run('dataHealth()');
  eq(h.total, 2);
  eq(h.noGenre, 1);   // solo B
  eq(h.noIgdb, 1);
  eq(h.noCover, 1);
});

/* ── Perfil de gustos y duplicados ─────────────────────────────────────────── */
group('Perfil de gustos y fusión de duplicados');

test('tasteProfile ordena géneros por tu nota media', () => {
  setLibrary(
    [{ id: 'a', name: 'A', score: 9 }, { id: 'b', name: 'B', score: 8 },
     { id: 'c', name: 'C', score: 4 }, { id: 'd', name: 'D', score: 5 }],
    { a: { genres: ['RPG'] }, b: { genres: ['RPG'] }, c: { genres: ['Shooter'] }, d: { genres: ['Shooter'] } },
  );
  const t = run('tasteProfile()');
  eq(t.genres[0].key, 'RPG');   // 8.5 de media vs 4.5 de Shooter
  eq(t.genres[0].n, 2);
});

test('findDuplicateGroups agrupa por nombre normalizado', () => {
  setLibrary([{ id: 'a', name: 'Halo' }, { id: 'b', name: 'HALO' }, { id: 'c', name: 'Doom' }], {});
  const groups = run('findDuplicateGroups()');
  eq(groups.length, 1);
  eq(groups[0].length, 2);
});

test('mergeGroup une en una ficha y rellena huecos', () => {
  setLibrary(
    [{ id: 'a', name: 'Halo' }, { id: 'b', name: 'Halo', score: 9, date: '2024-01-01' }],
    { a: { cover: 'http://x/y.png' }, b: { genres: ['Shooter'] } },
  );
  const removed = run('mergeGroup(["a","b"])');   // b es más completa → primary; hereda cover de a
  eq(removed, 1);
  eq(run('G.length'), 1);
  eq(run('G[0].score'), 9);
  eq(run('metaOf(G[0]).cover'), 'http://x/y.png');
  eq(run('metaOf(G[0]).genres'), ['Shooter']);
});

test('trophyFor cruza los logros sólo con la copia de la plataforma correcta', () => {
  demoLibrary();   // Alpha es de PC, Beta de PS5
  run(`setPlaytime({ psn: { titles: [{ name: 'Beta', earned: 10, total: 40, pct: 25 }, { name: 'Alpha', earned: 5, total: 5, pct: 100 }] },
                     steam: { titles: [{ name: 'Alpha (PC)', earned: 3, total: 30, pct: 10 }] } })`);
  eq(run('trophyFor(byId("b")).pct'), 25);
  eq(run('trophyFor(byId("a")).src'), 'steam');     // el 100 % de PSN no es de su copia de PC
  eq(run('trophyFor(byId("c"))'), null);
  run('setPlaytime({})');
});

/* ── Deshacer (02-state.js)────────────────────────────────────────────────── */
group('Deshacer');

test('deshacer devuelve un cambio de lote tal como estaba', () => {
  demoLibrary();
  run('UNDO.length = 0');
  run('snapshot("estado", ["a", "c"]); byId("a").status = "backlog"; byId("c").status = null; delete byId("a").score;');
  run('restoreStep(UNDO.pop())');
  eq(run('byId("a").status'), 'done');
  eq(run('byId("a").score'), 9);
  eq(run('byId("c").status'), 'playing');
  eq(run('UNDO.length'), 0);
});

test('deshacer una fusión recupera las fichas y su posición', () => {
  setLibrary(
    [{ id: 'a', name: 'Halo' }, { id: 'x', name: 'Otro' }, { id: 'b', name: 'Halo', score: 9 }],
    { a: { cover: 'http://x/y.png' }, b: {} },
  );
  run('UNDO.length = 0');
  run('snapshot("fusionar", ["a", "b"]); mergeGroup(["a", "b"])');
  eq(run('G.length'), 2);
  run('restoreStep(UNDO.pop())');
  eq(run('G.map(g => g.id)'), ['a', 'x', 'b']);
  eq(run('metaOf(byId("b")).cover'), undefined);
  eq(run('metaOf(byId("a")).cover'), 'http://x/y.png');
});

test('deshacer un alta quita el juego y los cambios se apilan', () => {
  demoLibrary();
  run('UNDO.length = 0');
  run('G.push({ id: "n1", name: "Nuevo" }); snapshotCreated("añadir", "n1")');
  run('snapshot("nota", ["a"]); byId("a").score = 2');
  run('restoreStep(UNDO.pop())');
  eq(run('byId("a").score'), 9);
  eq(run('!!byId("n1")'), true);
  run('restoreStep(UNDO.pop())');
  eq(run('!!byId("n1")'), false);
});

/* ── Paleta de comandos (18-palette.js) ────────────────────────────────────── */
group('Paleta de comandos');

test('paletteResults encuentra juegos por texto', () => {
  setLibrary([{ id: 'a', name: 'Halo Infinite' }, { id: 'b', name: 'Doom' }], {});
  const r = run('paletteResults("halo")');
  ok(r.some(x => x.type === 'game' && x.label === 'Halo Infinite'), 'debe encontrar el juego');
});

test('paletteResults sin texto lista solo comandos', () => {
  setLibrary([{ id: 'a', name: 'X' }], {});
  const r = run('paletteResults("")');
  ok(r.length >= 5 && r.every(x => x.type === 'cmd'), 'sin query, solo acciones');
});

/* ══════════════════════════════════════════════════════════════════════════ */
console.log('\n' + '─'.repeat(60));
console.log(`${passed} pasados, ${failed} fallidos`);
if (failed) {
  console.log('\nFALLOS:');
  failures.forEach(f => console.log(`  · ${f.name}\n      ${f.message}`));
}
process.exit(failed ? 1 : 0);
