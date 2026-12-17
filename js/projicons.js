// Banque d'icônes de projet : soleils, ciel, lune et quelques objets du quotidien.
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

export const PROJECT_ICONS = [
  // Le ciel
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
  // La nature
  { key: 'mountain', label: 'Montagne', svg: S(`<path ${soft} d="m2.5 19 7-11 4 6 2.5-3.5 5.5 8.5Z"/><path d="m2.5 19 7-11 4 6 2.5-3.5 5.5 8.5ZM7.8 10.7l1.7 1.3 1.6-1.4"/>`) },
  { key: 'wave', label: 'Vague', svg: S('<path d="M2.5 9.5c2 0 2-2 4.75-2s2.75 2 4.75 2 2-2 4.75-2 2.75 2 4.75 2M2.5 14.5c2 0 2-2 4.75-2s2.75 2 4.75 2 2-2 4.75-2 2.75 2 4.75 2M2.5 19.5c2 0 2-2 4.75-2s2.75 2 4.75 2 2-2 4.75-2 2.75 2 4.75 2"/>') },
  { key: 'leaf', label: 'Feuille', svg: S(`<path ${soft} d="M5 19C5 10 10.5 5 19.5 4.5 19 13.5 14 19 5 19Z"/><path d="M5 19C5 10 10.5 5 19.5 4.5 19 13.5 14 19 5 19ZM5 19l9-9"/>`) },
  { key: 'flame', label: 'Flamme', svg: S(`<path ${fill} d="M12 21a6 6 0 0 0 6-6c0-4-3-6-3.5-10-2.5 1.5-4.5 4-4.5 7-1-.5-1.6-1.6-1.8-2.8C6.8 10.6 6 12.7 6 15a6 6 0 0 0 6 6Z"/>`) },
  { key: 'bolt', label: 'Éclair', svg: S(`<path ${fill} d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6Z"/>`) },
  // Le quotidien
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
];

export function projectIconSVG(key) {
  return (PROJECT_ICONS.find((i) => i.key === key) || PROJECT_ICONS[0]).svg;
}
