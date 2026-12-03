import { currentGame, metaOf, save } from './02-state.js';
import { $, $$, cleanGameName, toast } from './03-utils.js';
import { pendingGame } from './08-detail.js';
/* ═══════════════════════════════════════════════════════════════════════════
   FUENTES EXTERNAS (enlaces + overrides)
   (extraído de 08-detail.js para no tener un único archivo gigante)
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

/* ── Enlaces a fuentes externas ─────────────────────────────────────────── */

function setSourceLinks(g, igdbPage, searchUrl) {
  const name = g ? g.name : (pendingGame ? pendingGame.name : '');
  const m = g ? metaOf(g) : (pendingGame ? pendingGame.meta : {});
  const href = (id, url) => { const el = $(id); if (el) el.href = url; };

  href('srcIgdbLink', igdbPage || searchUrl || 'https://www.igdb.com/search?q=' + encodeURIComponent(name));

  const pcgwTerm = m.pcgw || cleanGameName(name);
  href('srcPcgwLink', 'https://www.pcgamingwiki.com/w/index.php?search=' + encodeURIComponent(pcgwTerm));

  const ggTerm = m.gg || cleanGameName(name);
  href('srcGgLink', 'https://gg.deals/search/pc/?title=' + encodeURIComponent(ggTerm.toLowerCase()));

  const steam = m.steam;
  href('srcSteamLink', steam && /^\d+$/.test(String(steam))
    ? `https://store.steampowered.com/app/${steam}/`
    : 'https://store.steampowered.com/search/?term=' + encodeURIComponent(steam || cleanGameName(name)));

  const meta = m.metacritic;
  href('srcMetaLink', (meta && /^[a-z0-9-]+$/.test(String(meta)) && String(meta).includes('-'))
    ? `https://www.metacritic.com/game/${meta}/`
    : 'https://www.metacritic.com/search/' + encodeURIComponent(meta || cleanGameName(name)) + '/');

  const setVal = (id, v) => { const el = $(id); if (el) el.value = v || ''; };
  setVal('pcgwOverride', m.pcgw);
  setVal('ggOverride', m.gg);
  setVal('steamOverride', m.steam);
  setVal('metaOverride', m.metacritic);
}

/** Guarda (o borra) un override de fuente y refresca los enlaces. */
function applySourceOverride(field, inputId, label) {
  const g = currentGame();
  const target = g ? metaOf(g) : (pendingGame ? pendingGame.meta : null);
  if (!target) return;
  const v = ($(inputId).value || '').trim();
  if (v) target[field] = v; else delete target[field];
  if (g) save();
  setSourceLinks(g, null, null);
  toast(v ? `${label} actualizado` : `${label}: automático`);
}

function toggleSourceEditor(cardId) {
  const card = $(cardId);
  if (!card) return;
  const willOpen = !card.classList.contains('editing');
  $$('.source-card.editing').forEach(c => { if (c !== card) c.classList.remove('editing'); });
  card.classList.toggle('editing', willOpen);
  const btn = card.querySelector('.source-card-pencil');
  if (btn) btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
  if (willOpen) {
    const inp = card.querySelector('.source-card-editor input');
    if (inp) setTimeout(() => inp.focus(), 60);
  }
}

function closeAllSourceEditors() {
  $$('.source-card.editing').forEach(c => c.classList.remove('editing'));
}

export {
  applySourceOverride, closeAllSourceEditors, setSourceLinks, toggleSourceEditor,
};
