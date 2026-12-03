import { G } from './02-state.js';
import { apiJSON } from './04-api.js';
import { looseName, titleKeys, withLinks } from './21-manage.js';
import { platformFits } from './22-review.js';
/* ═══════════════════════════════════════════════════════════════════════════
   TIEMPO JUGADO REAL (de tus cuentas)

   Al sincronizar en Trofeos, el servidor guarda también los minutos jugados
   que dan Steam (todos los juegos jugados), PlayStation (PS4/PS5) y Xbox.
   Aquí se cruzan con los juegos que YA tienes en la biblioteca, por nombre y
   plataforma. No se añade ningún juego: un juego de Steam que no está en tu
   biblioteca simplemente no se usa.

   Lo que ninguna cuenta da (Epic, PS3, móvil…) se pone a mano en la ficha
   ("Horas jugadas", g.hours) y manda sobre lo de la cuenta.

   Las horas de HowLongToBeat (DF.hoursOf) siguen existiendo para lo que son:
   cuánto dura un juego (backlog, "Elige por mí").
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const PT_SRC = ['psn', 'xbox', 'steam'];
const PT_NAME = { psn: 'PlayStation', xbox: 'Xbox', steam: 'Steam', manual: 'a mano' };
let PT_INDEX = null;                 // null = aún sin cargar
let TR_INDEX = new Map();             // progreso de logros/trofeos por juego

/** Índice nombre suelto → [{src, min}]. Pura. */
function buildPlaytime(platforms) {
  const idx = new Map();
  PT_SRC.forEach(src => {
    const plat = (platforms || {})[src] || {};
    // El título de logros con el mismo id aporta otros nombres (p. ej. el de la tienda:
    // "Pixel Combat Shooter" en la cuenta ↔ "Pixel Combat: Zombie Shooter" en la tienda).
    const titleById = new Map((plat.titles || []).map(t => [String(t.id), t]));
    (plat.playtime || []).forEach(p => {
      if (!(p.min > 0)) return;
      const t = titleById.get(String(p.id));
      const keys = new Set([looseName(p.name), ...(t ? [t.storeName].filter(Boolean).map(looseName) : [])]);
      keys.forEach(k => {
        if (!k) return;
        if (!idx.has(k)) idx.set(k, []);
        idx.get(k).push({ src, min: p.min });
      });
      // Vinculado a mano (sin título de logros): se encuentra por el nombre de tu juego.
      const lk = p.libName && looseName(p.libName);
      if (lk) {
        if (!idx.has(lk)) idx.set(lk, []);
        if (!idx.get(lk).some(x => x.src === src && x.min === p.min)) idx.get(lk).push({ src, min: p.min, gameId: p.gameId });
      }
    });
  });
  // Títulos vinculados a mano: su tiempo también se encuentra por el nombre de tu juego.
  PT_SRC.forEach(src => (((platforms || {})[src] || {}).titles || []).forEach(t => {
    const k = t.libName && looseName(t.libName), from = idx.get(looseName(t.name));
    if (!k || !from) return;
    if (!idx.has(k)) idx.set(k, []);
    from.filter(p => p.src === src).forEach(p => {
      if (!idx.get(k).some(x => x.src === p.src && x.min === p.min)) idx.get(k).push({ ...p, gameId: t.gameId });
    });
  }));
  return idx;
}

/** ¿Vale este dato para el juego? Lo vinculado a mano vale aunque no cuadre la plataforma. */
const fitsGame = (p, g) => (p.gameId != null ? String(p.gameId) === String(g.id) : platformFits(p.src, g.platform));

/** Horas puestas a mano en la ficha (Epic, PS3, móvil… lo que no da ninguna cuenta). */
const manualHours = g => { const h = +(g && g.hours); return h > 0 && isFinite(h) ? h : 0; };

/** {min, src} según tus cuentas, sin mirar las horas a mano. */
function accountPlaytimeFor(g, index = PT_INDEX) {
  if (!g || !index) return null;
  const hits = (index.get(looseName(g.name)) || []).filter(p => fitsGame(p, g));
  if (!hits.length) return null;
  const { src, min } = hits.reduce((a, b) => (b.min > a.min ? b : a));
  return { src, min };
}

/** {min, src} del juego, o null. Las horas a mano mandan; si no, la cuenta con más tiempo. */
function playtimeFor(g, index = PT_INDEX) {
  const h = manualHours(g);
  if (h) return { src: 'manual', min: Math.round(h * 60) };
  return accountPlaytimeFor(g, index);
}

/** Horas reales (0 si no hay dato). */
const realHours = g => { const p = playtimeFor(g); return p ? p.min / 60 : 0; };

/** Suma de horas reales de una lista y cuántos juegos aportan. */
function realHoursSum(games) {
  let h = 0, n = 0;
  (games || []).forEach(g => { const v = realHours(g); if (v > 0) { h += v; n++; } });
  return { hours: h, n };
}

/** Índice nombre suelto → [títulos con logros/trofeos]. Pura. */
function buildTrophies(platforms) {
  const idx = new Map();
  PT_SRC.forEach(src => (((platforms || {})[src] || {}).titles || []).forEach(t => {
    if (!(t.total > 0)) return;
    const item = { ...t, src };
    titleKeys(t).forEach(k => {
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push(item);
    });
  }));
  return idx;
}

/** Progreso de logros del juego en tus cuentas, o null. Si hay varios, el más avanzado. */
function trophyFor(g, index = TR_INDEX) {
  if (!g || !index) return null;
  const hits = (index.get(looseName(g.name)) || []).filter(t => fitsGame(t, g));
  if (!hits.length) return null;
  return hits.reduce((a, b) => ((b.pct || 0) > (a.pct || 0) ? b : a));
}

const playtimeReady = () => PT_INDEX !== null;
/** Nombres (sueltos) de todo lo que sale en tus cuentas: con tiempo o con logros. */
const accountNames = () => new Set([...(PT_INDEX ? PT_INDEX.keys() : []), ...TR_INDEX.keys()]);
/** Pone el índice a mano (tests, o tras sincronizar sin volver a pedirlo). */
const setPlaytime = platforms => { PT_INDEX = buildPlaytime(platforms); TR_INDEX = buildTrophies(platforms); return PT_INDEX; };
const playtimeSource = src => PT_NAME[src] || src;

async function loadPlaytime(force = false) {
  if (PT_INDEX && !force) return PT_INDEX;
  const d = await apiJSON('/api/trophies').catch(() => null);
  const platforms = withLinks((d && d.ok && d.platforms) || {}, d && d.ok && d.prefs, G);
  PT_INDEX = buildPlaytime(platforms);
  TR_INDEX = buildTrophies(platforms);
  return PT_INDEX;
}

/** Texto corto de horas: "1.234 h" o "45 min". */
function fmtPlayHours(h) {
  if (!(h > 0)) return '—';
  return h < 1 ? `${Math.round(h * 60)} min` : `${Math.round(h).toLocaleString('es-CO')} h`;
}

export {
  PT_INDEX, accountNames, accountPlaytimeFor, manualHours, buildPlaytime, buildTrophies, trophyFor, fmtPlayHours, loadPlaytime, playtimeFor, playtimeReady, playtimeSource, realHours, realHoursSum, setPlaytime,
};
