// Tâches : libellés de dates, retards et fiche d'une tâche ou d'un jalon. Une tâche n'a pas d'échéance :
// ce sont ses sessions, dans le Calendrier, qui disent quand elle est prévue.
import { h, icon, toast, confirmSheet, closeOutside, openDialog, setPressed } from './util.js';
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

// État de la date d'un jalon encore ouvert : 'late', 'today' ou ''.
export function dueState(iso) {
  const today = store.todayISO();
  return iso < today ? 'late' : iso === today ? 'today' : '';
}

// Tâches en retard à montrer, la plus ancienne d'abord : leur dernière session est passée et elles ne sont
// pas faites. Sans les jalons ni les projets terminés ou abandonnés. spans : voir store.sessionSpans.
export function lateTasks(tasks, projects, spans) {
  const open = new Set(store.workProjects(projects).map((p) => p.id));
  const today = store.todayISO();
  const last = (t) => spans.get(t.id)?.due || today;
  return tasks.filter((t) => !t.milestone && t.status !== 'done' && last(t) < today && (!t.projectId || open.has(t.projectId)))
    .sort((a, b) => last(a).localeCompare(last(b)) || (a.order || 0) - (b.order || 0));
}

// Signe de la charte devant une date : « × » en retard, « ! » aujourd'hui. Jamais la couleur seule.
export function dueSign(state) {
  if (state !== 'late' && state !== 'today') return null;
  const late = state === 'late';
  return [h('span', { class: 'due-sign', 'aria-hidden': 'true' }, late ? '×' : '!'), late ? h('span', { class: 'sr-only' }, 'En retard : ') : null];
}

/* ---------- Statut ---------- */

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

export const sessionLabel = (s) => `${dayLabel(s.date)}${s.start ? ` à ${s.start}` : ''}`;

// Propose une session pour la tâche. Renvoie true si elle a été planifiée.
const plan = (task) => planTask(task, { date: store.todayISO(), projectId: task.projectId });

// Donne à une tâche le statut choisi : « Planifiée » demande une session, « À faire » retire de celles à venir.
async function setStatus(task, status, next) {
  if (status === 'planned' && !next.has(task.id) && !await plan(task)) return false;
  const stored = status === 'done' ? 'done' : 'todo';
  if (task.status !== stored) { task.status = stored; await store.saveTask(task); }
  if (status === 'todo' && next.has(task.id)) await unplanTask(task);
  return true;
}

// Une case de la note principale peut avoir sa propre catégorie ; ailleurs, elle suit sa note.
const catFromNote = (t) => !!t.noteId && !(t.mainNote && !t.milestone);

// Ajoute une tâche ; dans un projet, elle va aussi dans la note principale.
async function addTask(fields) {
  const { task, note } = await store.addTask(fields);
  if (note === 'locked') toast('Tâche ajoutée, mais pas dans la note principale : elle est verrouillée.', { duration: 5000 });
  if (note === 'none') toast('Tâche ajoutée. Ce projet n’a pas de note principale où l’écrire.', { duration: 5000 });
  return task;
}

/* ---------- Fenêtre d'édition ---------- */

// Sans tâche, en crée une. Renvoie true si quelque chose a changé.
export function taskSheet(task = null, defaults = {}) {
  return new Promise(async (resolve) => {
    const isNew = !task;
    const t = task ? { ...task } : { title: '', status: 'todo', projectId: null, notes: '', ...defaults };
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
    const due = h('input', { class: 'field', type: 'date', value: t.due || t.start || '' }); // jalon seulement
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
    // Seul un jalon a une date ; celle d'une tâche vient de ses sessions.
    const dateRow = h('label', { class: 'stack-tight' }, h('span', { class: 'section-label' }, 'Date'), due);
    const paintDates = () => { dateRow.hidden = !milestone.checked; };
    milestone.addEventListener('change', paintDates);
    milestone.addEventListener('change', paintStatus);
    const notes = h('textarea', { class: 'field', rows: '3', placeholder: 'Description, liens…' });
    notes.value = t.notes || '';
    const err = h('p', { class: 'form-error', hidden: true });

    const close = (v) => { overlay.remove(); resolve(v); };
    const submit = async (e) => {
      e.preventDefault();
      if (!title.value.trim()) { title.focus(); return; }
      if (milestone.checked && !fromHeading && !due.value) {
        err.textContent = 'Un jalon a besoin d’une date.';
        err.hidden = false;
        return;
      }
      const fields = { title: title.value.trim(), projectId: project.value || null, status: status === 'done' ? 'done' : 'todo', notes: notes.value.trim(), milestone: milestone.checked, categoryId: (!catWrap.hidden && category.value) || null };
      if (milestone.checked) Object.assign(fields, { start: null, due: due.value || null });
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

export function progressBar(pct, project) {
  const bar = h('span', { class: 'progress' }, h('span', { class: 'progress-fill' }));
  bar.firstChild.style.width = `${pct}%`;
  if (project) bar.style.setProperty('--pc', store.projectColor(project));
  return bar;
}

