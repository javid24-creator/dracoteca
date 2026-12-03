import { icon } from './01-const.js';
import { $, esc, toast } from './03-utils.js';
import { openModal } from './13-app.js';
/* ═══════════════════════════════════════════════════════════════════════════
   CAPTURAS · imágenes PNG para compartir (3:4, 1:1 o 16:9)

   Un único modal con todos los tipos de captura. Cada tipo ("fuente") lo
   registra quien tiene los datos (19-achievements.js) con setCaptureSources:
     { id, label, hint, prepare?, choice?, toggles?, build(opts) }
   build devuelve { title, subtitle, stats, groups:[[título, items]], filename,
   aspect (alto/ancho de cada imagen), accent, halo, empty }.
   item: { name, sub?, cover, fb?, badge?, score?, chip?, tag? }

   Aquí se calcula la rejilla que mejor llena el lienzo, se dibuja en un
   <canvas> y se muestra la vista previa. Las imágenes externas pasan por
   /api/proxyimg para no "manchar" el canvas (si no, no se puede exportar).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const FORMATS = {
  portrait: { w: 1080, h: 1440, label: 'Vertical 3:4' },
  square:   { w: 1080, h: 1080, label: 'Cuadrada 1:1' },
  wide:     { w: 1920, h: 1080, label: 'Horizontal 16:9' },
};
const IMG_CACHE = new Map();  // url → Promise<Image|null> (cambiar de formato es instantáneo)

let SOURCES = [];
let CAP = null;               // { src, opts: {fmt, names, …por fuente} }
const OPTS = {};              // opciones recordadas por fuente
let BLOB = null;
let PREVIEW_URL = null;
let RENDER_ID = 0;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ── Rejilla (lógica pura) ──────────────────────────────────────────────── */

/** Recorta los grupos para que en total haya como mucho `limit` elementos. */
function trimCounts(counts, limit) {
  let left = limit;
  return counts.map(n => { const k = Math.max(0, Math.min(n, left)); left -= k; return k; }).filter(n => n > 0);
}

/**
 * La rejilla con las imágenes más grandes que cabe en aw×ah.
 * counts: elementos por grupo · headers: cada grupo lleva título ·
 * lines: líneas de texto bajo cada imagen · aspect: alto/ancho de la imagen.
 * Si no cabe todo con un tamaño legible, recorta elementos (shown < total).
 */
function layoutCollage(aw, ah, counts, { headers = false, lines = 1, aspect = 4 / 3, minCols = 3 } = {}) {
  const total = counts.reduce((a, b) => a + b, 0);
  const minCw = lines ? 88 : 60;               // con nombres, más estrecho no se lee
  for (let limit = total; limit > 0; limit = limit > 10 ? Math.floor(limit * 0.92) : limit - 1) {
    const cs = trimCounts(counts, limit);
    for (let cols = minCols; cols <= Math.max(minCols, limit); cols++) {
      const gap = clamp(Math.round(aw / cols * 0.08), 8, 22);
      const cw = (aw - gap * (cols - 1)) / cols;
      if (cw < minCw) break;
      const coverH = cw * aspect;
      const lineH = clamp(cw * 0.14, 17, 32);
      const textH = lines ? lines * lineH + lineH * 0.4 : 0;
      const rowH = coverH + textH + gap;
      const hdrH = headers ? clamp(cw * 0.22, 34, 54) : 0;
      const h = cs.reduce((s, n) => s + hdrH + Math.ceil(n / cols) * rowH, 0) - gap;
      if (h <= ah) return { cols, cw, gap, coverH, lineH, textH, rowH, hdrH, counts: cs, shown: limit, total };
    }
  }
  return null;
}

/* ── Imágenes ───────────────────────────────────────────────────────────── */

const sameOrigin = url => (/^https?:/.test(url) ? '/api/proxyimg?url=' + encodeURIComponent(url) : url);

function loadImg(url) {
  if (!url) return Promise.resolve(null);
  if (!IMG_CACHE.has(url)) {
    IMG_CACHE.set(url, new Promise(res => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => { IMG_CACHE.delete(url); res(null); };
      im.src = sameOrigin(url);
    }));
  }
  return IMG_CACHE.get(url);
}

async function loadAll(items) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = (await loadImg(items[i].cover)) || (await loadImg(items[i].fb));
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
}

/* ── Dibujo ─────────────────────────────────────────────────────────────── */

const fnt = (size, weight = '700') => `${weight} ${Math.round(size)}px "DM Sans", system-ui, sans-serif`;

function ellipsis(ctx, str, max) {
  let s = String(str || '');
  if (ctx.measureText(s).width <= max) return s;
  while (s.length > 1 && ctx.measureText(s + '…').width > max) s = s.slice(0, -1);
  return s.trimEnd() + '…';
}

/**
 * Título de grupo (p. ej. "GOOGLE PLAY GAMES") que quepa en `max` de ancho.
 * En una línea un nombre largo se quedaba diminuto; si tiene varias palabras se
 * prueba también en dos renglones, cortando donde queden más parejos, y se
 * usa lo que permita la letra más grande. Devuelve { lines, fs }.
 */
function fitHeader(ctx, label, max, start, min = 12) {
  const fit = parts => {
    let fs = start;
    ctx.font = fnt(fs, '800');
    const widest = () => Math.max(...parts.map(p => ctx.measureText(p).width));
    while (fs > min && widest() > max) { fs -= 1; ctx.font = fnt(fs, '800'); }
    return { lines: parts, fs };
  };
  let best = fit([label]);
  const words = label.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    ctx.font = fnt(start, '800');
    let split = 1, diff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const d = Math.abs(ctx.measureText(words.slice(0, i).join(' ')).width
                       - ctx.measureText(words.slice(i).join(' ')).width);
      if (d < diff) { diff = d; split = i; }
    }
    // Dos renglones sólo si de verdad ganan tamaño (y sin pasarse del arranque)
    const two = fit([words.slice(0, split).join(' '), words.slice(split).join(' ')]);
    two.fs = Math.min(two.fs, start * 0.8);
    if (two.fs > best.fs * 1.15) best = two;
  }
  return best;
}

/** Si la imagen tiene la forma del hueco, la recorta para llenarlo; si no, entera sobre fondo difuminado. */
function drawCover(ctx, im, x, y, w, h, r) {
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
  ctx.fillStyle = '#1c1b24'; ctx.fillRect(x, y, w, h);
  if (im) {
    const ar = im.naturalWidth / im.naturalHeight, slot = w / h;
    const fill = (sc) => {
      const dw = Math.max(w, h * ar) * sc, dh = dw / ar;
      ctx.drawImage(im, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    };
    if (ar > slot * 1.2) {
      ctx.filter = 'blur(14px) brightness(0.5)'; fill(1.15); ctx.filter = 'none';
      const dh = w / ar;
      ctx.drawImage(im, x, y + (h - dh) / 2, w, dh);
    } else fill(1);
  }
  ctx.restore();
}

function pill(ctx, x, y, label, { size, fg, bg, border, align = 'left', radius }) {
  ctx.font = fnt(size, '800');
  const pw = ctx.measureText(label).width + size * 1.3, ph = size * 1.75;
  const px = align === 'right' ? x - pw : x;
  ctx.beginPath(); ctx.roundRect(px, y, pw, ph, radius != null ? radius : ph / 2);
  ctx.fillStyle = bg; ctx.fill();
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = Math.max(1, size / 11); ctx.stroke(); }
  ctx.fillStyle = fg; ctx.textAlign = 'center';
  ctx.fillText(label, px + pw / 2, y + ph * 0.68);
  return pw;
}

/** Dibuja la imagen completa. Devuelve {canvas, shown, total}. */
function drawCollage(data, imgs, fmtKey, opts) {
  const { w: W, h: H } = FORMATS[fmtKey];
  const wide = fmtKey === 'wide';
  const P = wide ? 64 : 56;
  const accent = data.accent || '#f5b642';
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#17121f'); bg.addColorStop(0.5, '#111114'); bg.addColorStop(1, '#141024');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const halo = ctx.createRadialGradient(W * 0.85, 80, 10, W * 0.85, 80, W * 0.45);
  halo.addColorStop(0, data.halo || 'rgba(245,182,66,0.20)'); halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo; ctx.fillRect(0, 0, W, H * 0.5);
  const text = (s, x, y, font, color, align = 'left') => { ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(s, x, y); };

  // ── Cabecera: título + subtítulo; cifras debajo (3:4 y 1:1) o a la derecha (16:9)
  text(data.title, P, wide ? 100 : 104, fnt(wide ? 76 : 68, '800'), accent);
  if (data.subtitle) text(String(data.subtitle).toUpperCase(), P, wide ? 142 : 146, fnt(25, '800'), '#9896a8');
  const tiles = (data.stats || []).filter(Boolean);
  const tileW = tiles.map(([n, l]) => {
    ctx.font = fnt(42, '800'); const nw = ctx.measureText(String(n)).width;
    ctx.font = fnt(21, '600'); const lw = ctx.measureText(l).width;
    return nw + lw + 54;
  });
  const TH = 80, TG = 14;
  let tx = wide ? W - P - tileW.reduce((a, b) => a + b + TG, -TG) : P;
  const ty = wide ? 52 : 172;
  tiles.forEach(([n, l, c], i) => {
    ctx.beginPath(); ctx.roundRect(tx, ty, tileW[i], TH, 16);
    ctx.fillStyle = 'rgba(255,255,255,0.05)'; ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.10)'; ctx.lineWidth = 2; ctx.stroke();
    text(String(n), tx + 22, ty + 54, fnt(42, '800'), c || '#f0eef8');
    ctx.font = fnt(42, '800');
    text(l, tx + 32 + ctx.measureText(String(n)).width, ty + 52, fnt(21, '600'), '#9896a8');
    tx += tileW[i] + TG;
  });

  // ── Rejilla. Los grupos (años, meses, plataformas) no abren fila nueva:
  //    su título ocupa una casilla más, así no se desperdicia espacio.
  const top = wide ? 186 : (tiles.length ? 280 : 186);
  const FOOT = 68;
  const groups = data.groups.filter(([, l]) => l.length);
  const headers = groups.some(([lbl]) => lbl);
  const cells = [];
  let k = 0;
  groups.forEach(([label, list]) => {
    if (headers && label) cells.push({ hdr: label, n: list.length });
    list.forEach(t => cells.push({ t, im: imgs[k++] }));
  });
  const lines = opts.names === false ? 0 : (groups.some(([, l]) => l.some(t => t.sub)) ? 2 : 1);
  const AH = H - top - FOOT;
  const L = layoutCollage(W - P * 2, AH, [cells.length],
    { lines, aspect: data.aspect || 4 / 3, minCols: wide ? 5 : 3 });
  let shown = 0;
  if (L) {
    const s = L.cw / 180;                           // escala de insignias
    const use = cells.slice(0, L.shown);
    while (use.length && use[use.length - 1].hdr) use.pop();     // un título sin juegos detrás, fuera
    const rows = Math.ceil(use.length / L.cols);
    const gridH = rows * L.rowH - L.gap;
    const y0 = top + Math.max(0, (AH - gridH) / 2);              // centrada en vertical
    use.forEach((cell, j) => {
      const row = Math.floor(j / L.cols), col = j % L.cols;
      const inRow = rows === 1 ? use.length : L.cols;            // fila única: centrada
      const off = (W - P * 2 - (inRow * L.cw + (inRow - 1) * L.gap)) / 2;
      const x = P + off + col * (L.cw + L.gap), cy = y0 + row * L.rowH;
      if (cell.hdr) {
        ctx.beginPath(); ctx.roundRect(x, cy, L.cw, L.coverH, clamp(14 * s, 6, 16));
        ctx.fillStyle = 'rgba(255,255,255,0.04)'; ctx.fill();
        ctx.strokeStyle = accent; ctx.globalAlpha = 0.45; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;
        const lbl = String(cell.hdr).toUpperCase();
        const { lines: hl, fs } = fitHeader(ctx, lbl, L.cw * 0.86, clamp(L.cw * 0.26, 16, 64));
        const lh = fs * 1.08;
        // Bloque (renglones + recuento) centrado en vertical dentro de la tarjeta
        const ns = clamp(L.cw * 0.1, 11, 22);
        const blockH = hl.length * lh + ns * 1.6;
        const base = cy + (L.coverH - blockH) / 2 + fs * 0.85;
        hl.forEach((ln, k) => text(ln, x + L.cw / 2, base + k * lh, fnt(fs, '800'), accent, 'center'));
        text(`${cell.n} ${cell.n === 1 ? 'juego' : 'juegos'}`, x + L.cw / 2, base + (hl.length - 1) * lh + ns * 1.8,
          fnt(ns, '700'), '#9896a8', 'center');
        return;
      }
      const t = cell.t;
      shown++;
      drawCover(ctx, cell.im, x, cy, L.cw, L.coverH, clamp(14 * s, 6, 16));
      const pad = clamp(9 * s, 5, 12), ps = clamp(16 * s, 10, 19);
      if (t.badge) {
        const plat = t.badge === 'platinum';
        pill(ctx, x + pad, cy + pad, plat ? 'PLATINO' : '100 %', {
          size: ps, fg: plat ? '#dbe6f5' : '#f5b642', bg: 'rgba(0,0,0,0.78)',
          border: plat ? 'rgba(201,214,232,0.7)' : 'rgba(245,182,66,0.7)' });
      }
      if (t.tag) pill(ctx, x + L.cw - pad, cy + pad, t.tag, { size: ps, fg: '#111', bg: '#f5b642', align: 'right' });
      const by = cy + L.coverH - pad - ps * 1.75;
      if (t.score != null && opts.scores !== false) {
        pill(ctx, x + pad, by, String(t.score), { size: ps, fg: '#111', bg: '#f5b642', radius: 6 });
      }
      if (t.chip && t.chip.label && opts.chips !== false) {
        pill(ctx, x + L.cw - pad, by, t.chip.label, { size: clamp(13 * s, 9, 16), fg: '#fff', bg: t.chip.color || 'rgba(0,0,0,0.75)', align: 'right', radius: 6 });
      }
      if (lines) {
        const fs = L.lineH * 0.74;
        const ty1 = cy + L.coverH + L.lineH * 0.95;
        ctx.font = fnt(fs, '700');
        text(ellipsis(ctx, t.name, L.cw - 2), x + 1, ty1, fnt(fs, '700'), '#f0eef8');
        if (lines > 1 && t.sub) {
          ctx.font = fnt(fs * 0.88, '600');
          text(ellipsis(ctx, t.sub, L.cw - 2), x + 1, ty1 + L.lineH, fnt(fs * 0.88, '600'), '#9896a8');
        }
      }
    });
  }
  // ── Pie
  const total = groups.reduce((a, [, l]) => a + l.length, 0);
  const date = new Date().toLocaleDateString('es-CO', { year: 'numeric', month: 'long', day: 'numeric' });
  text(`Dracoteca · ${date}`, P, H - 28, fnt(22, '700'), '#52505e');
  if (shown < total) text(`… y ${total - shown} más`, W - P, H - 28, fnt(22, '700'), '#9896a8', 'right');
  return { canvas: cv, shown, total };
}

/* ── Modal ──────────────────────────────────────────────────────────────── */

function setCaptureSources(list) { SOURCES = list || []; }

const srcById = id => SOURCES.find(s => s.id === id) || SOURCES[0];
const resolveOpt = v => (typeof v === 'function' ? v() : v);

function optsFor(src, preset) {
  const o = OPTS[src.id] || (OPTS[src.id] = { names: true });
  (src.toggles || []).forEach(([k, , def]) => { if (!(k in o)) o[k] = resolveOpt(def); });
  if (src.choice && !(src.choice.key in o)) o[src.choice.key] = resolveOpt(src.choice.def);
  Object.assign(o, preset || {});
  return o;
}

/** Abre el modal en la fuente indicada (o la última usada). */
async function openCapture(id, preset) {
  const src = srcById(id || localStorage.getItem('gt_capSrc'));
  if (!src) return;
  CAP = { src, opts: optsFor(src, preset), fmt: localStorage.getItem('gt_capFmt') || 'portrait' };
  if (!FORMATS[CAP.fmt]) CAP.fmt = 'portrait';
  openModal('capModal');
  await renderCapture(true);
}

const capChip = (action, on, label) =>
  `<button class="df-opt${on ? ' on' : ''}" aria-pressed="${on}" data-action="${action}">${esc(label)}</button>`;

function renderCaptureOpts() {
  const { src, opts, fmt } = CAP;
  $('capSrcs').innerHTML = SOURCES.map(s => capChip(`capSrc:${s.id}`, s.id === src.id, s.label)).join('');
  $('capHint').textContent = src.hint || '';
  $('capFmts').innerHTML = Object.entries(FORMATS).map(([k, f]) => capChip(`capFmt:${k}`, fmt === k, f.label)).join('');
  const ch = src.choice;
  const row = $('capChoiceRow');
  row.classList.toggle('hidden', !ch);
  row.querySelector('.tr-flbl').textContent = ch ? ch.label : '';
  $('capChoice').innerHTML = ch
    ? resolveOpt(ch.options).map(([v, l]) => capChip(`capChoose:${v}`, String(opts[ch.key]) === String(v), l)).join('')
    : '';
  $('capToggles').innerHTML = [['names', src.namesLabel || 'Nombres'], ...(src.toggles || [])]
    .map(([k, l]) => capChip(`capOpt:${k}`, !!opts[k], l)).join('');
}

async function renderCapture(prepare) {
  if (!CAP) return;
  const id = ++RENDER_ID;
  renderCaptureOpts();
  const busy = $('capBusy');
  const setBusy = (msg) => { busy.classList.toggle('hidden', !msg); if (msg) busy.innerHTML = `${icon('refresh')} ${esc(msg)}`; };
  const actions = on => $('capActions').querySelectorAll('button[data-cap]').forEach(b => { b.disabled = !on; });
  actions(false);
  if (prepare && CAP.src.prepare) {
    setBusy('Preparando los datos…');
    await CAP.src.prepare();
    if (id !== RENDER_ID) return;
    renderCaptureOpts();                               // las opciones pueden depender de los datos
  }
  const data = CAP.src.build(CAP.opts);
  const items = data.groups.flatMap(([, l]) => l);
  if (!items.length) {
    BLOB = null;
    $('capImg').removeAttribute('src');
    setBusy('');
    $('capInfo').textContent = data.empty || 'No hay nada que mostrar con estas opciones.';
    return;
  }
  setBusy(`Cargando ${items.length} imágenes…`);
  const imgs = await loadAll(items);
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  if (id !== RENDER_ID || !CAP) return;                 // cambiaron las opciones mientras tanto
  const { canvas, shown, total } = drawCollage(data, imgs, CAP.fmt, CAP.opts);
  const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
  if (id !== RENDER_ID) return;
  BLOB = blob;
  CAP.filename = data.filename;
  if (PREVIEW_URL) URL.revokeObjectURL(PREVIEW_URL);
  PREVIEW_URL = blob ? URL.createObjectURL(blob) : null;
  if (PREVIEW_URL) $('capImg').src = PREVIEW_URL;
  setBusy('');
  const f = FORMATS[CAP.fmt];
  const missing = imgs.filter(x => !x).length;
  $('capInfo').textContent = `${f.w} × ${f.h} px · ${shown} de ${total}`
    + (shown < total ? ' · no caben todos con un tamaño legible: quita los nombres, usa otro formato o filtra' : '')
    + (missing ? ` · ${missing} sin imagen` : '');
  actions(!!blob);
}

function capSrc(id) {
  const src = srcById(id);
  if (!CAP || !src) return;
  localStorage.setItem('gt_capSrc', src.id);
  CAP.src = src;
  CAP.opts = optsFor(src);
  renderCapture(true);
}

function capFmt(k) {
  if (!CAP || !FORMATS[k]) return;
  CAP.fmt = k;
  localStorage.setItem('gt_capFmt', k);
  renderCapture();
}

function capOpt(k) {
  if (!CAP) return;
  CAP.opts[k] = !CAP.opts[k];
  renderCapture();
}

function capChoose(v) {
  if (!CAP || !CAP.src.choice) return;
  CAP.opts[CAP.src.choice.key] = v;
  renderCapture();
}

function capDownload() {
  if (!BLOB) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(BLOB);
  a.download = `${CAP.filename || 'captura'}-${{ portrait: '3x4', square: '1x1', wide: '16x9' }[CAP.fmt]}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Captura descargada');
}

async function capCopy() {
  if (!BLOB) return;
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': BLOB })]);
    toast('Copiada al portapapeles: pégala con Ctrl+V');
  } catch (e) {
    toast('Este navegador no deja copiar imágenes; usa Descargar');
  }
}

export {
  FORMATS, capChoose, capCopy, capDownload, capFmt, capOpt, capSrc, drawCollage, layoutCollage, openCapture,
  setCaptureSources, trimCounts,
};
