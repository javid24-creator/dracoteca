import { ACQUISITIONS, ACQ_LABELS, MONTHS, PALETTES, PLATFORM_LABELS, STATUS_LABELS, WDAYS, icon } from './01-const.js';
import { G, genresOf, isDone, libraryUnavailable, metaOf, statusOf } from './02-state.js';
import { $, esc, setText, toast } from './03-utils.js';
import { _setCount, renderChart } from './05-charts.js';
import { DF } from './06-dashboard.js';
import { bindCardClicks, makeCard, renderAll } from './07-library.js';
import { openDetail } from './08-detail.js';
import { renderDashUpcoming } from './17-upcoming.js';
import { fmtPlayHours, playtimeFor, playtimeReady, playtimeSource, realHoursSum } from './23-playtime.js';
/* ═══════════════════════════════════════════════════════════════════════════
   DASHBOARD · MÉTRICAS, GRÁFICOS Y WIDGETS
   Render del panel a partir de la selección de DF (06-dashboard.js): métricas,
   gráficos, insights de backlog, mapa de calor y meta anual.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ═══════════════════════════════════════════════════════════════════════════
   MÉTRICAS Y GRÁFICOS
   ═══════════════════════════════════════════════════════════════════════════ */

/* ── Insights de backlog ────────────────────────────────────────────────────
   Sobre TODA la biblioteca (no la selección de filtros): cuánto te queda por
   jugar, a qué ritmo lo despachas y qué caería rápido. Usa las horas de HLTB. */
function renderBacklogInsights() {
  const box = $('backlogInsights');
  if (!box) return;

  const backlog = G.filter(g => { const s = statusOf(g); return s === 'backlog' || s === 'playing'; });
  const done = G.filter(g => isDone(g));

  if (!backlog.length) {
    box.innerHTML = '<div class="bk-empty">Sin juegos pendientes ni en curso. ¡Backlog a cero! 🎉</div>';
    return;
  }

  // Horas: las conocidas por HLTB + estimación (media de tus terminados) para el resto
  const knownHrs = backlog.map(g => DF.hoursOf(g)).filter(h => h > 0);
  const knownSum = knownHrs.reduce((a, b) => a + b, 0);
  const doneHrs = done.map(g => DF.hoursOf(g)).filter(h => h > 0);
  const avgLen = doneHrs.length ? doneHrs.reduce((a, b) => a + b, 0) / doneHrs.length
    : (knownHrs.length ? knownSum / knownHrs.length : 0);
  const estHours = Math.round(knownSum + (backlog.length - knownHrs.length) * avgLen);

  // Ritmo: terminados en los últimos 12 meses → juegos/mes → cuánto para vaciarlo
  const yearAgo = Date.now() - 365 * 24 * 3600 * 1000;
  const recent = done.filter(g => g.date && new Date(g.date).getTime() >= yearAgo).length;
  const pace = recent / 12;
  const months = pace > 0 ? backlog.length / pace : null;
  const fmtEta = m => (m == null ? '—' : m < 1.5 ? '< 2 meses' : m < 18 ? `~${Math.round(m)} meses` : `~${(m / 12).toFixed(1)} años`);

  const stat = (num, lbl) => `<div class="bk-stat"><div class="bk-num">${num}</div><div class="bk-lbl">${lbl}</div></div>`;
  const quick = backlog.map(g => ({ g, h: DF.hoursOf(g) })).filter(x => x.h > 0)
    .sort((a, b) => a.h - b.h).slice(0, 5);

  box.innerHTML =
    `<div class="bk-grid">
      ${stat(backlog.length, 'pendientes / en curso')}
      ${stat(estHours ? '~' + estHours.toLocaleString('es-CO') + ' h' : '—', 'horas estimadas')}
      ${stat(fmtEta(months), 'para terminarlo')}
      ${stat(pace > 0 ? pace.toFixed(1) + '/mes' : '—', 'tu ritmo (12 m)')}
    </div>` +
    (quick.length ? `<div class="bk-next">
      <div class="bk-next-title">${icon('clock')} Cae rápido — por si quieres una victoria fácil</div>
      <div class="bk-next-list">${quick.map(x =>
      `<button class="bk-next-item" data-open="${esc(x.g.id)}"><span class="bk-nm">${esc(x.g.name)}</span><span class="bk-hrs">${x.h} h</span></button>`).join('')}</div>
    </div>` : '');

  box.querySelectorAll('[data-open]').forEach(b => { b.onclick = () => openDetail(b.dataset.open); });
}

function _hmISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Mapa de calor tipo calendario: juegos terminados por día del último año. */
function renderHeatmap() {
  const box = $('dashHeatmap');
  if (!box) return;
  const counts = {};
  G.forEach(g => { if (g.date) counts[g.date] = (counts[g.date] || 0) + 1; });
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) {
    box.innerHTML = '<div class="hm-empty">Marca juegos como terminados (con fecha) y aquí verás tu año, día a día.</div>';
    return;
  }
  const max = Math.max(...Object.values(counts));
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const start = new Date(today); start.setDate(start.getDate() - 363);
  start.setDate(start.getDate() - start.getDay());   // alinea al domingo
  const days = [];
  for (const cur = new Date(start); cur <= today; cur.setDate(cur.getDate() + 1)) {
    const iso = _hmISO(cur), n = counts[iso] || 0;
    days.push({ iso, n, lvl: n === 0 ? 0 : Math.min(4, Math.ceil(n / max * 4)) });
  }
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const cell = c => c
    ? `<span class="hm-cell hm-l${c.lvl}" title="${c.iso}: ${c.n} terminado${c.n !== 1 ? 's' : ''}"></span>`
    : '<span class="hm-cell hm-l0"></span>';
  box.innerHTML =
    `<div class="hm-grid">${weeks.map(w =>
      `<div class="hm-col">${Array.from({ length: 7 }, (_, d) => cell(w[d])).join('')}</div>`).join('')}</div>` +
    `<div class="hm-foot"><span>${total} terminados en el último año</span>` +
    `<span class="hm-legend">menos<span class="hm-cell hm-l0"></span><span class="hm-cell hm-l1"></span>` +
    `<span class="hm-cell hm-l2"></span><span class="hm-cell hm-l3"></span><span class="hm-cell hm-l4"></span>más</span></div>`;
}

/** Widgets de TODA la biblioteca (no dependen del filtro): se pintan cuando
    cambia la biblioteca (renderAll), no en cada retoque de filtro — así mover un
    filtro no recalcula el mapa de calor ni el backlog. */
function renderDashboardStatic() {
  renderBacklogInsights();
  renderHeatmap();
  renderDashUpcoming();
}

/** Lo que cuenta el Dashboard: la selección SIN los juegos «Sin fin» (sus horas
    no son de terminar nada y desplazan a los que sí acaban), salvo que los
    pidas en el filtro de estado. Pura. */
function dashSelection(filtered, statusSet) {
  if (statusSet && statusSet.has('endless')) return { sel: filtered, all: filtered, endless: 0 };
  const sel = filtered.filter(g => g.status !== 'endless');
  // `all`: para las HORAS sí cuentan (las has jugado igual)
  return { sel, all: filtered, endless: filtered.length - sel.length };
}

/** Biblioteca vacía → bienvenida en lugar de un Dashboard lleno de ceros. */
function renderWelcome() {
  const empty = !G.length && !libraryUnavailable;   // sin servidor no sabemos si está vacía
  const view = $('view-dashboard'), box = $('welcome');
  if (view) view.classList.toggle('is-empty', empty);
  if (box) box.hidden = !empty;
  return empty;
}

function renderDashboard() {
  if (renderWelcome()) return;
  const { sel, all, endless } = dashSelection(DF.filtered(), DF.state.status);
  const withDate = sel.filter(g => g.date);
  const done     = sel.filter(g => isDone(g) || g.status === 'done');
  const playing  = sel.filter(g => g.status === 'playing');
  const scored   = sel.map(g => parseFloat(g.score)).filter(n => !isNaN(n));

  setText('recentCnt', sel.length);
  const ml = $('dfMatchLine');
  if (ml) {
    const note = endless
      ? ` No cuento <button class="link-btn" data-action="DF.quickFilter:status:endless" title="Ver solo los juegos Sin fin">${endless} juego${endless !== 1 ? 's' : ''} «Sin fin»</button> en juegos ni gráficos; sus horas sí.` : '';
    ml.innerHTML = (!DF.activeCount()
      ? `Mostrando <b>${sel.length}</b> juegos (biblioteca completa).${endless ? '' : ' Ajusta los filtros para acotar.'}`
      : `<b>${sel.length}</b> de ${G.length} juegos coinciden con los filtros activos.`) + note;
  }

  /* ── Métricas ── */
  setText('sTotal', sel.length);
  setText('sDone', done.length);
  setText('sPlaying', playing.length);
  setText('sAvgScore', scored.length ? (scored.reduce((a, b) => a + b, 0) / scored.length).toFixed(1) : '–');

  // Horas jugadas de verdad, según tus cuentas (Steam, PlayStation, Xbox)
  if (playtimeReady()) {
    const real = realHoursSum(all);            // con los «Sin fin»: son horas jugadas
    setText('sHours', real.n ? Math.round(real.hours).toLocaleString('es-CO') : '–');
    setText('sHoursSub', real.n ? `Horas jugadas · ${real.n} juego${real.n !== 1 ? 's' : ''}` : 'Horas jugadas');
  }

  // Racha: meses consecutivos (hasta hoy) con al menos un juego terminado
  setText('sStreak', computeStreak(withDate));

  const yNow = new Date().getFullYear();

  const gnCount = {}; sel.forEach(g => DF.genresOf(g).forEach(gn => { gnCount[gn] = (gnCount[gn] || 0) + 1; }));
  const topGenre = Object.entries(gnCount).sort((a, b) => b[1] - a[1])[0];
  setText('sTopTag', topGenre ? topGenre[0] : '–');
  setText('sTopTagSub', topGenre ? `Género · ${topGenre[1]}` : 'Género top');

  const sgCount = {}; sel.forEach(g => { const s = DF.saga(g); if (s !== 'Sin Saga') sgCount[s] = (sgCount[s] || 0) + 1; });
  const topSaga = Object.entries(sgCount).sort((a, b) => b[1] - a[1])[0];
  setText('sTopSaga', topSaga ? topSaga[0] : '–');
  setText('sTopSagaSub', topSaga ? `Saga · ${topSaga[1]}` : 'Saga top');

  /* ── Gráficos ── */
  const yCounts = {};
  withDate.forEach(g => {
    const y = new Date(g.date).getFullYear();
    if (y >= 1990 && y <= yNow + 1) yCounts[y] = (yCounts[y] || 0) + 1;
  });
  const noDate = sel.filter(g => !g.date && (g.status === 'done' || !g.status)).length;
  const yearData = Object.entries(yCounts).sort((a, b) => a[0] - b[0]);
  if (noDate > 0) yearData.push(['Sin fecha', noDate]);
  renderChart('cYear', yearData,
    (_, i) => (yearData[i][0] === 'Sin fecha' ? '#9ca3af' : PALETTES[i % PALETTES.length]), 'cYear');

  const mCounts = Array(12).fill(0);
  withDate.forEach(g => { mCounts[new Date(g.date).getMonth()]++; });
  renderChart('cMonth', MONTHS.map((m, i) => [m, mCounts[i]]),
    (_, i) => ['#f97316', '#fb7185', '#e879f9', '#a78bfa', '#60a5fa', '#34d399',
               '#fbbf24', '#f97316', '#38bdf8', '#4ade80', '#e879f9', '#f43f5e'][i]);

  renderChart('cSeries', Object.entries(sgCount).sort((a, b) => b[1] - a[1]).slice(0, 12),
    (_, i) => PALETTES[i % PALETTES.length], 'cSeries');

  const devC = {}; sel.forEach(g => { const dv = DF.developerOf(g); if (dv) devC[dv] = (devC[dv] || 0) + 1; });
  renderChart('cDevs', Object.entries(devC).sort((a, b) => b[1] - a[1]).slice(0, 12),
    (_, i) => PALETTES[(i + 2) % PALETTES.length], 'cDevs');

  const wc = Array(7).fill(0);
  withDate.forEach(g => { wc[new Date(g.date).getDay()]++; });
  renderChart('cWeek', WDAYS.map((d, i) => [d, wc[i]]),
    (_, i) => ['#f04a4a', '#f97316', '#f5b642', '#30d988', '#00d4ff', '#3b82f6', '#8b5cf6'][i]);

  const acqC = {}; ACQUISITIONS.forEach(a => { acqC[a.label] = 0; });
  sel.forEach(g => { if (g.acq && ACQ_LABELS[g.acq]) acqC[ACQ_LABELS[g.acq]]++; });
  renderChart('cAcq', Object.entries(acqC), (_, i) => ['#30d988', '#f97316', '#107c10', '#f04a4a'][i % 4], 'cAcq');

  const platC = {};
  sel.forEach(g => { if (g.platform) platC[g.platform] = (platC[g.platform] || 0) + 1; });
  renderChart('cPlat', Object.entries(platC).sort((a, b) => b[1] - a[1]).map(([k, v]) => [PLATFORM_LABELS[k] || k, v]),
    (_, i) => PALETTES[(i + 3) % PALETTES.length], 'cPlat');

  const scoreGroups = { '0-4': 0, '5-6': 0, '7-8': 0, '9-10': 0 };
  sel.forEach(g => {
    const s = parseFloat(g.score);
    if (isNaN(s)) return;
    if (s <= 4) scoreGroups['0-4']++;
    else if (s <= 6) scoreGroups['5-6']++;
    else if (s <= 8) scoreGroups['7-8']++;
    else scoreGroups['9-10']++;
  });
  renderChart('cScore', Object.entries(scoreGroups),
    (_, i) => ['#f04a4a', '#f97316', '#30d988', '#f5b642'][i], 'cScore');

  renderChart('cGenres', Object.entries(gnCount).sort((a, b) => b[1] - a[1]).slice(0, 12),
    (_, i) => PALETTES[i % PALETTES.length], 'cGenres');

  const stC = {};
  sel.forEach(g => { const k = STATUS_LABELS[DF.statusOf(g)] || 'Sin estado'; stC[k] = (stC[k] || 0) + 1; });
  renderChart('cStatus', Object.entries(stC),
    (_, i) => ['#30d988', '#00d4ff', '#be84ff', '#94a3b8', '#f04a4a', '#64748b', '#f5b642'][i % 7]);

  renderBias(sel);
  renderHoursStats(all);
  renderGoal();
  renderRecent(sel);
}

/* ── ¿Duro o generoso? (B3) ─────────────────────────────────────────────────
   Compara tu nota con la de la crítica (ambas sobre 10) en los juegos donde
   tenemos las dos. Positivo = puntúas por encima de los medios.             */

function biasPairs(games) {
  const out = [];
  games.forEach(g => {
    const mine = parseFloat(g.score);
    const critic = metaOf(g).criticRating;
    if (isNaN(mine) || typeof critic !== 'number' || critic <= 0) return;
    out.push({ game: g, mine, critic: critic / 10, diff: mine - critic / 10 });
  });
  return out;
}

function renderBias(sel) {
  const c = $('cBias');
  if (!c) return;
  const pairs = biasPairs(sel);
  _setCount('cBias', pairs.length);

  if (pairs.length < 3) {
    c.innerHTML = '<div class="cc-empty">Necesito al menos 3 juegos con tu nota y la de la crítica.'
      + ' Pulsa «Completar datos» en la Biblioteca.</div>';
    return;
  }

  const avg = pairs.reduce((s, p) => s + p.diff, 0) / pairs.length;
  const above = pairs.filter(p => p.diff > 0.05).length;
  const below = pairs.filter(p => p.diff < -0.05).length;
  const verdict = avg > 0.75 ? 'Eres bastante más generoso que la crítica'
                : avg > 0.25 ? 'Puntúas algo por encima de la crítica'
                : avg < -0.75 ? 'Eres bastante más duro que la crítica'
                : avg < -0.25 ? 'Puntúas algo por debajo de la crítica'
                : 'Coincides bastante con la crítica';

  // Diferencia media por género (sólo géneros con 3+ juegos)
  const byGenre = {};
  pairs.forEach(p => genresOf(p.game).forEach(gn => {
    (byGenre[gn] = byGenre[gn] || []).push(p.diff);
  }));
  const genreRows = Object.entries(byGenre)
    .filter(([, arr]) => arr.length >= 3)
    .map(([gn, arr]) => [gn, arr.reduce((a, b) => a + b, 0) / arr.length])
    .sort((a, b) => b[1] - a[1]);

  const maxAbs = Math.max(1, ...genreRows.map(([, v]) => Math.abs(v)));
  const sign = v => (v > 0 ? '+' : '') + v.toFixed(1);

  c.innerHTML = `
    <div class="bias-head">
      <div class="bias-avg ${avg >= 0 ? 'pos' : 'neg'}">${sign(avg)}</div>
      <div class="bias-txt">
        <div class="bias-verdict">${esc(verdict)}</div>
        <div class="bias-sub">${above} por encima · ${below} por debajo · ${pairs.length} comparados</div>
      </div>
    </div>
    ${genreRows.length ? `<div class="bias-genres">${genreRows.slice(0, 8).map(([gn, v]) => {
      const pct = Math.round(Math.abs(v) / maxAbs * 50);
      return `<div class="bias-row" title="${esc(gn)}: ${sign(v)} frente a la crítica">
        <div class="bias-lbl">${esc(gn)}</div>
        <div class="bias-track">
          <div class="bias-zero"></div>
          <div class="bias-fill ${v >= 0 ? 'pos' : 'neg'}" style="width:${pct}%;${v >= 0 ? 'left:50%' : `right:50%`}"></div>
        </div>
        <div class="bias-val ${v >= 0 ? 'pos' : 'neg'}">${sign(v)}</div>
      </div>`;
    }).join('')}</div>` : ''}`;
}

/* ── Horas de juego (B4) ────────────────────────────────────────────────── */

/* Tiempo real de tus cuentas (Steam, PlayStation PS4/PS5, Xbox), no la
   estimación de HowLongToBeat: aquí se responde "cuánto he jugado". */
function renderHoursStats(sel) {
  const c = $('cHours');
  if (!c) return;
  if (!playtimeReady()) { c.innerHTML = '<div class="cc-empty">Cargando tu tiempo de juego…</div>'; return; }
  const withH = sel.map(g => ({ g, p: playtimeFor(g) })).filter(x => x.p)
    .map(x => ({ g: x.g, h: x.p.min / 60, src: x.p.src }));
  const tot = $('cHoursTotal');
  if (tot) tot.textContent = withH.length ? withH.length + (withH.length === 1 ? ' juego' : ' juegos') : '';

  if (!withH.length) {
    c.innerHTML = '<div class="cc-empty">Sin tiempo de juego en esta selección. Sale de tus cuentas de Steam, PlayStation (PS4/PS5) y Xbox al sincronizar en Trofeos, o de las «Horas jugadas» que pongas a mano en la ficha.</div>';
    return;
  }
  withH.sort((a, b) => b.h - a.h);
  const total = withH.reduce((s, x) => s + x.h, 0);
  const days = total / 24;

  const row = (x, i) =>
    `<div class="hrs-row" data-id="${esc(x.g.id)}" role="button" tabindex="0">
       <span class="hrs-rank">${i + 1}</span>
       <span class="hrs-name">${esc(x.g.name)} <span class="hrs-src">${esc(playtimeSource(x.src))}${x.g.status === 'endless' ? ' · sin fin' : ''}</span></span>
       <span class="hrs-val long">${esc(fmtPlayHours(x.h))}</span>
     </div>`;

  c.innerHTML = `
    <div class="hrs-top">
      <div class="hrs-big"><span class="hrs-num">${Math.round(total).toLocaleString('es-CO')}</span><span class="hrs-unit">horas</span></div>
      <div class="hrs-meta">≈ ${days.toFixed(1)} días en ${withH.length} juego${withH.length !== 1 ? 's' : ''} con tiempo registrado</div>
    </div>
    ${withH.slice(0, 8).map(row).join('')}`;

  c.querySelectorAll('.hrs-row').forEach(r => {
    const open = () => openDetail(r.dataset.id);
    r.onclick = open;
    r.onkeydown = ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } };
  });
}

/* ── Meta anual (B8) ────────────────────────────────────────────────────────
   Se guarda por año en localStorage. Cuenta juegos terminados en el año en
   curso sobre la biblioteca completa (no sobre el filtro).                   */

function goalKey(year) { return 'gt_goal_' + year; }

function getGoal(year) {
  const v = parseInt(localStorage.getItem(goalKey(year)));
  return (!isNaN(v) && v > 0) ? v : null;
}

function doneThisYear(year) {
  return G.filter(g => g.date && new Date(g.date).getFullYear() === year && (g.status === 'done' || !g.status)).length;
}

function renderGoal() {
  const card = $('goalCard');
  if (!card) return;
  const year = new Date().getFullYear();
  const goal = getGoal(year);
  setText('goalYear', year);

  const done = doneThisYear(year);
  if (!goal) {
    setText('goalCount', 'Sin meta');
    $('goalFill').style.width = '0%';
    setText('goalSub', `Llevas ${done} terminado${done !== 1 ? 's' : ''} este año. Pulsa "Cambiar" para fijar un objetivo.`);
    card.classList.remove('goal-done');
    return;
  }
  const pct = Math.min(100, Math.round(done / goal * 100));
  setText('goalCount', `${done} / ${goal}`);
  $('goalFill').style.width = pct + '%';
  card.classList.toggle('goal-done', done >= goal);

  // Ritmo: ¿vas por delante o por detrás de lo necesario?
  const now = new Date();
  const start = new Date(year, 0, 1);
  const frac = (now - start) / (new Date(year + 1, 0, 1) - start);
  const esperado = goal * frac;
  let ritmo;
  if (done >= goal) ritmo = '¡Meta cumplida! 🎉';
  else if (done >= esperado) ritmo = `Vas al día (necesitabas ~${Math.round(esperado)} a estas alturas).`;
  else ritmo = `Vas ${Math.round(esperado - done)} por detrás del ritmo. Faltan ${goal - done}.`;
  setText('goalSub', ritmo);
}

function editGoal() {
  const year = new Date().getFullYear();
  const actual = getGoal(year) || '';
  const raw = prompt(`¿Cuántos juegos quieres terminar en ${year}?\n(deja vacío para quitar la meta)`, actual);
  if (raw === null) return;
  const n = parseInt(raw);
  if (raw.trim() === '' || isNaN(n) || n <= 0) {
    localStorage.removeItem(goalKey(year));
    toast('Meta anual eliminada');
  } else {
    localStorage.setItem(goalKey(year), String(n));
    toast(`Meta ${year}: ${n} juegos`);
  }
  renderGoal();
}

/** Meses consecutivos, contando hacia atrás desde este mes, con ≥1 terminado. */
function computeStreak(withDate) {
  if (!withDate.length) return 0;
  const keys = new Set(withDate.map(g => {
    const d = new Date(g.date);
    return `${d.getFullYear()}-${d.getMonth()}`;
  }));
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth(), streak = 0;
  // El mes en curso no rompe la racha si aún no has terminado nada.
  if (!keys.has(`${y}-${m}`)) { m--; if (m < 0) { m = 11; y--; } }
  while (keys.has(`${y}-${m}`)) { streak++; m--; if (m < 0) { m = 11; y--; } }
  return streak;
}

/** Cuántas portadas enseña el Dashboard: un vistazo, la lista entera está en la Biblioteca. */
const RECENT_N = 12;

function renderRecent(games) {
  const sorted = [...games].sort((a, b) => (b.date || '0').localeCompare(a.date || '0'));
  setText('recentCnt', sorted.length);
  const el = $('recentGrid');
  if (!el) return;
  const frag = document.createDocumentFragment();
  sorted.slice(0, RECENT_N).forEach(g => frag.appendChild(makeCard(g)));
  el.innerHTML = '';
  el.appendChild(frag);
  bindCardClicks(el);
  if (sorted.length > RECENT_N) {
    const more = document.createElement('div');
    more.style.cssText = 'grid-column:1/-1;text-align:center;padding:12px;color:var(--text3);font-size:0.78rem';
    more.innerHTML = `<button class="btn btn-ghost btn-sm" data-action="DF.openInLibrary">Ver los ${sorted.length} en la Biblioteca →</button>`;
    el.appendChild(more);
  }
}

export {
  _hmISO, biasPairs, computeStreak, dashSelection, doneThisYear, editGoal, getGoal, goalKey, renderBacklogInsights, renderBias, renderDashboard, renderDashboardStatic, renderGoal, renderHeatmap, renderHoursStats, renderRecent, renderWelcome,
};
