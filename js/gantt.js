// Diagramme de Gantt : une ligne par tâche datée, regroupées par projet,
// avec jalons, ligne du jour et avancement. Sur ordinateur, on déplace ou on
// étire les barres à la souris.
import { h, icon, medal } from './util.js';
import * as store from './store.js';
import { projectIconSVG } from './projicons.js';
import { taskSheet } from './tasks.js';

const DAY = 86400000;
const ZOOMS = [
  { key: 'week', label: 'Semaines', dayW: 34 },
  { key: 'month', label: 'Mois', dayW: 13 },
  { key: 'quarter', label: 'Trimestres', dayW: 5 },
];
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const MONTHS_SHORT = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

const FOLD_KEY = 'crescent.ganttFold';
let zoom = window.matchMedia('(max-width: 899px)').matches ? 'month' : 'week';

/* ----- Plein écran / vue horizontale -----
   Sur téléphone, le Gantt passe en paysage : on demande au navigateur de
   tourner l'écran (Android) ; sinon (iPhone, rotation bloquée) on tourne
   l'affichage nous-mêmes. Tourner simplement le téléphone suffit aussi. */
let full = false;
let usedFullscreen = false;
const coarse = () => window.matchMedia('(pointer: coarse)').matches;
const portrait = () => window.innerHeight > window.innerWidth;

function paintRotation() {
  document.body.classList.toggle('gantt-rot', full && coarse() && portrait());
  // Téléphone tourné à l'horizontale : le Gantt prend tout l'écran.
  document.body.classList.toggle('gantt-land', coarse() && !portrait() && window.innerHeight <= 540);
}

async function enterFull(refresh) {
  full = true;
  document.body.classList.add('gantt-full');
  paintRotation();
  if (coarse()) {
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        usedFullscreen = true;
      }
      await screen.orientation?.lock?.('landscape');
    } catch { /* pas pris en charge : l'affichage tourné prend le relais */ }
    setTimeout(paintRotation, 400);
  }
  refresh();
}

export function exitGanttFull(refresh) {
  if (!full) return;
  full = false;
  document.body.classList.remove('gantt-full', 'gantt-rot');
  try { screen.orientation?.unlock?.(); } catch { /* rien */ }
  if (usedFullscreen && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  usedFullscreen = false;
  refresh?.();
}

window.addEventListener('resize', paintRotation);
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && usedFullscreen && full) exitGanttFull(lastRefresh);
});
let lastRefresh = null;
paintRotation();

const toDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const dayIndex = (iso, origin) => Math.round((toDate(iso) - origin) / DAY);

function tile(project, cls = 'small') {
  const el = h('span', { class: `ptile ${cls}`, html: projectIconSVG(project.icon) });
  el.style.setProperty('--pc', store.projectColor(project));
  return el;
}

// Icône avec la médaille du classement, et pastille d'état.
function rankTile(project) {
  const el = tile(project, 'small');
  el.append(medal(rankOf.get(project.id) || 0));
  return el;
}
let rankOf = new Map();
function stateDot(project) {
  const st = store.projectState(project);
  const el = h('span', { class: 'state-dot', title: st.label });
  el.style.setProperty('--sc', st.color);
  return el;
}

// Début et fin affichés d'une tâche (une tâche avec une seule date dure un jour).
function span(t) {
  const a = t.start || t.due;
  const b = t.due || t.start;
  return a && b ? [a <= b ? a : b, a <= b ? b : a] : null;
}

export async function renderGantt(container, { filter, onFilter, header }) {
  const projectsAll = await store.listProjects();
  const projects = new Map(projectsAll.map((p) => [p.id, p]));
  rankOf = new Map(projectsAll.map((p, i) => [p.id, i + 1]));
  if (filter && !projects.has(filter)) filter = undefined;
  const tasks = await store.listTasks(filter === undefined ? {} : { projectId: filter });
  const refresh = () => renderGantt(container, { filter, onFilter, header });
  lastRefresh = refresh;

  // Un jalon couvre automatiquement ses tâches : du début de la première à la fin de la dernière.
  const msIds = new Set(tasks.filter((t) => t.milestone).map((t) => t.id));
  const kids = new Map(); // jalon -> toutes ses tâches
  const ext = new Map(); // jalon -> [début, fin] de ses tâches datées
  const union = (x, y) => (!x ? y : !y ? x : [x[0] < y[0] ? x[0] : y[0], x[1] > y[1] ? x[1] : y[1]]);
  for (const t of tasks) {
    if (t.milestone || !msIds.has(t.milestoneId)) continue;
    if (!kids.has(t.milestoneId)) kids.set(t.milestoneId, []);
    kids.get(t.milestoneId).push(t);
    const sp = span(t);
    if (sp) ext.set(t.milestoneId, union(ext.get(t.milestoneId), sp));
  }
  const rowSpan = (t) => (t.milestone ? union(span(t), ext.get(t.id)) : span(t));
  const dated = tasks.filter(rowSpan);
  const undated = tasks.filter((t) => !rowSpan(t));

  // Replier / déplier (mémorisé sur l'appareil) : « p:<projet> » et « m:<jalon> ».
  const folded = new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]'));
  const saveFold = () => { localStorage.setItem(FOLD_KEY, JSON.stringify([...folded])); refresh(); };
  const chev = (k) => h('button', {
    class: `gfold ${folded.has(k) ? 'closed' : ''}`, type: 'button', title: folded.has(k) ? 'Déplier' : 'Replier', 'aria-label': folded.has(k) ? 'Déplier' : 'Replier',
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); if (folded.has(k)) folded.delete(k); else folded.add(k); saveFold(); },
  }, icon('down'));

  const chipsBar = h('div', { class: 'filter-bar' },
    h('button', { class: `filter ${filter === undefined ? 'active' : ''}`, onclick: () => onFilter(undefined) }, 'Tous'),
    ...projectsAll.map((p) => h('button', { class: `filter ${filter === p.id ? 'active' : ''}`, onclick: () => onFilter(p.id) }, tile(p, 'mini'), p.name)),
    h('button', { class: `filter ${filter === null ? 'active' : ''}`, onclick: () => onFilter(null) }, 'Sans projet'),
  );
  const zoomBar = h('div', { class: 'segmented zoom-bar' }, ...ZOOMS.map((z) => h('button', {
    class: z.key === zoom ? 'active' : '', onclick: () => { zoom = z.key; refresh(); },
  }, z.label)));

  // Bandeau compact : titre, filtres, zoom et boutons sur une seule ligne.
  const hdr = header(async () => { if (await taskSheet(null, filter ? { projectId: filter, start: store.todayISO() } : { start: store.todayISO() })) refresh(); });
  const actions = hdr.querySelector('.header-actions');
  actions.prepend(full
    ? h('button', { class: 'btn gantt-full-btn', onclick: () => exitGanttFull(refresh), title: 'Quitter le plein écran' }, icon('close'), h('span', { class: 'lbl' }, 'Quitter'))
    : h('button', { class: 'btn gantt-full-btn', onclick: () => enterFull(refresh), title: 'Plein écran (à l’horizontale sur téléphone)' }, icon(coarse() ? 'rotate' : 'expand'), h('span', { class: 'lbl' }, coarse() ? 'Paysage' : 'Plein écran')));
  hdr.insertBefore(h('div', { class: 'gantt-tools' }, chipsBar, zoomBar), actions);
  hdr.classList.add('gantt-head');
  const page = h('div', { class: 'page gantt-page' }, hdr);

  if (!dated.length) {
    page.append(h('section', { class: 'panel empty' },
      icon('gantt', 'empty-icon'),
      h('p', {}, tasks.length ? 'Aucune tâche n’a encore de date.' : 'Aucune tâche pour l’instant.'),
      h('p', { class: 'muted small' }, 'Donne une date de début et une échéance à tes tâches (dans l’onglet Tâches ou ici avec « Nouvelle tâche ») : elles apparaîtront sur le diagramme.'),
    ));
    container.replaceChildren(page);
    return;
  }

  // Période affichée : de la première date (ou aujourd'hui) à la dernière, avec de la marge.
  const today = store.todayISO();
  let min = today;
  let max = today;
  for (const t of dated) { const [a, b] = rowSpan(t); if (a < min) min = a; if (b > max) max = b; }
  const dayW = ZOOMS.find((z) => z.key === zoom).dayW;
  const padBefore = zoom === 'week' ? 7 : zoom === 'month' ? 14 : 30;
  const padAfter = zoom === 'week' ? 21 : zoom === 'month' ? 45 : 120;
  const o = toDate(min);
  const origin = new Date(o.getFullYear(), o.getMonth(), o.getDate() - padBefore);
  if (zoom !== 'week') origin.setDate(1);
  const days = dayIndex(max, origin) + padAfter;
  const width = days * dayW;

  // En-tête : mois, puis jours ou semaines.
  const months = [];
  const ticks = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(origin.getFullYear(), origin.getMonth(), origin.getDate() + i);
    if (i === 0 || d.getDate() === 1) months.push({ i, d });
    const pastCls = i < dayIndex(store.todayISO(), origin) ? 'past-tick' : '';
    if (zoom === 'week') ticks.push(h('span', { class: `tick ${pastCls} ${d.getDay() === 0 || d.getDay() === 6 ? 'we' : ''}`, style: `left:${i * dayW}px;width:${dayW}px` }, String(d.getDate())));
    else if (zoom === 'month' && d.getDay() === 1) ticks.push(h('span', { class: `tick ${pastCls}`, style: `left:${i * dayW}px` }, String(d.getDate())));
  }
  const monthEls = months.map((m, k) => {
    const end = k + 1 < months.length ? months[k + 1].i : days;
    const label = zoom === 'quarter' ? `${MONTHS_SHORT[m.d.getMonth()]}${m.d.getMonth() === 0 || k === 0 ? ` ${m.d.getFullYear()}` : ''}` : `${MONTHS[m.d.getMonth()]} ${m.d.getFullYear()}`;
    return h('span', { class: 'month', style: `left:${m.i * dayW}px;width:${(end - m.i) * dayW}px` }, h('span', {}, label.charAt(0).toUpperCase() + label.slice(1)));
  });

  // Fond : week-ends (vue semaines), séparations de mois, ligne du jour.
  const grid = h('div', { class: 'gantt-grid', style: `width:${width}px` });
  if (zoom === 'week') {
    for (let i = 0; i < days; i++) {
      const d = new Date(origin.getFullYear(), origin.getMonth(), origin.getDate() + i);
      if (d.getDay() === 6) grid.append(h('span', { class: 'weekend', style: `left:${i * dayW}px;width:${dayW * 2}px` }));
    }
  }
  for (const m of months) grid.append(h('span', { class: 'month-line', style: `left:${m.i * dayW}px` }));
  const todayX = dayIndex(today, origin) * dayW;
  // Jours passés grisés.
  grid.append(h('span', { class: 'past', style: `left:0;width:${todayX}px` }));
  grid.append(h('span', { class: 'today-line', style: `left:${todayX + dayW / 2}px` }));

  // Lignes : un groupe par projet (puis « Sans projet »).
  const groups = [];
  const byProject = new Map();
  for (const t of dated) {
    const k = t.projectId || '';
    if (!byProject.has(k)) byProject.set(k, []);
    byProject.get(k).push(t);
  }
  for (const p of projectsAll) if (byProject.has(p.id)) groups.push({ project: p, list: byProject.get(p.id) });
  if (byProject.has('')) groups.push({ project: null, list: byProject.get('') });

  const rows = [];
  for (const g of groups) {
    g.list.sort((a, b) => rowSpan(a)[0].localeCompare(rowSpan(b)[0]) || rowSpan(a)[1].localeCompare(rowSpan(b)[1]));
    // Chaque jalon suivi de ses tâches, puis les tâches sans jalon.
    const ms = store.sortMilestones(g.list);
    if (ms.length) {
      const ids = new Set(ms.map((m) => m.id));
      const ordered = [];
      for (const m of ms) ordered.push(m, ...g.list.filter((t) => !t.milestone && t.milestoneId === m.id));
      ordered.push(...g.list.filter((t) => !t.milestone && !ids.has(t.milestoneId)));
      g.list = ordered;
    }
    const all = tasks.filter((t) => (t.projectId || '') === (g.project?.id || ''));
    const pr = store.progress(all); // vide si le projet n'a que des jalons
    if (g.project) {
      const a = g.list.map((t) => rowSpan(t)[0]).sort()[0];
      const b = g.list.map((t) => rowSpan(t)[1]).sort().pop();
      const x = dayIndex(a, origin) * dayW;
      const w = (dayIndex(b, origin) - dayIndex(a, origin) + 1) * dayW;
      const sum = h('div', { class: 'gbar summary', style: `left:${x}px;width:${w}px`, title: `${g.project.name}${pr ? ` : ${pr.pct} %` : ''}` }, h('span', { class: 'gfill', style: `width:${pr?.pct || 0}%` }));
      sum.style.setProperty('--pc', store.projectColor(g.project));
      rows.push(h('div', { class: 'grw group' },
        h('div', { class: 'glabel' }, chev(`p:${g.project.id}`),
          h('a', { class: 'gopen', href: `#/gantt/${g.project.id}` }, rankTile(g.project), h('span', { class: 'gname' }, g.project.name), stateDot(g.project), pr ? h('span', { class: 'gpct' }, `${pr.pct} %`) : null)),
        h('div', { class: 'gtrack', style: `width:${width}px` }, sum),
      ));
    } else if (groups.length > 1 || filter === null) {
      rows.push(h('div', { class: 'grw group' }, h('div', { class: 'glabel' }, chev('p:'), h('span', { class: 'gname muted' }, 'Sans projet')), h('div', { class: 'gtrack', style: `width:${width}px` })));
    }
    const groupOpen = !folded.has(`p:${g.project?.id || ''}`) || (!g.project && groups.length === 1 && filter !== null);
    if (!groupOpen) continue;
    for (const t of g.list) {
      if (!t.milestone && msIds.has(t.milestoneId) && folded.has(`m:${t.milestoneId}`)) continue;
      const hasKids = t.milestone && g.list.some((x) => !x.milestone && x.milestoneId === t.id);
      rows.push(taskRow(t, g.project, origin, dayW, width, refresh, {
        fold: hasKids ? chev(`m:${t.id}`) : null, ext: ext.get(t.id), kids: kids.get(t.id) || [],
      }));
    }
  }

  // Tout replier (projets et jalons) ou tout déplier.
  const foldKeys = [...groups.map((g) => `p:${g.project?.id || ''}`), ...[...msIds].filter((id) => dated.some((t) => t.milestoneId === id && !t.milestone)).map((id) => `m:${id}`)];
  const anyOpen = foldKeys.some((k) => !folded.has(k));
  const foldAll = h('button', { class: 'gfold-all', type: 'button', onclick: () => {
    if (anyOpen) foldKeys.forEach((k) => folded.add(k)); else foldKeys.forEach((k) => folded.delete(k));
    saveFold();
  } }, anyOpen ? 'Tout replier' : 'Tout déplier');

  const scroller = h('div', { class: 'gantt-scroll' },
    h('div', { class: 'gantt-inner', style: `--label-w:var(--glabel-w);width:calc(var(--glabel-w) + ${width}px)` },
      h('div', { class: 'grw ghead' },
        h('div', { class: 'glabel head' }, h('span', { class: 'muted small gcount' }, `${dated.length} tâche${dated.length > 1 ? 's' : ''}`), foldAll),
        h('div', { class: 'gtrack', style: `width:${width}px` }, h('div', { class: 'months' }, ...monthEls), h('div', { class: 'ticks' }, ...ticks)),
      ),
      h('div', { class: 'gbody' }, h('div', { class: 'grid-wrap' }, grid), ...rows),
    ),
  );

  page.append(scroller);
  page.append(h('div', { class: 'gantt-legend muted small' },
    h('span', {}, h('i', { class: 'lg todo' }), 'À faire'),
    h('span', {}, h('i', { class: 'lg doing' }), 'En cours'),
    h('span', {}, h('i', { class: 'lg done' }), 'Fait'),
    h('span', {}, h('i', { class: 'lg ms' }), 'Jalon'),
    h('span', {}, h('i', { class: 'lg today' }), 'Aujourd’hui'),
    window.matchMedia('(hover: hover)').matches ? h('span', {}, 'Glisse une barre pour la déplacer, tire ses bords pour changer les dates.') : null,
  ));
  if (undated.length) {
    page.append(h('details', { class: 'panel undated' },
      h('summary', {}, `${undated.length} tâche${undated.length > 1 ? 's' : ''} sans date`),
      h('div', { class: 'undated-list' }, ...undated.map((t) => h('button', { class: 'undated-item', onclick: async () => { if (await taskSheet(t)) refresh(); } },
        t.projectId && projects.get(t.projectId) ? tile(projects.get(t.projectId), 'mini') : null, t.title))),
    ));
  }
  container.replaceChildren(page);
  // On place aujourd'hui vers la gauche de l'écran.
  requestAnimationFrame(() => {
    const label = scroller.querySelector('.glabel')?.offsetWidth || 0;
    scroller.scrollLeft = Math.max(0, todayX - (scroller.clientWidth - label) * 0.25);
  });
}

function taskRow(t, project, origin, dayW, width, refresh, { fold = null, ext = null, kids = [] } = {}) {
  if (t.milestone && ext) return milestoneRow(t, project, origin, dayW, width, refresh, fold, ext, kids);
  const [a, b] = span(t);
  const x0 = dayIndex(a, origin);
  const len = dayIndex(b, origin) - x0 + 1;
  const milestone = !!t.milestone;
  const done = milestone ? store.milestoneReached(t, kids) : t.status === 'done';
  const late = t.status !== 'done' && t.due && t.due < store.todayISO();
  const bar = h('div', {
    class: `gbar ${milestone ? 'milestone' : ''} s-${t.status === 'done' && !done ? 'todo' : t.status} ${late ? 'late' : ''}`,
    style: milestone ? `left:${(dayIndex(b, origin) + 0.5) * dayW}px` : `left:${x0 * dayW}px;width:${Math.max(len * dayW, 6)}px`,
    title: `${t.title}\n${a === b ? a : `${a} → ${b}`}`,
  },
  milestone ? null : h('span', { class: 'handle l' }),
  milestone ? null : h('span', { class: 'gbar-text' }, t.title),
  milestone ? null : h('span', { class: 'handle r' }),
  );
  if (project) bar.style.setProperty('--pc', store.projectColor(project));
  enableDrag(bar, t, dayW, refresh);
  return h('div', { class: `grw task ${done ? 'is-done' : ''} ${milestone ? 'is-ms' : t.milestoneId ? 'in-ms' : ''}` },
    rowLabel(t, refresh, fold),
    h('div', { class: 'gtrack', style: `width:${width}px` }, bar, milestone ? h('span', { class: 'ms-label', style: `left:${(dayIndex(b, origin) + 1) * dayW + 8}px` }, t.title) : null),
  );
}

function rowLabel(t, refresh, fold) {
  return h('div', { class: 'glabel' }, fold || (t.milestone ? h('span', { class: 'gfold spacer' }) : null),
    h('button', { class: 'gopen', onclick: async () => { if (await taskSheet(t)) refresh(); } },
      t.milestone ? h('span', { class: 'msd' }, '◆') : h('span', { class: `gdot s-${t.status}` }), h('span', { class: 'gname' }, t.title)));
}

// Jalon avec des tâches : une barre du début de la première tâche à la fin de
// la dernière (avec l'avancement), et le losange à sa date s'il en a une.
function milestoneRow(t, project, origin, dayW, width, refresh, fold, ext, kids) {
  const own = span(t);
  const reached = store.milestoneReached(t, kids);
  const done = kids.filter((k) => k.status === 'done').length;
  const pct = kids.length ? Math.round((done / kids.length) * 100) : 0;
  const x = dayIndex(ext[0], origin) * dayW;
  const w = (dayIndex(ext[1], origin) - dayIndex(ext[0], origin) + 1) * dayW;
  const sum = h('div', { class: 'gbar summary ms-sum', style: `left:${x}px;width:${w}px`, title: `${t.title}\n${ext[0]} → ${ext[1]} · ${pct} %`, onclick: async () => { if (await taskSheet(t)) refresh(); } },
    h('span', { class: 'gfill', style: `width:${pct}%` }));
  const late = t.status !== 'done' && t.due && t.due < store.todayISO();
  const parts = [sum];
  let labelX = (dayIndex(ext[1], origin) + 1) * dayW + 8;
  if (own) {
    const d = h('div', { class: `gbar milestone s-${t.status === 'done' && !reached ? 'todo' : t.status} ${late ? 'late' : ''}`, style: `left:${(dayIndex(own[1], origin) + 0.5) * dayW}px`, title: `${t.title}\nÉchéance : ${own[1]}` });
    enableDrag(d, t, dayW, refresh);
    parts.push(d);
    labelX = Math.max(labelX, (dayIndex(own[1], origin) + 1) * dayW + 8);
  }
  parts.push(h('span', { class: 'ms-label', style: `left:${labelX}px` }, `${t.title} · ${pct} %`));
  if (project) parts.forEach((el) => el.style?.setProperty('--pc', store.projectColor(project)));
  return h('div', { class: `grw task is-ms has-sum ${reached ? 'is-done' : ''}` },
    rowLabel(t, refresh, fold),
    h('div', { class: 'gtrack', style: `width:${width}px` }, ...parts));
}

// Glisser à la souris : la barre entière déplace les deux dates, un bord n'en change qu'une.
function enableDrag(bar, t, dayW, refresh) {
  let start = null;
  bar.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
    start = { x: e.clientX, mode, left: bar.offsetLeft, width: bar.offsetWidth, moved: false };
    bar.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  bar.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 3) start.moved = true;
    const snap = Math.round(dx / dayW) * dayW;
    if (start.mode === 'move') bar.style.left = `${start.left + snap}px`;
    else if (start.mode === 'r') bar.style.width = `${Math.max(dayW, start.width + snap)}px`;
    else {
      const s = Math.min(snap, start.width - dayW);
      bar.style.left = `${start.left + s}px`;
      bar.style.width = `${start.width - s}px`;
    }
    bar.classList.toggle('dragging', start.moved);
  });
  const end = async (e) => {
    if (!start) return;
    const s = start;
    start = null;
    bar.classList.remove('dragging');
    if (!s.moved) { if (await taskSheet(t)) refresh(); return; }
    const delta = Math.round((e.clientX - s.x) / dayW);
    if (!delta) { refresh(); return; }
    const shift = (iso, n) => { const d = toDate(iso); d.setDate(d.getDate() + n); return store.todayISO(d); };
    const [a, b] = span(t);
    let na = a;
    let nb = b;
    if (s.mode === 'move') { na = shift(a, delta); nb = shift(b, delta); }
    else if (s.mode === 'r') nb = shift(b, Math.max(delta, -(dayIndex(b, toDate(a)))));
    else na = shift(a, Math.min(delta, dayIndex(b, toDate(a))));
    t.start = na;
    t.due = nb;
    await store.saveTask(t);
    refresh();
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', () => { start = null; bar.classList.remove('dragging'); refresh(); });
}

