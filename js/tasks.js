// Tâches façon Planner : colonnes À faire / Planifiée / Fait, dates, projets.
import { h, icon, toast, confirmSheet, closeOutside, openDialog, setPressed, isOpenKey } from './util.js';
import * as store from './store.js';
import { projectIconSVG } from './projicons.js';
import { planTask, unplanTask } from './calendar.js';

const STATUS = store.TASK_STATUSES;

export function tile(project, cls = 'small') {
  const el = h('span', { class: `ptile ${cls}`, html: projectIconSVG(project.icon) });
  el.style.setProperty('--pc', store.projectColor(project));
  return el;
}

/* ---------- Dates ---------- */

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export function parseISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(iso, n) {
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

export function rangeLabel(start, due) {
  return start && due && start !== due ? `${dayLabel(start)} → ${dayLabel(due)}` : dayLabel(due || start);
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

// Signe de la charte devant une date : « × » en retard, « ! » aujourd'hui. Jamais la couleur seule.
export function dueSign(state) {
  if (state !== 'late' && state !== 'today') return null;
  const late = state === 'late';
  return [h('span', { class: 'due-sign', 'aria-hidden': 'true' }, late ? '×' : '!'), late ? h('span', { class: 'sr-only' }, 'En retard : ') : null];
}

export function dateChip(task) {
  if (!task.due && !task.start) return null;
  const st = dueState(task);
  const text = task.due
    ? rangeLabel(task.start, task.due)
    : `Début ${dayLabel(task.start).toLowerCase()}`;
  return h('span', { class: `chip date-chip ${st}` }, dueSign(st) || icon('today'), text);
}

/* ---------- Carte de tâche ---------- */

// Coche ou décoche une tâche, avec « Annuler » quand elle vient d'être terminée.
export async function toggleDone(task, onChange) {
  const before = task.status;
  task.status = before === 'done' ? 'todo' : 'done';
  await store.saveTask(task);
  if (task.status === 'done') {
    toast('Tâche terminée', { duration: 5000, action: 'Annuler', onAction: async () => {
      const t = await store.getTask(task.id);
      if (!t) return;
      t.status = before;
      await store.saveTask(t);
      onChange?.();
    } });
  }
  onChange?.();
}

const sessionLabel = (s) => `${dayLabel(s.date)}${s.start ? ` à ${s.start}` : ''}`;

// Propose une session pour la tâche. Renvoie true si elle a été planifiée.
const plan = (task) => planTask(task, { date: store.todayISO(), projectId: task.projectId });

// Donne à une tâche le statut choisi : « Planifiée » demande une session, « À faire » retire de celles à venir.
async function setStatus(task, status, next) {
  if (status === 'planned' && !next.has(task.id) && !await plan(task)) return false;
  const stored = status === 'done' ? 'done' : 'todo';
  if (task.status !== stored) { task.status = stored; await store.saveTask(task); }
  if (status === 'todo' && next.has(task.id)) await unplanTask(task, () => redraw());
  return true;
}

// Redessine le tableau affiché, s'il l'est encore.
let shown = null; // { container, refresh }
const redraw = () => shown?.container.querySelector('.tasks-page') && document.body.dataset.view === 'tasks' && shown.refresh();

function taskCard(task, projects, { onChange, showProject = true, draggable = false, session = null, onPlan = null } = {}) {
  const project = task.projectId ? projects.get(task.projectId) : null;
  const done = task.status === 'done';
  const toggle = (e) => { e.stopPropagation(); toggleDone(task, onChange); };
  const card = h('div', {
    class: `task-card ${done ? 'done' : ''} status-${task.status}`, tabindex: '0', role: 'button',
    dataset: { id: task.id }, draggable: draggable ? 'true' : null,
    onclick: async () => { if (await taskSheet(task)) onChange?.(); },
    onkeydown: async (e) => { if (!isOpenKey(e, card)) return; e.preventDefault(); if (await taskSheet(task)) onChange?.(); },
  },
  h('button', { class: `task-check ${done ? 'on' : ''}`, 'aria-label': done ? 'Marquer comme pas faite' : 'Marquer comme faite', title: done ? 'Pas faite' : 'Faite', onclick: toggle }, icon('check')),
  h('div', { class: 'task-body' },
    h('div', { class: 'task-title' }, task.title || 'Sans titre'),
    h('div', { class: 'task-meta' },
      showProject && project ? h('span', { class: 'chip project-chip' }, tile(project, 'mini'), project.name) : null,
      task.milestone ? h('span', { class: 'chip', title: 'Jalon' }, '◆ Jalon') : null,
      dateChip(task),
      session && !done ? h('span', { class: 'chip session-chip', title: 'Prochaine session' }, icon('clock'), h('span', { class: 'sr-only' }, 'Session : '), sessionLabel(session)) : null,
      task.notes ? h('span', { class: 'chip', title: 'Description' }, icon('text')) : null,
      task.noteId && !task.mainNote ? h('span', { class: 'chip', title: 'Case à cocher d’une note' }, icon('notes')) : null,
      onPlan && !session && !done && !task.milestone ? h('button', { class: 'btn task-start', type: 'button', 'aria-label': `Planifier : ${task.title}`, onclick: (e) => { e.stopPropagation(); onPlan(task); } }, 'Planifier') : null,
    ),
  ),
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

// Ajoute une tâche ; dans un projet, elle va aussi dans la note principale.
async function addTask(fields) {
  const { task, note } = await store.addTask(fields);
  if (note === 'locked') toast('Tâche ajoutée, mais pas dans la note principale : elle est verrouillée.', { duration: 5000 });
  if (note === 'none') toast('Tâche ajoutée. Ce projet n’a pas de note principale où l’écrire.', { duration: 5000 });
  return task;
}

// Après un ajout dans « Planifiée » : choisir sa session.
async function planAdded(task, refresh) {
  if (await plan(task)) refresh();
  else toast('Tâche ajoutée dans « À faire », sans session.');
}

// Une case de la note principale peut avoir sa propre catégorie ; ailleurs, elle suit sa note.
const catFromNote = (t) => !!t.noteId && !(t.mainNote && !t.milestone);

/* ---------- Fenêtre d'édition ---------- */

// Renvoie true si quelque chose a changé.
export function taskSheet(task = null, defaults = {}) {
  return new Promise(async (resolve) => {
    const isNew = !task;
    const t = task ? { ...task } : { title: '', status: 'todo', projectId: null, start: null, due: null, notes: '', ...defaults };
    const projects = await store.listProjects();

    const title = h('input', { class: 'field task-title-input', placeholder: 'Titre de la tâche', value: t.title || '' });
    const allTasks = await store.listTasks();
    const project = h('select', { class: 'field', disabled: !!t.noteId },
      h('option', { value: '' }, 'Sans projet'),
      ...projects.map((p) => h('option', { value: p.id, selected: p.id === t.projectId }, p.name)));
    const next = await store.nextSessions();
    let status = store.taskStatus(t, next);
    const planned = next.get(t.id);
    const sessionLine = h('p', { class: 'muted small' });
    const paintStatus = () => {
      if (milestone.checked && status === 'planned') status = 'todo'; // un jalon ne va pas dans une session
      seg.querySelectorAll('button').forEach((b) => { setPressed(b, b.dataset.key === status); b.hidden = b.dataset.key === 'planned' && milestone.checked; });
      sessionLine.hidden = status !== 'planned';
      sessionLine.textContent = planned ? `Session : ${sessionLabel(planned)}` : 'Tu choisiras la session après avoir enregistré.';
    };
    const seg = h('div', { class: 'segmented' }, ...STATUS.map((s) => h('button', {
      type: 'button', class: s.key === status ? 'active' : '', 'aria-pressed': String(s.key === status), dataset: { key: s.key },
      onclick: () => { status = s.key; paintStatus(); },
    }, s.label)));
    const start = h('input', { class: 'field', type: 'date', value: t.start || '' });
    const due = h('input', { class: 'field', type: 'date', value: t.due || '' });
    const milestone = h('input', { type: 'checkbox', checked: !!t.milestone, disabled: !!t.noteId });
    const fromHeading = !!(t.noteId && t.milestone);
    // Catégorie (si le projet en a) : celle de la note pour une tâche venue d'une note.
    const category = h('select', { class: 'field', disabled: catFromNote(t) });
    const paintCats = () => {
      const p = projects.find((x) => x.id === project.value);
      const cats = p?.categories || [];
      category.replaceChildren(h('option', { value: '' }, 'Sans catégorie'),
        ...cats.map((c) => h('option', { value: c.id, selected: c.id === t.categoryId }, c.name)));
      catWrap.hidden = !cats.length;
    };
    const catWrap = h('div', { class: 'stack-tight' }, h('div', { class: 'section-label' }, 'Catégorie'), category);
    // Jalon de rattachement : imposé par la note principale pour ses cases à cocher.
    const lockedMs = store.milestoneFromNote(t);
    const parentMs = h('select', { class: 'field', disabled: lockedMs });
    const msWrap = h('div', { class: 'stack-tight' }, h('div', { class: 'section-label' }, 'Jalon de rattachement'), parentMs);
    const paintMs = () => {
      const list = store.sortMilestones(allTasks.filter((x) => x.projectId && x.projectId === project.value && x.id !== t.id));
      parentMs.replaceChildren(h('option', { value: '' }, 'Aucun jalon'),
        ...list.map((m) => h('option', { value: m.id, selected: m.id === t.milestoneId }, m.title)));
      msWrap.hidden = lockedMs || !list.length || milestone.checked;
    };
    project.addEventListener('change', paintCats);
    project.addEventListener('change', paintMs);
    milestone.addEventListener('change', paintMs);
    // Un jalon dont les tâches sont datées suit leurs dates : rien à saisir.
    const auto = t.milestone && t.id ? store.milestoneDates(t, allTasks) : null;
    const isAuto = () => !!auto?.auto && milestone.checked;
    const dateRow = h('div', { class: 'date-row' },
      h('label', {}, h('span', { class: 'section-label' }, 'Début'), start),
      h('label', {}, h('span', { class: 'section-label' }, 'Échéance'), due));
    const autoRow = auto?.auto ? h('div', { class: 'stack-tight ms-auto' }, h('div', { class: 'section-label' }, 'Dates'),
      h('p', {}, rangeLabel(auto.start, auto.due)),
      h('p', { class: 'muted small' }, 'Automatiques : du début de la première tâche du jalon à la fin de la dernière.')) : null;
    const paintDates = () => { dateRow.hidden = isAuto(); if (autoRow) autoRow.hidden = !isAuto(); };
    milestone.addEventListener('change', paintDates);
    milestone.addEventListener('change', paintStatus);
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
      if (milestone.checked && !fromHeading && !isAuto() && !due.value && !start.value) {
        err.textContent = 'Un jalon a besoin d’une date (l’échéance).';
        err.hidden = false;
        return;
      }
      const fields = { title: title.value.trim(), projectId: project.value || null, status: status === 'done' ? 'done' : 'todo', start: start.value || null, due: due.value || null, notes: notes.value.trim(), milestone: milestone.checked, categoryId: (!catWrap.hidden && category.value) || null };
      if (catFromNote(t)) delete fields.categoryId;
      if (!lockedMs) fields.milestoneId = (!msWrap.hidden && parentMs.value) || null;
      const saved = isNew ? await addTask(fields) : await store.saveTask(Object.assign(task, fields));
      overlay.remove();
      if (!saved.milestone && status !== 'done' && !await setStatus(saved, status, next)) toast('Tâche enregistrée dans « À faire », sans session.');
      close(true);
    };
    const remove = async () => {
      const ok = await confirmSheet({ title: 'Supprimer cette tâche ?', message: task.noteId ? `« ${task.title} » sera supprimée, ainsi que sa case à cocher dans la note.` : `« ${task.title} » sera supprimée sur tous tes appareils.`, confirm: 'Supprimer', danger: true });
      if (!ok) return;
      await store.deleteTask(task.id);
      toast('Tâche supprimée');
      close(true);
    };

    // Une case ou un titre de note : projet et jalon viennent de la note, on les lit en une ligne.
    const parent = lockedMs && allTasks.find((x) => x.id === t.milestoneId);
    const origin = t.noteId ? h('p', { class: 'linked-note' }, icon('notes'),
      h('span', {}, [projects.find((p) => p.id === t.projectId)?.name || 'Sans projet', parent?.title].filter(Boolean).join(' · ')),
      h('a', { class: 'link', href: t.projectId ? `#/projects/${t.projectId}/${t.noteId}` : `#/notes/${t.noteId}`, onclick: () => close(false) }, 'Ouvrir la note')) : null;

    const overlay = h('div', { class: 'overlay' },
      h('form', { class: 'sheet wide task-sheet', role: 'dialog', 'aria-modal': 'true', onsubmit: submit },
        h('h2', {}, isNew ? 'Nouvelle tâche' : t.milestone ? 'Jalon' : 'Tâche'),
        title,
        h('div', { class: 'section-label' }, 'Statut'), seg, sessionLine,
        dateRow,
        autoRow,
        origin || h('div', { class: 'stack-tight' }, h('div', { class: 'section-label' }, 'Projet'), project),
        msWrap,
        catWrap,
        t.noteId ? null : h('label', { class: 'reveal' }, milestone, 'Jalon : une date clé, affichée en losange dans le Calendrier'),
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
    closeOutside(overlay, () => close(false));
    openDialog(overlay, () => close(false));
    paintCats();
    paintMs();
    paintDates();
    paintStatus();
    if (isNew) title.focus();
  });
}

/* ---------- Tâches d'un projet (onglet Projets) ---------- */

let mobileCol = {};
const FOLD_KEY = 'crescent-tasks-fold'; // jalons repliés dans la liste, gardés sur l'appareil
const readFold = () => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { return new Set(); } };
const viewMode = {}; // par projet : 'ms' (jalons) ou 'status'

function toggleKey(key) {
  const cur = readFold();
  if (cur.has(key)) cur.delete(key); else cur.add(key);
  localStorage.setItem(FOLD_KEY, JSON.stringify([...cur]));
}

const sortTasks = (a, b) => ((a.status === 'done') - (b.status === 'done'))
  || (a.status === 'done' ? (b.doneAt || 0) - (a.doneAt || 0) : 0)
  || (a.due || '9999').localeCompare(b.due || '9999') || (a.order - b.order);

// Remplace la page sans interrompre une saisie en cours (synchronisation, case cochée).
function mount(container, ...content) {
  const typing = container.contains(document.activeElement) ? document.activeElement.closest('.quick')?.dataset.quick : null;
  container.replaceChildren(h('div', { class: 'page tasks-page' }, ...content));
  if (typing) [...container.querySelectorAll('.quick')].find((q) => q.dataset.quick === typing)?.querySelector('.quick-add').focus({ preventScroll: true });
}

export async function renderBoard(container, { project, header }) {
  const filter = project.id;
  const projects = new Map([[project.id, project]]);
  const tasks = await store.listTasks({ projectId: filter });
  const refresh = () => renderBoard(container, { project, header });
  const next = await store.nextSessions();
  const planCard = async (t) => { await plan(t); refresh(); };
  const milestones = store.sortMilestones(tasks);
  const msIds = new Set(milestones.map((m) => m.id));
  const modes = [milestones.length ? ['ms', 'Par jalon'] : null, ['status', 'Par statut']].filter(Boolean);
  const mode = (milestones.length && viewMode[filter]) || 'status';
  const msOf = (t) => (msIds.has(t.milestoneId) ? t.milestoneId : null);
  // Un jalon dont toutes les tâches sont faites est fait : la vue par statut ne le montre plus.
  const msDone = (m) => {
    const kids = tasks.filter((t) => !t.milestone && t.milestoneId === m.id);
    return kids.length ? kids.every((t) => t.status === 'done') : m.status === 'done';
  };

  const prog = store.progress(tasks);
  const modeBar = modes.length > 1 ? h('div', { class: 'segmented mode-bar' }, ...modes.map(([k, label]) => h('button', {
    class: mode === k ? 'active' : '', 'aria-pressed': String(mode === k), onclick: () => { viewMode[filter] = k; refresh(); },
  }, label))) : null;
  const summary = prog || modeBar
    ? h('div', { class: 'board-summary' },
      prog ? h('div', { class: 'progress-line' }, progressBar(prog.pct, project), h('span', { class: 'muted small' }, `${prog.pct} % · ${prog.done}/${prog.total} tâches faites`)) : h('span'),
      modeBar)
    : null;

  // Colonnes : les statuts, ou une section par jalon, l'une sous l'autre.
  const columns = mode === 'ms'
    ? [...milestones.map((m) => ({ key: m.id, label: m.title, ms: m, has: (t) => !t.milestone && msOf(t) === m.id, fields: { milestoneId: m.id } })),
      { key: 'none', label: 'Sans jalon', has: (t) => !t.milestone && !msOf(t), fields: { milestoneId: null } }]
    : STATUS.map((st) => ({ key: st.key, label: st.label, has: (t) => store.taskStatus(t, next) === st.key, fields: {}, status: st.key }));
  // Vue par statut d'un projet avec jalons : les cartes sont rangées sous leur jalon.
  const grouped = mode === 'status' && milestones.length > 0;
  const doneMs = new Set(grouped ? milestones.filter(msDone).map((m) => m.id) : []);
  const inView = (c) => (t) => c.has(t) && !doneMs.has(t.milestone ? t.id : t.milestoneId);
  const modeKey = `${filter}:${mode}`;
  if (!columns.some((c) => c.key === mobileCol[modeKey])) mobileCol[modeKey] = columns[0].key;

  // Les jalons se lisent en liste verticale : pas d'onglets sur téléphone.
  const asList = mode === 'ms';
  const folded = readFold();
  const tabs = asList ? null : h('div', { class: 'board-tabs segmented' }, ...columns.map((c) => h('button', {
    class: c.key === mobileCol[modeKey] ? 'active' : '', 'aria-pressed': String(c.key === mobileCol[modeKey]), dataset: { key: c.key },
    onclick: () => {
      mobileCol[modeKey] = c.key;
      board.querySelectorAll('.col').forEach((el) => el.classList.toggle('show', el.dataset.key === c.key));
      tabs.querySelectorAll('button').forEach((b) => setPressed(b, b.dataset.key === c.key));
    },
  }, c.label, h('span', { class: 'count' }, String(tasks.filter((t) => inView(c)(t) && !(grouped && t.milestone)).length)))));

  const defaults = { projectId: filter };
  const board = h('div', { class: asList ? 'ms-list' : 'board' }, ...columns.map((c) => {
    const inCol = tasks.filter(inView(c)).sort(sortTasks);
    const card = (t) => taskCard(t, projects, { onChange: refresh, showProject: false, draggable: true, session: next.get(t.id), onPlan: planCard });
    let list;
    if (grouped) {
      // Sous-titres par jalon encore ouvert, là où il a des tâches ; sans aucune tâche, dans la colonne de son statut.
      const parts = [];
      for (const m of milestones.filter((x) => !msDone(x))) {
        const mine = inCol.filter((t) => !t.milestone && msOf(t) === m.id);
        const empty = m.status === c.key && !tasks.some((t) => !t.milestone && msOf(t) === m.id);
        if (mine.length || empty) parts.push(msHead(m, refresh, [], tasks), ...mine.map(card));
      }
      const loose = inCol.filter((t) => !t.milestone && !msOf(t));
      if (loose.length) parts.push(h('div', { class: 'ms-group-head plain' }, h('span', { class: 'ms-name' }, 'Sans jalon')), ...loose.map(card));
      list = h('div', { class: 'col-list' }, ...parts);
    } else {
      list = h('div', { class: 'col-list' }, ...inCol.map(card));
    }
    const quick = quickAdd(`${modeKey}:${c.key}`, {
      label: `Ajouter une tâche dans ${c.label}`,
      withPlan: mode !== 'status',
      onAdd: async ({ planned, ...fields }) => {
        const task = await addTask({ ...fields, ...defaults, ...c.fields });
        await refresh();
        if (planned || c.status === 'planned') await planAdded(task, refresh);
      },
    });
    const foldKey = c.ms ? c.key : `none:${filter}`;
    const closed = asList && folded.has(foldKey);
    const toggleFold = () => { toggleKey(foldKey); refresh(); };
    const shown = grouped ? inCol.filter((t) => !t.milestone).length : inCol.length;
    const col = h('section', { class: `col col-${c.key} ${c.key === mobileCol[modeKey] ? 'show' : ''}`, dataset: { key: c.key } },
      asList ? msListHead(c, inCol, { closed, toggleFold, refresh, tasks })
        : h('div', { class: 'col-head' }, h('h2', {}, c.label), h('span', { class: 'count' }, String(shown))),
      closed ? null : list,
      closed || c.key === 'done' ? null : quick,
      c.key === 'done' && doneMs.size ? h('button', { class: 'done-ms-link', type: 'button', onclick: () => { viewMode[filter] = 'ms'; refresh(); } },
        `${doneMs.size > 1 ? `${doneMs.size} jalons faits` : '1 jalon fait'} : voir « Par jalon »`) : null,
    );
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('over');
      const t = await store.getTask(e.dataTransfer.getData('text/plain'));
      if (!t || c.has(t)) return;
      if (mode === 'ms' && t.milestone) { toast('Un jalon ne se range pas sous un autre jalon.'); return; }
      if (mode === 'ms' && store.milestoneFromNote(t)) {
        toast('Cette case est écrite dans la note principale : elle suit le titre sous lequel elle se trouve. Déplace-la dans la note.', { duration: 5000 });
        return;
      }
      if (c.status) await setStatus(t, c.status, next);
      else await store.saveTask(Object.assign(t, c.fields));
      refresh();
    });
    return col;
  }));

  shown = { container, refresh };
  mount(container,
    header(async () => { if (await taskSheet(null, defaults)) refresh(); }),
    summary,
    tasks.length ? null : h('p', { class: 'muted board-hint' }, 'Écris une tâche dans une colonne puis appuie sur Entrée, ou touche « Nouvelle tâche ». Sur ordinateur, fais glisser les cartes d’une colonne à l’autre.'),
    tabs,
    board,
  );
}

/* ---------- Toutes les tâches (onglet Tâches) : à faire, planifiée, en retard ---------- */

let allCol = 'todo'; // colonne affichée sur téléphone
const isLate = (t) => dueState(t) === 'late';
const ALL_COLUMNS = [
  { key: 'todo', label: 'À faire', has: (t, next) => store.taskStatus(t, next) === 'todo' && !isLate(t) },
  { key: 'planned', label: 'Planifiée', has: (t, next) => store.taskStatus(t, next) === 'planned' && !isLate(t) },
  { key: 'late', label: 'En retard', has: isLate },
];

// Repli d'un projet, propre à chaque colonne et gardé sur l'appareil.
const allFoldKey = (col, projectId) => `all:${col}:${projectId}`;

function projectHead(project, count, closed, foldKey, refresh) {
  const toggle = async () => {
    toggleKey(foldKey);
    await refresh();
    document.querySelector(`[data-fold="${foldKey}"]`)?.focus({ preventScroll: true });
  };
  return h('div', { class: 'proj-head' },
    h('button', { class: `cal-fold ${closed ? 'closed' : ''}`, type: 'button', 'aria-expanded': String(!closed), title: closed ? 'Déplier' : 'Replier', dataset: { fold: foldKey }, onclick: toggle },
      h('span', { class: 'cat-chev' }, icon('down')), project ? tile(project) : null,
      h('span', { class: 'cal-fold-name' }, project?.name || 'Sans projet'), h('span', { class: 'count' }, String(count))),
    project ? h('a', { class: 'icon-btn proj-open', href: `#/projects/${project.id}/taches`, title: 'Ouvrir les tâches du projet', 'aria-label': `Ouvrir les tâches de ${project.name}` }, icon('back')) : null);
}

export async function renderAllTasks(container, { header }) {
  const refresh = () => renderAllTasks(container, { header });
  const everyProject = await store.listProjects();
  const list = store.workProjects(everyProject); // sans les projets terminés ou abandonnés, ceux en pause à la fin
  const projects = new Map(list.map((p) => [p.id, p]));
  const all = await store.listTasks();
  const next = await store.nextSessions();
  const planCard = async (t) => { await plan(t); refresh(); };
  const tasks = all.filter((t) => !t.milestone && t.status !== 'done' && (!t.projectId || projects.has(t.projectId)));

  // Les tâches d'un même projet se suivent (ordre du classement), et dans un projet celles d'un même jalon.
  const place = new Map(list.map((p, i) => [p.id, i]));
  const msPlace = new Map(store.sortMilestones(all).map((m, i) => [m.id, i]));
  const at = (map, id) => map.get(id) ?? Infinity;
  const cmp = (x, y) => (x === y ? 0 : x < y ? -1 : 1);
  const byProject = (a, b) => cmp(at(place, a.projectId), at(place, b.projectId))
    || cmp(at(msPlace, a.milestoneId), at(msPlace, b.milestoneId)) || sortTasks(a, b);

  const inColumn = (c) => tasks.filter((t) => c.has(t, next));
  const count = (c) => String(inColumn(c).length);
  const tabs = h('div', { class: 'board-tabs segmented' }, ...ALL_COLUMNS.map((c) => h('button', {
    class: `tab-${c.key}${c.key === allCol ? ' active' : ''}${c.key === 'late' && tasks.some(isLate) ? ' has-late' : ''}`, 'aria-pressed': String(c.key === allCol), dataset: { key: c.key },
    onclick: () => {
      allCol = c.key;
      board.querySelectorAll('.col').forEach((el) => el.classList.toggle('show', el.dataset.key === allCol));
      tabs.querySelectorAll('button').forEach((b) => setPressed(b, b.dataset.key === allCol));
    },
  }, c.label, h('span', { class: 'count' }, count(c)))));

  const folded = readFold();
  const board = h('div', { class: 'board all-board' }, ...ALL_COLUMNS.map((c) => {
    const inCol = inColumn(c).sort(byProject);
    // Le nom du projet une seule fois, au-dessus de ses tâches ; le toucher les replie.
    const byKey = new Map();
    for (const t of inCol) {
      const key = t.projectId || 'none';
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(t);
    }
    const cards = [...byKey].flatMap(([key, group]) => {
      const closed = folded.has(allFoldKey(c.key, key));
      return [projectHead(projects.get(key), group.length, closed, allFoldKey(c.key, key), refresh),
        ...(closed ? [] : group.map((t) => taskCard(t, projects, { onChange: refresh, showProject: false, draggable: true, session: next.get(t.id), onPlan: planCard })))];
    });
    const col = h('section', { class: `col col-${c.key} ${c.key === allCol ? 'show' : ''}`, dataset: { key: c.key } },
      h('div', { class: 'col-head' }, h('h2', {}, c.label), h('span', { class: 'count' }, count(c))),
      cards.length || c.key !== 'late' ? h('div', { class: 'col-list' }, ...cards) : h('p', { class: 'muted small' }, 'Rien en retard.'),
      c.key === 'late' ? null : quickAdd(`all:${c.key}`, {
        label: `Ajouter une tâche dans ${c.label}`,
        projects: list,
        onAdd: async (fields) => {
          const key = allFoldKey(c.key, fields.projectId || 'none');
          if (readFold().has(key)) toggleKey(key); // la tâche ajoutée doit se voir
          const task = await addTask(fields);
          await refresh();
          if (c.key === 'planned') await planAdded(task, refresh);
        },
      }));
    col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('over'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('over'); });
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('over');
      const t = await store.getTask(e.dataTransfer.getData('text/plain'));
      if (!t || c.has(t, next)) return;
      if (c.key === 'late') { toast('Une tâche passe en retard toute seule quand son échéance est dépassée.'); return; }
      if (isLate(t) && (c.key === 'todo' || next.has(t.id))) { toast('Elle reste en retard tant que son échéance est passée : ouvre-la pour changer la date.', { duration: 5000 }); return; }
      await setStatus(t, c.key, next);
      refresh();
    });
    return col;
  }));

  shown = { container, refresh };
  mount(container, header(async () => { if (await taskSheet(null, {})) refresh(); }), tabs, board);
}

/* ---------- Ligne d'ajout : titre, puis date et statut en un toucher ---------- */

let lastProject = ''; // dernier projet choisi, gardé pour enchaîner les ajouts
const drafts = new Map(); // saisies en cours, pour qu'un redessin ne les efface pas

let pressing = false; // bouton de souris ou doigt appuyé
document.addEventListener('pointerdown', () => { pressing = true; }, true);
for (const type of ['pointerup', 'pointercancel', 'dragend']) document.addEventListener(type, () => { pressing = false; }, true);

// Vrai pendant une saisie ou un glisser : redessiner fermerait le calendrier ou le clavier du téléphone.
export const isEntering = () => pressing || !!document.activeElement?.closest('.quick') || !!document.querySelector('.task-card.dragging');

// projects : propose aussi le choix du projet (onglet Tâches).
function quickAdd(key, { label, withPlan, projects, onAdd }) {
  const draft = drafts.get(key) || { title: '', due: null, planned: false };
  const projectName = () => projects?.find((p) => p.id === lastProject)?.name || '';
  const today = store.todayISO();
  const presets = [['Aujourd’hui', today], ['Demain', addDays(today, 1)], ['Dans 7 jours', addDays(today, 7)]];
  const keep = () => { if (draft.title || draft.due || draft.planned) drafts.set(key, draft); else drafts.delete(key); };

  const input = h('input', { class: 'quick-add', placeholder: '+ Ajouter une tâche', 'aria-label': label, value: draft.title, enterkeyhint: 'done' });
  // Garder le curseur dans le titre : le clavier du téléphone reste ouvert.
  const chip = (text, onclick) => h('button', { class: 'quick-chip', type: 'button', onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault(), onclick: () => { onclick(); keep(); paint(); } }, text);
  const dayChips = presets.map(([text, iso]) => [chip(text, () => { draft.due = draft.due === iso ? null : iso; }), iso]);
  const date = h('input', { type: 'date', 'aria-label': 'Choisir une autre échéance' });
  const dateText = h('span', {});
  const dateChip = h('label', { class: 'quick-chip quick-date' }, dateText, date);
  date.addEventListener('click', () => { try { date.showPicker?.(); } catch { /* le navigateur ouvre son propre choix */ } });
  date.addEventListener('change', () => { draft.due = date.value || null; keep(); paint(); });
  const planChip = withPlan ? chip('Planifiée', () => { draft.planned = !draft.planned; }) : null;
  const projectText = h('span', { class: 'quick-project-name' });
  const projectSel = projects?.length ? h('select', { 'aria-label': 'Projet de la tâche', onchange: () => { lastProject = projectSel.value; paint(); } },
    h('option', { value: '' }, 'Sans projet'), ...projects.map((p) => h('option', { value: p.id }, p.name))) : null;
  const projectChip = projectSel ? h('label', { class: 'quick-chip quick-date' }, projectText, projectSel) : null;
  const add = h('button', { class: 'btn btn-primary quick-submit', type: 'button', onpointerdown: (e) => e.preventDefault(), onmousedown: (e) => e.preventDefault(), onclick: () => submit() }, 'Ajouter');
  const el = h('div', { class: 'quick', dataset: { quick: key } }, input,
    h('div', { class: 'quick-more' }, h('div', { class: 'quick-chips' }, projectChip, ...dayChips.map(([b]) => b), dateChip, planChip), add));

  const press = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); };
  function paint() {
    for (const [b, iso] of dayChips) press(b, draft.due === iso);
    const custom = !!draft.due && !presets.some(([, iso]) => iso === draft.due);
    dateChip.classList.toggle('on', custom);
    dateText.textContent = custom ? dayLabel(draft.due) : 'Date…';
    date.value = draft.due || '';
    if (planChip) press(planChip, draft.planned);
    if (projectChip) {
      projectText.textContent = projectName() || 'Projet…';
      projectSel.value = projectName() ? lastProject : '';
      projectChip.classList.toggle('on', !!projectName());
    }
    add.disabled = !draft.title.trim();
    el.classList.toggle('open', drafts.has(key) || el.contains(document.activeElement));
  }
  let busy = false;
  async function submit() {
    const title = draft.title.trim();
    if (!title || busy) return;
    busy = true;
    const fields = { title, due: draft.due };
    if (planChip) fields.planned = draft.planned;
    if (projects) fields.projectId = projectName() ? lastProject : null;
    input.focus({ preventScroll: true });
    drafts.delete(key);
    await onAdd(fields);
  }
  input.addEventListener('input', () => { draft.title = input.value; keep(); paint(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } });
  el.addEventListener('focusin', () => {
    const wasOpen = el.classList.contains('open');
    paint();
    if (!wasOpen) el.scrollIntoView({ block: 'nearest' }); // les boutons ne restent pas cachés sous la barre du bas
  });
  // Se refermer décale les cartes : attendre la fin du clic (ou du glisser) pour ne pas le faire rater.
  el.addEventListener('focusout', () => {
    if (!pressing) { setTimeout(paint, 60); return; }
    const end = new AbortController();
    const close = () => { end.abort(); setTimeout(paint, 60); };
    for (const type of ['pointerup', 'dragend']) document.addEventListener(type, close, { capture: true, signal: end.signal });
  });
  paint();
  return el;
}

// En-tête d'un jalon : losange, titre, date ; un clic ouvre le jalon.
function msMeta(m, list, tasks) {
  const d = store.milestoneDates(m, tasks);
  const done = list.filter((t) => t.status === 'done').length;
  const st = dueState({ due: d.due, status: d.open ? 'todo' : 'done' });
  return [
    d.due || d.start ? h('span', { class: `ms-date-chip ${st}` }, st === 'late' ? dueSign(st) : null, rangeLabel(d.start, d.due)) : null,
    list.length ? h('span', { class: 'count' }, `${done}/${list.length}`) : null,
  ];
}

function msHead(m, refresh, list, tasks) {
  return h('button', { class: `ms-group-head ${store.milestoneReached(m, tasks) ? 'reached' : ''}`, title: 'Ouvrir le jalon', onclick: async () => { if (await taskSheet(m)) refresh(); } },
    h('span', { class: 'msd' }, '◆'), h('span', { class: 'ms-name' }, m.title), ...msMeta(m, list, tasks));
}

// Vue par jalon : flèche pour replier, le jalon (un clic l'ouvre), ses dates, et son avancement.
function msListHead(c, list, { closed, toggleFold, refresh, tasks }) {
  const label = `${closed ? 'Déplier' : 'Replier'} « ${c.label} »`;
  return h('div', { class: 'ms-list-head' },
    h('button', { class: `gfold ${closed ? 'closed' : ''}`, type: 'button', title: closed ? 'Déplier' : 'Replier', 'aria-label': label, 'aria-expanded': String(!closed), onclick: toggleFold }, icon('down')),
    c.ms ? msHead(c.ms, refresh, list, tasks)
      : h('div', { class: 'ms-group-head plain' }, h('span', { class: 'ms-name' }, c.label), h('span', { class: 'count' }, `${list.filter((t) => t.status === 'done').length}/${list.length}`)));
}

export function progressBar(pct, project) {
  const bar = h('span', { class: 'progress' }, h('span', { class: 'progress-fill' }));
  bar.firstChild.style.width = `${pct}%`;
  if (project) bar.style.setProperty('--pc', store.projectColor(project));
  return bar;
}

