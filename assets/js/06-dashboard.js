import { ACHIEVEMENTS, ACH_LABELS, ACQUISITIONS, ACQ_LABELS, PLATFORM_LABELS, STATUSES, STATUS_LABELS, STORES, STORE_LABELS } from './01-const.js';
import { G, developerOf, genresOf, getSagaName, metaOf, statusOf } from './02-state.js';
import { $, esc, matchesSearch } from './03-utils.js';
import { bindChartClicks } from './05-charts.js';
import { renderDashboard } from './06-dashboard-render.js';
import { renderLib } from './07-library.js';
import { switchTab } from './13-app.js';
/* ═══════════════════════════════════════════════════════════════════════════
   MOTOR DE FILTROS ÚNICO (DF) · Dashboard + Biblioteca

   Hay UNA sola selección activa en toda la app. El Dashboard la usa para
   recalcular métricas y gráficos; la Biblioteca la usa para decidir qué
   tarjetas pinta. Filtrar en un sitio filtra en el otro: se acabaron los dos
   motores que sincronizar y el "pasar la selección a la Biblioteca" que se
   dejaba cosas por el camino.

   La barra de filtros es UN único nodo del DOM (#gtFilterBar) que switchTab
   mueve al hueco de la pestaña activa (#dfMount / #libMount). Así no hay ids
   duplicados ni dos juegos de controles que mantener a la par.

   La Biblioteca añade encima lo único que es suyo y no significa nada en el
   Dashboard: el orden y el modo de vista.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const DF = {
  state: {
    search: '',
    scoreMin: null, scoreMax: null,
    status:   new Set(),
    platform: new Set(),
    ach:      new Set(),   // logros: 'platinum' | 'complete' | 'none'
    store:    new Set(),   // tienda de PC: 'steam' | 'epic' | … | 'none' (sólo juegos de PC)
    acq:      new Set(),   // adquisición: 'comprado' | 'gamepass' | … | 'none'
    genre:    new Set(),
    saga:     new Set(),
    doneYear: new Set(),   // año de terminado (sustituye al rango de fechas)
    genreMode: 'any',      // any = al menos uno · all = todos
    _noScore: false,       // atajo "sin puntuar"
  },

  /** Año de terminado de un juego, como texto ('2024'), o null si no tiene. */
  doneYearOf(g) { return (g && g.date) ? String(g.date).slice(0, 4) : null; },

  /* ── Helpers de metadatos ───────────────────────────────────────────── */
  genresOf(g) { return genresOf(g); },
  saga(g)     { return getSagaName(g) || 'Sin Saga'; },
  statusOf(g) { return statusOf(g); },
  /** Estado de logros para filtrar: 'platinum', 'complete' o 'none'. */
  achOf(g)    { return (g && ACH_LABELS[g.ach]) ? g.ach : 'none'; },
  /** Tienda para filtrar: sólo existe en PC ('none' = PC sin tienda); null en consolas. */
  storeOf(g)  { return g && g.platform === 'pc' ? (STORE_LABELS[g.store] ? g.store : 'none') : null; },
  acqOf(g)    { return (g && ACQ_LABELS[g.acq]) ? g.acq : 'none'; },
  /* Estos dos ya no son filtros (rendían poco), pero siguen siendo lecturas de
     metadatos que usan el gráfico de desarrolladores y el perfil de gustos. */
  relYear(g)     { return metaOf(g).releaseYear || null; },
  developerOf(g) { return developerOf(g); },

  /** Horas estimadas de un juego, según HowLongToBeat. */
  hoursOf(g) {
    const h = metaOf(g).hltb;
    return (h && h.mainStory) ? h.mainStory : 0;
  },

  /* ── ¿Pasa un juego el filtro? ──────────────────────────────────────── */
  pass(g) {
    const s = this.state;
    if (s.search && !matchesSearch(s.search, g.name)) return false;

    const sc = (g.score != null && g.score !== '') ? parseFloat(g.score) : null;
    if (s._noScore && sc != null) return false;
    if (s.scoreMin != null && (sc == null || sc < s.scoreMin)) return false;
    if (s.scoreMax != null && (sc == null || sc > s.scoreMax)) return false;

    if (s.status.size   && !s.status.has(this.statusOf(g))) return false;
    if (s.platform.size && !s.platform.has(g.platform))     return false;
    if (s.ach.size      && !s.ach.has(this.achOf(g)))       return false;
    if (s.store.size    && !s.store.has(this.storeOf(g)))   return false;
    if (s.acq.size      && !s.acq.has(this.acqOf(g)))       return false;
    if (s.saga.size     && !s.saga.has(this.saga(g)))       return false;
    if (s.doneYear.size && !s.doneYear.has(this.doneYearOf(g))) return false;

    if (s.genre.size && !this._multi(s.genre, this.genresOf(g), s.genreMode)) return false;
    return true;
  },

  _multi(wanted, have, mode) {
    const hv = have.map(x => String(x).toLowerCase());
    const wt = [...wanted].map(x => String(x).toLowerCase());
    return mode === 'all' ? wt.every(w => hv.includes(w)) : wt.some(w => hv.includes(w));
  },

  filtered() { return G.filter(g => this.pass(g)); },

  activeCount() {
    const s = this.state; let n = 0;
    if (s.search) n++;
    if (s.scoreMin != null || s.scoreMax != null) n++;
    if (s._noScore) n++;
    return n + s.status.size + s.platform.size + s.ach.size + s.store.size + s.acq.size
      + s.genre.size + s.saga.size + s.doneYear.size;
  },

  /* ── Construcción de las opciones (con conteos globales) ────────────── */
  buildFacets() {
    const count = fn => {
      const m = {};
      G.forEach(g => {
        const k = fn(g);
        if (k == null || k === '') return;
        (Array.isArray(k) ? k : [k]).forEach(v => { m[v] = (m[v] || 0) + 1; });
      });
      return m;
    };

    const stCount = count(g => this.statusOf(g));
    this._opts('dfStatus', 'status',
      // "Sin fin" sale siempre (aunque aún no haya ninguno), para que se descubra
      STATUSES.map(s => [s.id || 'nd', s.short, stCount[s.id || 'nd'] || 0]).filter(e => e[2] || e[0] === 'endless'));

    const plCount = count(g => g.platform);
    this._opts('dfPlatform', 'platform',
      Object.entries(plCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, PLATFORM_LABELS[k] || k, v]));

    const acCount = count(g => this.achOf(g));
    this._opts('dfAch', 'ach',
      [...ACHIEVEMENTS.map(a => [a.id, a.label, acCount[a.id]]), ['none', 'Sin completar', acCount.none]]
        .filter(e => e[2]));

    const stoCount = count(g => this.storeOf(g));
    this._opts('dfStore', 'store',
      [...STORES.map(st => [st.id, st.label, stoCount[st.id]]), ['none', 'PC sin tienda', stoCount.none]]
        .filter(e => e[2]).sort((a, b) => b[2] - a[2]));

    const aqCount = count(g => this.acqOf(g));
    this._opts('dfAcq', 'acq',
      [...ACQUISITIONS.map(a => [a.id, a.label, aqCount[a.id]]), ['none', 'Sin indicar', aqCount.none]]
        .filter(e => e[2]));

    // Año de terminado: del más reciente al más antiguo, con su recuento.
    const yrCount = count(g => this.doneYearOf(g));
    this._opts('dfYear', 'doneYear',
      Object.keys(yrCount).sort().reverse().map(y => [y, y, yrCount[y]]));

    const gnCount = count(g => this.genresOf(g));
    this._opts('dfGenre', 'genre',
      Object.entries(gnCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, k, v]));

    const sgCount = count(g => this.saga(g));
    this._opts('dfSaga', 'saga', Object.entries(sgCount).sort((a, b) => {
      if (a[0] === 'Sin Saga') return 1;
      if (b[0] === 'Sin Saga') return -1;
      return b[1] - a[1];
    }).map(([k, v]) => [k, k, v]));

    const sq = $('dfScoreQuick');
    if (sq && !sq.dataset.built) {
      sq.dataset.built = '1';
      [['9', '10', 'Juegazo (9-10)'], ['7', '8', 'Bueno (7-8)'], ['0', '6', 'Flojo (≤6)']]
        .forEach(([lo, hi, lbl]) => {
          const b = document.createElement('button');
          b.className = 'df-opt'; b.type = 'button'; b.textContent = lbl;
          b.onclick = () => {
            this.state.scoreMin = +lo; this.state.scoreMax = +hi;
            $('dfScoreMin').value = lo; $('dfScoreMax').value = hi;
            this.render();
          };
          sq.appendChild(b);
        });
    }
  },

  _opts(containerId, key, entries) {
    const el = $(containerId);
    if (!el) return;
    el.innerHTML = '';
    if (!entries.length) { el.innerHTML = '<span class="df-empty">Sin datos</span>'; return; }
    entries.forEach(([val, label, n]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'df-opt' + (this.state[key].has(val) ? ' on' : '');
      b.setAttribute('aria-pressed', this.state[key].has(val) ? 'true' : 'false');
      b.innerHTML = `${esc(label)} <span class="opt-n">${n}</span>`;
      b.onclick = () => this.toggle(key, val);
      el.appendChild(b);
    });
  },

  toggle(key, val) {
    const set = this.state[key];
    set.has(val) ? set.delete(val) : set.add(val);
    this.render();
  },
  toggleMode(key) {
    const k = key + 'Mode';
    this.state[k] = this.state[k] === 'any' ? 'all' : 'any';
    this.render();
  },
  toggleBody(force) {
    const body = $('dfBody'), btn = $('dfToggleBtn');
    if (!body) return;
    const open = force !== undefined ? !!force : body.classList.contains('collapsed');
    body.classList.toggle('collapsed', !open);
    if (btn) {
      btn.classList.toggle('open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
  },

  /** Filtros puestos en la parte plegada ("Más filtros"). */
  moreCount() {
    const s = this.state;
    return (s.scoreMin != null || s.scoreMax != null ? 1 : 0) + (s._noScore ? 1 : 0)
      + s.ach.size + s.genre.size + s.saga.size;
  },
  /** Despliega o pliega "Más filtros". Sin argumento, alterna. */
  toggleMore(force) {
    const box = $('dfMore'), btn = $('dfMoreBtn');
    if (!box) return;
    const open = force !== undefined ? !!force : !box.classList.contains('open');
    box.classList.toggle('open', open);
    if (btn) { btn.classList.toggle('open', open); btn.setAttribute('aria-expanded', open ? 'true' : 'false'); }
  },
  syncMore() {
    const n = this.moreCount(), lbl = $('dfMoreLbl');
    if (lbl) lbl.textContent = n ? `Más filtros (${n} activo${n !== 1 ? 's' : ''})` : 'Más filtros: puntuación, logros, géneros, sagas';
    if (n) this.toggleMore(true);      // nunca esconder un filtro que está puesto
  },

  /* ── Atajos de un clic ────────────────────────────────────────────────────
     Las combinaciones que de verdad se usan, sin abrir el panel de filtros. */
  presets: [
    { key: 'year',    label: 'Este año',        apply(s) { s.doneYear.add(String(new Date().getFullYear())); } },
    { key: 'playing', label: 'Jugando ahora',   apply(s) { s.status.add('playing'); } },
    { key: 'backlog', label: 'Sin empezar',     apply(s) { s.status.add('backlog'); s.status.add('wish'); } },
    { key: 'great',   label: 'Juegazos',        apply(s) { s.scoreMin = 9; s.scoreMax = 10; } },
    { key: 'noscore', label: 'Sin puntuar',     apply(s) { s.scoreMin = null; s.scoreMax = null; s._noScore = true; } },
    { key: 'ach',     label: 'Platino / 100%',  apply(s) { s.ach.add('platinum'); s.ach.add('complete'); } },
    { key: 'endless', label: 'Sin fin',         apply(s) { s.status.add('endless'); } },
  ],

  /** ¿Está puesto este atajo ahora mismo? */
  presetActive(key) {
    const s = this.state;
    const y = new Date().getFullYear();
    if (key === 'year')    return s.doneYear.size === 1 && s.doneYear.has(String(y));
    if (key === 'playing') return s.status.size === 1 && s.status.has('playing');
    if (key === 'backlog') return s.status.size === 2 && s.status.has('backlog') && s.status.has('wish');
    if (key === 'great')   return s.scoreMin === 9 && s.scoreMax === 10;
    if (key === 'noscore') return !!s._noScore;
    if (key === 'ach')     return s.ach.size === 2 && s.ach.has('platinum') && s.ach.has('complete');
    if (key === 'endless') return s.status.size === 1 && s.status.has('endless');
    return false;
  },

  togglePreset(key) {
    const wasOn = this.presetActive(key);
    this.clearAll();                    // los atajos no se acumulan: uno a uno
    if (!wasOn) {
      const p = this.presets.find(x => x.key === key);
      if (p) p.apply(this.state);
      this.syncInputs();
    }
    this.render();
  },

  /** Vuelca el estado a los campos del formulario (tras aplicar un atajo). */
  syncInputs() {
    const s = this.state, set = (id, v) => { const e = $(id); if (e) e.value = v == null ? '' : v; };
    set('dfScoreMin', s.scoreMin); set('dfScoreMax', s.scoreMax);
    set('dfSearch', s.search);
  },

  renderPresets() {
    const el = $('dfPresets');
    if (!el) return;
    el.innerHTML = this.presets.map(p =>
      `<button class="df-preset${this.presetActive(p.key) ? ' on' : ''}" data-preset="${p.key}">${esc(p.label)}</button>`
    ).join('');
    el.querySelectorAll('[data-preset]').forEach(b => {
      b.onclick = () => this.togglePreset(b.dataset.preset);
    });
  },

  clearAll() {
    const s = this.state;
    s.search = '';
    s.scoreMin = s.scoreMax = null;
    ['status', 'platform', 'ach', 'store', 'acq', 'genre', 'saga', 'doneYear'].forEach(k => s[k].clear());
    s.genreMode = 'any';
    s._noScore = false;
    ['dfSearch', 'dfScoreMin', 'dfScoreMax'].forEach(id => { const e = $(id); if (e) e.value = ''; });
    this.render();
  },

  quickFilter(key, val) {
    this.state[key].clear();
    this.state[key].add(val);
    const b = $('dfBody');
    if (b && b.classList.contains('collapsed')) this.toggleBody();
    this.render();
  },
  applyTopGenre() { const t = $('sTopTag').textContent.trim();  if (t && t !== '–') this.quickFilter('genre', t); },
  applyTopSaga()  { const t = $('sTopSaga').textContent.trim(); if (t && t !== '–') this.quickFilter('saga', t); },

  /** Clic en una barra/segmento: traduce la etiqueta visible al valor interno. */
  chartClick(cid, label) {
    if (cid === 'cPlat') {
      const key = Object.keys(PLATFORM_LABELS).find(k => PLATFORM_LABELS[k] === label) || label;
      return this.quickFilter('platform', key);
    }
    if (cid === 'cScore') {
      const m = { '0-4': [0, 4], '5-6': [5, 6], '7-8': [7, 8], '9-10': [9, 10] }[label];
      if (m) {
        this.state.scoreMin = m[0]; this.state.scoreMax = m[1];
        $('dfScoreMin').value = m[0]; $('dfScoreMax').value = m[1];
        if ($('dfBody').classList.contains('collapsed')) this.toggleBody();
        this.render();
      }
      return;
    }
    if (cid === 'cYear') {
      if (/^\d{4}$/.test(label)) this.quickFilter('doneYear', label);
      return;
    }
    const map = { cGenres: 'genre', cSeries: 'saga' };
    if (map[cid]) this.quickFilter(map[cid], label);
  },

  /* ── Chips de filtros activos ───────────────────────────────────────── */
  renderChips() {
    const s = this.state, wrap = $('dfChips');
    if (!wrap) return;
    const chips = [];
    const chip = (key, label, token) =>
      `<span class="df-chip"><span class="chip-key">${esc(key)}</span>${esc(label)}<button class="chip-x" data-x="${esc(token)}" aria-label="Quitar filtro ${esc(label)}">✕</button></span>`;

    if (s.search) chips.push(chip('texto', `"${s.search}"`, 'search'));
    if (s.scoreMin != null || s.scoreMax != null) chips.push(chip('nota', `${s.scoreMin ?? '0'}–${s.scoreMax ?? '10'}`, 'score'));
    if (s._noScore) chips.push(chip('nota', 'sin puntuar', 'noscore'));
    s.status.forEach(v   => chips.push(chip('estado', STATUS_LABELS[v] || v, 'status:' + v)));
    s.platform.forEach(v => chips.push(chip('plat', PLATFORM_LABELS[v] || v, 'platform:' + v)));
    s.ach.forEach(v      => chips.push(chip('logros', ACH_LABELS[v] || 'sin completar', 'ach:' + v)));
    s.store.forEach(v    => chips.push(chip('tienda', STORE_LABELS[v] || 'PC sin tienda', 'store:' + v)));
    s.acq.forEach(v      => chips.push(chip('adquisición', ACQ_LABELS[v] || 'sin indicar', 'acq:' + v)));
    s.doneYear.forEach(v => chips.push(chip('año', v, 'doneYear:' + v)));
    s.genre.forEach(v    => chips.push(chip('género' + (s.genreMode === 'all' ? ' ∧' : ''), v, 'genre:' + v)));
    s.saga.forEach(v     => chips.push(chip('saga', v, 'saga:' + v)));

    wrap.innerHTML = chips.join('');
    wrap.querySelectorAll('.chip-x').forEach(x => { x.onclick = () => this.removeChip(x.dataset.x); });

    const n = this.activeCount(), badge = $('dfActiveCount');
    if (badge) { badge.style.display = n ? 'inline-block' : 'none'; badge.textContent = n; }
    this.syncMore();
  },

  removeChip(token) {
    const s = this.state;
    const clear = id => { const e = $(id); if (e) e.value = ''; };
    if (token === 'search')     { s.search = ''; clear('dfSearch'); }
    else if (token === 'score') { s.scoreMin = s.scoreMax = null; clear('dfScoreMin'); clear('dfScoreMax'); }
    else if (token === 'noscore') { s._noScore = false; }
    else {
      const [k, v] = token.split(/:(.+)/);
      if (s[k] && s[k].delete) s[k].delete(v);
    }
    this.render();
  },

  /**
   * Vuelca los campos de texto al estado.
   * Sólo toca los valores cuyo campo existe de verdad: si un input no está
   * en pantalla, manda el estado. Si no, aplicar un atajo y volver a leer
   * borraría lo que el atajo acababa de poner.
   */
  readInputs() {
    const s = this.state;
    const num = x => (x === '' || x == null || isNaN(+x)) ? null : +x;
    const readNum = (id, key) => { const e = $(id); if (e) s[key] = num(e.value); };
    const readStr = (id, key, trim) => { const e = $(id); if (e) s[key] = trim ? e.value.trim() : e.value; };

    readStr('dfSearch', 'search', true);
    readNum('dfScoreMin', 'scoreMin'); readNum('dfScoreMax', 'scoreMax');
  },

  /**
   * Ir a la Biblioteca con esta misma selección. Ya no hay nada que traducir:
   * la Biblioteca lee el mismo DF.state, así que basta con cambiar de pestaña.
   */
  openInLibrary() { switchTab('games'); },

  /** ¿Está la Biblioteca a la vista ahora mismo? */
  _libVisible() {
    const v = $('view-games');
    return !!(v && v.classList && v.classList.contains('active'));
  },

  render() {
    this.readInputs();
    this.buildFacets();
    this.renderChips();
    this.renderPresets();
    const gm = $('dfGenreMode'); if (gm) gm.textContent = this.state.genreMode === 'all' ? 'TODOS' : 'CUALQUIERA';
    // Una sola selección, dos vistas: se repinta la que esté delante. La otra
    // se repinta sola al cambiar de pestaña (switchTab).
    if (this._libVisible()) renderLib();
    else renderDashboard();
  },

  init() { this.buildFacets(); this.renderChips(); bindChartClicks(); },
};

export {
  DF,
};
