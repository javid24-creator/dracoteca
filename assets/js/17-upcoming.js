import { MONTHS, icon } from './01-const.js';
import { G, META, coverOf, metaOf, newId, save, snapshotCreated, undoToast } from './02-state.js';
import { $, esc, normalizeText, toast } from './03-utils.js';
import { API, igdbUpcoming } from './04-api.js';
import { populateYears, renderAll } from './07-library.js';
import { openDiscoveryDetail } from './08-detail-discovery.js';
import { openDetail } from './08-detail.js';
/* ═══════════════════════════════════════════════════════════════════════════
   LANZAMIENTOS

   · "En tu biblioteca": juegos que ya tienes (normalmente Deseados) que salen
     pronto o acaban de salir.
   · "Lanzamientos destacados": recién salidos + próximos, por fecha.
   · "Por tus géneros": lo que viene en tus géneros favoritos.

   Fechas: IGDB las da a las 00:00 UTC (en América eso es el día ANTERIOR), así
   que se leen en UTC. Y muchas son aproximadas: "2026" se guarda como 31-dic,
   "Q4 2026" igual… `datePrecision` dice cuál es ('day', 'month', 'q1'…'q4',
   'year', 'tbd'); sin ella se trata como exacta.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const RECENT_DAYS = 90;            // "recién salidos": los últimos 3 meses
const PREC_RANK = { day: 0, month: 1, q1: 2, q2: 2, q3: 2, q4: 2, year: 3, tbd: 4 };
const isApprox = p => !!p && p !== 'day';
const isQuarter = p => /^q[1-4]$/.test(p || '');

function relParts(ts) {
  const d = new Date(ts * 1000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
}

/** Fecha (unix ts) → "15 mar 2026", "Mar 2026", "4.º trim. 2026", "2026" o "Por anunciar". */
function fmtRelease(ts, prec) {
  const { y, m, d } = relParts(ts);
  if (prec === 'tbd') return 'Por anunciar';
  if (prec === 'year') return String(y);
  if (isQuarter(prec)) return `${prec[1]}.º trim. ${y}`;
  if (prec === 'month') return `${MONTHS[m]} ${y}`;
  return `${d} ${(MONTHS[m] || '').toLowerCase()} ${y}`;
}

/** Grupo de la lista: el mes; las fechas aproximadas van en su propio grupo. */
function monthKey(ts, prec) {
  const { y, m } = relParts(ts);
  if (prec === 'tbd') return { key: 'tbd', label: 'Por anunciar' };
  if (prec === 'year') return { key: `${y}-y`, label: `${y} · sin fecha exacta` };
  if (isQuarter(prec)) return { key: `${y}-${prec}`, label: `${prec[1]}.º trimestre ${y} · sin fecha exacta` };
  return { key: `${y}-${String(m).padStart(2, '0')}`, label: `${MONTHS[m]} ${y}` };
}

/** Días de hoy al lanzamiento, por día de calendario (negativo = ya salió). */
function dayOffset(ts, nowMs = Date.now()) {
  const { y, m, d } = relParts(ts);
  const n = new Date(nowMs);
  return Math.round((new Date(y, m, d).getTime() - new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime()) / 864e5);
}
const daysUntil = ts => Math.max(0, dayOffset(ts));
const daysAgo = ts => Math.max(0, -dayOffset(ts));

/** "mañana", "en 5 días", "salió hace 5 días"… o "aprox. 2026" si la fecha no es exacta. */
function whenText(ts, prec) {
  if (prec === 'tbd') return 'por anunciar';
  if (isApprox(prec)) return `aprox. ${fmtRelease(ts, prec)}`;
  const n = dayOffset(ts);
  if (n <= 0) return n === 0 ? 'salió hoy' : n === -1 ? 'salió ayer' : `salió hace ${-n} días`;
  return n === 1 ? 'mañana' : n <= 60 ? `en ${n} días` : fmtRelease(ts);
}

/** Orden por fecha; a igual fecha, lo exacto antes que lo aproximado. */
const byDate = (a, b) => a.ts - b.ts || (PREC_RANK[a.prec] || 0) - (PREC_RANK[b.prec] || 0);

/** Juegos de TU biblioteca que aún no han salido, del más cercano al más lejano. */
function ownedUpcoming() {
  return G.map(g => ({ g, ts: metaOf(g).releaseDate, prec: metaOf(g).datePrecision }))
    .filter(x => x.ts && dayOffset(x.ts) > 0)
    .sort(byDate);
}

/** Juegos de TU biblioteca que salieron en los últimos `days` días (sin terminar), el más nuevo primero. */
function ownedRecent(days = RECENT_DAYS) {
  return G.filter(g => g.status !== 'done' && !isApprox(metaOf(g).datePrecision))
    .map(g => ({ g, ts: metaOf(g).releaseDate }))
    .filter(x => x.ts && dayOffset(x.ts) <= 0 && dayOffset(x.ts) >= -days)
    .sort((a, b) => b.ts - a.ts);
}

/** Géneros favoritos: los más frecuentes, con más peso los de tus juegos mejor valorados. */
function favGenres(limit = 3) {
  const count = {};
  G.forEach(g => {
    const sc = parseFloat(g.score);
    const w = (!isNaN(sc) && sc >= 7) ? 2 : 1;
    (metaOf(g).genresEn || []).forEach(gn => { count[gn] = (count[gn] || 0) + w; });
  });
  return Object.entries(count).sort((a, b) => b[1] - a[1]).slice(0, limit).map(e => e[0]);
}

function renderUpcoming() {
  renderOwnedUpcoming();
  renderHypedList();
}

/* ── Calendario de lanzamientos destacados (IGDB "hypes") ───────────────────
   Recién salidos (últimos 30 días) + próximos, ambos elegidos por relevancia
   (lo más esperado por la comunidad) y mostrados por FECHA. Se piden como
   mucho cada 12 horas y se guardan en localStorage: así el Dashboard los
   muestra al instante sin gastar peticiones a IGDB.                         */

const CAL_KEY = 'gt_calendar3';
// Una respuesta sin "recent" viene de un servidor anterior (sin reiniciar): no se
// da por buena, para no quedarse 12 horas sin recién salidos.
const calUsable = c => !!(c && c.v === 3 && Date.now() - c.at < CAL_TTL);
const CAL_TTL = 12 * 3600 * 1000;
const HOT_HYPES = 50;              // a partir de aquí se marca como "muy esperado"
const EMPTY_CAL = { recent: [], upcoming: [] };

const slimRelease = r => ({ igdbId: r.igdbId, name: r.name, coverUrl: r.coverUrl, releaseDate: r.releaseDate,
  datePrecision: r.datePrecision || null, genres: r.genres || [], hypes: r.hypes || 0 });

/** Ordena y recorta a la ventana actual (lo guardado puede tener horas). Pura. */
function splitCalendar(cal, nowSec = Date.now() / 1000, days = RECENT_DAYS) {
  const all = [...((cal && cal.recent) || []), ...((cal && cal.upcoming) || [])];
  const seen = new Set();
  const uniq = all.filter(r => r && r.releaseDate && !seen.has(r.igdbId) && seen.add(r.igdbId));
  const off = r => dayOffset(r.releaseDate, nowSec * 1000);
  const key = r => ({ ts: r.releaseDate, prec: r.datePrecision });
  return {
    // Un "2026" aproximado que ya pasó no es un recién salido
    recent: uniq.filter(r => off(r) <= 0 && off(r) >= -days && !isApprox(r.datePrecision))
      .sort((a, b) => b.releaseDate - a.releaseDate),
    upcoming: uniq.filter(r => off(r) > 0).sort((a, b) => byDate(key(a), key(b))),
  };
}

function cachedCalendar() {
  try { return JSON.parse(localStorage.getItem(CAL_KEY) || 'null'); } catch (e) { return null; }
}

/** Pone al día fecha y precisión de tus juegos por salir (las fechas se retrasan). */
function applyOwnedDates(owned) {
  let changed = 0;
  G.forEach(g => {
    const m = metaOf(g);
    const info = m.igdbId != null && (owned || {})[String(m.igdbId)];
    if (!info || !info.releaseDate) return;
    if (m.releaseDate !== info.releaseDate || (m.datePrecision || null) !== (info.datePrecision || null)) {
      m.releaseDate = info.releaseDate;
      m.datePrecision = info.datePrecision || null;
      changed++;
    }
  });
  if (changed) save();
  return changed;
}

/** Tus juegos cuyas fechas merece la pena revisar: por salir o recién salidos. */
const ownedIdsToCheck = () => G.filter(g => metaOf(g).igdbId && metaOf(g).releaseDate
  && dayOffset(metaOf(g).releaseDate) >= -RECENT_DAYS && g.status !== 'done').map(g => metaOf(g).igdbId);

/** { recent, upcoming } ya ordenados por fecha. */
async function releaseCalendar(force = false) {
  const cached = cachedCalendar();
  if ((calUsable(cached) && !force) || !API.igdbReady) return splitCalendar(cached || EMPTY_CAL);
  try {
    const d = await igdbUpcoming([], 40, 'calendar', ownedIdsToCheck());
    if (!d || !d.ok) return splitCalendar(cached || EMPTY_CAL);
    const keep = l => (l || []).filter(r => r.coverUrl && r.releaseDate).map(slimRelease);
    const cal = { at: Date.now(), recent: keep(d.recent), upcoming: keep(d.results) };
    if (Array.isArray(d.recent)) { cal.v = 3; localStorage.setItem(CAL_KEY, JSON.stringify(cal)); }
    if (applyOwnedDates(d.owned)) renderOwnedUpcoming();
    return splitCalendar(cal);
  } catch (e) { return splitCalendar(cached || EMPTY_CAL); }
}

/** Compatibilidad: los próximos, por fecha. */
async function hypedUpcoming(force = false) {
  return (await releaseCalendar(force)).upcoming;
}

/** ¿Ya está en tu biblioteca? (por id de IGDB o por nombre) */
function ownsUpcoming(r) {
  return G.some(g => String(metaOf(g).igdbId || '') === String(r.igdbId) || normalizeText(g.name) === normalizeText(r.name || ''));
}

/* ── Tarjetas ───────────────────────────────────────────────────────────── */

const CARDS = new Map();            // igdbId → lanzamiento pintado (para "añadir a deseados")

function hypedCard(r) {
  CARDS.set(String(r.igdbId), r);
  const own = ownsUpcoming(r);
  const prec = r.datePrecision;
  const out = !isApprox(prec) && dayOffset(r.releaseDate) <= 0;
  return `<div class="up-disc-wrap">
    <button class="up-disc${own ? ' own' : ''}${out ? ' out' : ''}${isApprox(prec) ? ' approx' : ''}" data-igdb="${esc(String(r.igdbId))}" data-name="${esc(r.name || '')}" title="${esc(r.name || '')} · ${esc(fmtRelease(r.releaseDate, prec))}${isApprox(prec) ? ' (sin fecha exacta)' : ''}">
      <img class="up-disc-cover" src="${esc(r.coverUrl)}" alt="" loading="lazy">
      ${own ? '<span class="up-own">Ya lo tienes</span>' : out ? '<span class="up-own up-new" title="Ya está a la venta">Nuevo</span>' : ''}
      ${r.hypes >= HOT_HYPES ? `<span class="up-hot" title="Muy esperado: ${esc(String(r.hypes))} seguidores en IGDB">${icon('flame')}</span>` : ''}
      <span class="up-disc-name">${esc(r.name || '')}</span>
      <span class="up-disc-date">${esc(whenText(r.releaseDate, prec))}</span>
    </button>
    ${own ? '' : `<button type="button" class="up-add" data-wish="${esc(String(r.igdbId))}" title="Añadir a Deseados" aria-label="Añadir ${esc(r.name || '')} a Deseados">${icon('heart')}</button>`}
  </div>`;
}

/** Tarjetas agrupadas por mes (orden de la lista). */
function byMonthHTML(items) {
  const groups = [];
  items.forEach(r => {
    const mk = monthKey(r.releaseDate, r.datePrecision);
    let g = groups[groups.length - 1];
    if (!g || g.key !== mk.key) groups.push(g = { ...mk, rows: [] });
    g.rows.push(r);
  });
  return groups.map(g => `<div class="up-month${g.key.includes('-q') || g.key.endsWith('-y') || g.key === 'tbd' ? ' up-approx' : ''}">${esc(g.label)} <span class="section-count">${g.rows.length}</span></div>`
    + `<div class="up-grid">${g.rows.map(hypedCard).join('')}</div>`).join('');
}

/** Añade un lanzamiento a Deseados de un clic (con su fecha, para verlo en "En tu biblioteca"). */
/** Ficha de Deseado a partir de un lanzamiento: { game, meta }. Pura. */
function wishFromRelease(r) {
  return {
    game: { id: newId(), name: r.name, date: null, status: 'wish', acq: null, platform: null, score: null },
    meta: {
      cover: r.coverUrl || null, igdbId: r.igdbId, igdbName: r.name, genres: r.genres || [],
      releaseDate: r.releaseDate || null, datePrecision: r.datePrecision || null,
      releaseYear: r.releaseDate ? relParts(r.releaseDate).y : null,
    },
  };
}

function addReleaseToWishlist(r) {
  if (!r) return null;
  if (ownsUpcoming(r)) { toast(`«${r.name}» ya está en tu biblioteca`); return null; }
  const { game, meta } = wishFromRelease(r);
  G.push(game);
  META[game.id] = meta;
  snapshotCreated(`añadir «${r.name}»`, game.id);
  save(); populateYears(); renderAll();
  undoToast(`«${r.name}» añadido a Deseados`);
  return game;
}

function bindUpcomingClicks(box) {
  box.querySelectorAll('[data-igdb]').forEach(b => {
    b.onclick = () => openDiscoveryDetail(parseInt(b.dataset.igdb, 10), b.dataset.name);
  });
  box.querySelectorAll('[data-wish]').forEach(b => {
    b.onclick = ev => {
      ev.stopPropagation();
      if (!addReleaseToWishlist(CARDS.get(b.dataset.wish))) return;
      // La tarjeta pasa a "Ya lo tienes" en todas las listas abiertas
      document.querySelectorAll(`[data-wish="${CSS.escape(b.dataset.wish)}"]`).forEach(x => {
        const card = x.closest('.up-disc-wrap').querySelector('.up-disc');
        card.classList.add('own');
        const tag = card.querySelector('.up-own');
        if (tag) { tag.className = 'up-own'; tag.textContent = 'Ya lo tienes'; }
        else card.insertAdjacentHTML('afterbegin', '<span class="up-own">Ya lo tienes</span>');
        x.remove();
      });
      renderOwnedUpcoming();
    };
  });
  box.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => openDetail(b.dataset.open); });
}

/** Tarjeta del Dashboard: lo tuyo que sale pronto + recién salidos y próximos. */
async function renderDashUpcoming() {
  const box = $('dashUpcoming');
  if (!box) return;
  const draw = cal => {
    const mine = [...ownedRecent(14), ...ownedUpcoming()].slice(0, 4);
    const recent = cal.recent.filter(r => daysAgo(r.releaseDate) <= 14).slice(0, 4);
    const next = cal.upcoming.slice(0, 8);
    if (!mine.length && !recent.length && !next.length) { box.innerHTML = ''; box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = `<div class="up-card-hdr"><span class="cc-title">${icon('calendar')} Lanzamientos</span>`
      + '<button class="goal-edit" data-action="switchTab:descubrir;discoverTab:up">Ver todo →</button></div>'
      + (mine.length ? `<div class="up-card-sub">De tu biblioteca</div><div class="up-mine">${mine.map(({ g, ts }) => {
        const c = coverOf(g);
        return `<button class="up-item" data-open="${esc(g.id)}">${c ? `<img class="up-cover" src="${esc(c)}" alt="">` : `<span class="up-cover up-noimg">${icon('gamepad')}</span>`}`
          + `<span class="up-info"><span class="up-name">${esc(g.name)}</span><span class="up-date">${esc(whenText(ts, metaOf(g).datePrecision))}</span></span></button>`;
      }).join('')}</div>` : '')
      + (recent.length || next.length ? `<div class="up-card-sub">${recent.length ? 'Recién salidos y próximos' : 'Próximos'} · por fecha</div>`
        + `<div class="up-strip">${recent.map(hypedCard).join('')}${next.map(hypedCard).join('')}</div>` : '');
    bindUpcomingClicks(box);
  };
  // Primero lo que haya guardado (instantáneo); luego, si tocaba, lo nuevo.
  const cached = cachedCalendar();
  draw(splitCalendar(cached || EMPTY_CAL));
  if (!calUsable(cached)) draw(await releaseCalendar());
}

/** Descubrir → Próximos: recién salidos + próximos por mes, todo por fecha. */
async function renderHypedList(force = false) {
  const box = $('upcomingHyped');
  if (!box) return;
  if (!API.igdbReady) { box.innerHTML = '<div class="up-empty">Configura IGDB para ver los lanzamientos.</div>'; return; }
  box.innerHTML = '<div class="up-empty">Cargando lanzamientos…</div>';
  const { recent, upcoming } = await releaseCalendar(force);
  if (!recent.length && !upcoming.length) {
    box.innerHTML = '<div class="up-empty">IGDB no devolvió lanzamientos ahora mismo.</div>';
    return;
  }
  box.innerHTML = (recent.length
    ? `<div class="up-section up-recent">${icon('flame')} Recién salidos · últimos ${Math.round(RECENT_DAYS / 30)} meses <span class="section-count">${recent.length}</span></div>`
      + byMonthHTML(recent) : '')
    + (upcoming.length
      ? `<div class="up-section">${icon('calendar')} Próximos <span class="section-count">${upcoming.length}</span></div>` + byMonthHTML(upcoming) : '');
  bindUpcomingClicks(box);
}

function refreshCalendar() { return renderHypedList(true); }

function renderOwnedUpcoming() {
  const box = $('upcomingOwned');
  if (!box) return;
  const items = ownedUpcoming();
  const fresh = ownedRecent();
  const row = (g, txt) => {
    const cover = coverOf(g);
    return `<button class="up-item" data-open="${esc(g.id)}">
        ${cover ? `<img class="up-cover" src="${esc(cover)}" alt="">` : `<span class="up-cover up-noimg">${icon('gamepad')}</span>`}
        <span class="up-info"><span class="up-name">${esc(g.name)}</span><span class="up-date">${esc(txt)}</span></span>
      </button>`;
  };
  const freshHTML = fresh.length
    ? `<div class="up-month up-recent">${icon('flame')} Ya disponibles</div><div class="up-list">${fresh.map(({ g, ts }) => row(g, `${whenText(ts)} · ${fmtRelease(ts)}`)).join('')}</div>` : '';
  const bind = () => box.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => openDetail(b.dataset.open); });
  if (!items.length) {
    box.innerHTML = freshHTML + '<div class="up-empty">No tienes juegos con fecha de salida futura. ' +
      'Añade a <b>Deseados</b> juegos que aún no han salido (el corazón de cada tarjeta) y aparecerán aquí, ordenados por fecha.</div>';
    bind();
    return;
  }
  // Agrupa por mes conservando el orden (más cercano primero); lo aproximado aparte
  const groups = [];
  items.forEach(x => {
    const mk = monthKey(x.ts, x.prec);
    let cur = groups[groups.length - 1];
    if (!cur || cur.key !== mk.key) groups.push(cur = { ...mk, rows: [] });
    cur.rows.push(x);
  });
  box.innerHTML = freshHTML + groups.map(gr =>
    `<div class="up-month">${esc(gr.label)}</div><div class="up-list">${gr.rows.map(({ g, ts, prec }) =>
      row(g, isApprox(prec) ? whenText(ts, prec)
        : daysUntil(ts) <= 60 ? `${fmtRelease(ts)} · ${whenText(ts)}` : fmtRelease(ts))).join('')}</div>`).join('');
  bind();
}

async function discoverUpcoming() {
  const box = $('upcomingDiscover');
  if (!box) return;
  if (!API.igdbReady) { toast('Configura IGDB primero'); return; }
  box.innerHTML = '<div class="up-empty">Buscando lo que viene…</div>';
  const d = await igdbUpcoming(favGenres(), 24);
  if (!d || !d.ok) { box.innerHTML = '<div class="up-empty">No se pudo cargar. ¿IGDB configurado?</div>'; return; }
  const items = (d.results || []).filter(r => r.releaseDate && r.coverUrl).map(slimRelease);
  if (!items.length) { box.innerHTML = '<div class="up-empty">No encontré próximos lanzamientos para tus géneros.</div>'; return; }
  box.innerHTML = `<div class="up-grid">${items.map(hypedCard).join('')}</div>`;
  bindUpcomingClicks(box);
}

export {
  addReleaseToWishlist, applyOwnedDates, dayOffset, daysAgo, daysUntil, discoverUpcoming, favGenres, fmtRelease, hypedUpcoming,
  monthKey, ownedRecent, ownedUpcoming, ownsUpcoming, refreshCalendar, releaseCalendar, renderDashUpcoming, renderHypedList,
  renderOwnedUpcoming, renderUpcoming, splitCalendar, whenText, wishFromRelease,
};
