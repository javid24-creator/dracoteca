import { ACQUISITIONS, PLATFORMS, STATUSES, STATUS_LABELS, STORES, icon, normAcq } from './01-const.js';
import { G, coverOf, getSagaName, igdbIdOf, load, loadLocalCoverIndex, metaOf, newId, normalizeGames, saveNow, serialize, setG, setMETA } from './02-state.js';
import { $, esc, fmtDate, normalizeText, toast, todayISO } from './03-utils.js';
import { cleanupCovers, createBackup, listBackups, restoreBackup } from './04-api.js';
import { DF } from './06-dashboard.js';
import { populateYears, renderAll } from './07-library.js';
import { autoTranslatePending, fetchCoversFor, smartEnrich, smartLoadCovers } from './12-io-covers.js';
/* ═══════════════════════════════════════════════════════════════════════════
   IMPORTAR / EXPORTAR y DESCARGA DE PORTADAS
   · Excel (.xlsx)  — el formato de siempre.
   · JSON completo  — respaldo íntegro (juegos + metadatos + overrides).
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── Fechas del Excel ───────────────────────────────────────────────────── */

function parseImportDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  const p = s.split('/');
  if (p.length === 3) {
    const d = parseInt(p[0]), m = parseInt(p[1]), y = parseInt(p[2]);
    if (!isNaN(d) && !isNaN(m) && !isNaN(y)) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return null;
}

/** Columna "Logros" del Excel → 'platinum' | 'complete' | null. */
function normAch(raw) {
  if (!raw) return null;
  const s = normalizeText(raw);
  if (s.includes('platin')) return 'platinum';
  if (s.includes('100') || s.includes('complet')) return 'complete';
  return null;
}

/** Columna "Tienda" → id de STORES (acepta el id o la etiqueta). */
function normStore(raw) {
  if (!raw) return null;
  const s = normalizeText(raw);
  const hit = STORES.find(x => x.id === s || normalizeText(x.label) === s || normalizeText(x.label).startsWith(s));
  return hit ? hit.id : null;
}

/* ── Librería de Excel (SheetJS) ─────────────────────────────────────────────
   Va dentro del proyecto (assets/vendor/sheetjs, licencia Apache 2.0) y sólo se
   carga la primera vez que importas o exportas un Excel: pesa casi 1 MB y la
   mayoría de las sesiones no la necesitan.                                    */

const XLSX_SRC = '/assets/vendor/sheetjs/xlsx.full.min.js';
let _xlsxLoading = null;

function ensureXlsx() {
  if (globalThis.XLSX) return Promise.resolve(true);
  if (!_xlsxLoading) {
    _xlsxLoading = new Promise(resolve => {
      const s = document.createElement('script');
      s.src = XLSX_SRC;
      s.onload = () => resolve(!!globalThis.XLSX);
      s.onerror = () => { _xlsxLoading = null; resolve(false); };
      document.head.appendChild(s);
    });
  }
  return _xlsxLoading.then(ok => {
    if (!ok) toast('No se pudo cargar el módulo de Excel. Recarga la página e inténtalo de nuevo.', 6000);
    return ok;
  });
}

/* ── Columnas con catálogo (Estado, Plataforma, Adquisición) ────────────────
   Un Excel hecho a mano trae «Terminado», «PlayStation 5» o «Comprado», no los
   ids internos. Se acepta el id, la etiqueta y estos sinónimos; lo que no se
   reconoce se deja vacío (nunca se guarda un valor que la app no entiende).  */

const CATALOG_SYNONYMS = {
  status: {
    done:    ['terminado', 'terminados', 'completado', 'acabado', 'finalizado', 'pasado', 'completed', 'finished', 'beaten'],
    playing: ['jugando', 'en curso', 'empezado', 'in progress', 'playing'],
    backlog: ['pendiente', 'por empezar', 'sin empezar', 'por jugar', 'to play', 'backlog'],
    wish:    ['deseado', 'lo quiero', 'quiero', 'lista de deseos', 'wishlist', 'wish'],
    endless: ['sin fin', 'multijugador', 'servicio', 'online', 'endless'],
  },
  platform: {
    pc:      ['windows', 'ordenador', 'computador', 'computadora', 'steam deck'],
    android: ['movil', 'celular', 'mobile'],
    ps2:     ['playstation 2'], psp: ['playstation portable'],
    ps3:     ['playstation 3'], ps4: ['playstation 4'], ps5: ['playstation 5'],
    nsw:     ['switch', 'nintendo switch', 'switch 2', 'nintendo switch 2'],
    xbox:    ['xbox one', 'xbox series', 'xbox series x', 'xbox series s', 'xbox 360'],
  },
  acq: {
    comprado:    ['compra', 'comprado', 'pagado', 'bought', 'purchased'],
    regalado:    ['regalo', 'regalado', 'gratis', 'gift', 'free'],
    gamepass:    ['game pass', 'xbox game pass', 'pc game pass', 'suscripcion'],
    sinlicencia: ['sin licencia', 'pirata', 'pirateado'],
  },
};

/** Devuelve el id del catálogo que corresponde a aw, o null. Pura. */
function matchCatalog(kind, raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const s = normalizeText(raw), compact = s.replace(/\s+/g, '');
  const list = kind === 'status' ? STATUSES.filter(x => x.id)
             : kind === 'platform' ? PLATFORMS : ACQUISITIONS;
  const syn = CATALOG_SYNONYMS[kind] || {};
  for (const item of list) {
    const names = [item.id, item.label, item.short, ...(syn[item.id] || [])].filter(Boolean).map(normalizeText);
    if (names.some(n => n === s || n.replace(/\s+/g, '') === compact)) return item.id;
  }
  if (kind === 'acq') { const a = normAcq(s); if (list.some(x => x.id === a)) return a; }
  return null;
}

/* ── Importar Excel ─────────────────────────────────────────────────────── */

async function importXLSX(input) {
  const file = input.files[0];
  if (!file) return;
  if (!(await ensureXlsx())) { input.value = ''; return; }
  const reader = new FileReader();
  reader.onload = e => {
    let rows;
    try {
      const wb = XLSX.read(e.target.result, { type: 'array' });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { raw: false, defval: '' });
    } catch (err) {
      toast('No se pudo leer el archivo: ' + err.message, 6000);
      return;
    }

    const norm = s => normalizeText(s);
    const findVal = (row, ...keys) => {
      for (const k of Object.keys(row)) {
        if (keys.some(q => norm(k).includes(norm(q)))) {
          const v = String(row[k] || '').trim();
          return v || null;
        }
      }
      return null;
    };

    const added = [], updated = [];
    let untouched = 0;
    const unknown = new Set();          // valores que no se reconocieron
    const fromCatalog = (kind, raw, label) => {
      const id = matchCatalog(kind, raw);
      if (raw && !id) unknown.add(`: «»`);
      return id;
    };

    rows.forEach(row => {
      const name = findVal(row, 'juego', 'nombre', 'game', 'name');
      if (!name) return;

      const date      = parseImportDate(findVal(row, 'terminado', 'fecha', 'date', 'completed'));
      const status    = fromCatalog('status',   findVal(row, 'estado', 'status'), 'Estado');
      const acq       = fromCatalog('acq',      findVal(row, 'adquisicion', 'obtencion', 'acquisition'), 'Adquisición');
      const platform  = fromCatalog('platform', findVal(row, 'plataforma', 'platform'), 'Plataforma');
      const achRaw    = normAch(findVal(row, 'logros', 'trofeos', 'achievements'));
      const storeRaw  = normStore(findVal(row, 'tienda', 'store', 'launcher'));
      const scoreRaw  = parseFloat(findVal(row, 'puntuacion', 'score', 'rating') || '');
      const score     = (!isNaN(scoreRaw) && scoreRaw >= 0 && scoreRaw <= 10) ? scoreRaw : null;
      const hoursRaw  = parseFloat(String(findVal(row, 'horas jugadas', 'hours played', 'playtime') || '').replace(',', '.'));
      const hours     = (!isNaN(hoursRaw) && hoursRaw > 0 && hoursRaw <= 20000) ? hoursRaw : null;
      const sagaRaw   = findVal(row, 'saga', 'serie', 'series');
      const hltbId    = findVal(row, 'hltb id', 'hltb');
      const mainRaw   = parseFloat(findVal(row, 'main story', 'historia principal') || '');

      // Coincidencia por ID de IGDB si existe; si no, por nombre normalizado
      const igdbCol = parseInt(findVal(row, 'igdb id') || '');
      let g = null;
      if (!isNaN(igdbCol)) g = G.find(x => igdbIdOf(x) === igdbCol);
      if (!g) g = G.find(x => norm(x.name) === norm(name));

      if (!g) {
        g = { id: newId(), name, date, status: status || (date ? 'done' : null),
              acq, platform, score, ach: achRaw, store: storeRaw };
        if (hours) g.hours = hours;
        if (sagaRaw) g.sagaOverride = sagaRaw;
        G.push(g);
        added.push({ name, date });
      } else {
        let changed = false;
        const setIf = (field, val) => { if (val != null && val !== '' && g[field] !== val) { g[field] = val; changed = true; } };
        setIf('date', date); setIf('status', status);
        setIf('acq', acq); setIf('platform', platform); setIf('score', score);
        setIf('ach', achRaw); setIf('store', storeRaw); setIf('hours', hours);
        if (sagaRaw && g.sagaOverride !== sagaRaw) { g.sagaOverride = sagaRaw; changed = true; }
        if (changed) updated.push({ name, date }); else untouched++;
      }

      const m = metaOf(g);
      if (hltbId) m.hltbId = parseInt(hltbId);
      if (hltbId && !isNaN(mainRaw) && mainRaw > 0) {
        m.hltb = Object.assign(m.hltb || {}, { id: parseInt(hltbId), mainStory: mainRaw });
      }
      if (!isNaN(igdbCol)) m.igdbId = igdbCol;
    });

    saveNow(); populateYears(); renderAll();
    showImportSummary(added, updated, untouched, [...unknown]);
  };
  reader.readAsArrayBuffer(file);
  input.value = '';
}

function showImportSummary(added, updated, untouched, unknown = []) {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay open';
  modal.style.zIndex = '2000';
  const list = added.slice(0, 20).map(g =>
    `<div style="display:flex;justify-content:space-between;padding:4px 0;border-bottom:1px solid var(--border)">
      <span style="font-size:0.8rem">${esc(g.name)}</span>
      <span style="color:var(--accent3);font-size:0.75rem;margin-left:10px;white-space:nowrap">${g.date ? fmtDate(g.date) : '—'}</span>
    </div>`).join('');

  modal.innerHTML = `<div class="modal" style="max-width:540px">
    <div class="modal-title">${icon('folder')} Resultado de la importación</div>
    ${added.length ? `<div style="margin-bottom:14px">
      <div style="font-family:var(--font-display);font-size:0.82rem;letter-spacing:1.5px;color:var(--green);margin-bottom:7px">${added.length} JUEGO${added.length !== 1 ? 'S' : ''} NUEVO${added.length !== 1 ? 'S' : ''}</div>
      <div style="max-height:180px;overflow-y:auto;background:var(--bg3);border-radius:7px;padding:7px 11px">${list}${added.length > 20 ? `<div style="color:var(--text3);font-size:0.75rem;padding:5px 0">…y ${added.length - 20} más</div>` : ''}</div></div>` : ''}
    ${updated.length ? `<div style="color:var(--gold);font-size:0.8rem;margin-bottom:10px">${updated.length} juego${updated.length !== 1 ? 's' : ''} actualizado${updated.length !== 1 ? 's' : ''}</div>` : ''}
    ${!added.length && !updated.length ? '<div style="color:var(--text2);font-size:0.83rem;padding:10px;background:var(--bg3);border-radius:7px;text-align:center">Todo al día — sin cambios</div>' : ''}
    <div style="color:var(--text3);font-size:0.75rem;margin-top:7px">${untouched} sin cambios</div>
    ${unknown.length ? `<div role="note" style="color:var(--text2);font-size:0.8rem;margin-top:10px;padding:8px 11px;background:var(--bg3);border-radius:7px">No reconocí estos valores y los dejé vacíos (puedes ponerlos desde la ficha o en Revisar): ${esc(unknown.slice(0, 8).join(', '))}${unknown.length > 8 ? `… y ${unknown.length - 8} más` : ''}</div>` : ''}
    <div class="modal-footer" style="margin-top:14px">
      ${added.length ? '<button class="btn btn-primary btn-sm" data-act="covers">Cargar portadas nuevas</button>' : ''}
      <button class="btn btn-ghost btn-sm" data-act="close">Cerrar</button>
    </div></div>`;

  modal.addEventListener('click', ev => {
    if (ev.target === modal || ev.target.dataset.act === 'close') modal.remove();
    if (ev.target.dataset.act === 'covers') { modal.remove(); fetchCoversFor(added.map(g => g.name)); }
  });
  document.body.appendChild(modal);
}

/* ── Exportar Excel ─────────────────────────────────────────────────────── */

function xlsxRows(games) {
  return games.map(g => {
    const m = metaOf(g);
    return {
      'Juego': g.name,
      'Terminado': g.date ? new Date(g.date + 'T12:00:00').toLocaleDateString('es-CO') : '',
      'Estado': g.status || '',
      'Adquisicion': g.acq || '',
      'Logros': g.ach || '',
      'Tienda': g.store || '',
      'Plataforma': g.platform || '',
      'Puntuacion': g.score ?? '',
      'Horas jugadas': g.hours || '',
      'Clasificacion': g.score >= 9 ? 'Juegazo' : g.score >= 7 ? 'Buen juego' : '',
      'Saga': g.sagaOverride !== undefined ? g.sagaOverride : (getSagaName(g) || 'Sin Saga'),
      'Año Lanzamiento': m.releaseYear || '',
      'Genero': (m.genres || []).join(', '),
      'IGDB ID': m.igdbId || '',
      'HLTB ID': m.hltbId || '',
      'Main Story (h)': (m.hltb && m.hltb.mainStory != null) ? m.hltb.mainStory : '',
    };
  });
}

function writeXlsx(games, suffix) {
  const ws = XLSX.utils.json_to_sheet(xlsxRows(games));
  ws['!cols'] = [{ wch: 46 }, { wch: 13 }, { wch: 11 }, { wch: 12 }, { wch: 11 },
                 { wch: 10 }, { wch: 13 }, { wch: 20 }, { wch: 14 },
                 { wch: 24 }, { wch: 9 }, { wch: 14 }, { wch: 9 }, { wch: 13 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Juegos');
  XLSX.writeFile(wb, `dracoteca${suffix}_${todayISO()}.xlsx`);
}

async function exportXLSX() {
  if (!G.length) { toast('No hay juegos que exportar'); return; }
  if (!(await ensureXlsx())) return;
  writeXlsx(G, '');
  toast('Exportado a Excel');
}

/* ── Exportar solo la selección activa del dashboard ─────────────────────── */
async function exportSelectionXLSX() {
  const sel = DF.filtered();
  if (!sel.length) { toast('La selección está vacía'); return; }
  if (!(await ensureXlsx())) return;
  writeXlsx(sel, '_seleccion');
  toast(`Exportados ${sel.length} juego${sel.length !== 1 ? 's' : ''} de la selección`);
}

function exportSelectionJSON() {
  const sel = DF.filtered();
  if (!sel.length) { toast('La selección está vacía'); return; }
  const meta = {};
  sel.forEach(g => { meta[g.id] = metaOf(g); });
  const blob = new Blob([JSON.stringify({ version: 4, games: sel, meta }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dracoteca_seleccion_${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`Selección exportada (${sel.length} juego${sel.length !== 1 ? 's' : ''})`);
}

/* ── Respaldo completo en JSON ──────────────────────────────────────────── */

function exportJSON() {
  const blob = new Blob([JSON.stringify(serialize(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dracoteca_respaldo_${todayISO()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('Respaldo JSON descargado (incluye portadas, tiempos y overrides)');
}

function importJSON(input) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = e => {
    let data;
    try { data = JSON.parse(e.target.result); } catch (err) { toast('JSON inválido'); return; }
    if (!data || !Array.isArray(data.games)) { toast('Ese archivo no es un respaldo de Dracoteca'); return; }
    if (!confirm(`Este respaldo tiene ${data.games.length} juegos y REEMPLAZA tu biblioteca actual (${G.length}).\n\nSe guardará antes una copia de seguridad automática. ¿Continuar?`)) return;
    createBackup().finally(() => {
      setG(data.games);
      setMETA(data.meta || {});
      normalizeGames();
      saveNow(true); populateYears(); renderAll();   // force: el import reemplaza a propósito
      toast(`Restaurados ${G.length} juegos`);
    });
  };
  reader.readAsText(file);
  input.value = '';
}

/* ── Copias de seguridad: listar y restaurar ────────────────────────────── */

async function renderBackups() {
  const box = $('backupsList');
  if (!box) return;
  box.innerHTML = '<div class="backups-empty">Cargando…</div>';
  const d = await listBackups();
  const list = (d && d.backups) || [];
  if (!list.length) { box.innerHTML = '<div class="backups-empty">No hay copias todavía.</div>'; return; }
  box.innerHTML = list.map(b => {
    const kb = Math.max(1, Math.round((b.size || 0) / 1024));
    const when = b.mtime ? new Date(b.mtime * 1000).toLocaleString() : '';
    const reason = (b.file.match(/-((?:pre-)?[a-z]+)\.json(?:\.gz)?$/i) || [, ''])[1];
    return `<div class="backup-row">
      <div class="backup-meta">
        <span class="backup-when">${esc(when)}</span>
        <span class="backup-sub">${esc(reason)} · ${kb} KB</span>
      </div>
      <button class="btn btn-ghost btn-sm" data-restore="${esc(b.file)}">Restaurar</button>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-restore]').forEach(btn => {
    btn.onclick = () => restoreBackupFile(btn.dataset.restore);
  });
}

async function restoreBackupFile(file) {
  if (!file) return;
  if (!confirm(`Restaurar esta copia REEMPLAZA tu biblioteca actual (${G.length} juegos).\n\n` +
               `Se guardará antes una copia de la actual. ¿Continuar?`)) return;
  const d = await restoreBackup(file);
  if (!d || !d.ok) { toast(d && d.error ? d.error : 'No se pudo restaurar'); return; }
  await load();
  populateYears(); renderAll(); renderBackups();
  toast(`Restaurados ${d.games} juegos`);
}

/* ── Mantenimiento: portadas huérfanas ──────────────────────────────────── */

async function cleanupOrphanCovers() {
  if (!confirm('Se eliminarán de covers/ las portadas que ya no use ningún juego. ¿Continuar?')) return;
  const d = await cleanupCovers();
  if (!d || !d.ok) { toast('No se pudo limpiar'); return; }
  await loadLocalCoverIndex();
  toast(d.removed
    ? `${d.removed} portadas eliminadas (${Math.round((d.freed || 0) / 1024)} KB liberados)`
    : 'No había portadas huérfanas');
}

/* ── Salud de datos ─────────────────────────────────────────────────────────
   Resumen de qué le falta a tu biblioteca, con arreglo en un clic. */
function dataHealth() {
  const h = { total: G.length, noCover: 0, noGenre: 0, noHltb: 0, noSummary: 0, noIgdb: 0 };
  G.forEach(g => {
    const m = metaOf(g);
    if (!coverOf(g)) h.noCover++;
    if (!(m.genres || []).length) h.noGenre++;
    if (!(m.hltb && m.hltb.mainStory)) h.noHltb++;
    if (!m.summary) h.noSummary++;
    if (!m.igdbId) h.noIgdb++;
  });
  return h;
}

function renderDataHealth() {
  const box = $('dataHealth');
  if (!box) return;
  if (!G.length) { box.innerHTML = '<div class="health-ok">Aún no tienes juegos.</div>'; return; }
  const h = dataHealth();
  const problems = [
    [h.noCover, 'sin portada'], [h.noIgdb, 'sin datos de IGDB'],
    [h.noGenre, 'sin género'], [h.noHltb, 'sin tiempo HLTB'], [h.noSummary, 'sin sinopsis'],
  ].filter(p => p[0] > 0);
  if (!problems.length) {
    box.innerHTML = '<div class="health-ok">✓ Todo completo: portadas, géneros, tiempos y sinopsis al día.</div>';
    return;
  }
  box.innerHTML =
    `<div class="health-grid">${problems.map(([n, lbl]) =>
      `<div class="health-chip"><span class="health-n">${n}</span><span class="health-lbl">${esc(lbl)}</span></div>`).join('')}</div>
    <div class="health-actions">
      <button class="btn btn-ghost btn-sm" data-action="smartLoadCovers" data-icon="download">Cargar portadas faltantes</button>
      <button class="btn btn-ghost btn-sm" data-action="smartEnrich" data-icon="refresh">Completar datos</button>
      <button class="btn btn-ghost btn-sm" data-action="autoTranslatePending" data-icon="text">Traducir pendientes</button>
    </div>`;
}

/* ── Página para compartir (HTML autónomo) ──────────────────────────────────
   Un único .html con estilos incrustados y portadas del CDN (funciona en
   cualquier equipo, sin la app ni el servidor). */
function exportShowcase() {
  if (!G.length) { toast('No hay juegos que compartir'); return; }
  const games = G.slice().sort((a, b) =>
    (parseFloat(b.score) || 0) - (parseFloat(a.score) || 0) || a.name.localeCompare(b.name));
  const cards = games.map(g => {
    const m = metaOf(g);
    const cover = m.cover || '';   // solo CDN
    const score = (g.score != null && g.score !== '') ? `<span class="sc">${esc(String(g.score))}</span>` : '';
    const st = STATUS_LABELS[g.status || 'nd'] || '';
    const saga = getSagaName(g);
    return `<figure class="c">${cover ? `<img loading="lazy" src="${esc(cover)}" alt="">` : '<div class="ph"></div>'}` +
      `<figcaption><b>${esc(g.name)}</b>${score}<span class="mt">${esc(st)}${saga ? ' · ' + esc(saga) : ''}</span></figcaption></figure>`;
  }).join('');
  const done = G.filter(g => g.status === 'done' || (g.date && !g.status)).length;
  const css = 'body{margin:0;background:#111114;color:#f0eef8;font-family:system-ui,Segoe UI,Roboto,sans-serif}' +
    'header{padding:28px 20px 14px;text-align:center}h1{margin:0;font-size:1.6rem;letter-spacing:1px}' +
    'header p{color:#9896a8;font-size:.85rem;margin:6px 0 0}' +
    '.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:16px;padding:18px;max-width:1200px;margin:0 auto}' +
    '.c{margin:0}.c img,.c .ph{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:10px;background:#1e1e24;display:block}' +
    'figcaption{margin-top:7px;font-size:.82rem;line-height:1.3}figcaption b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.sc{color:#111;background:#c9a227;border-radius:5px;padding:0 6px;font-weight:700;font-size:.72rem;margin-top:3px;display:inline-block}' +
    '.mt{display:block;color:#9896a8;font-size:.72rem;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    'footer{text-align:center;color:#52505e;font-size:.75rem;padding:24px}';
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><title>Mi biblioteca de videojuegos</title>` +
    `<style>${css}</style></head><body>` +
    `<header><h1>Mi biblioteca de videojuegos</h1><p>${G.length} juegos · ${done} terminados · ${esc(todayISO())}</p></header>` +
    `<main class="grid">${cards}</main><footer>Hecho con Dracoteca</footer></body></html>`;

  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = `mi-biblioteca_${todayISO()}.html`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('Página para compartir descargada');
}

export {
  cleanupOrphanCovers, dataHealth, ensureXlsx, matchCatalog, exportJSON, exportSelectionJSON, exportSelectionXLSX, exportShowcase, exportXLSX, importJSON, importXLSX, parseImportDate, renderBackups, renderDataHealth, restoreBackupFile, showImportSummary, writeXlsx, xlsxRows,
};
