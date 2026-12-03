import { LOCAL_COVERS, baseName, coverSourceOf, metaOf } from './02-state.js';
import { $ } from './03-utils.js';
/* ═══════════════════════════════════════════════════════════════════════════
   CAPA DE API — todo el diálogo con el servidor local pasa por aquí.

   Las credenciales de IGDB ya NO viajan desde el navegador: viven en
   config.json del lado servidor. El frontend sólo consulta si están puestas.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const API = {
  igdbReady:   false,
  serverOk:    false,
  hltbOk:      false,
};

async function apiJSON(url, opts) {
  const r = await fetch(url, opts);
  const text = await r.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { error: text.slice(0, 200) }; }
  if (!r.ok && !data.error) data.error = `HTTP ${r.status}`;
  return data;
}

const apiPost = (url, body) => apiJSON(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body || {}),
});

/* ── Estado del servidor y credenciales ─────────────────────────────────── */

async function pingServer() {
  try {
    const d = await apiJSON('/api/version');
    API.serverOk    = !!d.ok;
    API.igdbReady   = !!d.igdbConfigured;
    API.hltbOk      = !!d.hltbAvailable;
    return d;
  } catch (e) {
    API.serverOk = false;
    return null;
  }
}

/** Guarda las credenciales en el servidor y comprueba la conexión. */
async function saveIgdbCredentials(clientId, clientSecret) {
  const d = await apiPost('/api/config', {
    igdb: { client_id: clientId, client_secret: clientSecret },
  });
  API.igdbReady = !!d.connected;
  return d;
}

/**
 * Migración: si quedaban credenciales en localStorage de la versión anterior,
 * se suben a config.json una vez y se borran del navegador.
 */
async function migrateStoredCredentials() {
  const cid = localStorage.getItem('gt_igdb_cid');
  const cs  = localStorage.getItem('gt_igdb_cs');
  if (!cid || !cs) return false;
  try {
    const d = await saveIgdbCredentials(cid, cs);
    localStorage.removeItem('gt_igdb_cid');
    localStorage.removeItem('gt_igdb_cs');
    console.info('[GT] Credenciales IGDB movidas del navegador a config.json');
    return !!d.ok;
  } catch (e) { return false; }
}

/* ── IGDB ───────────────────────────────────────────────────────────────── */

/** Busca en IGDB. `forceId` fuerza un juego concreto. */
async function igdbSearch(name, forceId, translate) {
  return apiPost('/api/search', {
    name: name || '',
    id: forceId || null,
    translate: translate !== false,
  });
}

/** Lote de portadas. El servidor paraleliza respetando el rate limit. */
async function igdbBatch(names) {
  return apiPost('/api/batch', { games: names });
}

/** Lote de datos completos (desarrollador, notas, géneros…) por juego. */
async function igdbEnrich(items) {
  return apiPost('/api/enrich', { games: items });
}

/** Recomendaciones según los géneros que mejor puntúas. */
async function igdbRecommend(genres, excludeIds, limit) {
  return apiPost('/api/recommend', { genres, excludeIds, limit: limit || 24 });
}

/** Juegos por salir. Con géneros favoritos si se pasan; order 'hype' = los más esperados. */
async function igdbUpcoming(genres, limit, order, ids) {
  return apiPost('/api/upcoming', { genres: genres || [], limit: limit || 24, order: order || null, ids: ids || [] });
}

/** ¿Este texto sigue pareciendo inglés? (misma heurística que el servidor) */
const EN_WORDS = /\b(the|and|of|in|is|to|that|you|with|your|for|this|are|on|from|as|by|at|his|her|their|its|was|were|has|have|been|but|not|can|will|who|which|when|where|world|game|player|story|must|help|battle|fight|through|against|across|new|first|while|during|between|into|over|after|before|about)\b/gi;
const ES_WORDS = /\b(el|la|los|las|un|una|de|del|que|en|es|con|por|para|su|sus|se|al|lo|como|más|pero|este|esta|todo|cuando|donde|mundo|juego|jugador|historia|debe|ayuda|batalla|través|contra|nuevo|primero|mientras|entre|sobre)\b/gi;

function looksEnglish(text) {
  if (!text) return false;
  const en = (text.match(EN_WORDS) || []).length;
  const es = (text.match(ES_WORDS) || []).length;
  return en > 3 && en > es;
}

/** ¿A este juego le falta la descripción en español? */
function needsTranslation(g) {
  const m = metaOf(g);
  return !!m.summary && looksEnglish(m.summary);
}

/** Vuelca la respuesta de IGDB en los metadatos de un juego. */
function applyIgdbToGame(g, d) {
  if (!g || !d || !d.ok) return;
  const m = metaOf(g);
  if (d.coverUrl) m.cover = d.coverUrl;
  if (d.cover)  { m.coverLocal = d.cover; LOCAL_COVERS.add(baseName(d.cover)); }
  if (d.igdbId)   m.igdbId = d.igdbId;

  // Si el servidor no pudo traducir, NO pisamos una traducción buena que ya
  // tuviéramos guardada: nos quedamos con el español de antes.
  const nuevaEnIngles = d.translated === false || looksEnglish(d.summary);
  const teniamosEspanol = m.summary && !looksEnglish(m.summary);
  if (!(nuevaEnIngles && teniamosEspanol)) {
    m.summary = d.summary || '';
  }
  m.summaryEn   = d.summaryEn || m.summaryEn || '';
  m.genres      = d.genres    || [];
  m.genresEn    = d.genresEn  || [];           // original en inglés: permite re-traducir
  m.releaseYear = d.year      || null;
  if (d.releaseDate) { m.releaseDate = d.releaseDate; m.datePrecision = d.datePrecision || null; }   // unix ts + precisión
  if (d.similar && d.similar.length) m.similar = d.similar;   // juegos parecidos (IGDB)
  m.igdbUrl     = d.igdbUrl   || '';
  m.igdbName    = d.igdbName  || '';
  m.screenshots = d.screenshots || [];
  if (d.saga) m.igdbSaga = d.saga;             // colección/franquicia oficial
  // Empresas y notas de la crítica (A2 / A3)
  if (d.developer !== undefined) m.developer = d.developer;
  if (d.publisher !== undefined) m.publisher = d.publisher;
  if (d.developers) m.developers = d.developers;
  if (d.publishers) m.publishers = d.publishers;
  if (d.criticRating !== undefined) { m.criticRating = d.criticRating; m.criticCount = d.criticCount; }
  if (d.userRating !== undefined)   { m.userRating = d.userRating; m.userCount = d.userCount; }
}

/* ── HowLongToBeat ──────────────────────────────────────────────────────── */

async function hltbFetch(name, id) {
  return apiPost('/api/hltb', id ? { name, id } : { name });
}

/* ── Portadas ───────────────────────────────────────────────────────────── */

/** Descarga una portada como blob (a través del proxy si es del CDN). */
async function fetchCoverBlob(g) {
  let url = coverSourceOf(g);
  if (!url) return null;
  if (url.includes('images.igdb.com')) url = url.replace(/\/t_\w+\//g, '/t_cover_big/');
  const target = url.startsWith('http') ? '/api/proxyimg?url=' + encodeURIComponent(url) : url;
  try {
    const r = await fetch(target);
    return r.ok ? await r.blob() : null;
  } catch (e) { return null; }
}


/* ── Backups ────────────────────────────────────────────────────────────── */

const listBackups   = () => apiJSON('/api/backups');
const createBackup  = () => apiPost('/api/backup', {});
const restoreBackup = (file) => apiPost('/api/restore', { file });

/* ── Mantenimiento de portadas ──────────────────────────────────────────── */

const cleanupCovers = () => apiPost('/api/covers_cleanup', {});

export {
  API, EN_WORDS, ES_WORDS, apiJSON, apiPost, applyIgdbToGame, cleanupCovers, createBackup, fetchCoverBlob, hltbFetch, igdbBatch, igdbEnrich, igdbRecommend, igdbSearch, igdbUpcoming, listBackups, looksEnglish, migrateStoredCredentials, needsTranslation, pingServer, restoreBackup, saveIgdbCredentials,
};
