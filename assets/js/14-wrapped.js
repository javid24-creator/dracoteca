import { MONTHS, PLATFORM_LABELS, icon } from './01-const.js';
import { G, genresOf, getSagaName, metaOf } from './02-state.js';
import { $, esc, toast } from './03-utils.js';
import { DF } from './06-dashboard.js';
import { openModal } from './13-app.js';
import { loadTrophyYear } from './19-achievements.js';
import { loadPlaytime, realHoursSum } from './23-playtime.js';
/* ═══════════════════════════════════════════════════════════════════════════
   RESUMEN DEL AÑO (D9)

   Calcula tus números de un año y los pinta en dos sitios:
     · en el modal, como HTML (para verlo)
     · en un <canvas>, para descargarlo como PNG y poder compartirlo
   El canvas se dibuja a mano (sin librerías) para que el PNG salga idéntico
   en cualquier navegador y sin depender de nada externo.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/** Reúne las cifras del año indicado. */
function wrappedStats(year) {
  const done = G.filter(g => g.date && new Date(g.date).getFullYear() === year
                          && (g.status === 'done' || !g.status));

  const scored = done.map(g => parseFloat(g.score)).filter(n => !isNaN(n));
  const avg = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;

  // Horas jugadas de verdad (tus cuentas), no la estimación de HowLongToBeat.
  // Sólo cuentan los juegos que tienen tiempo registrado: hoursN dice cuántos.
  const real = realHoursSum(done);
  const hours = real.hours;

  // Mejor mes
  const byMonth = {};
  done.forEach(g => { const m = new Date(g.date).getMonth(); byMonth[m] = (byMonth[m] || 0) + 1; });
  const bestMonth = Object.entries(byMonth).sort((a, b) => b[1] - a[1])[0];

  // Sagas y géneros más jugados
  const count = fn => {
    const m = {};
    done.forEach(g => {
      const v = fn(g);
      (Array.isArray(v) ? v : [v]).forEach(x => { if (x && x !== 'Sin Saga') m[x] = (m[x] || 0) + 1; });
    });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  };
  const topSagas = count(g => getSagaName(g));
  const topGenres = count(g => genresOf(g));

  // Tu juegazo del año: mejor nota; a igualdad, el más largo
  const best = done.filter(g => g.score != null)
    .sort((a, b) => (b.score - a.score) || (DF.hoursOf(b) - DF.hoursOf(a)))[0] || null;

  // Plataforma dominante
  const plat = count(g => (g.platform ? (PLATFORM_LABELS[g.platform] || g.platform) : null));

  return {
    year,
    total: done.length,
    hours: Math.round(hours),
    hoursN: real.n,
    avg,
    bestMonth: bestMonth ? { name: MONTHS[bestMonth[0]], n: bestMonth[1] } : null,
    topSagas: topSagas.slice(0, 3),
    topGenres: topGenres.slice(0, 3),
    topPlatform: plat.length ? plat[0] : null,
    best,
    games: done,
  };
}

/** "horas jugadas", aclarando en cuántos juegos hay tiempo registrado si no son todos. */
function hoursLabel(s) {
  if (!s.hoursN) return 'horas jugadas';
  return s.hoursN < s.total ? `horas jugadas · ${s.hoursN} de ${s.total} juegos` : 'horas jugadas';
}

/** Años que tienen al menos un juego terminado. */
function wrappedYears() {
  const set = new Set();
  G.forEach(g => { if (g.date) set.add(new Date(g.date).getFullYear()); });
  const years = [...set].filter(y => y > 1990).sort((a, b) => b - a);
  return years.length ? years : [new Date().getFullYear()];
}

async function openWrapped() {
  await loadPlaytime().catch(() => {});
  const sel = $('wrapYear');
  const years = wrappedYears();
  sel.innerHTML = years.map(y => `<option value="${y}">${y}</option>`).join('');
  const current = new Date().getFullYear();
  sel.value = years.includes(current) ? current : years[0];
  sel.onchange = renderWrappedPreview;
  renderWrappedPreview();
  openModal('wrapModal');
}

function renderWrappedPreview() {
  const year = parseInt($('wrapYear').value);
  const s = wrappedStats(year);
  const el = $('wrapPreview');

  if (!s.total) {
    el.innerHTML = `<div class="empty-state" style="padding:24px">
      <div class="es-ic">${icon('calendar', 'ic-lg')}</div>
      <div>No terminaste ningún juego en ${year}.</div></div>`;
    return;
  }

  const stat = (v, l) => `<div class="wrap-stat"><div class="wrap-val">${esc(v)}</div><div class="wrap-lbl">${esc(l)}</div></div>`;
  el.innerHTML = `
    <div class="wrap-card">
      <div class="wrap-year">${year}</div>
      <div class="wrap-title">Mi año en videojuegos</div>
      <div class="wrap-stats">
        ${stat(s.total, s.total === 1 ? 'juego terminado' : 'juegos terminados')}
        ${stat(s.hours ? s.hours.toLocaleString('es-CO') : '—', hoursLabel(s))}
        ${stat(s.avg != null ? s.avg.toFixed(1) : '—', 'nota media')}
        ${stat(s.bestMonth ? `${s.bestMonth.name} (${s.bestMonth.n})` : '—', 'mejor mes')}
      </div>
      ${s.best ? `<div class="wrap-best">
        <span class="wrap-best-lbl">Mi juegazo del año</span>
        <span class="wrap-best-name">${esc(s.best.name)}</span>
        <span class="wrap-best-score">${esc(s.best.score)}</span>
      </div>` : ''}
      ${s.topSagas.length ? `<div class="wrap-line"><b>Sagas:</b> ${esc(s.topSagas.map(([n, c]) => `${n} (${c})`).join(' · '))}</div>` : ''}
      ${s.topGenres.length ? `<div class="wrap-line"><b>Géneros:</b> ${esc(s.topGenres.map(([n]) => n).join(' · '))}</div>` : ''}
      ${s.topPlatform ? `<div class="wrap-line"><b>Plataforma:</b> ${esc(s.topPlatform[0])} (${s.topPlatform[1]})</div>` : ''}
      <div class="wrap-trophies" id="wrapTrophies"><span class="wrap-tr-load">Cargando trofeos…</span></div>
    </div>`;
  fillWrappedTrophies(year);
}

/** Texto corto de los trofeos del año: "3 platinos · 2 al 100 % · 412 trofeos". */
function trophyLine(tr) {
  return [tr.platinum ? `${tr.platinum} platino${tr.platinum !== 1 ? 's' : ''}` : '',
    tr.complete ? `${tr.complete} al 100 %` : '',
    tr.earned ? `${tr.earned.toLocaleString('es-CO')} trofeos` : ''].filter(Boolean).join(' · ');
}
const rarestLine = r => (r ? `${r.name} (${r.game}) · ${String(r.rarity).replace('.', ',')} %` : '');

async function fillWrappedTrophies(year) {
  const tr = await loadTrophyYear(year);
  const el = $('wrapTrophies');
  if (!el || parseInt($('wrapYear').value) !== year) return;       // cambiaste de año mientras cargaba
  if (!tr) { el.remove(); return; }
  el.innerHTML = `<div class="wrap-line"><b>Trofeos:</b> ${esc(trophyLine(tr))}</div>`
    + (tr.rarest ? `<div class="wrap-line"><b>El más raro:</b> ${esc(rarestLine(tr.rarest))}</div>` : '');
}

/* ── Exportar a PNG ─────────────────────────────────────────────────────── */

async function downloadWrapped() {
  const year = parseInt($('wrapYear').value);
  await loadPlaytime().catch(() => {});
  const s = wrappedStats(year);
  if (!s.total) { toast(`No hay nada que resumir de ${year}`); return; }

  const tr = await loadTrophyYear(year);   // null si no hay trofeos ese año
  const TR_H = tr ? 190 : 0;               // la banda de trofeos alarga la imagen
  const W = 1080, H = 1410 + TR_H;         // formato vertical, cómodo de compartir
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  // Fondo con degradado
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#17121f');
  bg.addColorStop(0.55, '#111114');
  bg.addColorStop(1, '#1a1030');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Halo decorativo
  const halo = ctx.createRadialGradient(W * 0.8, H * 0.12, 10, W * 0.8, H * 0.12, 520);
  halo.addColorStop(0, 'rgba(124,45,232,0.42)');
  halo.addColorStop(1, 'rgba(124,45,232,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  const F = (size, weight = '700') => `${weight} ${size}px "DM Sans", system-ui, sans-serif`;
  const text = (str, x, y, { font = F(32), color = '#f0eef8', align = 'left' } = {}) => {
    ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align;
    ctx.fillText(str, x, y);
  };

  // Cabecera
  text(String(year), 80, 170, { font: '800 150px "DM Sans", system-ui, sans-serif', color: '#be84ff' });
  text('MI AÑO EN VIDEOJUEGOS', 80, 228, { font: F(34, '800'), color: '#9896a8' });

  // Rejilla de cifras
  const cells = [
    [String(s.total), s.total === 1 ? 'juego terminado' : 'juegos terminados'],
    [s.hours ? s.hours.toLocaleString('es-CO') : '—', hoursLabel(s)],
    [s.avg != null ? s.avg.toFixed(1) : '—', 'nota media'],
    [s.bestMonth ? s.bestMonth.name : '—', s.bestMonth ? `mejor mes · ${s.bestMonth.n} juegos` : 'mejor mes'],
  ];
  const colors = ['#00d4ff', '#2ed47a', '#f5b642', '#e879f9'];
  cells.forEach(([v, l], i) => {
    const x = 80 + (i % 2) * 480;
    const y = 340 + Math.floor(i / 2) * 230;
    roundRect(ctx, x, y, 440, 180, 22, 'rgba(255,255,255,0.045)', 'rgba(255,255,255,0.10)');
    text(v, x + 32, y + 100, { font: '800 76px "DM Sans", system-ui, sans-serif', color: colors[i] });
    text(l, x + 32, y + 143, { font: F(26, '600'), color: '#9896a8' });
  });

  // Trofeos del año
  let y = 830;
  if (tr) {
    roundRect(ctx, 80, y, 920, 150, 22, 'rgba(245,182,66,0.10)', 'rgba(245,182,66,0.40)');
    text('TROFEOS DEL AÑO', 112, y + 48, { font: F(24, '800'), color: '#f5b642' });
    text(fitText(ctx, trophyLine(tr), 860, 40), 112, y + 98, { font: '800 40px "DM Sans", system-ui, sans-serif' });
    if (tr.rarest) text(fitText(ctx, 'Más raro: ' + rarestLine(tr.rarest), 860, 24), 112, y + 134, { font: F(24, '600'), color: '#9896a8' });
    y += TR_H;
  }

  // Juegazo del año
  if (s.best) {
    roundRect(ctx, 80, y, 920, 150, 22, 'rgba(124,45,232,0.16)', 'rgba(155,77,245,0.45)');
    text('MI JUEGAZO DEL AÑO', 112, y + 48, { font: F(24, '800'), color: '#be84ff' });
    text(fitText(ctx, s.best.name, 700, 46), 112, y + 106, { font: '800 46px "DM Sans", system-ui, sans-serif' });
    if (s.best.score != null) {
      text(String(s.best.score), 952, y + 100, { font: '800 76px "DM Sans", system-ui, sans-serif', color: '#f5b642', align: 'right' });
    }
    y += 190;
  }

  // Listas
  const line = (label, value) => {
    if (!value) return;
    text(label.toUpperCase(), 80, y, { font: F(24, '800'), color: '#52505e' });
    text(fitText(ctx, value, 920, 32), 80, y + 44, { font: F(32, '600'), color: '#f0eef8' });
    y += 96;
  };
  line('Sagas del año', s.topSagas.map(([n, c]) => `${n} (${c})`).join('   ·   '));
  line('Géneros', s.topGenres.map(([n]) => n).join('   ·   '));
  if (s.topPlatform) line('Plataforma', `${s.topPlatform[0]} (${s.topPlatform[1]} juegos)`);

  // Pie
  text('Dracoteca', 80, H - 60, { font: F(26, '700'), color: '#52505e' });

  // Descargar
  cv.toBlob(blob => {
    if (!blob) { toast('No se pudo generar la imagen'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mi-año-${year}.png`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`Resumen de ${year} descargado`);
  }, 'image/png');
}

/** Rectángulo redondeado con relleno y borde. */
function roundRect(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
}

/** Recorta el texto con «…» si no cabe en `maxWidth`. */
function fitText(ctx, str, maxWidth, fontSize) {
  const prev = ctx.font;
  ctx.font = `800 ${fontSize}px "DM Sans", system-ui, sans-serif`;
  let s = String(str || '');
  if (ctx.measureText(s).width <= maxWidth) { ctx.font = prev; return s; }
  while (s.length > 4 && ctx.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
  ctx.font = prev;
  return s + '…';
}

/* ═══════════════════════════════════════════════════════════════════════════
   PERFIL DE GUSTOS · "así juegas tú"
   Qué géneros/desarrolladores/décadas/plataformas puntúas más alto, y si eres
   generoso o exigente frente a la crítica. Todo sobre TUS notas.
   ═══════════════════════════════════════════════════════════════════════════ */

/** Nota media agrupada por una clave (o varias) del juego, con mínimo de muestras. */
function avgByKey(keyFn, minN) {
  const acc = {};
  G.forEach(g => {
    const sc = parseFloat(g.score);
    if (isNaN(sc)) return;
    const keys = keyFn(g);
    (Array.isArray(keys) ? keys : [keys]).forEach(k => {
      if (k == null || k === '' || k === 'Sin Saga') return;
      (acc[k] = acc[k] || []).push(sc);
    });
  });
  return Object.entries(acc)
    .filter(([, arr]) => arr.length >= (minN || 2))
    .map(([k, arr]) => ({ key: k, n: arr.length, avg: arr.reduce((a, b) => a + b, 0) / arr.length }))
    .sort((a, b) => b.avg - a.avg || b.n - a.n);
}

function tasteProfile() {
  const scored = G.map(g => parseFloat(g.score)).filter(n => !isNaN(n));
  const myAvg = scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;

  // Sesgo frente a la crítica: tu nota menos la nota de crítica (0-100 → /10).
  let biasN = 0, biasSum = 0;
  G.forEach(g => {
    const sc = parseFloat(g.score);
    const crit = metaOf(g).criticRating;
    if (!isNaN(sc) && typeof crit === 'number' && crit > 0) { biasSum += sc - crit / 10; biasN++; }
  });

  return {
    total: G.length, scored: scored.length, myAvg,
    genres: avgByKey(g => DF.genresOf(g), 2).slice(0, 5),
    devs: avgByKey(g => DF.developerOf(g), 2).slice(0, 5),
    decades: avgByKey(g => { const y = DF.relYear(g); return y ? Math.floor(y / 10) * 10 + 's' : null; }, 2).slice(0, 4),
    platforms: avgByKey(g => (g.platform ? (PLATFORM_LABELS[g.platform] || g.platform) : null), 2).slice(0, 6),
    bias: biasN ? biasSum / biasN : null, biasN,
  };
}

function renderTasteProfile() {
  const box = $('tasteBody');
  if (!box) return;
  const t = tasteProfile();
  if (!t.scored) {
    box.innerHTML = '<div class="taste-empty">Puntúa algunos juegos y aquí verás tu perfil: qué géneros, estudios y épocas disfrutas más.</div>';
    return;
  }
  const list = (title, rows) => rows.length
    ? `<div class="taste-block"><div class="taste-h">${esc(title)}</div>${rows.map(r =>
        `<div class="taste-row"><span class="taste-k" title="${esc(String(r.key))}">${esc(String(r.key))}</span>` +
        `<span class="taste-bar"><span style="width:${Math.round(r.avg * 10)}%"></span></span>` +
        `<span class="taste-v">${r.avg.toFixed(1)}<span class="taste-n"> · ${r.n}</span></span></div>`).join('')}</div>`
    : '';
  const bias = t.bias == null ? '—'
    : t.bias > 0.7 ? `Generoso · +${t.bias.toFixed(1)} sobre la crítica`
    : t.bias < -0.7 ? `Exigente · ${t.bias.toFixed(1)} bajo la crítica`
    : 'Equilibrado con la crítica';
  box.innerHTML =
    `<div class="taste-top">
      <div class="taste-stat"><div class="taste-num">${t.myAvg != null ? t.myAvg.toFixed(1) : '–'}</div><div class="taste-lbl">tu nota media</div></div>
      <div class="taste-stat"><div class="taste-num">${t.scored}</div><div class="taste-lbl">juegos puntuados</div></div>
      <div class="taste-stat taste-bias"><div class="taste-num">${esc(bias)}</div><div class="taste-lbl">frente a la crítica${t.biasN ? ` · ${t.biasN} juegos` : ''}</div></div>
    </div>` +
    list('Géneros que más disfrutas', t.genres) +
    list('Desarrolladores favoritos', t.devs) +
    list('Por década de lanzamiento', t.decades) +
    list('Por plataforma', t.platforms);
}

function openTasteProfile() { renderTasteProfile(); openModal('tasteModal'); }

export {
  avgByKey, downloadWrapped, fillWrappedTrophies, fitText, openTasteProfile, openWrapped, renderTasteProfile, renderWrappedPreview, roundRect, tasteProfile, trophyLine, wrappedStats, wrappedYears,
};
