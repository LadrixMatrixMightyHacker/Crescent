// Tâches façon Planner : colonnes À faire / En cours / Fait, dates, projets.
import { h, icon, toast, confirmSheet } from './util.js';
import * as store from './store.js';
import { projectIconSVG } from './projicons.js';

const STATUS = store.TASK_STATUSES;
const NEXT = { todo: 'doing', doing: 'done', done: 'todo' };
const statusLabel = (key) => STATUS.find((s) => s.key === key)?.label || '';

function tile(project, cls = 'small') {
  const el = h('span', { class: `ptile ${cls}`, html: projectIconSVG(project.icon) });
  el.style.setProperty('--pc', store.projectColor(project));
  return el;
}

/* ---------- Dates ---------- */

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return store.todayISO(d);
}

export function dayLabel(iso) {
  const today = store.todayISO();
  if (iso === today) return 'Aujourd’hui';
  if (iso === addDays(today, 1)) return 'Demain';
  if (iso === addDays(today, -1)) return 'Hier';
  const d = parseISO(iso);
  const same = d.getFullYear() === new Date().getFullYear();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${same ? '' : ` ${d.getFullYear()}`}`;
}

// État de l'échéance : 'late', 'today', 'soon' (≤ 3 jours) ou ''.
export function dueState(task) {
  if (!task.due || task.status === 'done') return '';
  const today = store.todayISO();
  if (task.due < today) return 'late';
  if (task.due === today) return 'today';
  if (task.due <= addDays(today, 3)) return 'soon';
  return '';
}

function dateChip(task) {
  if (!task.due && !task.start) return null;
  const st = dueState(task);
  const text = task.due
    ? (task.start && task.start !== task.due ? `${dayLabel(task.start)} → ${dayLabel(task.due)}` : dayLabel(task.due))
    : `Début ${dayLabel(task.start).toLowerCase()}`;
  return h('span', { class: `chip date-chip ${st}` }, icon('today'), text);
}

/* ---------- Carte de tâche ---------- */

function taskCard(task, projects, { onChange, showProject = true, draggable = false, statusChip = false } = {}) {
  const project = task.projectId ? projects.get(task.projectId) : null;
  const done = task.status === 'done';
  const toggle = async (e) => {
    e.stopPropagation();
    task.status = done ? 'todo' : 'done';
    await store.saveTask(task);
    if (task.status === 'done') toast('Tâche terminée');
    onChange?.();
  };
  const advance = async (e) => {
    e.stopPropagation();
    task.status = NEXT[task.status];
    await store.saveTask(task);
    toast(`Déplacée dans « ${statusLabel(task.status)} »`);
    onChange?.();
  };
  const card = h('div', {
    class: `task-card ${done ? 'done' : ''} status-${task.status}`, tabindex: '0', role: 'button',
    dataset: { id: task.id }, draggable: draggable ? 'true' : null,
    onclick: async () => { if (await taskSheet(task)) onChange?.(); },
    onkeydown: async (e) => { if (e.key === 'Enter' && e.target === card && await taskSheet(task)) onChange?.(); },
  },
  h('button', { class: `task-check ${done ? 'on' : ''}`, 'aria-label': done ? 'Marquer comme pas faite' : 'Marquer comme faite', title: done ? 'Pas faite' : 'Faite', onclick: toggle }, icon('check')),
  h('div', { class: 'task-body' },
    h('div', { class: 'task-title' }, task.title || 'Sans titre'),
    h('div', { class: 'task-meta' },
      task.status === 'doing' && (!draggable || statusChip) ? h('span', { class: 'chip doing-chip' }, 'En cours') : null,
      showProject && project ? h('span', { class: 'chip project-chip' }, tile(project, 'mini'), project.name) : null,
      task.milestone ? h('span', { class: 'chip', title: 'Jalon' }, '◆ Jalon') : null,
      dateChip(task),
      task.notes ? h('span', { class: 'chip', title: 'Description' }, icon('text')) : null,
      task.noteId ? h('span', { class: 'chip', title: 'Case à cocher d’une note' }, icon('notes')) : null,
    ),
  ),
  draggable && !done ? h('button', { class: 'task-next', title: `Passer à « ${statusLabel(NEXT[task.status])} »`, 'aria-label': `Passer à ${statusLabel(NEXT[task.status])}`, onclick: advance }, icon('back')) : null,
  );
  if (draggable) {
    card.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('text/plain', task.id);
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
  }
  return card;
}

/* ---------- Fenêtre d'édition ---------- */

// Renvoie true si quelque chose a changé.
export function taskSheet(task = null, defaults = {}) {
  return new Promise(async (resolve) => {
    const isNew = !task;
    const t = task ? { ...task } : { title: '', status: 'todo', projectId: null, start: null, due: null, notes: '', ...defaults };
    const projects = await store.listProjects();

    const title = h('input', { class: 'field task-title-input', placeholder: 'Titre de la tâche', value: t.title || '' });
    const project = h('select', { class: 'field', disabled: !!t.noteId },
      h('option', { value: '' }, 'Sans projet'),
      ...projects.map((p) => h('option', { value: p.id, selected: p.id === t.projectId }, p.name)));
    let status = t.status;
    const seg = h('div', { class: 'segmented' }, ...STATUS.map((s) => h('button', {
      type: 'button', class: s.key === status ? 'active' : '', dataset: { key: s.key },
      onclick: () => { status = s.key; seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.key === status)); },
    }, s.label)));
    const start = h('input', { class: 'field', type: 'date', value: t.start || '' });
    const due = h('input', { class: 'field', type: 'date', value: t.due || '' });
    const milestone = h('input', { type: 'checkbox', checked: !!t.milestone, disabled: !!t.noteId });
    const fromHeading = !!(t.noteId && t.milestone);
    // Catégorie (si le projet en a) : celle de la note pour une tâche venue d'une note.
    const category = h('select', { class: 'field', disabled: !!t.noteId });
    const paintCats = () => {
      const p = projects.find((x) => x.id === project.value);
      const cats = p?.categories || [];
      category.replaceChildren(h('option', { value: '' }, 'Sans catégorie'),
        ...cats.map((c) => h('option', { value: c.id, selected: c.id === t.categoryId }, c.name)));
      catWrap.hidden = !cats.length;
    };
    const catWrap = h('div', { class: 'stack-tight' }, h('div', { class: 'section-label' }, 'Catégorie'), category);
    project.addEventListener('change', paintCats);
    const notes = h('textarea', { class: 'field', rows: '3', placeholder: 'Description, liens…' });
    notes.value = t.notes || '';
    const err = h('p', { class: 'form-error', hidden: true });

    const close = (v) => { overlay.remove(); resolve(v); };
    const submit = async (e) => {
      e.preventDefault();
      if (!title.value.trim()) { title.focus(); return; }
      if (start.value && due.value && start.value > due.value) {
        err.textContent = 'La date de début est après l’échéance.';
        err.hidden = false;
        return;
      }
      if (milestone.checked && !due.value && !start.value) {
        err.textContent = 'Un jalon a besoin d’une date (l’échéance).';
        err.hidden = false;
        return;
      }
      const fields = { title: title.value.trim(), projectId: project.value || null, status, start: start.value || null, due: due.value || null, notes: notes.value.trim(), milestone: milestone.checked, categoryId: (!catWrap.hidden && category.value) || null };
      if (t.noteId) delete fields.categoryId;
      if (isNew) await store.createTask(fields);
      else await store.saveTask(Object.assign(task, fields));
      close(true);
    };
    const remove = async () => {
      const ok = await confirmSheet({ title: 'Supprimer cette tâche ?', message: task.noteId ? `« ${task.title} » sera supprimée, ainsi que sa case à cocher dans la note.` : `« ${task.title} » sera supprimée sur tous tes appareils.`, confirm: 'Supprimer', danger: true });
      if (!ok) return;
      await store.deleteTask(task.id);
      toast('Tâche supprimée');
      close(true);
    };

    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(false); } },
      h('form', { class: 'sheet wide task-sheet', role: 'dialog', 'aria-modal': 'true', onsubmit: submit },
        h('h2', {}, isNew ? 'Nouvelle tâche' : 'Tâche'),
        title,
        h('div', { class: 'section-label' }, 'Statut'), seg,
        h('div', { class: 'section-label' }, 'Projet'), project,
        catWrap,
        t.noteId ? h('p', { class: 'muted small linked-note' }, icon('notes'), fromHeading ? 'Titre de la note principale : jalon lié à la note. ' : 'Case à cocher d’une note : le titre, la case, les dates et la catégorie restent liés. ',
          h('a', { class: 'link', href: t.projectId ? `#/projects/${t.projectId}/${t.noteId}` : `#/notes/${t.noteId}`, onclick: () => close(false) }, 'Ouvrir la note')) : null,
        h('div', { class: 'date-row' },
          h('label', {}, h('span', { class: 'section-label' }, 'Début'), start),
          h('label', {}, h('span', { class: 'section-label' }, 'Échéance'), due),
        ),
        h('label', { class: 'reveal' }, milestone, 'Jalon : une date clé, affichée en losange sur le Gantt'),
        h('div', { class: 'section-label' }, 'Description'), notes,
        err,
        h('div', { class: 'sheet-actions' },
          isNew || fromHeading ? null : h('button', { class: 'btn btn-ghost danger-text', type: 'button', onclick: remove }, icon('trash'), 'Supprimer'),
          h('span', { class: 'grow' }),
          h('button', { class: 'btn', type: 'button', onclick: () => close(false) }, 'Annuler'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, isNew ? 'Ajouter' : 'Enregistrer'),
        ),
      ),
    );
    document.body.append(overlay);
    paintCats();
    if (isNew) title.focus();
  });
}

/* ---------- Tableau (onglet Tâches) ---------- */

let mobileCol = {};
const viewMode = {}; // par projet : 'cat' (catégories) ou 'status'

// filter : undefined = toutes, null = sans projet, sinon id de projet.
export async function renderBoard(container, { filter, onFilter, header }) {
  const projects = new Map((await store.listProjects()).map((p) => [p.id, p]));
  if (filter && !projects.has(filter)) filter = undefined;
  const tasks = await store.listTasks(filter === undefined ? {} : { projectId: filter });
  const refresh = () => renderBoard(container, { filter, onFilter, header });
  const project = filter ? projects.get(filter) : null;
  const cats = project?.categories || [];
  const mode = cats.length ? (viewMode[filter] || 'cat') : 'status';

  const chipsBar = h('div', { class: 'filter-bar' },
    h('button', { class: `filter ${filter === undefined ? 'active' : ''}`, onclick: () => onFilter(undefined) }, 'Toutes'),
    ...[...projects.values()].map((p) => h('button', { class: `filter ${filter === p.id ? 'active' : ''}`, onclick: () => onFilter(p.id) }, tile(p, 'mini'), p.name)),
    h('button', { class: `filter ${filter === null ? 'active' : ''}`, onclick: () => onFilter(null) }, 'Sans projet'),
  );

  const prog = store.progress(tasks);
  const modeBar = cats.length ? h('div', { class: 'segmented mode-bar' },
    h('button', { class: mode === 'cat' ? 'active' : '', onclick: () => { viewMode[filter] = 'cat'; refresh(); } }, 'Par catégorie'),
    h('button', { class: mode === 'status' ? 'active' : '', onclick: () => { viewMode[filter] = 'status'; refresh(); } }, 'Par statut'),
  ) : null;
  const summary = filter && (prog || modeBar)
    ? h('div', { class: 'board-summary' },
      prog ? h('div', { class: 'progress-line' }, progressBar(prog.pct, project), h('span', { class: 'muted small' }, `${prog.pct} % · ${prog.done}/${prog.total} tâches faites`)) : h('span'),
      modeBar)
    : null;

  // Colonnes : les statuts, ou les catégories du projet (+ « Sans catégorie »).
  const known = new Set(cats.map((c) => c.id));
  const columns = mode === 'cat'
    ? [...cats.map((c) => ({ key: c.id, label: c.name, has: (t) => t.categoryId === c.id, fields: { categoryId: c.id } })),
      { key: 'none', label: 'Sans catégorie', has: (t) => !known.has(t.categoryId), fields: { categoryId: null } }]
    : STATUS.map((st) => ({ key: st.key, label: st.label, has: (t) => t.status === st.key, fields: { status: st.key }, status: st.key }));
  const modeKey = `${filter}:${mode}`;
  if (!columns.some((c) => c.key === mobileCol[modeKey])) mobileCol[modeKey] = columns[0].key;

  const tabs = h('div', { class: `board-tabs segmented ${columns.length > 3 ? 'scroll' : ''}` }, ...columns.map((c) => h('button', {
    class: c.key === mobileCol[modeKey] ? 'active' : '', dataset: { key: c.key },
    onclick: () => {
      mobileCol[modeKey] = c.key;
      board.querySelectorAll('.col').forEach((el) => el.classList.toggle('show', el.dataset.key === c.key));
      tabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.key === c.key));
    },
  }, c.label, h('span', { class: 'count' }, String(tasks.filter((t) => c.has(t) && (mode === 'status' || t.status !== 'done')).length)))));

  const defaults = filter ? { projectId: filter } : {};
  const sortTasks = (a, b) => ((a.status === 'done') - (b.status === 'done'))
    || (a.status === 'done' ? (b.doneAt || 0) - (a.doneAt || 0) : 0)
    || (a.due || '9999').localeCompare(b.due || '9999') || (a.order - b.order);
  const board = h('div', { class: `board ${columns.length > 3 ? 'many' : ''}` }, ...columns.map((c) => {
    const inCol = tasks.filter(c.has).sort(sortTasks);
    const list = h('div', { class: 'col-list' }, ...inCol.map((t) => taskCard(t, projects, { onChange: refresh, showProject: !filter, draggable: true, statusChip: mode === 'cat' })));
    const quick = h('input', { class: 'quick-add', placeholder: '+ Ajouter une tâche', 'aria-label': `Ajouter une tâche dans ${c.label}` });
    quick.addEventListener('keydown', async (e) => {
      if (e.key !== 'Enter' || !quick.value.trim()) return;
      e.preventDefault();
      await store.createTask({ title: quick.value.trim(), ...defaults, ...c.fields });
      await refresh();
      container.querySelector(`.col[data-key="${c.key}"] .quick-add`)?.focus();
    });
    const open = inCol.filter((t) => t.status !== 'done').length;
    const col = h('section', { class: `col col-${c.key} ${c.key === mobileCol[modeKey] ? 'show' : ''}`, dataset: { key: c.key } },
      h('div', { class: 'col-head' }, h('h2', {}, c.label), h('span', { class: 'count' }, mode === 'cat' ? `${open}/${inCol.length}` : String(inCol.length))),
      list,
      c.key === 'done' ? null : quick,
    );
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('over');
      const t = await store.getTask(e.dataTransfer.getData('text/plain'));
      if (!t || c.has(t)) return;
      if (mode === 'cat' && t.noteId) {
        toast('Cette tâche vient d’une note : elle suit la catégorie de sa note (menu ⋯ de la note > Catégorie).', { duration: 5000 });
        return;
      }
      Object.assign(t, c.fields);
      await store.saveTask(t);
      refresh();
    });
    return col;
  }));

  container.replaceChildren(h('div', { class: 'page tasks-page' },
    header(async () => { if (await taskSheet(null, defaults)) refresh(); }),
    chipsBar,
    summary,
    tasks.length ? null : h('p', { class: 'muted board-hint' }, 'Écris une tâche dans une colonne puis appuie sur Entrée, ou touche « Nouvelle tâche ». Sur ordinateur, fais glisser les cartes d’une colonne à l’autre.'),
    tabs,
    board,
  ));
}

export function progressBar(pct, project) {
  const bar = h('span', { class: 'progress' }, h('span', { class: 'progress-fill' }));
  bar.firstChild.style.width = `${pct}%`;
  if (project) bar.style.setProperty('--pc', store.projectColor(project));
  return bar;
}

