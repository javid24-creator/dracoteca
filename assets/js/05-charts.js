import { PLATFORM_LABELS } from './01-const.js';
import { $, esc } from './03-utils.js';
import { DF } from './06-dashboard.js';
/* ═══════════════════════════════════════════════════════════════════════════
   GRÁFICOS DEL DASHBOARD

   Cada tipo de dato tiene su representación natural (serie temporal → columnas,
   proporciones → donut, ranking → mini-barras). Los clics se resuelven por
   delegación con data-attributes, sin onclick incrustado en cadenas HTML.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const chartTypes = {};
const chartDataCache = {};
/* Gráficos en los que clicar aplica un filtro. cAcq y cDevs siguen dibujándose
   (informan), pero ya no filtran: Adquisición y Desarrollador se retiraron del
   motor por rendir poco (3 valores el primero; 155 estudios casi todos con un
   solo juego el segundo). */
const CLICKABLE_CHARTS = new Set(['cYear', 'cSeries', 'cPlat', 'cScore', 'cGenres']);
const CHART_DEFAULTS = {
  cYear: 'spark', cMonth: 'heat', cWeek: 'cols',
  cAcq: 'donut', cPlat: 'donut', cScore: 'stack',
  cGenres: 'mbars', cSeries: 'mbars', cDevs: 'mbars', cStatus: 'donut',
};

function setChartType(cid, type, btn) {
  chartTypes[cid] = type;
  const group = btn.closest('.chart-type-btns');
  if (group) group.querySelectorAll('.ctype-btn').forEach(b => {
    b.classList.remove('active');
    b.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('active');
  btn.setAttribute('aria-pressed', 'true');
  const cached = chartDataCache[cid];
  if (cached) renderChart(cid, cached.data, cached.colorFn, cid);
}

function renderChart(cid, data, colorFn, clickCid) {
  chartDataCache[cid] = { data, colorFn };
  const type = chartTypes[cid] || CHART_DEFAULTS[cid] || 'mbars';
  const click = (clickCid && CLICKABLE_CHARTS.has(clickCid)) ? clickCid : null;
  switch (type) {
    case 'spark': return renderSpark(cid, data, colorFn, click);
    case 'heat':  return renderHeat(cid, data, colorFn);
    case 'cols':  return renderCols(cid, data, colorFn, click);
    case 'donut': return renderDonut(cid, data, colorFn, click, true);
    case 'pie':   return renderDonut(cid, data, colorFn, click, false);
    case 'stack': return renderStack(cid, data, colorFn, click);
    default:      return renderMbars(cid, data, colorFn, click);
  }
}

/** Etiquetas activas del filtro, para resaltar el elemento correspondiente. */
function chartActiveLabels(cid) {
  const s = DF.state, out = new Set();
  if (cid === 'cPlat')        s.platform.forEach(v => out.add(PLATFORM_LABELS[v] || v));
  else if (cid === 'cGenres') s.genre.forEach(v => out.add(v));
  else if (cid === 'cSeries') s.saga.forEach(v => out.add(v));
  else if (cid === 'cYear')   s.doneYear.forEach(v => out.add(v));
  return out;
}

function _empty(c)         { c.innerHTML = '<div class="cc-empty">Sin datos en esta selección</div>'; }
function _setTotal(cid, n) { const t = $(cid + 'Total'); if (t) t.textContent = n > 0 ? n + (n === 1 ? ' juego' : ' juegos') : ''; }
function _setCount(cid, n) { const t = $(cid + 'Total'); if (t) t.textContent = n > 0 ? n + (n === 1 ? ' tipo' : ' tipos') : ''; }

/** Atributos de clic — resueltos por delegación en bindChartClicks(). */
function _clickAttrs(cid, label) {
  if (!cid) return '';
  return ` data-chart="${esc(cid)}" data-label="${esc(String(label))}" role="button" tabindex="0"`;
}

/* ── Mini-barras rankeadas (géneros, sagas, etiquetas) ──────────────────── */
function renderMbars(cid, data, colorFn, clickCid) {
  const c = $(cid); if (!c) return;
  const rows = data.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  _setCount(cid, rows.length);
  if (!rows.length) return _empty(c);
  const max = Math.max(...rows.map(([, v]) => v));
  const active = clickCid ? chartActiveLabels(clickCid) : new Set();
  c.innerHTML = `<div class="mbars${rows.length > 8 ? ' scroll' : ''}">` + rows.map(([lbl, val], i) => {
    const pct = max > 0 ? Math.round(val / max * 100) : 0;
    const color = colorFn(lbl, i, rows);
    return `<div class="mbar${clickCid ? ' clickable' : ''}${active.has(String(lbl)) ? ' on' : ''}"${_clickAttrs(clickCid, lbl)} title="${clickCid ? 'Clic para filtrar · ' : ''}${esc(String(lbl))}: ${val}">
      <div class="mbar-lbl">${esc(String(lbl))}</div>
      <div class="mbar-track"><div class="mbar-fill" style="width:${pct}%;background:${color}"></div></div>
      <div class="mbar-val" style="color:${color}">${val}</div>
    </div>`;
  }).join('') + '</div>';
}

/* ── Columnas de serie temporal (por año) ───────────────────────────────── */
function renderSpark(cid, data, colorFn, clickCid) {
  const c = $(cid); if (!c) return;
  const rows = data.filter(([, v]) => v > 0);
  _setTotal(cid, rows.reduce((s, [, v]) => s + v, 0));
  if (!rows.length) return _empty(c);
  const max = Math.max(...rows.map(([, v]) => v));
  // Resalta los años puestos como filtro (ahora pueden ser varios a la vez).
  const active = DF.state.doneYear;
  c.innerHTML = `<div class="cols ${clickCid ? 'clickable' : ''}" style="height:108px">` + rows.map(([lbl, val], i) => {
    const h = max > 0 ? Math.max(4, Math.round(val / max * 100)) : 0;
    return `<div class="col${active.has(String(lbl)) ? ' on' : ''}"${_clickAttrs(clickCid, lbl)} title="${esc(String(lbl))}: ${val}">
      <div class="col-bar" style="height:${h}%;background:${colorFn(lbl, i, rows)}"><span class="col-v">${val}</span></div>
      <div class="col-lbl">${esc(String(lbl)).replace('Sin fecha', 's/f')}</div>
    </div>`;
  }).join('') + '</div>';
}

/* ── Columnas fijas (día de la semana) ──────────────────────────────────── */
function renderCols(cid, data, colorFn) {
  const c = $(cid); if (!c) return;
  _setTotal(cid, data.reduce((s, [, v]) => s + v, 0));
  if (!data.some(([, v]) => v > 0)) return _empty(c);
  const max = Math.max(...data.map(([, v]) => v), 1);
  c.innerHTML = '<div class="cols">' + data.map(([lbl, val], i) => {
    const h = val > 0 ? Math.max(4, Math.round(val / max * 100)) : 2;
    return `<div class="col" title="${esc(String(lbl))}: ${val}">
      <div class="col-bar" style="height:${h}%;background:${colorFn(lbl, i, data)};opacity:${val > 0 ? 1 : 0.25}">${val > 0 ? `<span class="col-v">${val}</span>` : ''}</div>
      <div class="col-lbl">${esc(String(lbl))}</div>
    </div>`;
  }).join('') + '</div>';
}

/* ── Mapa de calor (12 meses) ───────────────────────────────────────────── */
function renderHeat(cid, data) {
  const c = $(cid); if (!c) return;
  const total = data.reduce((s, [, v]) => s + v, 0);
  _setTotal(cid, total);
  if (!total) return _empty(c);
  const max = Math.max(...data.map(([, v]) => v), 1);
  c.innerHTML = '<div class="heat">' + data.map(([lbl, val]) => {
    const t = val / max;
    const bg = val === 0 ? 'rgba(128,128,128,0.08)' : `rgba(124,45,232,${(0.18 + t * 0.72).toFixed(2)})`;
    const fg = t > 0.5 ? '#fff' : 'var(--text2)';
    const bd = val === 0 ? 'var(--border)' : `rgba(155,77,245,${(0.25 + t * 0.5).toFixed(2)})`;
    return `<div class="heat-cell" style="background:${bg};border-color:${bd}" title="${esc(String(lbl))}: ${val}">
      <span class="hm" style="color:${fg}">${esc(String(lbl))}</span>
      <span class="hv" style="color:${fg}">${val || ''}</span>
    </div>`;
  }).join('') + '</div>';
}

/* ── Donut / tarta con leyenda lateral ──────────────────────────────────── */
function renderDonut(cid, data, colorFn, clickCid, isDonut) {
  const c = $(cid); if (!c) return;
  const rows = data.filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return _empty(c);
  const total = rows.reduce((s, [, v]) => s + v, 0);
  const size = 112, cx = size / 2, cy = size / 2;
  const r = isDonut ? size * 0.40 : size * 0.46, ri = isDonut ? size * 0.23 : 0;
  const active = clickCid ? chartActiveLabels(clickCid) : new Set();
  let a0 = -Math.PI / 2;

  const slices = rows.map(([lbl, val], i) => {
    const ang = (val / total) * Math.PI * 2, a1 = a0 + ang;
    const x1 = cx + r * Math.cos(a0), y1 = cy + r * Math.sin(a0);
    const x2 = cx + r * Math.cos(a1), y2 = cy + r * Math.sin(a1);
    const la = ang > Math.PI ? 1 : 0;
    let d;
    if (isDonut) {
      const xi1 = cx + ri * Math.cos(a0), yi1 = cy + ri * Math.sin(a0);
      const xi2 = cx + ri * Math.cos(a1), yi2 = cy + ri * Math.sin(a1);
      d = `M${x1},${y1} A${r},${r} 0 ${la},1 ${x2},${y2} L${xi2},${yi2} A${ri},${ri} 0 ${la},0 ${xi1},${yi1} Z`;
    } else {
      d = `M${cx},${cy} L${x1},${y1} A${r},${r} 0 ${la},1 ${x2},${y2} Z`;
    }
    a0 = a1;
    return { lbl, val, color: colorFn(lbl, i, rows), d,
             pct: Math.round(val / total * 100), on: active.has(String(lbl)) };
  });

  const paths = slices.map(s =>
    `<path d="${s.d}" fill="${s.color}" opacity="${s.on ? 1 : 0.92}" stroke="var(--card)" stroke-width="${s.on ? 2 : 1.2}"${clickCid ? ' style="cursor:pointer"' : ''}${_clickAttrs(clickCid, s.lbl)}><title>${esc(String(s.lbl))}: ${s.val} (${s.pct}%)</title></path>`
  ).join('');

  const center = isDonut
    ? `<text x="${cx}" y="${cy - 3}" text-anchor="middle" style="font-family:var(--font-display);font-size:19px;fill:var(--text)">${total}</text>
       <text x="${cx}" y="${cy + 12}" text-anchor="middle" style="font-family:var(--font-body);font-size:9px;letter-spacing:1px;fill:var(--text3)">TOTAL</text>` : '';

  const leg = slices.map(s =>
    `<div class="cleg-item${clickCid ? ' clickable' : ''}${s.on ? ' on' : ''}"${_clickAttrs(clickCid, s.lbl)}>
      <span class="cleg-dot" style="background:${s.color}"></span>
      <span class="cleg-name">${esc(String(s.lbl))}</span>
      <span class="cleg-val">${s.val}</span><span class="cleg-pct">${s.pct}%</span>
    </div>`).join('');

  c.innerHTML = `<div class="cdonut"><svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Gráfico de ${esc(cid)}">${paths}${center}</svg><div class="leg">${leg}</div></div>`;
}

/* ── Barra apilada (distribución de puntuaciones) ───────────────────────── */
function renderStack(cid, data, colorFn, clickCid) {
  const c = $(cid); if (!c) return;
  const rows = data.filter(([, v]) => v > 0);
  const total = rows.reduce((s, [, v]) => s + v, 0);
  _setTotal(cid, total);
  if (!total) return _empty(c);
  const segs = rows.map(([lbl, val], i) => ({ lbl, val, color: colorFn(lbl, i, rows), pct: val / total * 100 }));
  const bar = segs.map(s =>
    `<div class="stackseg" style="width:${s.pct}%;background:${s.color}"${_clickAttrs(clickCid, s.lbl)} title="${esc(String(s.lbl))}: ${s.val} (${Math.round(s.pct)}%)">${s.pct > 9 ? s.val : ''}</div>`).join('');
  const leg = segs.map(s =>
    `<div class="stack-leg-item"${_clickAttrs(clickCid, s.lbl)}><span class="cleg-dot" style="background:${s.color}"></span>${esc(String(s.lbl))} <b style="color:var(--text)">${s.val}</b></div>`).join('');
  c.innerHTML = `<div class="stackbar">${bar}</div><div class="stack-leg">${leg}</div>`;
}

/* ── Delegación de clics: un solo listener para todos los gráficos ─────── */
function bindChartClicks() {
  const root = $('dashCharts');
  if (!root || root.dataset.bound) return;
  root.dataset.bound = '1';

  const fire = ev => {
    const el = ev.target.closest('[data-chart]');
    if (!el) return;
    DF.chartClick(el.dataset.chart, el.dataset.label);
  };
  root.addEventListener('click', fire);
  root.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      if (ev.target.closest('[data-chart]')) { ev.preventDefault(); fire(ev); }
    }
  });
}

export {
  CHART_DEFAULTS, CLICKABLE_CHARTS, _clickAttrs, _empty, _setCount, _setTotal, bindChartClicks, chartActiveLabels, chartDataCache, chartTypes, renderChart, renderCols, renderDonut, renderHeat, renderMbars, renderSpark, renderStack, setChartType,
};
