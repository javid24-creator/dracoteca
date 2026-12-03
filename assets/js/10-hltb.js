import { currentGame, detailId, metaOf, save } from './02-state.js';
import { $, esc, hltbCleanName } from './03-utils.js';
import { API, hltbFetch } from './04-api.js';
import { scheduleDashboard } from './08-detail.js';
import { fmtPlayHours, playtimeFor, playtimeSource } from './23-playtime.js';
/* ═══════════════════════════════════════════════════════════════════════════
   INTEGRACIÓN HOWLONGTOBEAT
   (extraído de 08-detail.js para no tener un único archivo gigante)
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── HowLongToBeat ──────────────────────────────────────────────────────── */

function setHltbLink(hltbId, searchFallback) {
  const el = $('hltbPageLink');
  if (!el) return;
  el.href = hltbId
    ? `https://howlongtobeat.com/game/${hltbId}`
    : `https://howlongtobeat.com/?q=${encodeURIComponent(searchFallback || '').replace(/%20/g, '%2520')}`;
}

async function loadHltbForGame(g) {
  const content = $('hltbContent');
  const name = g.name;
  const m = metaOf(g);
  const base = hltbCleanName(name);

  $('hltbOverrideId').value = m.hltbId || '';
  setHltbLink(m.hltbId, base);

  if (m.hltb) { renderHltbPanel(g, m.hltb); return; }
  if (!API.hltbOk) {
    content.innerHTML = '<div class="hltb-loading">Instala howlongtobeatpy para ver los tiempos (pip install -r requirements.txt).</div>';
    return;
  }

  content.innerHTML = '<div class="hltb-loading">Buscando en HowLongToBeat…</div>';
  try {
    const d = await hltbFetch(name, m.hltbId);
    if (detailId !== g.id) return;
    if (d.ok) {
      m.hltb = d;
      if (d.id) m.hltbId = d.id;
      save();
      renderHltbPanel(g, d);
    } else if (d.notFound) {
      content.innerHTML = '<div class="hltb-loading">No encontrado en HowLongToBeat.</div>';
      setHltbLink(null, d.searchTerm || base);
    } else {
      content.innerHTML = `<div class="hltb-loading" style="color:var(--red)">${esc(d.error || 'Error HLTB')}</div>`;
    }
  } catch (e) {
    content.innerHTML = '<div class="hltb-loading" style="color:var(--red)">Sin conexión al servidor</div>';
  }
}

function renderHltbPanel(g, d) {
  const content = $('hltbContent');
  if (d.id) $('hltbOverrideId').value = d.id;
  setHltbLink(d.id, hltbCleanName(g.name));

  const badge = $('hltbTimesBadge');
  if (badge) {
    const parts = [];
    if (d.mainStory != null)    parts.push(`Historia ${d.mainStory}h`);
    if (d.completionist != null) parts.push(`100% ${d.completionist}h`);
    badge.innerHTML = parts.length
      ? `<span class="source-card-badge" style="background:rgba(0,212,255,0.12);color:var(--cyan)">${esc(parts.join(' · '))}</span>` : '';
  }

  const fmt = h => (h != null ? `${h}h` : '—');
  // Lo que has jugado tú (de tus cuentas), junto a lo que dura según HLTB
  const mine = playtimeFor(g);
  let html = '<div class="hltb-times">'
    + (mine ? `<div class="hltb-time-card mine" title="${mine.src === 'manual' ? 'Horas que pusiste a mano' : `Tiempo jugado según tu cuenta de ${esc(playtimeSource(mine.src))}`}"><div class="hltb-time-label">Tú · ${esc(playtimeSource(mine.src))}</div><div class="hltb-time-val">${esc(fmtPlayHours(mine.min / 60))}</div></div>` : '')
    + `<div class="hltb-time-card"><div class="hltb-time-label">Historia</div><div class="hltb-time-val main">${fmt(d.mainStory)}</div></div>`
    + (d.mainExtra != null ? `<div class="hltb-time-card"><div class="hltb-time-label">+Extras</div><div class="hltb-time-val extra">${fmt(d.mainExtra)}</div></div>` : '')
    + (d.completionist != null ? `<div class="hltb-time-card"><div class="hltb-time-label">100%</div><div class="hltb-time-val comp">${fmt(d.completionist)}</div></div>` : '')
    + '</div>';

  if (d.allResults && d.allResults.length > 1) {
    html += '<div class="source-mini-label" style="margin-top:8px">Elige el juego correcto</div><div class="hltb-picker">'
      + d.allResults.map(res => {
        const sel = String(res.id) === String(d.id);
        return `<button class="hltb-pick-item${sel ? ' selected' : ''}" data-hltb-id="${esc(res.id)}" title="${esc(res.name || '')} — ${res.mainStory != null ? res.mainStory + 'h' : '?'}">
          <div class="hltb-pick-img">${res.imageUrl ? `<img src="${esc(res.imageUrl)}" loading="lazy" alt="">` : `<span style="font-size:0.75rem;color:var(--text3);padding:3px;text-align:center">${esc((res.name || '').slice(0, 20))}</span>`}</div>
          <div class="hltb-pick-name" style="color:${sel ? 'var(--cyan)' : 'var(--text3)'}">${esc((res.name || '').slice(0, 14))}</div>
        </button>`;
      }).join('') + '</div>';
  }
  content.innerHTML = html;
  content.querySelectorAll('[data-hltb-id]').forEach(b => {
    b.onclick = () => pickHltbResult(parseInt(b.dataset.hltbId));
  });
}

async function pickHltbResult(hltbId) {
  const g = currentGame();
  if (!g) return;
  const m = metaOf(g);
  const prev = m.hltb;
  m.hltbId = hltbId;
  $('hltbOverrideId').value = hltbId;
  $('hltbContent').innerHTML = '<div class="hltb-loading">Cargando…</div>';
  try {
    const d = await hltbFetch(g.name, hltbId);
    if (d.ok) {
      if (prev && prev.allResults) d.allResults = prev.allResults;
      d.id = hltbId;
      m.hltb = d;
      save();
      renderHltbPanel(g, d);
      scheduleDashboard();
    }
  } catch (e) {
    $('hltbContent').innerHTML = '<div class="hltb-loading" style="color:var(--red)">Error de conexión</div>';
  }
}

async function applyHltbOverride() {
  const g = currentGame();
  if (!g) return;
  const id = parseInt($('hltbOverrideId').value);
  const m = metaOf(g);
  if (!id) { delete m.hltbId; delete m.hltb; save(); return loadHltbForGame(g); }
  m.hltbId = id;
  delete m.hltb;
  save();
  await loadHltbForGame(g);
}

export {
  applyHltbOverride, loadHltbForGame, pickHltbResult, renderHltbPanel, setHltbLink,
};
