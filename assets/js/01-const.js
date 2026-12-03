import { save } from './02-state.js';
import { $ } from './03-utils.js';
/* ═══════════════════════════════════════════════════════════════════════════
   CONSTANTES, CATÁLOGOS E ICONOS
   Todo lo configurable vive aquí. Los <select> de la interfaz se generan a
   partir de estos catálogos, así que añadir una plataforma o un estado es
   editar UNA lista y nada más.
   ═══════════════════════════════════════════════════════════════════════════ */
'use strict';

const APP_VERSION = '1.0.0';

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const WDAYS  = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const PALETTES = ['#f97316', '#00d4ff', '#30d988', '#f5b642', '#f04a4a',
                  '#e879f9', '#4ade80', '#38bdf8', '#fb7185', '#a78bfa'];

/* ── Plataformas ────────────────────────────────────────────────────────────
   Para añadir una: agrega una línea. Los selects se regeneran solos.
   `console:true` marca las plataformas que no son PC (consolas y móvil).   */
const PLATFORMS = [
  { id: 'pc',      label: 'PC',              console: false },
  { id: 'android', label: 'Android',         console: true  },
  { id: 'ps2',     label: 'PS2',             console: true  },
  { id: 'psp',     label: 'PSP',             console: true  },
  { id: 'ps3',     label: 'PS3',             console: true  },
  { id: 'ps4',     label: 'PS4',             console: true  },
  { id: 'ps5',     label: 'PS5',             console: true  },
  { id: 'nsw',     label: 'Nintendo Switch', console: true  },
  { id: 'xbox',    label: 'Xbox',            console: true  },
];
const PLATFORM_LABELS = Object.fromEntries(PLATFORMS.map(p => [p.id, p.label]));

/* ── Tienda / launcher (sólo para PC) ───────────────────────────────────────
   La plataforma sigue siendo "PC" (estadísticas…); esto sólo dice DÓNDE
   lo tienes. Vacío = sin tienda (p. ej. sin licencia o instalador suelto).
   `trophies` es la fuente con la que se muestra en la pestaña Trofeos.      */
const STORES = [
  { id: 'steam',   label: 'Steam' },
  { id: 'epic',    label: 'Epic Games' },
  { id: 'gog',     label: 'GOG' },
  { id: 'xbox',    label: 'Xbox / Game Pass PC' },
  { id: 'ea',      label: 'EA app' },
  { id: 'ubisoft', label: 'Ubisoft Connect' },
  { id: 'bnet',    label: 'Battle.net' },
  { id: 'other',   label: 'Otra' },
];
const STORE_LABELS = Object.fromEntries(STORES.map(s => [s.id, s.label]));
const PLATFORM_SHORT  = { nsw: 'Switch', android: 'Android' };

/* ── Estados ────────────────────────────────────────────────────────────────
   `done` cuenta como terminado; `counts` indica si suma en "terminados".     */
const STATUSES = [
  { id: '',        label: 'Sin estado',  short: 'Sin fecha', icon: 'help',    badge: 'nd'      },
  { id: 'playing', label: 'Jugando',     short: 'Jugando',   icon: 'play',    badge: 'playing' },
  { id: 'done',    label: 'Terminado',   short: 'Terminado', icon: 'trophy',  badge: 'done'    },
  { id: 'backlog', label: 'Pendiente',   short: 'Pendiente', icon: 'layers',  badge: 'backlog' },
  { id: 'wish',    label: 'Deseado',     short: 'Deseado',   icon: 'heart',   badge: 'wish'    },
  // Juegos sin final (Fortnite, Rocket League, Valorant…): se juegan, pero no se
  // "terminan". No cuentan como pendientes ni en el backlog ni en "Elige por mí".
  { id: 'endless', label: 'Sin fin (multijugador / servicio)', short: 'Sin fin', icon: 'infinity', badge: 'endless' },
];
const STATUS_LABELS = Object.fromEntries(STATUSES.map(s => [s.id || 'nd', s.short]));
const STATUS_BY_ID  = Object.fromEntries(STATUSES.map(s => [s.id, s]));

/* ── Forma de obtención ─────────────────────────────────────────────────── */
const ACQUISITIONS = [
  { id: 'comprado', label: 'Comprado', icon: 'cart' },
  { id: 'regalado', label: 'Regalado', icon: 'gift' },
  { id: 'gamepass', label: 'Game Pass', icon: 'ticket' },
  { id: 'sinlicencia', label: 'Sin licencia', icon: 'download' },
];
const ACQ_LABELS = Object.fromEntries(ACQUISITIONS.map(a => [a.id, a.label]));
/* Ids de versiones anteriores → actuales. Se aplica al cargar la biblioteca y al
   importar un Excel, así que los datos antiguos se convierten solos.          */
const ACQ_ALIASES = { pirata: 'sinlicencia' };
const normAcq = v => (v && ACQ_ALIASES[v]) || v;

/* ── Logros / trofeos ───────────────────────────────────────────────────────
   `platinum` = trofeo de platino (PSN) o equivalente (Epic).
   `complete` = 100 % de logros/trofeos (Steam, Xbox, Google Play, PSN sin
   platino…). Un platino suele implicar casi todo, pero no siempre el 100 %
   (DLC), por eso son dos valores distintos.                                  */
const ACHIEVEMENTS = [
  { id: 'platinum', label: 'Platino',      short: 'PLATINO', icon: 'trophy' },
  { id: 'complete', label: '100 % logros', short: '100%',    icon: 'medal'  },
];
const ACH_LABELS = Object.fromEntries(ACHIEVEMENTS.map(a => [a.id, a.label]));

/* ── Sagas de respaldo ──────────────────────────────────────────────────────
   Sólo se usan si IGDB no aporta colección/franquicia y no hay saga manual.
   Ordenadas de más larga a más corta para que "God of War Ragnarök" no caiga
   en una entrada más genérica.                                              */
const SAGAS = [...new Set([
  "Assassin's Creed", 'Plants vs. Zombies', 'Grand Theft Auto', 'Little Nightmares',
  'Spirit of the North', 'Resident Evil', 'Mortal Kombat', 'Call of Duty',
  'Need for Speed', 'Dragon Ball', 'Sniper Elite', 'God of War', 'Ghostrunner',
  'Saints Row', 'Watch Dogs', 'Watch_Dogs', 'Borderlands', 'BioShock', 'SpongeBob',
  'Ghostwire', 'Uncharted', 'Family Guy', 'Injustice', 'Minecraft', 'Horizon',
  'Alan Wake', 'Fallout', 'Ratchet', 'Patapon', 'Far Cry', 'Batman', 'Hitman',
  'Rayman', 'Naruto', 'Spyro', 'Crash', 'Halo', 'Jak',
])].sort((a, b) => b.length - a.length);

/* ── Iconos SVG (sustituyen a los emojis de la interfaz) ────────────────────
   Trazos de 24×24, heredan el color del texto. Uso: icon('trophy')          */
const ICON_PATHS = {
  menu:      '<path d="M3 6h18M3 12h18M3 18h18"/>',
  x:         '<path d="M18 6 6 18M6 6l12 12"/>',
  check:     '<path d="m20 6-11 11-5-5"/>',
  plus:      '<path d="M12 5v14M5 12h14"/>',
  chevron:   '<path d="m6 9 6 6 6-6"/>',
  search:    '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  dashboard: '<path d="M3 3v18h18"/><rect x="7" y="12" width="3" height="6"/><rect x="12" y="8" width="3" height="10"/><rect x="17" y="4" width="3" height="14"/>',
  library:   '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  download:  '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  upload:    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  folder:    '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  save:      '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  moon:      '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun:       '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>',
  grid:      '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  list:      '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  refresh:   '<path d="M3 12a9 9 0 0 1 9-9 9 9 0 0 1 6.7 3L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9 9 0 0 1-6.7-3L3 16"/><path d="M3 21v-5h5"/>',
  image:     '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.6-4.6a2 2 0 0 0-2.8 0L3 21"/>',
  text:      '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v5h5M16 13H8M16 17H8M10 9H8"/>',
  eye:       '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  pencil:    '<path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  trash:     '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/>',
  key:       '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3"/>',
  gamepad:   '<path d="M6 12h4M8 10v4M15 13h.01M18 11h.01"/><rect x="2" y="6" width="20" height="12" rx="6"/>',
  trophy:    '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16M10 14.7V17a2 2 0 0 1-2 2H7v3h10v-3h-1a2 2 0 0 1-2-2v-2.3"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  star:      '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
  calendar:  '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  clock:     '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  play:      '<path d="M6 3.5v17l14-8.5z"/>',
  pause:     '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  ban:       '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  layers:    '<path d="m12 2 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5M3 17l9 5 9-5"/>',
  heart:     '<path d="M19 14c1.5-1.5 3-3.3 3-5.5A5.5 5.5 0 0 0 12 5 5.5 5.5 0 0 0 2 8.5c0 2.2 1.5 4 3 5.5l7 7z"/>',
  help:      '<circle cx="12" cy="12" r="10"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  flame:     '<path d="M12 2s4 4 4 8a4 4 0 0 1-8 0c0-1.5.5-2.5.5-2.5S6 10 6 14a6 6 0 0 0 12 0c0-5-6-12-6-12Z"/>',
  tag:       '<path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.8 8.8a2 2 0 0 0 2.8 0l7.2-7.2a2 2 0 0 0 0-2.8Z"/><circle cx="7" cy="7" r="1.2"/>',
  castle:    '<path d="M3 21h18M4 21V8l3 2V6l3 2V6l4 0v2l3-2v4l3-2v13"/><path d="M10 21v-4a2 2 0 1 1 4 0v4"/>',
  cart:      '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 7H6"/>',
  gift:      '<rect x="3" y="9" width="18" height="12" rx="1"/><path d="M12 9v12M2 13h20"/><path d="M12 9C10 9 7 8.5 7 6a2.5 2.5 0 0 1 5 0c0-2.5 5-2.5 5 0 0 2.5-3 3-5 3Z"/>',
  monitor:   '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  link:      '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  external:  '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  target:    '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  filter:    '<path d="M22 3H2l8 9.5V19l4 2v-8.5z"/>',
  alert:     '<path d="M12 2 1 21h22z"/><path d="M12 9v5M12 18h.01"/>',
  globe:     '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z"/>',
  money:     '<circle cx="12" cy="12" r="10"/><path d="M12 6v12M15 9.5a2.5 2.5 0 0 0-2.5-2h-1a2 2 0 0 0 0 4h1a2 2 0 0 1 0 4h-1A2.5 2.5 0 0 1 9 14"/>',
  book:      '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>',
  undo:      '<path d="M3 7v6h6"/><path d="M3.5 13a9 9 0 1 0 2.1-9.4L3 7"/>',
  sliders:   '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  keyboard:  '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 12h.01M10 12h.01M14 12h.01M18 12h.01M7 16h10"/>',
  ticket:    '<path d="M2 9a3 3 0 0 0 0 6v3a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-3a3 3 0 0 0 0-6V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2M13 11v2M13 17v2"/>',
  medal:     '<path d="M7.2 2h9.6L14 9H10Z"/><circle cx="12" cy="15" r="6"/><path d="m12 12 1 2 2 .3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1L9 14.3l2-.3z"/>',
  infinity:  '<path d="M12 12c-2-2.7-4-4-6-4a4 4 0 0 0 0 8c2 0 4-1.3 6-4Zm0 0c2 2.7 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.3-6 4Z"/>',
  history:   '<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/>',
};

/** Devuelve el marcado SVG de un icono. `cls` añade clases extra. */
function icon(name, cls) {
  const p = ICON_PATHS[name];
  if (!p) return '';
  return `<svg class="ic ${cls || ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${p}</svg>`;
}

/* ── Enlaces por defecto de las fuentes externas ─────────────────────────── */
const SOURCES = [
  { key: 'igdb',  title: 'Ver en IGDB',     icon: 'globe',   accent: 'var(--accent3)',
    desc: 'Ficha oficial: géneros, descripción, desarrollador y fecha.' },
  { key: 'hltb',  title: 'HowLongToBeat',   icon: 'clock',   accent: 'var(--cyan)',
    desc: 'Cuántas horas lleva completar la historia y el 100%.' },
  { key: 'pcgw',  title: 'PCGamingWiki',    icon: 'sliders', accent: '#ffa500',
    desc: 'Requisitos de sistema, fixes y guías de configuración.' },
  { key: 'gg',    title: 'GG.deals',        icon: 'money',   accent: '#4ade80',
    desc: 'Compara precios entre tiendas oficiales y key-shops.' },
  { key: 'steam', title: 'Steam',           icon: 'gamepad', accent: '#66c0f4',
    desc: 'Comprar el juego, reseñas y lista de deseos.' },
  { key: 'meta',  title: 'Metacritic',      icon: 'star',    accent: 'var(--gold)',
    desc: 'Puntuación de crítica y usuarios de todo el mundo.' },
];

export {
  ACHIEVEMENTS, ACH_LABELS, ACQUISITIONS, ACQ_ALIASES, ACQ_LABELS, APP_VERSION, ICON_PATHS, MONTHS, PALETTES, PLATFORMS, PLATFORM_LABELS, PLATFORM_SHORT, SAGAS, SOURCES, STATUSES, STORES, STORE_LABELS, STATUS_BY_ID, STATUS_LABELS, WDAYS, icon, normAcq,
};
