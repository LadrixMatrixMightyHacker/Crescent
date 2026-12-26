// Gantt d'un projet : une ligne par tâche datée, rangée sous son jalon, avec la
// ligne du jour et l'avancement. À la souris, on déplace ou on étire les barres.
import { h, icon } from './util.js';
import * as store from './store.js';
import { taskSheet, progressBar, parseISO, addDays, rangeLabel } from './tasks.js';

const DAY = 86400000;
const ZOOMS = [
  { key: 'week', label: 'Semaines', dayW: 34, before: 7, after: 21 },
  { key: 'month', label: 'Mois', dayW: 13, before: 14, after: 45 },
  { key: 'quarter', label: 'Trimestres', dayW: 5, before: 30, after: 120 },
];
const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const MONTHS_SHORT = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];

// Choix gardés sur l'appareil : jalons repliés et échelle.
const FOLD_KEY = 'crescent.ganttFold';
const ZOOM_KEY = 'crescent.ganttZoom';
const readFold = () => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { return new Set(); } };
// Sur téléphone, une seule échelle : le trimestre.
const phone = window.matchMedia('(max-width: 899px), (pointer: coarse) and (max-height: 540px)');
const readZoom = () => ZOOMS.find((z) => z.key === (phone.matches ? 'quarter' : localStorage.getItem(ZOOM_KEY))) || ZOOMS[1];

/* ----- Plein écran / vue horizontale -----
   Sur téléphone, le Gantt passe en paysage : on demande au navigateur de
   tourner l'écran (Android) ; sinon (iPhone, rotation bloquée) on tourne
   l'affichage nous-mêmes. Tourner simplement le téléphone suffit aussi. */
let full = false;
let usedFullscreen = false;
let lastRefresh = null;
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
  if (full) refresh();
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
phone.addEventListener('change', () => { if (document.body.dataset.view === 'gantt') lastRefresh?.(); });
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && usedFullscreen && full) exitGanttFull(lastRefresh);
});
paintRotation();

/* ---------- Dates ---------- */

const dayIndex = (iso, origin) => Math.round((parseISO(iso) - origin) / DAY);

// Début et fin affichés d'une tâche (une tâche avec une seule date dure un jour).
function span(t) {
  const a = t.start || t.due;
  const b = t.due || t.start;
  return a && b ? [a <= b ? a : b, a <= b ? b : a] : null;
}

/* ---------- Écran ---------- */

export async function renderGantt(container, { project, header }) {
  const tasks = await store.listTasks({ projectId: project.id });
  const refresh = () => renderGantt(container, { project, header });
  lastRefresh = refresh;
  const zoom = readZoom();
  const { dayW } = zoom;

  // Un jalon couvre automatiquement ses tâches : du début de la première à la fin de la dernière.
  const milestones = store.sortMilestones(tasks);
  const kids = new Map(milestones.map((m) => [m.id, tasks.filter((t) => !t.milestone && t.milestoneId === m.id)]));
  const ext = new Map(); // jalon -> [début, fin] de ses tâches datées
  for (const m of milestones) {
    const d = store.milestoneDates(m, kids.get(m.id));
    if (d.auto) ext.set(m.id, [d.start, d.due]);
  }
  const rowSpan = (t) => ext.get(t.id) || span(t);
  const dated = tasks.filter(rowSpan); // les tâches sans date restent dans Tâches

  const prog = store.progress(tasks);
  const newTask = async () => { if (await taskSheet(null, { projectId: project.id, start: store.todayISO() })) refresh(); };
  const tools = h('div', { class: 'gantt-tools' },
    h('strong', { class: 'gantt-name' }, project.name),
    prog ? h('div', { class: 'progress-line' }, progressBar(prog.pct, project), h('span', { class: 'muted small' }, `${prog.pct} % · ${prog.done}/${prog.total} tâches faites`)) : h('span', { class: 'grow' }),
    dated.length && !phone.matches ? h('div', { class: 'segmented mode-bar zoom-bar' }, ...ZOOMS.map((z) => h('button', {
      type: 'button', class: z === zoom ? 'active' : '', 'aria-pressed': String(z === zoom),
      onclick: () => { localStorage.setItem(ZOOM_KEY, z.key); refresh(); },
    }, z.label))) : null,
    dated.length || full ? fullButton(refresh) : null);
  const page = h('div', { class: 'page gantt-page' }, header(newTask), tools);

  if (!dated.length) {
    page.append(h('section', { class: 'panel empty' },
      icon('gantt', 'empty-icon'),
      h('p', {}, tasks.length ? 'Aucune tâche de ce projet n’a encore de date.' : 'Aucune tâche dans ce projet pour l’instant.'),
      h('p', { class: 'muted small' }, 'Donne un début et une échéance à une tâche : elle apparaît ici.')));
    container.replaceChildren(page);
    return;
  }

  // Période affichée : de la première date (ou aujourd'hui) à la dernière, avec de la marge.
  const today = store.todayISO();
  const bounds = [today, ...dated.flatMap(rowSpan)].sort();
  const origin = parseISO(addDays(bounds[0], -zoom.before));
  if (zoom.key !== 'week') origin.setDate(1);
  const days = dayIndex(bounds[bounds.length - 1], origin) + zoom.after;
  const width = days * dayW;
  const todayIdx = dayIndex(today, origin);
  const { months, ticks, grid } = timeScale({ zoom, origin, days, todayIdx });

  // Lignes : chaque jalon suivi de ses tâches, puis les tâches sans jalon.
  const folded = readFold();
  const foldKey = (id) => `m:${id}`;
  const saveFold = () => { localStorage.setItem(FOLD_KEY, JSON.stringify([...folded])); return refresh(); };
  const chev = (m) => {
    const k = foldKey(m.id);
    const closed = folded.has(k);
    return h('button', {
      class: `gfold ${closed ? 'closed' : ''}`, type: 'button', 'aria-expanded': String(!closed), 'aria-label': `${closed ? 'Déplier' : 'Replier'} ${m.title}`, title: closed ? 'Déplier' : 'Replier', dataset: { fold: k },
      onclick: async () => {
        if (closed) folded.delete(k); else folded.add(k);
        await saveFold();
        container.querySelector(`[data-fold="${k}"]`)?.focus({ preventScroll: true });
      },
    }, icon('down'));
  };
  const byDate = (a, b) => rowSpan(a)[0].localeCompare(rowSpan(b)[0]) || rowSpan(a)[1].localeCompare(rowSpan(b)[1]);
  const ctx = { origin, dayW, width, refresh, color: store.projectColor(project) };
  const rows = [];
  for (const m of milestones.filter(rowSpan)) {
    const mine = kids.get(m.id).filter(rowSpan).sort(byDate);
    rows.push(mine.length ? milestoneRow(m, ext.get(m.id), kids.get(m.id), chev(m), ctx) : taskRow(m, ctx, { kids: kids.get(m.id) }));
    if (!folded.has(foldKey(m.id))) rows.push(...mine.map((t) => taskRow(t, ctx, { inMs: true })));
  }
  rows.push(...dated.filter((t) => !t.milestone && !kids.has(t.milestoneId)).sort(byDate).map((t) => taskRow(t, ctx)));

  const foldKeys = [...ext.keys()].map(foldKey);
  const anyOpen = foldKeys.some((k) => !folded.has(k));
  const foldAll = foldKeys.length ? h('button', { class: 'gfold-all', type: 'button', onclick: () => {
    foldKeys.forEach((k) => (anyOpen ? folded.add(k) : folded.delete(k)));
    saveFold();
  } }, anyOpen ? 'Tout replier' : 'Tout déplier') : null;

  const count = dated.filter((t) => !t.milestone).length;
  const scroller = h('div', { class: 'gantt-scroll' },
    h('div', { class: 'gantt-inner', style: `width:calc(var(--glabel-w) + ${width}px)` },
      h('div', { class: 'grw ghead' },
        h('div', { class: 'glabel head' }, h('span', { class: 'muted small gcount' }, `${count} tâche${count > 1 ? 's' : ''}`), foldAll),
        h('div', { class: 'gtrack', style: `width:${width}px` }, h('div', { class: 'months' }, ...months), h('div', { class: 'ticks' }, ...ticks))),
      h('div', { class: 'gbody' }, h('div', { class: 'grid-wrap' }, grid), ...rows)));

  page.append(scroller, h('div', { class: 'gantt-legend muted small' },
    ...[['todo', 'À faire'], ['doing', 'En cours'], ['done', 'Fait'], ['ms', 'Jalon'], ['today', 'Aujourd’hui']]
      .map(([key, label]) => h('span', {}, h('i', { class: `lg ${key}` }), label))));

  // Après une modification, on reste au même endroit ; à l'ouverture, aujourd'hui est vers la gauche.
  const key = `${project.id}:${zoom.key}`;
  const old = container.querySelector('.gantt-scroll');
  const kept = old?.dataset.key === key ? { day: old.scrollLeft / dayW + dayIndex(old.dataset.origin, origin), top: old.scrollTop } : null;
  scroller.dataset.key = key;
  scroller.dataset.origin = store.todayISO(origin);
  container.replaceChildren(page);
  const label = scroller.querySelector('.glabel').offsetWidth;
  scroller.scrollLeft = kept ? kept.day * dayW : Math.max(0, todayIdx * dayW - (scroller.clientWidth - label) * 0.25);
  if (kept) scroller.scrollTop = kept.top;
}

function fullButton(refresh) {
  const text = full ? 'Quitter' : coarse() ? 'Paysage' : 'Plein écran';
  return h('button', {
    class: 'btn gantt-full-btn', type: 'button', title: full ? 'Quitter le plein écran' : text,
    onclick: () => (full ? exitGanttFull(refresh) : enterFull(refresh)),
  }, icon(full ? 'close' : coarse() ? 'rotate' : 'expand'), h('span', {}, text));
}

// En-tête (mois, puis jours ou lundis) et fond (week-ends, mois, jours passés, ligne du jour).
function timeScale({ zoom, origin, days, todayIdx }) {
  const { key, dayW } = zoom;
  const starts = [];
  const ticks = [];
  const grid = h('div', { class: 'gantt-grid', style: `width:${days * dayW}px` });
  for (let i = 0; i < days; i++) {
    const d = new Date(origin.getFullYear(), origin.getMonth(), origin.getDate() + i);
    if (i === 0 || d.getDate() === 1) starts.push({ i, d });
    if (key === 'week' || (key === 'month' && d.getDay() === 1)) {
      ticks.push(h('span', { class: `tick ${i < todayIdx ? 'past-tick' : ''} ${i === todayIdx ? 'now' : ''}`, style: `left:${i * dayW}px;${key === 'week' ? `width:${dayW}px` : ''}` }, String(d.getDate())));
    }
    if (key === 'week' && d.getDay() === 6) grid.append(h('span', { class: 'weekend', style: `left:${i * dayW}px;width:${dayW * 2}px` }));
  }
  const months = starts.map(({ i, d }, k) => {
    const end = starts[k + 1]?.i ?? days;
    const text = key === 'quarter'
      ? `${MONTHS_SHORT[d.getMonth()]}${d.getMonth() === 0 || k === 0 ? ` ${d.getFullYear()}` : ''}`
      : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    grid.append(h('span', { class: 'month-line', style: `left:${i * dayW}px` }));
    return h('span', { class: 'month', style: `left:${i * dayW}px;width:${(end - i) * dayW}px` }, h('span', {}, text));
  });
  grid.append(h('span', { class: 'past', style: `left:0;width:${todayIdx * dayW}px` }),
    h('span', { class: 'today-line', style: `left:${(todayIdx + 0.5) * dayW}px` }));
  return { months, ticks, grid };
}

/* ---------- Lignes ---------- */

function row(t, ctx, { cls = '', done, fold = null }, ...content) {
  const open = async () => { if (await taskSheet(t)) ctx.refresh(); };
  const el = h('div', { class: `grw ${cls} ${done ? 'is-done' : ''}` },
    h('div', { class: 'glabel' }, fold || (t.milestone ? h('span', { class: 'gfold spacer' }) : null),
      h('button', { class: 'gopen', type: 'button', title: t.title, onclick: open },
        t.milestone ? h('span', { class: 'msd', 'aria-hidden': 'true' }, '◆') : h('span', { class: `gdot s-${t.status}` }),
        h('span', { class: 'gname' }, t.title))),
    h('div', { class: 'gtrack', style: `width:${ctx.width}px` }, ...content));
  el.style.setProperty('--pc', ctx.color);
  return el;
}

const tip = (t, [a, b], extra = '') => `${t.title}\n${rangeLabel(a, b)}${extra}`;
const isPast = (iso) => iso < store.todayISO();

// Tâche, ou jalon dont aucune tâche n'est datée (un losange à sa propre date).
function taskRow(t, ctx, { inMs = false, kids = [] } = {}) {
  const { origin, dayW } = ctx;
  const dates = span(t);
  const first = dayIndex(dates[0], origin);
  const last = dayIndex(dates[1], origin);
  const done = t.milestone ? store.milestoneReached(t, kids) : t.status === 'done';
  const late = !done && !!t.due && isPast(t.due);
  const cls = `s-${t.status === 'done' && !done ? 'todo' : t.status} ${late ? 'late' : ''}`;
  const sign = late ? h('span', { class: 'due-sign', 'aria-hidden': 'true' }, '×') : null;
  const title = tip(t, dates, late ? ' · en retard' : '');
  const w = Math.max((last - first + 1) * dayW, 6);
  const handle = (side) => (w >= 24 ? h('span', { class: `handle ${side}` }) : null); // trop courte : on la déplace seulement
  const bar = t.milestone
    ? h('div', { class: `gbar milestone ${cls}`, style: `left:${(last + 0.5) * dayW}px`, title })
    : h('div', { class: `gbar ${cls}`, style: `left:${first * dayW}px;width:${w}px`, title },
      handle('l'), h('span', { class: 'gbar-text' }, sign, t.title), handle('r'));
  enableDrag(bar, t, ctx);
  return row(t, ctx, { cls: t.milestone ? 'is-ms' : inMs ? 'in-ms' : '', done }, bar,
    t.milestone ? h('span', { class: 'ms-label', style: `left:${(last + 1) * dayW + 8}px` }, sign, t.title) : null);
}

// Jalon avec des tâches datées : une barre du début de la première à la fin de la
// dernière (avec l'avancement), et le losange au bout. Ces dates suivent les tâches :
// elles ne se déplacent pas à la main.
function milestoneRow(m, dates, kids, fold, ctx) {
  const { origin, dayW, refresh } = ctx;
  const reached = store.milestoneReached(m, kids);
  const { pct } = store.progress(kids);
  const first = dayIndex(dates[0], origin);
  const last = dayIndex(dates[1], origin);
  const late = pct < 100 && isPast(dates[1]);
  const title = tip(m, dates, ` · ${pct} %${late ? ' · en retard' : ''}`);
  const onclick = async () => { if (await taskSheet(m)) refresh(); };
  return row(m, ctx, { cls: 'is-ms', done: reached, fold },
    h('div', { class: 'gbar ms-sum', style: `left:${first * dayW}px;width:${(last - first + 1) * dayW}px`, title, onclick }, h('span', { class: 'gfill', style: `width:${pct}%` })),
    h('div', { class: `gbar milestone auto s-${m.status === 'done' && !reached ? 'todo' : m.status} ${late ? 'late' : ''}`, style: `left:${(last + 0.5) * dayW}px`, title, onclick }),
    h('span', { class: 'ms-label', style: `left:${(last + 1) * dayW + 8}px` }, late ? h('span', { class: 'due-sign', 'aria-hidden': 'true' }, '×') : null, `${m.title} · ${pct} %`));
}

/* ---------- Glisser ---------- */

// Vrai pendant un glisser : redessiner ferait perdre la barre tenue.
let dragging = false;
export const isDraggingBar = () => dragging;

// À la souris : la barre entière déplace les deux dates, un bord n'en change qu'une.
// Au doigt, toucher la barre ouvre la tâche (glisser fait défiler le Gantt).
function enableDrag(bar, t, { dayW, refresh }) {
  let start = null;
  let touch = false;
  const open = async () => { if (await taskSheet(t)) refresh(); };
  bar.addEventListener('click', () => { if (touch) open(); });
  bar.addEventListener('pointerdown', (e) => {
    touch = e.pointerType !== 'mouse';
    if (touch || e.button !== 0) return;
    const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
    start = { x: e.clientX, mode, left: parseFloat(bar.style.left), width: bar.offsetWidth, moved: false };
    dragging = true;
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
  bar.addEventListener('pointerup', async (e) => {
    if (!start) return;
    const s = start;
    start = null;
    dragging = false;
    bar.classList.remove('dragging');
    if (!s.moved) { open(); return; }
    const delta = Math.round((e.clientX - s.x) / dayW);
    if (delta) {
      const [a, b] = span(t);
      const len = dayIndex(b, parseISO(a));
      const fresh = await store.getTask(t.id); // peut avoir changé sur un autre appareil
      if (fresh) {
        // Une tâche avec une seule date la garde seule quand on la déplace.
        if (s.mode === 'move') {
          if (t.start) fresh.start = addDays(t.start, delta);
          if (t.due) fresh.due = addDays(t.due, delta);
        } else {
          fresh.start = s.mode === 'l' ? addDays(a, Math.min(delta, len)) : a;
          fresh.due = s.mode === 'r' ? addDays(b, Math.max(delta, -len)) : b;
        }
        await store.saveTask(fresh);
      }
    }
    refresh();
  });
  bar.addEventListener('pointercancel', () => {
    if (!start) return;
    start = null;
    dragging = false;
    refresh();
  });
}
