// Banque d'icônes de projet : phénomènes cosmiques, ciel, nature et objets du quotidien.
// Même trait que le logo Crescent : un horizon, des formes pleines, des traits arrondis.

const S = (inner) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const fill = 'fill="currentColor" stroke="none"';
const soft = 'fill="currentColor" fill-opacity="0.28" stroke="none"';
const rays = (cx, cy, r1, r2, n = 8, start = 0, span = 2 * Math.PI) => {
  let d = '';
  const step = span === 2 * Math.PI ? span / n : span / (n - 1);
  for (let i = 0; i < n; i++) {
    const a = start + i * step;
    d += `M${(cx + r1 * Math.cos(a)).toFixed(2)} ${(cy + r1 * Math.sin(a)).toFixed(2)}L${(cx + r2 * Math.cos(a)).toFixed(2)} ${(cy + r2 * Math.sin(a)).toFixed(2)}`;
  }
  return `<path d="${d}"/>`;
};
const cloud = (dx = 0, dy = 0, extra = '') =>
  `<path transform="translate(${dx} ${dy})" ${extra} d="M7.5 18.5h9.2a3.6 3.6 0 0 0 .4-7.2 5 5 0 0 0-9.6-.9 3.9 3.9 0 0 0 0 8.1Z"/>`;

const dot = (x, y, r, extra = fill) => `<circle cx="${x}" cy="${y}" r="${r}" ${extra}/>`;
const ring = (x, y, r, extra = '') => `<circle cx="${x}" cy="${y}" r="${r}" ${extra}/>`;
// n points répartis sur un cercle, le premier en haut.
const dots = (n, R, r) => Array.from({ length: n }, (_, i) => {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
  return dot((12 + R * Math.cos(a)).toFixed(2), (12 + R * Math.sin(a)).toFixed(2), r);
}).join('');
const tilt = (deg, inner) => `<g transform="rotate(${deg} 12 12)">${inner}</g>`;

const COSMOS = [
  { key: 'dawn', label: 'Aube', svg: S(`<path ${fill} d="M8 16a4.6 4.6 0 0 1 8 0Z"/>${rays(12, 17, 6.6, 11, 5, -Math.PI * 0.86, Math.PI * 0.72)}<path d="M2 16h20"/><path d="M7 19.8h10" stroke-opacity="0.45"/>`) },
  { key: 'dusk', label: 'Crépuscule', svg: S(`<path ${soft} d="M5.5 10a6.5 6.5 0 0 1 13 0Z"/><path d="M2 10h20"/><path d="M5.5 13.5h13M7.5 17h9M10 20.5h4"/>`) },
  { key: 'eclipse', label: 'Éclipse totale', svg: S(`<path ${soft} fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 4.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11Z"/>${ring(12, 12, 5.5, 'stroke-width="2.2"')}`) },
  { key: 'eclipse-partial', label: 'Éclipse partielle', svg: S(`<path ${fill} d="M12.6 5.1A7.5 7.5 0 1 0 18.9 11.4A6.2 6.2 0 0 1 12.6 5.1Z"/>${ring(17, 7, 4.4, 'stroke-opacity="0.55" stroke-width="1.5"')}`) },
  { key: 'diamond-ring', label: 'Anneau de diamant', svg: S(`<path d="M14.2 6.4A7 7 0 1 0 17.6 9.8"/><path ${fill} d="m17.5 1.5 1.2 3.8 3.8 1.2-3.8 1.2-1.2 3.8-1.2-3.8-3.8-1.2 3.8-1.2Z"/>`) },
  { key: 'aurora', label: 'Aurore boréale', svg: S(`<path d="M2.5 15C7 9 9 21 13.5 15.5S19 12.5 21.5 14.5"/><path d="M4.02 10.96v-6.0M7.22 11.74v-8.0M10.2 14.18v-10.5M14.56 11.75v-9.0M18.08 10.27v-8.5M21.12 11.61v-6.0" stroke-width="1.6" stroke-opacity="0.65"/><path d="M5 20.5h14" stroke-opacity="0.45"/>`) },
  { key: 'moonrise', label: 'Pleine lune levante', svg: S(`<path ${soft} d="M6.3 15a6.5 6.5 0 1 1 11.4 0Z"/><path d="M6.3 15a6.5 6.5 0 1 1 11.4 0M2 15h20M8.5 19h7"/>${dot(10, 9.6, 1.2)}${dot(14.2, 12, 1.4)}`) },
  { key: 'zenith', label: 'Zénith', svg: S(`<path d="M12 12v.01M12 15.7v.01" stroke-width="2.2"/>${dot(12, 7, 3)}${rays(12, 7, 4.8, 6.2, 5, Math.PI, Math.PI)}<path d="M2 19.5h20"/>`) },
  { key: 'meridian', label: 'Méridien', svg: S(`<path ${fill} d="M12 3.5c5 4.5 5 12.5 0 17c1.6-5.5 1.6-11.5 0-17Z"/>${ring(12, 12, 8.5)}<path d="M12 3.5c-5 4.5-5 12.5 0 17M12 3.5c5 4.5 5 12.5 0 17M3.5 12h17"/>`) },
  { key: 'amber', label: 'Soleil d’ambre', svg: S(`<path ${fill} d="M3.7 10.5a8.5 8.5 0 0 1 16.6 0ZM3.5 12.3h17a8.5 8.5 0 0 1-.4 2.4H3.9a8.5 8.5 0 0 1-.4-2.4ZM4.9 16.7h14.2a8.5 8.5 0 0 1-1.5 1.8H6.4a8.5 8.5 0 0 1-1.5-1.8Z"/>`) },
  { key: 'afterglow', label: 'Lueur du soir', svg: S(`<path ${soft} d="M2.5 16a9.5 9.5 0 0 1 19 0Z"/><path ${soft} d="M5.5 16a6.5 6.5 0 0 1 13 0Z"/><path ${fill} d="M8.8 16a3.2 3.2 0 0 1 6.4 0Z"/><path d="M2 16h20"/>`) },
  { key: 'halo', label: 'Halo solaire', svg: S(`${dot(12, 12, 3)}${ring(12, 12, 8, 'stroke-width="1.5"')}${dot(4, 12, 2.1)}${dot(20, 12, 2.1)}`) },
  { key: 'aphelion', label: 'Aphélie', svg: S(tilt(-25, `<ellipse cx="12" cy="12" rx="9.5" ry="5.8" stroke-width="1.5"/>${dot(6.8, 12, 2.6)}${dot(21.5, 12, 1.8)}`)) },
  { key: 'perihelion', label: 'Périhélie', svg: S(tilt(-25, `<ellipse cx="12" cy="12" rx="9.5" ry="5.8" stroke-width="1.5" stroke-dasharray="2.2 2.8"/>${dot(8, 12, 3)}${dot(2.5, 12, 1.8)}`)) },
  { key: 'meton', label: 'Cycle de Méton', svg: S(`${dots(19, 9.3, 0.85)}<path ${fill} d="M13.3 7.2a5 5 0 1 0 3.5 7.3 4.6 4.6 0 0 1-3.5-7.3Z"/>`) },
  { key: 'saros', label: 'Cycle de Saros', svg: S(`<path d="M16.25 6.5A7.6 7.6 0 0 1 19.58 12.27M15.33 19.63A7.6 7.6 0 0 1 8.67 19.63M4.42 12.27A7.6 7.6 0 0 1 7.75 6.5" stroke-width="1.5"/>${dot(12, 5.2, 3)}${ring(18.58, 16.6, 2.3)}${ring(5.42, 16.6, 2.3)}<path ${fill} d="M5.42 14.3a2.3 2.3 0 0 1 0 4.6Z"/>`) },
  { key: 'analemma', label: 'Analemme', svg: S(`<path d="M12 9.5C8.5 6.8 9.3 3 12 3s3.5 3.8 0 6.5C6 14 6.5 21 12 21s6-7 0-11.5Z"/>${dot(16.2, 16.5, 2.4)}`) },
  { key: 'solstice', label: 'Solstice', svg: S(`<path d="M3 18.5a9 11.5 0 0 1 18 0"/><path d="M6 18.5a6 6.5 0 0 1 12 0" stroke-opacity="0.6"/><path d="M9.2 18.5a2.8 2.6 0 0 1 5.6 0" stroke-opacity="0.4"/>${dot(12, 6.6, 2.9)}<path d="M2 18.5h20"/>`) },
  { key: 'equinox', label: 'Équinoxe', svg: S(`<path ${fill} d="M12 6.5a5.5 5.5 0 0 0 0 11Z"/>${ring(12, 12, 5.5)}${rays(12, 12, 8, 10, 5, Math.PI / 2, Math.PI)}`) },
  { key: 'moon-quarter', label: 'Premier quartier', svg: S(`<path ${fill} d="M12 4a8 8 0 0 1 0 16Z"/>${ring(12, 12, 8)}`) },
  { key: 'moon-gibbous', label: 'Lune gibbeuse', svg: S(`<path ${fill} d="M12 4a8 8 0 0 1 0 16c-5.5-3.5-5.5-12.5 0-16Z"/>${ring(12, 12, 8, 'stroke-opacity="0.6"')}`) },
  { key: 'moon-phases', label: 'Phases de lune', svg: S(`${dot(12, 12, 4)}<path ${fill} d="M5.2 8.4a3.7 3.7 0 1 0 0 7.2 5.5 5.5 0 0 1 0-7.2ZM18.8 8.4a3.7 3.7 0 1 1 0 7.2 5.5 5.5 0 0 0 0-7.2Z"/>`) },
  { key: 'planet', label: 'Planète à anneaux', svg: S(tilt(-22, `${dot(12, 12, 5.2)}<path d="M6.2 10.3C3.5 11 1.8 12 1.8 13c0 1.7 4.6 2.8 10.2 2.8s10.2-1.1 10.2-2.8c0-1-1.7-2-4.4-2.7" stroke-width="1.6"/>`)) },
  { key: 'comet', label: 'Comète', svg: S(`${dot(7.2, 16.8, 3.7)}<path d="M8.5 10.8 16 3.3M12 13.5 21 4.5M13.2 17l5.3-5.3"/>`) },
  { key: 'meteor', label: 'Étoile filante', svg: S(`<path ${fill} d="m15.5 8 1.7 3.7 4 .5-3 2.7.8 4-3.5-2-3.5 2 .8-4-3-2.7 4-.5Z"/><path d="M3 4l6 4.5M9.5 3.5l3 2.5M3 10.5l3.5 2"/>`) },
  { key: 'galaxy', label: 'Galaxie', svg: S(`${dot(12, 12, 2.6)}<path d="M15.6 12.0C15.7 12.2 15.9 12.8 16.0 13.2C16.0 13.7 15.9 14.2 15.7 14.6C15.5 15.1 15.1 15.6 14.7 16.0C14.3 16.4 13.7 16.8 13.0 17.1C12.4 17.3 11.6 17.5 10.8 17.6C10.0 17.6 9.1 17.6 8.3 17.3C7.5 17.1 6.6 16.8 5.9 16.3C5.2 15.8 4.5 15.1 4.0 14.4C3.5 13.7 3.1 12.8 2.9 11.9C2.7 11.0 2.7 10.0 2.9 9.1C3.1 8.2 3.9 6.8 4.1 6.3M8.4 12.0C8.3 11.8 8.1 11.2 8.0 10.8C8.0 10.3 8.1 9.8 8.3 9.4C8.5 8.9 8.9 8.4 9.3 8.0C9.7 7.6 10.3 7.2 11.0 6.9C11.6 6.7 12.4 6.5 13.2 6.4C14.0 6.4 14.9 6.4 15.7 6.7C16.5 6.9 17.4 7.2 18.1 7.7C18.8 8.2 19.5 8.9 20.0 9.6C20.5 10.3 20.9 11.2 21.1 12.1C21.3 13.0 21.3 14.0 21.1 14.9C20.9 15.8 20.1 17.2 19.9 17.7"/>`) },
  { key: 'black-hole', label: 'Trou noir', svg: S(`<path d="M6.8 10.5a5.5 5.5 0 0 1 10.4 0M8 16.2a5.5 5.5 0 0 0 8 0" stroke-width="2.2"/><path ${fill} d="M1.5 13c3-2 6.5-2.6 10.5-2.6s7.5.6 10.5 2.6c-3 1.6-6.5 2-10.5 2s-7.5-.4-10.5-2Z"/>`) },
  { key: 'constellation', label: 'Constellation', svg: S(`<path d="M3.5 6.5 9 9l4.5-1.5 1 6.5 6 2.5M14.5 14 9.5 18.5" stroke-width="1.3" stroke-opacity="0.7"/>${dot(3.5, 6.5, 1.7)}${dot(9, 9, 1.5)}${dot(13.5, 7.5, 2.1)}${dot(14.5, 14, 1.7)}${dot(20.5, 16.5, 2)}${dot(9.5, 18.5, 1.7)}`) },
  { key: 'orbits', label: 'Système solaire', svg: S(`${dot(12, 12, 2.4)}${ring(12, 12, 5.4, 'stroke-width="1.4" stroke-opacity="0.7"')}${ring(12, 12, 9.2, 'stroke-width="1.4" stroke-opacity="0.7"')}${dot(15.8, 8.2, 1.7)}${dot(4, 16.9, 2.1)}`) },
  { key: 'supernova', label: 'Supernova', svg: S(`<path ${fill} d="m12 2 1.7 6.2L19 5l-3.2 5.3L22 12l-6.2 1.7L19 19l-5.3-3.2L12 22l-1.7-6.2L5 19l3.2-5.3L2 12l6.2-1.7L5 5l5.3 3.2Z"/>`) },
  { key: 'north-star', label: 'Étoile polaire', svg: S(`<path ${fill} d="M12 2c.8 6.2 2.8 8.7 8.5 10-5.7 1.3-7.7 3.8-8.5 10-.8-6.2-2.8-8.7-8.5-10C9.2 10.7 11.2 8.2 12 2Z"/><path d="M18.5 4v2.5M17.25 5.25h2.5" stroke-width="1.5"/>`) },
  { key: 'star-trails', label: 'Filé d’étoiles', svg: S(`${dot(12, 12, 1.5)}<path d="M12 7.5a4.5 4.5 0 0 1 4.5 4.5M9 15.35a4.5 4.5 0 0 1-1.5-3.35M19.5 9a8 8 0 0 1-3.5 9.9M4.5 14.8A8 8 0 0 1 9.5 4.4M12.5 20a8 8 0 0 1-4.5-1M13.5 4.15a8 8 0 0 1 3.5 1.6"/>`) },
];

const CIEL = [
  { key: 'sunrise', label: 'Lever de soleil', svg: S(`<path ${fill} d="M4.5 15a7.5 7.5 0 0 1 15 0Z"/><path d="M2 15h20M8.5 19h7"/>`) },
  { key: 'sun-high', label: 'Soleil haut', svg: S(`<circle cx="12" cy="9.5" r="3.8" ${fill}/>${rays(12, 9.5, 5.8, 7.6, 8, -Math.PI / 2)}<path d="M4 20.5h16"/>`) },
  { key: 'sun', label: 'Plein soleil', svg: S(`<circle cx="12" cy="12" r="4.2" ${fill}/>${rays(12, 12, 6.4, 8.8, 8)}`) },
  { key: 'sunset', label: 'Coucher de soleil', svg: S(`<path ${fill} d="M7.5 16a4.5 4.5 0 0 1 9 0Z"/>${rays(12, 16, 6.4, 8.6, 5, Math.PI, Math.PI)}<path d="M2 16h20M9 19.5h6"/>`) },
  { key: 'sun-cloud', label: 'Soleil voilé', svg: S(`<circle cx="9" cy="9" r="3.6" ${fill}/>${rays(9, 9, 5.4, 6.9, 6, Math.PI)}${cloud(2, 1.5, 'fill="#0e0e0f"')}`) },
  { key: 'sun-behind', label: 'Éclaircie', svg: S(`<circle cx="15.5" cy="8.5" r="4" ${fill}/>${cloud(-2.5, 1.5, 'fill="#0e0e0f"')}`) },
  { key: 'cloud', label: 'Nuageux', svg: S(cloud(0, -1.5, soft) + cloud(0, -1.5)) },
  { key: 'clouds', label: 'Couvert', svg: S(`<path d="M9 8.8a4.2 4.2 0 0 1 7.6 1"/>${cloud(0, 1, soft)}${cloud(0, 1)}`) },
  { key: 'rain', label: 'Pluie', svg: S(`${cloud(0, -3.5)}<path d="M8.5 17.5l-1 2.5M12.5 17.5l-1 2.5M16.5 17.5l-1 2.5"/>`) },
  { key: 'storm', label: 'Orage', svg: S(`${cloud(0, -3.5)}<path ${fill} d="m12.6 14.5-2.6 4h2.2l-1.2 3.5 3.8-5h-2.3l1.3-2.5Z"/>`) },
  { key: 'snow', label: 'Neige', svg: S(`${cloud(0, -3.5)}<path d="M8.5 18.5h.01M12 20.5h.01M15.5 18.5h.01M10.3 22h.01M13.8 22h.01" stroke-width="2.6"/>`) },
  { key: 'wind', label: 'Vent', svg: S('<path d="M3 9h11a2.5 2.5 0 1 0-2.5-2.5M3 13h15a2.5 2.5 0 1 1-2.5 2.5M3 17h7"/>') },
  { key: 'rainbow', label: 'Arc-en-ciel', svg: S('<path d="M3 17a9 9 0 0 1 18 0"/><path d="M6.5 17a5.5 5.5 0 0 1 11 0" stroke-opacity="0.7"/><path d="M10 17a2 2 0 0 1 4 0" stroke-opacity="0.45"/>') },
  { key: 'crescent', label: 'Croissant de lune', svg: S(`<path ${fill} d="M15.5 4.5a7.5 7.5 0 1 0 4 12.5 6.2 6.2 0 0 1-4-12.5Z"/>`) },
  { key: 'moon-rise', label: 'Lune levante', svg: S(`<path ${fill} d="M10.4 4.53A6 6 0 1 0 16.76 12.17 5 5 0 0 1 10.4 4.53Z"/><path d="M2 15h20M8.5 19h7" stroke="#0e0e0f" stroke-width="3.4"/><path d="M2 15h20M8.5 19h7"/>`) },
  { key: 'full-moon', label: 'Pleine lune', svg: S(`<circle cx="12" cy="12" r="7.5" ${soft}/><circle cx="12" cy="12" r="7.5"/><circle cx="9.5" cy="10" r="1.3" ${fill}/><circle cx="14.5" cy="14.2" r="1.7" ${fill}/><circle cx="14.6" cy="8.6" r="0.8" ${fill}/>`) },
  { key: 'moon-stars', label: 'Nuit étoilée', svg: S(`<path ${fill} d="M13 5a6.8 6.8 0 1 0 6 10.2A5.6 5.6 0 0 1 13 5Z"/><path d="M18.5 3.5v3M17 5h3M20.5 9.5v2M19.5 10.5h2"/>`) },
  { key: 'star', label: 'Étoile', svg: S(`<path ${fill} d="m12 3.5 2.5 5.3 5.8.7-4.3 4 1.1 5.7L12 16.4l-5.1 2.8L8 13.5l-4.3-4 5.8-.7Z"/>`) },
];

const NATURE = [
  { key: 'mountain', label: 'Montagne', svg: S(`<path ${soft} d="m2.5 19 7-11 4 6 2.5-3.5 5.5 8.5Z"/><path d="m2.5 19 7-11 4 6 2.5-3.5 5.5 8.5ZM7.8 10.7l1.7 1.3 1.6-1.4"/>`) },
  { key: 'wave', label: 'Vague', svg: S('<path d="M2.5 9.5c2 0 2-2 4.75-2s2.75 2 4.75 2 2-2 4.75-2 2.75 2 4.75 2M2.5 14.5c2 0 2-2 4.75-2s2.75 2 4.75 2 2-2 4.75-2 2.75 2 4.75 2M2.5 19.5c2 0 2-2 4.75-2s2.75 2 4.75 2 2-2 4.75-2 2.75 2 4.75 2"/>') },
  { key: 'leaf', label: 'Feuille', svg: S(`<path ${soft} d="M5 19C5 10 10.5 5 19.5 4.5 19 13.5 14 19 5 19Z"/><path d="M5 19C5 10 10.5 5 19.5 4.5 19 13.5 14 19 5 19ZM5 19l9-9"/>`) },
  { key: 'flame', label: 'Flamme', svg: S(`<path ${fill} d="M12 21a6 6 0 0 0 6-6c0-4-3-6-3.5-10-2.5 1.5-4.5 4-4.5 7-1-.5-1.6-1.6-1.8-2.8C6.8 10.6 6 12.7 6 15a6 6 0 0 0 6 6Z"/>`) },
  { key: 'bolt', label: 'Éclair', svg: S(`<path ${fill} d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6Z"/>`) },
  { key: 'tree', label: 'Arbre', svg: S(`<path ${fill} d="m12 2.5 5 6.5h-2.2l4.2 5.5H5L9.2 9H7Z"/><path d="M12 14.5V21M8.5 21h7"/>`) },
];

const QUOTIDIEN = [
  { key: 'home', label: 'Maison', svg: S(`<path ${soft} d="M4.5 10.5 12 4l7.5 6.5V20h-15Z"/><path d="M4.5 10.5 12 4l7.5 6.5V20h-15ZM10 20v-5.5h4V20"/>`) },
  { key: 'box', label: 'Carton', svg: S(`<path ${soft} d="M3.5 8.5h17V20h-17Z"/><path d="M3.5 8.5h17V20h-17ZM3.5 8.5 6 4h12l2.5 4.5M10 12h4"/>`) },
  { key: 'book', label: 'Livre', svg: S(`<path ${soft} d="M5 4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3Z"/><path d="M5 17V4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3Zm0 0a3 3 0 0 1 3-3h11"/>`) },
  { key: 'pen', label: 'Écriture', svg: S(`<path ${fill} d="m15 4.5 4.5 4.5L9 19.5l-5 1 1-5Z"/><path d="M13 20.5h7.5"/>`) },
  { key: 'code', label: 'Code', svg: S('<path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5M13.5 4.5l-3 15"/>') },
  { key: 'target', label: 'Objectif', svg: S(`<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5" ${soft}/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.8" ${fill}/>`) },
  { key: 'flag', label: 'Drapeau', svg: S(`<path ${fill} d="M6 4.5h12l-2.5 4 2.5 4H6Z"/><path d="M6 21V4"/>`) },
  { key: 'heart', label: 'Cœur', svg: S(`<path ${fill} d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.5 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10Z"/>`) },
  { key: 'music', label: 'Musique', svg: S(`<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5" ${fill}/><circle cx="16.5" cy="15.5" r="2.5" ${fill}/>`) },
  { key: 'camera', label: 'Photo', svg: S(`<path ${soft} d="M3.5 8a2 2 0 0 1 2-2h2.5l1.5-2h5l1.5 2h2.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/><path d="M3.5 8a2 2 0 0 1 2-2h2.5l1.5-2h5l1.5 2h2.5a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z"/><circle cx="12" cy="13" r="3.5"/>`) },
  { key: 'plane', label: 'Voyage', svg: S(`<path ${fill} d="M21 4.5 3 11l6.5 2.5L18 7l-6.8 7.8V20l3.3-3.8 3.5 2.3Z"/>`) },
  { key: 'dumbbell', label: 'Sport', svg: S(`<path d="M8 12h8"/><path ${fill} d="M4.5 8.5h3v7h-3zM16.5 8.5h3v7h-3z"/><path d="M2.5 10.5v3M21.5 10.5v3"/>`) },
  { key: 'briefcase', label: 'Travail', svg: S(`<path ${soft} d="M3.5 8h17v11.5h-17Z"/><path d="M3.5 8h17v11.5h-17ZM9 8V5.5h6V8M3.5 13h17"/>`) },
  { key: 'euro', label: 'Budget', svg: S('<circle cx="12" cy="12" r="8.5"/><path d="M15.5 8.5a4.3 4.3 0 1 0 0 7M7 10.8h6M7 13.2h6"/>') },
  { key: 'bulb', label: 'Idée', svg: S(`<path ${soft} d="M8.5 15.5a6 6 0 1 1 7 0V17h-7Z"/><path d="M8.5 15.5a6 6 0 1 1 7 0V17h-7ZM9.5 20.5h5"/>`) },
  { key: 'gear', label: 'Réglages', svg: S(`${ring(12, 12, 5.8)}${dot(12, 12, 2)}${rays(12, 12, 6.8, 8.8, 8, Math.PI / 8).replace('<path', '<path stroke-width="3.2" stroke-linecap="butt"')}`) },
  { key: 'key', label: 'Clé', svg: S(`${ring(8, 15.5, 4.2, 'stroke-width="2.4"')}<path d="M11 12.5 19.5 4M16 7.5l3 3M13.3 10.2l2 2" stroke-width="2.2"/>`) },
  { key: 'cart', label: 'Courses', svg: S(`<path ${soft} d="M6 7.5h14.5l-2 7.5h-11Z"/><path d="M2.5 4h2.7l2.3 11h11l2-7.5H6"/>${dot(9, 19.2, 1.7)}${dot(17, 19.2, 1.7)}`) },
  { key: 'gift', label: 'Cadeau', svg: S(`<path ${soft} d="M5 12h14v8.5H5Z"/><path d="M3.5 8h17v4h-17ZM5 12v8.5h14V12M12 8v12.5M12 8C8 8 6.5 6.5 7.3 4.8 8.3 2.8 11.5 4 12 8c.5-4 3.7-5.2 4.7-3.2C17.5 6.5 16 8 12 8Z"/>`) },
  { key: 'gamepad', label: 'Jeu', svg: S(`<path ${soft} d="M7.5 7h9a5 5 0 0 1 4.9 4.2l.8 4.6a2.5 2.5 0 0 1-4.4 2L15.5 15h-7l-2.3 2.8a2.5 2.5 0 0 1-4.4-2l.8-4.6A5 5 0 0 1 7.5 7Z"/><path d="M7.5 7h9a5 5 0 0 1 4.9 4.2l.8 4.6a2.5 2.5 0 0 1-4.4 2L15.5 15h-7l-2.3 2.8a2.5 2.5 0 0 1-4.4-2l.8-4.6A5 5 0 0 1 7.5 7ZM8 9.3v3.4M6.3 11h3.4"/>${dot(15, 12, 1.1)}${dot(17.4, 10, 1.1)}`) },
  { key: 'chat', label: 'Discussion', svg: S(`<path ${soft} d="M5.5 4.5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H12L7.5 20.5v-4h-2a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"/><path d="M5.5 4.5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H12L7.5 20.5v-4h-2a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM8 9h8M8 12.3h5"/>`) },
  { key: 'clock', label: 'Temps', svg: S(`${ring(12, 12, 8.5, soft)}${ring(12, 12, 8.5)}<path d="M12 7v5.3l3.5 2"/>`) },
  { key: 'folder', label: 'Dossier', svg: S(`<path ${soft} d="M3.5 10h17v9.5h-17Z"/><path d="M3.5 19.5V5h6l2 2.5h9v12ZM3.5 10.5h17"/>`) },
  { key: 'chart', label: 'Statistiques', svg: S(`<path ${fill} d="M4.5 12.5h3.5V18H4.5ZM10.25 8.5h3.5V18h-3.5ZM16 4h3.5v14H16Z"/><path d="M3 20.8h18"/>`) },
  { key: 'palette', label: 'Création', svg: S(`<path ${soft} d="M12 3.5a8.5 8.5 0 0 0 0 17c1.7 0 2.3-1.2 1.7-2.5-.7-1.6.2-3 2-3h2.3c1.7 0 2.5-1.2 2.5-3 0-4.8-3.8-8.5-8.5-8.5Z"/><path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.7 0 2.3-1.2 1.7-2.5-.7-1.6.2-3 2-3h2.3c1.7 0 2.5-1.2 2.5-3 0-4.8-3.8-8.5-8.5-8.5Z"/>${dot(7.6, 12.5, 1.3)}${dot(10, 8, 1.3)}${dot(15, 8.4, 1.3)}`) },
  { key: 'car', label: 'Voiture', svg: S(`<path ${soft} d="M3 12.5h18v5H3Z"/><path d="M5 12.5 7 7h10l2 5.5M3 17.5v-3a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3Z"/><path d="M6.2 17.5v2M17.8 17.5v2" stroke-width="2.6"/>${dot(6.8, 15, 1.1)}${dot(17.2, 15, 1.1)}`) },
  { key: 'coffee', label: 'Pause café', svg: S(`<path ${soft} d="M4.5 10h12v5.5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4Z"/><path d="M4.5 10h12v5.5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4ZM16.5 11.5h1.7a2.5 2.5 0 0 1 0 5h-1.7M8.3 3.5c-1 1.3 1 2 0 3.3M12.7 3.5c-1 1.3 1 2 0 3.3"/>`) },
  { key: 'shield', label: 'Protection', svg: S(`<path ${soft} d="M12 3 19.5 5.8V11.5c0 4.5-3 7.8-7.5 9.5-4.5-1.7-7.5-5-7.5-9.5V5.8Z"/><path d="M12 3 19.5 5.8V11.5c0 4.5-3 7.8-7.5 9.5-4.5-1.7-7.5-5-7.5-9.5V5.8ZM8.7 12l2.4 2.4 4.3-4.6"/>`) },
  { key: 'team', label: 'Équipe', svg: S(`${dot(9, 8, 3.5)}<path ${fill} d="M2.5 19.5a6.5 6.5 0 0 1 13 0Z"/><path d="M15.5 5a3.2 3.2 0 0 1 0 6M18 14.2a6 6 0 0 1 3.5 5.3"/>`) },
  { key: 'study', label: 'Études', svg: S(`<path ${fill} d="M12 4.5 22 9.5 12 14.5 2 9.5Z"/><path d="M6.5 13.5v4c3 2.5 8 2.5 11 0v-4M21.2 10v5.5"/>`) },
];

// Les groupes, dans l'ordre du sélecteur.
export const ICON_GROUPS = [
  { label: 'Cosmos', icons: COSMOS },
  { label: 'Ciel et météo', icons: CIEL },
  { label: 'Nature', icons: NATURE },
  { label: 'Quotidien', icons: QUOTIDIEN },
];
export const PROJECT_ICONS = ICON_GROUPS.flatMap((g) => g.icons);

// Clé absente ou inconnue : le lever de soleil, comme avant.
const FALLBACK = CIEL.find((i) => i.key === 'sunrise');
export function projectIconSVG(key) {
  return (PROJECT_ICONS.find((i) => i.key === key) || FALLBACK).svg;
}
