// Données de l'application : notes, projets et fichiers joints.
// Chaque objet porte un identifiant unique, une date de modification et un
// indicateur de suppression : c'est ce qui permet la synchronisation sans
// perte entre appareils.
import * as db from './db.js';
import * as lock from './lock.js';

export const bus = new EventTarget();

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function deviceId() {
  let row = await db.get('meta', 'deviceId');
  if (!row) {
    row = { key: 'deviceId', value: uid() };
    await db.put('meta', row);
  }
  return row.value;
}

export function changed(type, id) {
  bus.dispatchEvent(new CustomEvent('change', { detail: { type, id } }));
}

/* ---------- Notes ---------- */

export const TEXTUAL = ['text', 'check', 'h1', 'h2', 'h3'];

export function newBlock(type = 'text', extra = {}) {
  return { id: uid(), type, text: '', ...extra };
}

export async function createNote(fields = {}) {
  const now = Date.now();
  const note = {
    id: uid(),
    title: '',
    blocks: [newBlock('text')],
    pinned: false,
    projectId: null,
    taskId: null,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    device: await deviceId(),
    ...fields,
  };
  await db.put('notes', note);
  changed('note', note.id);
  return note;
}

// Note brute (contenu chiffré si elle est verrouillée).
export async function getNote(id) {
  const n = await db.get('notes', id);
  return n && !n.deleted ? n : null;
}

// Ouvre le contenu d'une note verrouillée (le verrou doit être ouvert).
export async function openLocked(note) {
  if (!note.locked) return note;
  note.blocks = note.sealed ? await lock.open(note.sealed) : [newBlock('text')];
  return note;
}

async function liveProjectIds() {
  const projects = await db.getAll('projects');
  return new Set(projects.filter((p) => !p.deleted).map((p) => p.id));
}

const sortNotes = (a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt);

// Sans projet : les notes libres. Avec un projet : ses notes, la note principale d'abord.
export async function listNotes({ projectId, all = false } = {}) {
  const notes = (await db.getAll('notes')).filter((n) => !n.deleted);
  if (all) return notes.sort(sortNotes);
  const live = await liveProjectIds();
  if (projectId) {
    return notes
      .filter((n) => n.projectId === projectId)
      .sort((a, b) => ((b.role === 'main') - (a.role === 'main')) || sortNotes(a, b));
  }
  return notes.filter((n) => !n.projectId || !live.has(n.projectId)).sort(sortNotes);
}

export async function saveNote(note) {
  note.updatedAt = Date.now();
  note.device = await deviceId();
  const rec = { ...note };
  if (note.locked) {
    rec.sealed = await lock.seal(note.blocks);
    rec.blocks = [];
  } else {
    delete rec.sealed;
  }
  await db.put('notes', rec);
  changed('note', note.id);
  await syncFileLocks(note);
  await syncNoteTasks(note);
  return note;
}

export async function deleteNote(id) {
  const note = await db.get('notes', id);
  if (!note) return;
  note.deleted = true;
  note.updatedAt = Date.now();
  note.blocks = [];
  delete note.sealed;
  await db.put('notes', note);
  changed('note', id);
  await syncNoteTasks(note);
}

export function isEmptyNote(note) {
  if (note.title.trim() || note.locked) return false;
  return note.blocks.every((b) => TEXTUAL.includes(b.type) && !b.text.trim());
}

export function noteText(note) {
  return note.blocks
    .filter((b) => TEXTUAL.includes(b.type))
    .map((b) => b.text)
    .join('\n');
}

export function noteTitle(note) {
  if (note.title.trim()) return note.title.trim();
  if (note.locked) return 'Note verrouillée';
  const first = noteText(note).split('\n').find((l) => l.trim());
  return first ? first.trim() : 'Nouvelle note';
}

export function noteExcerpt(note) {
  if (note.locked) return 'Contenu verrouillé';
  const lines = noteText(note).split('\n').map((l) => l.trim()).filter(Boolean);
  if (!note.title.trim()) lines.shift();
  return lines.join(' ').slice(0, 220);
}

export function noteStats(note) {
  const checks = note.blocks.filter((b) => b.type === 'check');
  return {
    checks: checks.length,
    checked: checks.filter((b) => b.checked).length,
    images: note.blocks.filter((b) => b.type === 'image').length,
    files: note.blocks.filter((b) => b.type === 'file').length,
  };
}

/* ---------- Projets ---------- */

export const PROJECT_COLORS = [
  { key: 'ivoire', label: 'Ivoire', value: '#EDE8DA' },
  { key: 'rouge', label: 'Rouge', value: '#F0645A' },
  { key: 'orange', label: 'Orange', value: '#F59E4B' },
  { key: 'ambre', label: 'Ambre', value: '#E5B84B' },
  { key: 'vert', label: 'Vert', value: '#6CC58E' },
  { key: 'menthe', label: 'Menthe', value: '#4FC7B5' },
  { key: 'bleu', label: 'Bleu', value: '#5AA2F0' },
  { key: 'indigo', label: 'Indigo', value: '#8A8CF0' },
  { key: 'violet', label: 'Violet', value: '#B98AF0' },
  { key: 'rose', label: 'Rose', value: '#F07AA8' },
  { key: 'gris', label: 'Gris', value: '#A6A6AE' },
];

export function projectColor(project) {
  return (PROJECT_COLORS.find((c) => c.key === project?.color) || PROJECT_COLORS[0]).value;
}

export async function createProject(fields = {}) {
  const now = Date.now();
  const project = {
    id: uid(),
    name: 'Nouveau projet',
    color: 'ambre',
    icon: 'sunrise',
    state: 'depart',
    createdAt: now,
    updatedAt: now,
    deleted: false,
    device: await deviceId(),
    ...fields,
  };
  await db.put('projects', project);
  changed('project', project.id);
  return project;
}

export async function getProject(id) {
  const p = await db.get('projects', id);
  return p && !p.deleted ? p : null;
}

// Classement : rang 1 en premier ; les projets pas encore classés viennent après.
export async function listProjects() {
  const projects = (await db.getAll('projects')).filter((p) => !p.deleted);
  return projects.sort((a, b) => ((a.rank ?? 1e9) - (b.rank ?? 1e9)) || (b.createdAt || 0) - (a.createdAt || 0));
}

// Fait monter un projet d'une place parmi ceux du même état (l'onglet Projets les
// range par état). Déjà premier de son état, il monte d'une place au classement
// général. Renvoie sa nouvelle place (0 = premier).
export async function promoteProject(id) {
  const list = await listProjects();
  const i = list.findIndex((p) => p.id === id);
  if (i <= 0) return i;
  const { key } = projectState(list[i]);
  let to = i - 1;
  while (to >= 0 && projectState(list[to]).key !== key) to -= 1;
  if (to < 0) to = i - 1;
  list.splice(to, 0, ...list.splice(i, 1));
  await setRanking(list.map((p) => p.id));
  return to;
}

// Enregistre un classement complet (sert aussi à annuler un changement).
export async function setRanking(ids) {
  for (const [k, id] of ids.entries()) {
    const p = await getProject(id);
    if (p && p.rank !== k + 1) { p.rank = k + 1; await saveProject(p); }
  }
}

export const PROJECT_STATES = [
  { key: 'depart', label: 'Départ', color: '#A6A6AE' },
  { key: 'encours', label: 'En cours', color: '#5AA2F0' },
  { key: 'pause', label: 'En pause', color: '#E5B84B' },
  { key: 'bloque', label: 'Bloqué', color: '#F0645A' },
  { key: 'termine', label: 'Terminé', color: '#6CC58E' },
  { key: 'abandonne', label: 'Abandonné', color: '#6b6b72' },
];
// Les projets créés avant les états sont considérés « En cours ».
export function projectState(project) {
  return PROJECT_STATES.find((s) => s.key === (project?.state || 'encours')) || PROJECT_STATES[1];
}

// Un projet terminé ou abandonné ne compte plus dans les listes de travail ; un projet en pause passe après les autres.
export const isClosed = (project) => ['termine', 'abandonne'].includes(projectState(project).key);
export function workProjects(projects) {
  const open = projects.filter((p) => !isClosed(p));
  const paused = (p) => projectState(p).key === 'pause';
  return [...open.filter((p) => !paused(p)), ...open.filter(paused)];
}

// Ordre des sections de l'onglet Projets : ce qui demande de l'attention d'abord.
const STATE_ORDER = ['encours', 'bloque', 'depart', 'pause', 'termine', 'abandonne'];
export function projectsByState(projects) {
  return STATE_ORDER
    .map((key) => ({ state: PROJECT_STATES.find((s) => s.key === key), projects: projects.filter((p) => projectState(p).key === key) }))
    .filter((g) => g.projects.length);
}

// Seuls les projets prioritaires s'affichent dans la barre de gauche. Les projets
// créés avant la priorité sont prioritaires, pour que rien ne disparaisse.
export function isPriority(project) {
  return project?.priority !== false;
}

export async function setProjectPriority(id, priority) {
  const project = await getProject(id);
  if (!project) return null;
  project.priority = priority;
  return saveProject(project);
}

export async function saveProject(project) {
  project.updatedAt = Date.now();
  project.device = await deviceId();
  await db.put('projects', project);
  changed('project', project.id);
  return project;
}

// Supprime le projet ; ses notes reviennent dans Notes, rien n'est perdu.
export async function deleteProject(id) {
  const project = await db.get('projects', id);
  if (!project) return;
  for (const n of await listNotes({ projectId: id })) {
    const raw = await db.get('notes', n.id);
    raw.projectId = null;
    delete raw.role;
    raw.updatedAt = Date.now();
    await db.put('notes', raw);
  }
  project.deleted = true;
  project.updatedAt = Date.now();
  await db.put('projects', project);
  changed('project', id);
}

/* ---------- Tâches ---------- */

export const TASK_STATUSES = [
  { key: 'todo', label: 'À faire' },
  { key: 'planned', label: 'Planifiée' },
  { key: 'done', label: 'Fait' },
];

// Seuls « todo » et « done » sont enregistrés sur la tâche. « planned » se déduit du Calendrier :
// la tâche est dans une session à venir (next : voir nextSessions).
export function taskStatus(task, next) {
  if (task.status === 'done') return 'done';
  return !task.milestone && next.has(task.id) ? 'planned' : 'todo';
}

// L'ancien statut « En cours » (doing), encore présent dans les données, se lit « À faire ».
const readTask = (t) => (t.status === 'doing' ? { ...t, status: 'todo' } : t);

// Date du jour au format AAAA-MM-JJ (heure locale).
export function todayISO(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

export async function createTask(fields = {}) {
  const now = Date.now();
  const task = {
    id: uid(),
    title: '',
    projectId: null,
    status: 'todo',
    start: null,
    due: null,
    notes: '',
    order: now,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    device: await deviceId(),
    ...fields,
  };
  if (task.status === 'done') task.doneAt = now;
  await db.put('tasks', task);
  changed('task', task.id);
  return task;
}

// Ajoute une tâche. Dans un projet, elle s'écrit aussi dans la note principale, en
// case à cocher liée. Renvoie { task, note } : « linked », « none » (pas de note
// principale), « locked » (note verrouillée) ou null (sans projet, ou jalon).
export async function addTask(fields) {
  if (!fields.projectId || fields.milestone) return { task: await createTask(fields), note: null };
  const main = (await db.getAll('notes')).find((n) => !n.deleted && n.projectId === fields.projectId && n.role === 'main');
  if (!main || main.locked) return { task: await createTask(fields), note: main ? 'locked' : 'none' };

  const block = newBlock('check', { text: fields.title, checked: fields.status === 'done' });
  if (fields.start) block.start = fields.start;
  if (fields.due) block.due = fields.due;
  if ((fields.categoryId || null) !== (main.categoryId || null) && fields.categoryId) block.categoryId = fields.categoryId;
  const blocks = [...(main.blocks || [])];
  blocks.splice(taskPlace(blocks, fields.milestoneId, block), 0, block);
  main.blocks = blocks;
  main.updatedAt = Date.now();
  main.device = await deviceId();
  await db.put('notes', main);
  changed('note', main.id);
  await syncNoteTasks(main);
  const task = await getTask(noteTaskId(block.id));
  if (fields.notes) {
    task.notes = fields.notes;
    await saveTask(task);
  }
  return { task, note: 'linked' };
}

// Où écrire la case : sous le titre de son jalon, ou avant le premier titre si elle
// n'en a pas (sous un titre, elle appartiendrait à ce jalon).
function taskPlace(blocks, msId, block) {
  const head = msId ? blocks.findIndex((b) => b.type === 'h1' && milestoneId(b.id) === msId) : -1;
  if (msId && head < 0) block.milestoneId = msId; // jalon créé à la main, sans titre dans la note
  const next = blocks.findIndex((b, i) => i > head && b.type === 'h1');
  const end = next < 0 ? blocks.length : next;
  for (let i = end - 1; i > head; i -= 1) if (blocks[i].type === 'check') return i + 1;
  let at = end;
  while (at - 1 > head && blocks[at - 1].type === 'text' && !blocks[at - 1].text.trim()) at -= 1;
  return at;
}

export async function getTask(id) {
  const t = await db.get('tasks', id);
  return t && !t.deleted ? readTask(t) : null;
}

// Tâches vivantes ; projectId : undefined = toutes, null = sans projet.
export async function listTasks({ projectId } = {}) {
  const alive = new Set((await db.getAll('projects')).filter((p) => !p.deleted).map((p) => p.id));
  let tasks = (await db.getAll('tasks')).filter((t) => !t.deleted).map(readTask);
  for (const t of tasks) if (t.projectId && !alive.has(t.projectId)) t.projectId = null;
  if (projectId !== undefined) tasks = tasks.filter((t) => (t.projectId || null) === projectId);
  return tasks.sort((a, b) => (a.order || 0) - (b.order || 0));
}

/* ----- Cases à cocher des notes = tâches ----- */
// Une case à cocher devient une tâche quand la note est dans un projet, ou
// quand on lui donne une date. La note reste la référence : texte, case cochée
// et dates. Les notes verrouillées ne créent pas de tâches (elles resteraient
// lisibles en dehors du verrou).
const noteTaskId = (blockId) => `chk-${blockId}`;

function isTaskBlock(note, b) {
  return b.type === 'check' && b.text.trim() && (note.projectId || b.start || b.due);
}

// Titres de niveau 1 de la note principale d'un projet = jalons.
function isMilestoneBlock(note, b) {
  return b.type === 'h1' && b.text.trim() && note.projectId && note.role === 'main';
}
export const milestoneId = (blockId) => `ms-${blockId}`;

// Une tâche liée à un titre de la note principale : son jalon est imposé par la note.
export function milestoneFromNote(task) {
  return !!(task.noteId && task.mainNote && !task.milestone);
}

// Jalons d'une liste de tâches, dans l'ordre : numéro du titre, puis date.
export function sortMilestones(list) {
  const num = (t) => { const m = /^(\d+)\./.exec(t.title || ''); return m ? Number(m[1]) : Infinity; };
  return list.filter((t) => t.milestone).sort((a, b) => (num(a) - num(b))
    || (a.due || a.start || '9999').localeCompare(b.due || b.start || '9999')
    || (a.title || '').localeCompare(b.title || ''));
}

// Un jalon marqué « Fait » n'est vraiment atteint que si toutes ses tâches le
// sont : des tâches ajoutées ensuite sous ce jalon le rouvrent à l'affichage.
export function milestoneReached(milestone, tasks) {
  return milestone.status === 'done'
    && !tasks.some((t) => !t.milestone && t.milestoneId === milestone.id && t.status !== 'done');
}

// Dates d'un jalon : du début de sa première tâche à la fin de sa dernière
// (auto). Sa propre date ne sert que tant qu'aucune de ses tâches n'est datée.
export function milestoneDates(milestone, tasks) {
  const kids = tasks.filter((t) => !t.milestone && t.milestoneId === milestone.id);
  const days = kids.flatMap((t) => [t.start, t.due]).filter(Boolean).sort();
  if (days.length) return { start: days[0], due: days[days.length - 1], auto: true, open: kids.some((t) => t.status !== 'done') };
  return { start: milestone.start || null, due: milestone.due || null, auto: false, open: milestone.status !== 'done' };
}

// Une fois : relie les cases à cocher déjà présentes à leur jalon.
export async function linkExistingMilestones() {
  if (await db.get('meta', 'msLinked')) return;
  for (const n of await db.getAll('notes')) {
    if (!n.deleted && !n.locked && n.projectId && n.role === 'main') await syncNoteTasks(n);
  }
  await db.put('meta', { key: 'msLinked', value: true });
}

export async function syncNoteTasks(note) {
  const live = !note.deleted && !note.locked;
  const wanted = new Map();
  const msNum = new Map();
  // Dans la note principale, une case à cocher appartient au jalon (titre de
  // niveau 1) qui la précède.
  const msOf = new Map();
  const isMain = note.role === 'main' && !!note.projectId;
  if (live) {
    let n = 0;
    let curMs = null;
    for (const b of note.blocks || []) {
      if (b.type === 'h1') { n += 1; curMs = isMilestoneBlock(note, b) ? milestoneId(b.id) : null; }
      if (isTaskBlock(note, b)) { wanted.set(noteTaskId(b.id), b); msOf.set(b.id, curMs); }
      else if (isMilestoneBlock(note, b)) { wanted.set(milestoneId(b.id), b); msNum.set(b.id, n); }
    }
  }
  const existing = (await db.getAll('tasks')).filter((t) => t.noteId === note.id && !t.deleted);
  for (const t of existing) {
    if (!wanted.has(t.id)) await db.put('tasks', { id: t.id, deleted: true, updatedAt: Date.now(), device: await deviceId() });
  }
  const dev = await deviceId();
  let order = Date.now();
  for (const [id, b] of wanted) {
    const cur = await db.get('tasks', id);
    const ms = b.type === 'h1';
    const doneFlag = ms ? b.done : b.checked;
    const status = doneFlag ? 'done' : 'todo';
    const next = {
      ...(cur && !cur.deleted ? cur : { id, createdAt: Date.now(), order: order++, notes: '' }),
      title: ms ? `${msNum.get(b.id)}. ${b.text.trim()}` : b.text.trim(), status,
      start: ms ? null : b.start || null, due: ms ? b.due || b.start || null : b.due || null,
      milestone: ms, categoryId: (!ms && isMain && b.categoryId) || note.categoryId || null, mainNote: isMain || undefined,
      projectId: note.projectId || null, noteId: note.id, blockId: b.id, deleted: false,
    };
    if (ms) next.milestoneId = null;
    else if (isMain) next.milestoneId = msOf.get(b.id) || b.milestoneId || null;
    else if (cur && !cur.deleted && cur.projectId !== next.projectId) next.milestoneId = null;
    if (status === 'done' && !next.doneAt) next.doneAt = Date.now();
    if (status !== 'done') delete next.doneAt;
    const same = cur && !cur.deleted && ['title', 'status', 'start', 'due', 'projectId', 'categoryId', 'milestone', 'milestoneId', 'mainNote'].every((k) => (cur[k] ?? null) === (next[k] ?? null));
    if (same) continue;
    next.updatedAt = Date.now();
    next.device = dev;
    await db.put('tasks', next);
  }
  changed('task', null);
}

// Une tâche liée à une note, modifiée depuis son projet ou le Calendrier : on reporte
// le changement dans la note.
async function pushTaskToNote(task, removed = false) {
  if (!task.noteId) return;
  const raw = await db.get('notes', task.noteId);
  if (!raw || raw.deleted || raw.locked) return;
  const b = (raw.blocks || []).find((x) => x.id === task.blockId);
  if (!b) return;
  if (removed && b.type === 'h1') {
    delete b.due;
    delete b.done;
  } else if (removed) {
    raw.blocks = raw.blocks.filter((x) => x.id !== b.id);
    if (!raw.blocks.length) raw.blocks.push(newBlock('text'));
  } else if (b.type === 'h1') {
    // Jalon : on reporte la date et l'état ; le titre garde son numéro automatique.
    const text = task.title.replace(/^\d+\.\s*/, '');
    const due = task.due || task.start || null;
    const done = task.status === 'done';
    if (b.text === text && !!b.done === done && (b.due || null) === due) return;
    b.text = text;
    if (done) b.done = true; else delete b.done;
    if (due) b.due = due; else delete b.due;
    delete b.start;
  } else {
    const checked = task.status === 'done';
    // Dans la note principale, une tâche peut avoir sa propre catégorie.
    const ownCat = raw.role === 'main' && task.categoryId && task.categoryId !== raw.categoryId ? task.categoryId : null;
    if (b.text === task.title && !!b.checked === checked && (b.start || null) === (task.start || null) && (b.due || null) === (task.due || null)
      && (b.categoryId || null) === ownCat) return;
    b.text = task.title;
    if (ownCat) b.categoryId = ownCat; else delete b.categoryId;
    b.checked = checked;
    if (task.start) b.start = task.start; else delete b.start;
    if (task.due) b.due = task.due; else delete b.due;
  }
  raw.updatedAt = Date.now();
  raw.device = await deviceId();
  await db.put('notes', raw);
  changed('note', raw.id);
}

export async function saveTask(task) {
  await pushTaskToNote(task);
  const prev = await db.get('tasks', task.id);
  if (task.status === 'done' && prev?.status !== 'done') task.doneAt = Date.now();
  if (task.status !== 'done') delete task.doneAt;
  task.updatedAt = Date.now();
  task.device = await deviceId();
  await db.put('tasks', task);
  changed('task', task.id);
  return task;
}

export async function deleteTask(id) {
  const task = await db.get('tasks', id);
  if (!task) return;
  await pushTaskToNote(task, true);
  await db.put('tasks', { id, deleted: true, updatedAt: Date.now(), device: await deviceId() });
  changed('task', id);
}

/* ---------- Sessions de travail (Calendrier) ---------- */
// { date: 'AAAA-MM-JJ', start: 'HH:MM' ou '' sans horaire, minutes (0 sans durée), title, taskIds } : les tâches sont
// citées par leur identifiant, une tâche supprimée disparaît donc de l'affichage.

export async function listSessions() {
  return (await db.getAll('sessions')).filter((s) => !s.deleted)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || (a.createdAt || 0) - (b.createdAt || 0));
}

// Passée à sa fin ; sans horaire ou sans durée, une fois le jour fini.
export function isPastSession(s) {
  const [y, m, d] = s.date.split('-').map(Number);
  const [hh, mm] = (s.start && s.minutes ? s.start : '24:00').split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm + (s.start ? s.minutes : 0)) < new Date();
}

// Prochaine session de chaque tâche. Une session passée ne compte plus : la tâche est de nouveau à planifier.
export async function nextSessions() {
  const next = new Map();
  for (const s of await listSessions()) if (!isPastSession(s)) for (const id of s.taskIds) if (!next.has(id)) next.set(id, s);
  return next;
}

export async function getSession(id) {
  const s = await db.get('sessions', id);
  return s && !s.deleted ? s : null;
}

async function putSession(session) {
  session.updatedAt = Date.now();
  session.device = await deviceId();
  await db.put('sessions', session);
  changed('session', session.id);
  return session;
}

export async function createSession(fields) {
  return putSession({ id: uid(), title: '', taskIds: [], createdAt: Date.now(), deleted: false, ...fields });
}

export async function updateSession(id, fields) {
  const session = await getSession(id);
  return session ? putSession({ ...session, ...fields }) : null;
}

export async function deleteSession(id) {
  await putSession({ id, deleted: true });
}

export async function restoreSession(session) {
  return putSession({ ...session, deleted: false });
}

// Avancement d'un projet : part des tâches terminées.
export function progress(all) {
  const tasks = all.filter((t) => !t.milestone); // les jalons ne comptent pas dans le %
  if (!tasks.length) return null;
  const done = tasks.filter((t) => t.status === 'done').length;
  return { done, total: tasks.length, pct: Math.round((done / tasks.length) * 100) };
}

// Rattache une note à un projet (ou la détache avec null), sans toucher à son contenu.
export async function moveNote(noteId, projectId, role = null) {
  const raw = await db.get('notes', noteId);
  if (!raw) return;
  raw.projectId = projectId;
  if (role) raw.role = role;
  else delete raw.role;
  raw.updatedAt = Date.now();
  raw.device = await deviceId();
  await db.put('notes', raw);
  changed('note', noteId);
  if (!raw.locked) await syncNoteTasks(raw);
}

// Catégorie d'une note dans son projet (null = sans catégorie).
export async function setNoteCategory(noteId, categoryId) {
  const raw = await db.get('notes', noteId);
  if (!raw) return;
  if (categoryId) raw.categoryId = categoryId;
  else delete raw.categoryId;
  raw.updatedAt = Date.now();
  raw.device = await deviceId();
  await db.put('notes', raw);
  changed('note', noteId);
  if (!raw.locked) await syncNoteTasks(raw);
}

export async function noteToProject(note) {
  const project = await createProject({ name: noteTitle(note) });
  await moveNote(note.id, project.id, 'main');
  note.projectId = project.id;
  note.role = 'main';
  return project;
}

/* ---------- Fichiers ---------- */

export async function saveFile(blob, name, mime, id = uid()) {
  const now = Date.now();
  const file = {
    id,
    blob,
    name: name || 'fichier',
    mime: mime || blob.type || 'application/octet-stream',
    size: blob.size,
    createdAt: now,
    updatedAt: now,
    deleted: false,
  };
  await db.put('files', file);
  changed('file', file.id);
  return file;
}

// Photos et fichiers d'une note verrouillée : chiffrés sur l'appareil avec le
// mot de passe des notes verrouillées (nom compris), comme le texte.
const fileIds = (blocks) => (blocks || []).filter((b) => b.fileId).map((b) => b.fileId);

async function sealFile(id) {
  const f = await db.get('files', id);
  if (!f || f.sealed || !f.blob || f.deleted || !lock.isUnlocked()) return;
  const now = Date.now();
  const bytes = await lock.sealBytes(new Uint8Array(await f.blob.arrayBuffer()));
  const info = await lock.seal({ name: f.name, mime: f.mime });
  const cur = await db.get('files', id);
  if (!cur || cur.sealed || cur.updatedAt !== f.updatedAt) return;
  await db.put('files', {
    ...cur, blob: new Blob([bytes], { type: 'application/octet-stream' }), sealed: true, info,
    name: 'fichier', mime: 'application/octet-stream', blobRev: now, uploaded: false, updatedAt: now,
  });
  changed('file', id);
}

async function unsealFile(id) {
  const f = await db.get('files', id);
  if (!f || !f.sealed || !f.blob || f.deleted || !lock.isUnlocked()) return;
  const now = Date.now();
  const info = await lock.open(f.info);
  const bytes = await lock.openBytes(new Uint8Array(await f.blob.arrayBuffer()));
  const cur = await db.get('files', id);
  if (!cur || !cur.sealed || cur.updatedAt !== f.updatedAt) return;
  const { info: _i, ...rest } = cur;
  await db.put('files', {
    ...rest, blob: new Blob([bytes], { type: info.mime }), sealed: false,
    name: info.name, mime: info.mime, blobRev: now, uploaded: false, updatedAt: now,
  });
  changed('file', id);
}

async function syncFileLocks(note) {
  for (const id of fileIds(note.blocks)) {
    try {
      if (note.locked) await sealFile(id);
      else await unsealFile(id);
    } catch (err) {
      console.warn('fichier', id, err);
    }
  }
}

// Rattrapage : chiffre les photos des notes verrouillées avant cette version.
export async function sealLockedFiles() {
  if (!lock.isUnlocked()) return;
  for (const n of await db.getAll('notes')) {
    if (!n.locked || !n.sealed || n.deleted) continue;
    try {
      await syncFileLocks({ locked: true, blocks: await lock.open(n.sealed) });
    } catch (err) {
      console.warn('note', n.id, err);
    }
  }
}

export async function getFile(id) {
  const f = await db.get('files', id);
  if (!f || !f.blob) return null;
  if (!f.sealed) return f;
  if (!lock.isUnlocked()) return null;
  try {
    const info = await lock.open(f.info);
    const bytes = await lock.openBytes(new Uint8Array(await f.blob.arrayBuffer()));
    return { ...f, name: info.name, mime: info.mime, blob: new Blob([bytes], { type: info.mime }) };
  } catch {
    return null;
  }
}

const urlCache = new Map();
export async function fileURL(id) {
  const raw = await db.get('files', id);
  if (!raw) return null;
  const cacheKey = `${id}:${raw.blobRev || 0}`;
  if (urlCache.has(cacheKey)) return urlCache.get(cacheKey).url;
  const f = await getFile(id);
  if (!f) return null;
  const url = URL.createObjectURL(f.blob);
  urlCache.set(cacheKey, { url, sealed: !!raw.sealed });
  return url;
}

// Au verrouillage, on oublie les photos déchiffrées ; au déverrouillage, rattrapage.
lock.lockBus.addEventListener('change', () => {
  if (lock.isUnlocked()) {
    sealLockedFiles();
    return;
  }
  for (const [k, v] of urlCache) {
    if (v.sealed) {
      URL.revokeObjectURL(v.url);
      urlCache.delete(k);
    }
  }
});
