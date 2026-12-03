import { icon } from './01-const.js';
import { G, META, igdbIdOf, metaOf, newId, save } from './02-state.js';
import { $, esc, normalizeText, setText, toast } from './03-utils.js';
import { API, igdbRecommend } from './04-api.js';
import { populateYears, renderAll, showSkeletons } from './07-library.js';
import { openDiscoveryDetail } from './08-detail-discovery.js';
import { openModal } from './13-app.js';
import { looseName } from './21-manage.js';
import { accountNames } from './23-playtime.js';
/* ═══════════════════════════════════════════════════════════════════════════
   RECOMENDACIONES (D10)

   Mira qué géneros puntúas más alto (no los que más juegas: los que mejor te
   parecen) y pide a IGDB juegos bien valorados de esos géneros que aún no
   tengas. Desde aquí se pueden añadir directamente a la biblioteca.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const REC_MIN_GAMES = 3;      // mínimo de juegos puntuados para fiarse de un género
const REC_SMOOTHING = 8;      // cuánto tira la media global cuando hay pocas muestras
const REC_VOLUME_WEIGHT = 0.2; // cuánto premia el recorrido (juegos jugados)
const REC_KEY = 'gt_recCache';  // última búsqueda: se reutiliza al volver a Descubrir
const REC_TTL = 12 * 3600 * 1000;

/**
 * Nota de CADA género con al menos un juego puntuado, de mejor a peor.
 *
 * Ordenar por media a secas daba resultados absurdos: un género con 2 juegos
 * de 9 encabezaba la lista por delante de otro con 168 juegos de 8.6, y las
 * recomendaciones salían de nichos que apenas tocas. La nota se calcula en
 * dos pasos:
 *
 *   1. Media bayesiana — con pocas muestras, tira hacia tu media global, así
 *      que un 10 sobre 3 juegos no vale lo mismo que un 10 sobre 50.
 *   2. Peso por volumen — un extra logarítmico según cuántos juegos lo
 *      sostienen. Sin esto, con notas casi iguales seguía ganando el nicho.
 *
 * `genre` es el nombre que entiende IGDB (inglés cuando lo hay) y `label` el
 * que se le enseña al usuario. Devuelve [{ genre, label, n, avg, score }].
 */
function genreStats() {
  const acc = {};      // clave: el nombre que va a la consulta de IGDB
  const label = {};    // esa misma clave → etiqueta en español, si la hay
  const todas = [];

  G.forEach(g => {
    const score = parseFloat(g.score);
    if (isNaN(score)) return;
    todas.push(score);
    // El género en inglés es el que entiende IGDB; el español es el respaldo.
    const m = metaOf(g);
    const en = m.genresEn || [];
    const es = m.genres || [];
    const lista = en.length ? en : es;
    lista.forEach((gn, i) => {
      (acc[gn] = acc[gn] || []).push(score);
      // Las dos listas vienen emparejadas por posición: si coinciden en largo
      // podemos enseñar el nombre en español sin perder el que usa IGDB.
      if (en.length && es.length === en.length && es[i]) label[gn] = es[i];
    });
  });

  if (!todas.length) return [];
  const mediaGlobal = todas.reduce((a, b) => a + b, 0) / todas.length;

  return Object.entries(acc)
    .map(([genre, arr]) => {
      const n = arr.length;
      const avg = arr.reduce((a, b) => a + b, 0) / n;
      const bayes = (avg * n + mediaGlobal * REC_SMOOTHING) / (n + REC_SMOOTHING);
      const score = bayes + REC_VOLUME_WEIGHT * Math.log10(n);
      return { genre, label: label[genre] || genre, n, avg, score };
    })
    .sort((a, b) => b.score - a.score || b.n - a.n);
}

/** Los favoritos: sólo géneros con muestra suficiente para fiarse. */
function favouriteGenres(limit = 5) {
  return genreStats().filter(s => s.n >= REC_MIN_GAMES).slice(0, limit);
}

/** El género que el usuario ha elegido a mano, o '' si lo deja en automático. */
function chosenRecGenre() {
  const sel = $('recGenre');
  return sel ? sel.value : '';
}

/**
 * Géneros con los que se va a buscar: el elegido a mano, o tus favoritos.
 *
 * Si eliges uno a mano no se le exige el mínimo de juegos: es una decisión
 * tuya, no una deducción, y puede que quieras explorar algo que apenas tocas.
 */
function recGenresToUse() {
  const elegido = chosenRecGenre();
  if (!elegido) return favouriteGenres();
  const stats = genreStats().filter(s => s.genre === elegido);
  return stats.length ? stats : [{ genre: elegido, label: elegido, n: 0, avg: 0 }];
}

/** Rellena el desplegable con todos tus géneros y su respaldo real. */
function fillRecGenres() {
  const sel = $('recGenre');
  if (!sel) return;
  const previo = sel.value;
  const stats = genreStats();
  sel.innerHTML = '<option value="">Automático (mis favoritos)</option>' + stats
    .map(s => `<option value="${esc(s.genre)}">${esc(s.label)} · ${s.avg.toFixed(1)} (${s.n})</option>`)
    .join('');
  // Explícito: si el género guardado ya no existe, volvemos a automático en
  // vez de dejar seleccionado algo que no puede buscarse.
  sel.value = stats.some(s => s.genre === previo) ? previo : '';
  sel.disabled = !stats.length;
}

function renderRecBasis() {
  fillRecGenres();
  const el = $('recBasis');
  if (!el) return;

  const elegido = chosenRecGenre();
  const lbl = $('recBasisLabel');
  if (lbl) lbl.textContent = elegido ? 'Buscando sólo en' : 'Basado en tus géneros favoritos';

  const favs = recGenresToUse();
  if (!favs.length) {
    el.innerHTML = '<span class="rec-empty">Puntúa algunos juegos y aquí saldrán tus géneros preferidos.</span>';
    return;
  }
  el.innerHTML = favs.map(f =>
    `<span class="rec-tag" title="${f.n} juegos puntuados · media ${f.avg.toFixed(1)}">${esc(f.label)}${
      f.n ? ` <b>${f.avg.toFixed(1)}</b> <i>${f.n}</i>` : ''}</span>`
  ).join('');
}

/** Al entrar en Descubrir: enseña la última búsqueda (si es de los mismos géneros
    y de hace menos de 12 h) o busca sola. Sin IGDB no molesta con avisos. */
function autoRecommend() {
  if (!API.igdbReady || !recGenresToUse().length) return;
  const grid = $('recGrid');
  if (grid && grid.children.length && grid.dataset.key === recKey()) return;   // ya está pintado
  loadRecommendations({ auto: true });
}

const recKey = () => recGenresToUse().map(f => f.genre).join('|');

function readRecCache() {
  try {
    const c = JSON.parse(localStorage.getItem(REC_KEY) || 'null');
    return c && c.key === recKey() && Date.now() - c.at < REC_TTL ? c : null;
  } catch (e) { return null; }
}

async function loadRecommendations(opts = {}) {
  if (!API.igdbReady) { if (!opts.auto) { toast('Configura IGDB primero'); openModal('igdbModal'); } return; }

  const favs = recGenresToUse();
  if (!favs.length) {
    setText('recStatus', 'Necesito que puntúes algunos juegos primero para saber qué te gusta.');
    return;
  }
  const elegido = chosenRecGenre();
  const nombres = favs.map(f => f.label).join(', ');

  const btn = $('recBtn');
  if (btn) { btn.disabled = true; btn.innerHTML = icon('refresh') + ' Buscando…'; }
  setText('recStatus', elegido ? `Buscando lo mejor de ${nombres}…` : 'Buscando juegos que encajen contigo…');
  showSkeletons('recGrid', 12);

  try {
    const owned = G.map(igdbIdOf).filter(Boolean);
    const cached = opts.force ? null : readRecCache();
    const d = cached ? { ok: true, results: cached.results, raw: cached.raw } : await igdbRecommend(favs.map(f => f.genre), owned, 24);
    if (d.ok && !cached) {
      try { localStorage.setItem(REC_KEY, JSON.stringify({ key: recKey(), at: Date.now(), results: d.results || [], raw: d.raw || 0 })); } catch (e) { /* lleno */ }
    }
    if (!d.ok) {
      setText('recStatus', d.error || 'No se pudieron obtener recomendaciones.');
      $('recGrid').innerHTML = '';
      return;
    }
    // Descarta por nombre lo que ya tengas aunque el id de IGDB no coincida
    // (y por nombre suelto: sin ediciones, (PC), ™… — "Remastered" no cuenta como juego nuevo)
    const ownedIds = new Set(owned.map(String));
    const ownedNames = new Set(G.map(g => normalizeText(g.name)));
    const ownedLoose = new Set(G.map(g => looseName(g.name)).filter(Boolean));
    // …y lo que ya has jugado en tus cuentas aunque no esté en la biblioteca
    accountNames().forEach(k => ownedLoose.add(k));
    const list = (d.results || []).filter(r => !ownedIds.has(String(r.igdbId))
      && !ownedNames.has(normalizeText(r.name)) && !ownedLoose.has(looseName(r.name)));
    const grid = $('recGrid'); if (grid) grid.dataset.key = recKey();

    if (!list.length) {
      // Distinguir "IGDB no devolvió nada" de "lo tenías todo" ayuda a saber
      // si el problema es la consulta o de verdad tienes el género cubierto.
      if (d.raw) {
        setText('recStatus', elegido
          ? `Los ${d.raw} candidatos de ${nombres} que encontré ya los tienes. Prueba con otro género.`
          : `Los ${d.raw} candidatos que encontré ya los tienes. ¡Género bien cubierto!`);
        $('recGrid').innerHTML = '';
      } else {
        setText('recStatus', elegido
          ? `IGDB no devolvió nada para ${nombres}.`
          : 'IGDB no devolvió resultados para esos géneros.');
        // El diagnóstico a la vista: si vuelve a fallar, se ve por qué sin
        // tener que abrir la consola del navegador.
        $('recGrid').innerHTML = d.diag && d.diag.length
          ? `<div class="rec-diag"><b>Detalle de la búsqueda</b>${
              d.diag.map(x => `<span>${esc(x)}</span>`).join('')}</div>`
          : '';
      }
      return;
    }
    setText('recStatus', (elegido
      ? `${list.length} sugerencias de ${nombres}.`
      : `${list.length} sugerencias según tus géneros: ${nombres}.`)
      + (cached ? ` De hace ${Math.max(1, Math.round((Date.now() - cached.at) / 3600000))} h · «Actualizar» para pedir otras.` : ''));
    renderRecommendations(list);
  } catch (e) {
    setText('recStatus', 'Error de conexión al buscar recomendaciones.');
    $('recGrid').innerHTML = '';
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = icon('refresh') + ' Actualizar'; }
  }
}

function renderRecommendations(list) {
  const grid = $('recGrid');
  grid.innerHTML = '';
  const frag = document.createDocumentFragment();

  list.forEach(r => {
    const card = document.createElement('div');
    card.className = 'rec-card';
    const critic = r.criticRating ? (r.criticRating / 10).toFixed(1) : null;
    card.innerHTML =
      (r.coverUrl ? `<img class="rec-img" src="${esc(r.coverUrl)}" loading="lazy" alt="">`
                  : `<div class="rec-ph">${icon('gamepad', 'ic-lg')}</div>`) +
      (critic ? `<span class="rec-score" title="Nota de la crítica">${critic}</span>` : '') +
      `<div class="rec-body">
         <div class="rec-name" title="${esc(r.name)}">${esc(r.name)}</div>
         <div class="rec-meta">${r.year ? esc(r.year) : ''}${r.developer ? ' · ' + esc(r.developer) : ''}</div>
       </div>
       <div class="rec-actions">
         <button class="btn btn-ghost btn-sm" data-rec="ver">Ver ficha</button>
         <button class="btn btn-primary btn-sm" data-rec="add">Deseado</button>
       </div>`;

    card.querySelector('[data-rec="ver"]').onclick = () => openDiscoveryDetail(r.igdbId, r.name);
    card.querySelector('[data-rec="add"]').onclick = ev => {
      addRecommendedToWishlist(r);
      ev.currentTarget.disabled = true;
      ev.currentTarget.textContent = 'Añadido';
    };
    frag.appendChild(card);
  });

  grid.appendChild(frag);
}

/** Añade una recomendación directamente a la lista de deseos. */
function addRecommendedToWishlist(r) {
  if (G.some(g => normalizeText(g.name) === normalizeText(r.name))) {
    toast(`"${r.name}" ya está en tu biblioteca`);
    return;
  }
  const game = {
    id: newId(), name: r.name, date: null, status: 'wish',
    acq: null, platform: null, score: null,
  };
  G.push(game);
  META[game.id] = {
    cover: r.coverUrl || null,
    igdbId: r.igdbId,
    igdbName: r.name,
    genres: r.genres || [],
    releaseYear: r.year || null,
    developer: r.developer || null,
    criticRating: r.criticRating ?? undefined,
    summaryEn: r.summary || '',
  };
  save();
  populateYears();
  renderAll();
  toast(`"${r.name}" añadido a deseados`);
}

export {
  REC_MIN_GAMES, REC_SMOOTHING, REC_VOLUME_WEIGHT, addRecommendedToWishlist, autoRecommend, chosenRecGenre, favouriteGenres, fillRecGenres, genreStats, loadRecommendations, recGenresToUse, renderRecBasis, renderRecommendations,
};
