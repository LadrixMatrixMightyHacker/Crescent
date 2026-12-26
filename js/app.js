// Crescent : structure de l'application, navigation et écrans.
import { h, icon, longDate, shortDate, formatSize, debounce, toast, choiceSheet, confirmSheet, passwordSheet, openMenu, medal, closeOutside, openDialog, isDialogOpen, setPressed } from './util.js';
import { exportNotes, exportEverything, FORMATS, restoreBackup, lastBackup } from './export.js';
import * as store from './store.js';
import * as lock from './lock.js';
import { createEditor } from './editor.js';
import { PROJECT_ICONS, projectIconSVG } from './projicons.js';
import * as sync from './sync.js';
import * as archive from './archive.js';
import { renderBoard, renderAllTasks, taskSheet, progressBar, isEntering, dueState, dayLabel } from './tasks.js';
import { renderCalendar, newSession, isDraggingSession } from './calendar.js';
import { renderGantt, exitGanttFull, isDraggingBar } from './gantt.js';

export const APP_VERSION = '1.7.0';

const NAV = [
  { name: 'notes', label: 'Notes', icon: 'notes' },
  { name: 'tasks', label: 'Tâches', icon: 'tasks' },
  { name: 'projects', label: 'Projets', icon: 'projects' },
  { name: 'calendar', label: 'Calendrier', icon: 'today' },
];

/* ---------- Squelette ---------- */

const main = h('main', { class: 'main', id: 'main' });
const lateCount = h('span', { class: 'late-count' }); // seul chiffre de la barre : ce qui est en retard
const sidebarProjects = h('div', { class: 'side-projects' });
const syncLine = h('div', { class: 'sync-line' });
const syncAlert = h('a', { class: 'sync-alert', href: '#/settings', hidden: true }); // téléphone, en haut des Notes
const archiveLine = h('a', { href: '#/settings', class: 'sync-line' });
const offlinePill = h('div', { class: 'offline-pill', hidden: navigator.onLine }, 'Hors connexion · tout reste enregistré ici');

function navLink(item, extra) {
  return h('a', { href: `#/${item.name}`, class: 'nav-link', dataset: { route: item.name } },
    icon(item.icon), h('span', { class: 'label' }, item.label), extra);
}

const sidebar = h('aside', { class: 'sidebar' },
  h('div', { class: 'brand' }, icon('logo', 'brand-icon'), h('span', {}, 'crescent')),
  h('nav', { class: 'nav' },
    ...NAV.map((item) => navLink(item,
      item.name === 'tasks' ? lateCount : null)),
  ),
  h('div', { class: 'sidebar-section' },
    h('div', { class: 'section-label' }, 'Projets prioritaires'),
    sidebarProjects,
  ),
  h('div', { class: 'sidebar-bottom' },
    syncLine,
    archiveLine,
    h('a', { href: '#/settings', class: 'nav-link', dataset: { route: 'settings' } }, icon('gear'), h('span', { class: 'label' }, 'Réglages')),
  ),
);

const tabbar = h('nav', { class: 'tabbar' },
  ...NAV.map((item) => h('a', { href: `#/${item.name}`, class: 'tab', dataset: { route: item.name } },
    icon(item.icon), h('span', {}, item.label))),
);

// Le bouton + crée ce que montre l'écran : note, projet, tâche ou session.
const FAB = {
  notes: { label: 'Nouvelle note', run: () => newNote() },
  projects: { label: 'Nouveau projet', run: () => createProjectFlow() },
  tasks: { label: 'Nouvelle tâche', run: () => newTaskFromFab() },
  gantt: { label: 'Nouvelle tâche', run: () => newTaskFromFab() },
  calendar: { label: 'Nouvelle session', run: () => newSession() },
};
const fabFor = () => FAB[view?.split(':')[0]] || FAB.notes; // dans un projet ouvert (« project:<id> »), une note
const fab = h('button', { class: 'fab', onclick: () => fabFor().run() }, icon('plus'));

async function newTaskFromFab() {
  const { id: hashId, projectId } = parseHash();
  const id = projectId || hashId;
  const defaults = id && id !== 'none' ? { projectId: id } : {};
  if (await taskSheet(null, defaults)) route();
}

document.body.append(h('div', { class: 'app' }, sidebar, main, tabbar, fab), offlinePill);

window.addEventListener('online', () => { offlinePill.hidden = true; });
window.addEventListener('offline', () => { offlinePill.hidden = false; });

/* ---------- Navigation ---------- */

let editor = null;
let view = null; // clé de l'écran affiché (« notes », « project:<id> »…)

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').map((p) => decodeURIComponent(p));
  const name = parts[0] || 'notes';
  // Les tâches et le Gantt d'un projet se lisent dans l'onglet Projets : #/projects/<id>/taches ou /gantt
  const sub = name === 'projects' && parts[1] && { taches: 'tasks', gantt: 'gantt' }[parts[2]];
  if (sub) return { name, projectId: parts[1], id: null, sub };
  if (name === 'projects') return { name, projectId: parts[1] || null, id: parts[2] || null };
  return { name, id: parts[1] || null };
}

function markCurrent(link, on) {
  link.classList.toggle('active', on);
  if (on) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
}

async function closeEditor() {
  if (editor) {
    const e = editor;
    editor = null;
    await e.destroy();
  }
}

async function route() {
  const r = parseHash();
  const { name, id, projectId } = r;
  if (name === 'tasks' && id) { location.replace(id === 'none' ? '#/tasks' : projectTasksHref(id)); return; } // anciens liens
  document.querySelectorAll('[data-route]').forEach((a) => markCurrent(a, a.dataset.route === name));
  document.querySelectorAll('[data-project]').forEach((a) => markCurrent(a, a.dataset.project === projectId));
  document.body.dataset.view = r.sub || name;
  document.body.classList.toggle('editing', !!id && (name === 'notes' || name === 'projects'));

  const key = r.sub ? `${r.sub}:${projectId}` : name === 'projects' && projectId ? `project:${projectId}` : name === 'tasks' || name === 'calendar' ? `${name}:${id || ''}` : name;
  if (!r.sub && (name === 'notes' || projectId) && view === key && notesState) {
    await openNote(id);
    return;
  }
  await closeEditor();
  if (r.sub !== 'gantt') exitGanttFull();
  view = key;
  fab.setAttribute('aria-label', fabFor().label);
  main.scrollTop = 0;
  if (name === 'notes') return renderNotes(id);
  if (r.sub) { notesState = null; return r.sub === 'gantt' ? renderProjectGantt(projectId) : renderProjectTasks(projectId); }
  if (name === 'projects' && projectId) return renderProject(projectId, id);
  notesState = null;
  if (name === 'today') { location.replace('#/notes'); return; }
  if (name === 'projects') return renderProjects();
  if (name === 'settings') return renderSettings();
  if (name === 'tasks') return renderTasks();
  if (name === 'gantt') { location.replace(id && id !== 'none' ? projectGanttHref(id) : '#/calendar'); return; } // anciens liens
  if (name === 'calendar') return renderCalendarView(id);
  location.hash = '#/notes';
}

window.addEventListener('hashchange', route);

function projectTasksHref(id) {
  return `#/projects/${encodeURIComponent(id)}/taches`;
}

function projectGanttHref(id) {
  return `#/projects/${encodeURIComponent(id)}/gantt`;
}

function noteHref(note) {
  return note.projectId ? `#/projects/${note.projectId}/${note.id}` : `#/notes/${note.id}`;
}

async function newNote(fields = {}) {
  const projectId = fields.projectId ?? notesState?.projectId ?? null;
  const note = await store.createNote({ ...fields, projectId });
  askPersistence();
  location.hash = projectId ? `#/projects/${projectId}/${note.id}` : `#/notes/${note.id}`;
}

/* ---------- Éléments communs ---------- */

function pageHeader(titleText, sub, actions = []) {
  return h('header', { class: 'page-header' },
    h('div', { class: 'page-title' },
      h('span', { class: 'mobile-moon' }, icon('logo', 'logo-mark')),
      h('div', {}, h('h1', {}, titleText), sub ? h('div', { class: 'sub' }, sub) : null),
    ),
    h('div', { class: 'header-actions' }, ...actions),
  );
}

function searchBox(onInput, value = '', label = 'Rechercher', hint = label) {
  const input = h('input', { type: 'search', class: 'search-input', placeholder: `${hint}…`, 'aria-label': label, value });
  input.addEventListener('input', () => onInput(input.value));
  return h('label', { class: 'search' }, icon('search'), input, h('kbd', { class: 'kbd' }, isMac() ? '⌘K' : 'Ctrl K'));
}

function isMac() {
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

export function projectTile(project, cls = '', place = 0) {
  const color = store.projectColor(project);
  const tile = h('span', { class: `ptile ${cls}`, html: projectIconSVG(project.icon) });
  tile.style.setProperty('--pc', color);
  if (place) tile.append(medal(place));
  return tile;
}

// Notes, Tâches et Gantt d'un même projet : trois vues, un seul interrupteur.
function projectViews(project, current) {
  const link = (key, label, href) => h('a', { href, class: key === current ? 'active' : '', 'aria-current': key === current ? 'page' : null }, label);
  return h('nav', { class: 'segmented view-switch', 'aria-label': 'Vues du projet' },
    link('notes', 'Notes', `#/projects/${project.id}`), link('tasks', 'Tâches', projectTasksHref(project.id)),
    link('gantt', 'Gantt', projectGanttHref(project.id)));
}

function stateChip(project, onclick) {
  const st = store.projectState(project);
  const el = h(onclick ? 'button' : 'span', { class: `state-chip st-${st.key}`, type: onclick ? 'button' : null, title: onclick ? 'Changer l’état du projet' : null, onclick }, h('i'), st.label);
  el.style.setProperty('--sc', st.color);
  return el;
}

async function chooseState(project) {
  const key = await choiceSheet({
    title: 'État du projet',
    options: store.PROJECT_STATES.map((s) => {
      const dot = h('span', { class: 'state-dot' });
      dot.style.setProperty('--sc', s.color);
      return { key: s.key, label: s.label + (store.projectState(project).key === s.key ? ' ✓' : ''), iconEl: dot };
    }),
  });
  if (!key) return;
  project.state = key;
  await store.saveProject(project);
  view = null;
  route();
}

function priorityLabel(on) {
  return on ? 'Prioritaire' : 'Non prioritaire';
}

// Rend un projet prioritaire (affiché dans la barre de gauche) ou non.
async function togglePriority(project) {
  const on = !store.isPriority(project);
  const saved = await store.setProjectPriority(project.id, on);
  if (!saved) return;
  Object.assign(project, saved);
  toast(`« ${project.name} » est maintenant ${on ? 'prioritaire' : 'non prioritaire'}`);
}

// Pastille de la page d'un projet.
function priorityChip(project) {
  const el = h('button', {
    class: 'state-chip prio-chip', type: 'button', title: 'Changer la priorité du projet',
    onclick: async () => { await togglePriority(project); paint(); },
  });
  const paint = () => {
    const on = store.isPriority(project);
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
    el.replaceChildren(icon('star'), priorityLabel(on));
  };
  paint();
  return el;
}

// Étoile d'une carte de l'onglet Projets.
function priorityStar(project) {
  const on = store.isPriority(project);
  return h('button', {
    class: `icon-btn prio-star${on ? ' on' : ''}`, type: 'button', 'aria-pressed': String(on),
    title: on ? 'Prioritaire : toucher pour retirer' : 'Non prioritaire : toucher pour rendre prioritaire',
    'aria-label': `Projet prioritaire : ${project.name}`,
    onclick: async () => {
      await togglePriority(project);
      await renderProjects();
    },
  }, icon('star'));
}

function chips(note) {
  const s = store.noteStats(note);
  return [
    note.locked ? h('span', { class: 'chip' }, icon('lock')) : null,
    s.checks ? h('span', { class: 'chip' }, icon('checklist'), `${s.checked}/${s.checks}`) : null,
    s.images ? h('span', { class: 'chip' }, icon('photo'), String(s.images)) : null,
    s.files ? h('span', { class: 'chip' }, icon('clip'), String(s.files)) : null,
  ];
}


/* ---------- Liste de notes + éditeur (Notes et page d’un projet) ---------- */

let pendingSearch = null;
let notesState = null;

async function renderNotes(id) {
  await renderNoteSpace({ id });
}

async function renderProject(projectId, id) {
  const project = await store.getProject(projectId);
  if (!project) {
    toast('Ce projet n’existe plus.');
    location.replace('#/projects');
    return;
  }
  headPlace = (await store.listProjects()).findIndex((x) => x.id === project.id) + 1;
  await renderNoteSpace({ id, project });
}

let headPlace = 0;
async function renderNoteSpace({ id, project = null }) {
  const query = pendingSearch ?? '';
  const focusSearch = pendingSearch !== null;
  pendingSearch = null;

  const list = h('div', { class: 'note-list' });
  const countEl = project ? h('span', { class: 'muted' }) : null; // seulement dans un projet ouvert
  const editorPane = h('section', { class: 'notes-editor-pane' });
  const search = searchBox((q) => { notesState.query = q; refreshList(); }, query, ...(project ? ['Rechercher dans ce projet', 'Dans ce projet'] : ['Rechercher dans toutes les notes']));
  const selCount = h('span', { class: 'sel-count' });
  const selectBar = h('div', { class: 'select-bar', hidden: true },
    h('button', { class: 'btn', onclick: () => setSelecting(false) }, 'Annuler'),
    h('button', { class: 'btn', onclick: selectAllVisible }, 'Tout'),
    h('button', { class: 'btn btn-danger sel-delete', onclick: deleteSelected }, icon('trash'), h('span', {}, 'Supprimer')),
    h('button', { class: 'btn btn-primary', onclick: exportSelected }, icon('export'), h('span', {}, 'Exporter '), selCount),
  );

  let head;
  if (project) {
    head = h('header', { class: 'list-header project-header' },
      h('div', { class: 'project-head-row' },
        projectTile(project, 'big', headPlace),
        h('div', { class: 'project-title' }, h('h1', { title: project.name }, project.name), h('div', { class: 'sub project-sub' }, stateChip(project, () => chooseState(project)), priorityChip(project), countEl)),
      ),
      h('div', { class: 'list-actions project-actions' },
        projectViews(project, 'notes'),
        h('a', { class: 'icon-btn', href: `#/calendar/${project.id}`, 'aria-label': 'Planifier les tâches du projet', title: 'Planifier les tâches du projet' }, icon('today')),
        h('button', { class: 'icon-btn', 'aria-label': 'Plus d’actions sur le projet', title: 'Plus d’actions', onclick: (e) => projectMenu(e.currentTarget, project) }, icon('more')),
        h('button', { class: 'icon-btn', 'aria-label': 'Nouvelle note dans ce projet', title: 'Nouvelle note dans ce projet', onclick: () => newNote({ projectId: project.id }) }, icon('plus')),
      ),
    );
  } else {
    head = h('header', { class: 'list-header' },
      h('div', { class: 'page-title' },
        h('span', { class: 'mobile-moon' }, icon('logo', 'logo-mark')),
        h('h1', {}, 'Notes'),
      ),
      h('div', { class: 'list-actions' },
        h('a', { class: 'icon-btn narrow-only', href: '#/settings', 'aria-label': 'Réglages' }, icon('gear')),
        h('button', { class: 'icon-btn', 'aria-label': 'Sélectionner des notes', title: 'Sélectionner (exporter ou supprimer)', onclick: () => setSelecting(true) }, icon('select')),
        h('button', { class: 'icon-btn', 'aria-label': 'Nouvelle note', title: 'Nouvelle note', onclick: () => newNote() }, icon('plus')),
      ),
    );
  }

  const view_ = h('div', { class: `notes-view ${project ? 'in-project' : ''}` },
    h('section', { class: 'notes-list-pane' }, head,
      project ? null : syncAlert,
      project
        ? h('div', { class: 'search-row' }, h('a', { class: 'icon-btn back-projects', href: '#/projects', 'aria-label': 'Tous les projets', title: 'Tous les projets' }, icon('back')), search)
        : search,
      project ? null : await backupReminder(),
      list, selectBar),
    editorPane,
  );
  notesState = {
    query, list, countEl, editorPane, view: view_, selecting: false, selected: new Set(), selectBar, selCount, visible: [],
    projectId: project?.id || null, project,
  };
  main.replaceChildren(view_);
  await refreshList();
  // Sur grand écran, la page d'un projet ouvre directement sa note principale.
  if (!id && project && window.matchMedia('(min-width: 900px)').matches) {
    const mainNote = notesState.visible.find((n) => n.role === 'main');
    if (mainNote) { location.replace(`#/projects/${project.id}/${mainNote.id}`); return; }
  }
  await openNote(id);
  if (focusSearch) search.querySelector('input').focus();
}

function matches(note, q) {
  if (!q) return true;
  const hay = `${note.title}\n${note.locked ? '' : store.noteText(note)}`.toLocaleLowerCase('fr');
  return q.toLocaleLowerCase('fr').split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

async function refreshList() {
  if (!notesState) return;
  const st = notesState;
  const q = st.query.trim();
  // Une recherche depuis Notes regarde partout, y compris dans les projets.
  const everywhere = !st.projectId && !!q;
  const all = await store.listNotes(everywhere ? { all: true } : { projectId: st.projectId || undefined });
  const projects = everywhere ? new Map((await store.listProjects()).map((p) => [p.id, p])) : new Map();
  if (st !== notesState || q !== st.query.trim()) return; // on a changé de page ou de recherche entre-temps
  const found = all.filter((n) => matches(n, q));
  const inProject = found.filter((n) => projects.has(n.projectId));
  const notes = [...found.filter((n) => !projects.has(n.projectId)), ...inProject];
  notesState.visible = notes;
  const alive = new Set(all.map((n) => n.id));
  for (const nid of notesState.selected) if (!alive.has(nid)) notesState.selected.delete(nid);
  updateSelectBar();
  if (notesState.countEl) notesState.countEl.textContent = notesState.query
    ? `${notes.length} sur ${all.length}`
    : `${all.length} note${all.length > 1 ? 's' : ''}`;
  const activeId = editor?.note.id;
  const empty = notesState.projectId
    ? 'Aucune note dans ce projet. Appuie sur + pour en écrire une.'
    : 'Aucune note. Appuie sur + pour commencer.';
  let rows = notes.map((n) => noteRow(n, n.id === activeId));
  if (inProject.length) {
    const label = (text, count) => h('h2', { class: 'cat-head search-head' }, text, h('span', { class: 'count' }, String(count)));
    const own = notes.length - inProject.length;
    rows = [
      ...(own ? [label('Notes', own), ...rows.slice(0, own)] : []),
      label('Dans tes projets', inProject.length),
      ...inProject.map((n) => noteRow(n, false, projects.get(n.projectId))),
    ];
  }
  const cats = notesState.project?.categories || [];
  if (cats.length && notes.length) {
    // Notes rangées par catégorie : la note principale en tête, puis chaque catégorie.
    rows = [];
    const known = new Set(cats.map((c) => c.id));
    const main = notes.filter((n) => n.role === 'main');
    const loose = notes.filter((n) => n.role !== 'main' && !known.has(n.categoryId));
    rows.push(...main.map((n) => noteRow(n, n.id === activeId)));
    // Catégories repliables (1.0.1) : le choix est gardé sur l'appareil. Une recherche déplie tout.
    const pid = notesState.projectId;
    const folded = readFolds(CAT_FOLD_KEY);
    const group = (key, name, list, emptyText) => {
      const closed = !notesState.query && folded.has(`${pid}:${key}`);
      rows.push(h('div', { class: `cat-head${closed ? ' closed' : ''}` },
        h('button', {
          class: 'cat-toggle', type: 'button', 'aria-expanded': String(!closed),
          title: closed ? 'Déplier' : 'Replier',
          onclick: () => { toggleFold(CAT_FOLD_KEY, `${pid}:${key}`); refreshList(); },
        }, h('span', { class: 'cat-chev' }, icon('down')), h('span', { class: 'cat-name-label' }, name), h('span', { class: 'count' }, String(list.length))),
        key === '__loose' ? null : h('button', {
          class: 'cat-edit', type: 'button', title: 'Gérer les catégories', 'aria-label': 'Gérer les catégories',
          onclick: () => manageCategories(notesState.project),
        }, icon('edit'))));
      if (closed) return;
      rows.push(...(list.length ? list.map((n) => noteRow(n, n.id === activeId)) : [h('p', { class: 'muted small cat-empty' }, emptyText)]));
    };
    for (const c of cats) {
      group(c.id, c.name, notes.filter((n) => n.role !== 'main' && n.categoryId === c.id), 'Aucune note. Menu ⋯ d’une note > Catégorie.');
    }
    if (loose.length) group('__loose', 'Sans catégorie', loose);
  }
  notesState.list.replaceChildren(...(notes.length ? rows : [
    h('p', { class: 'muted empty-list' }, notesState.query ? 'Aucune note ne correspond.' : empty),
  ]));
}

// Rappel discret de sauvegarde, en haut de la liste des notes.
async function backupReminder() {
  const notes = await store.listNotes({ all: true });
  const saved = await lastBackup();
  if (notes.length < 3 || Date.now() - saved < 30 * 86400000) return null;
  const save = async () => {
    await exportEverything();
    if ((await lastBackup()) > saved) el.remove();
  };
  const el = h('button', { class: 'backup-reminder', type: 'button', onclick: save }, icon('export'),
    h('span', {}, saved ? 'Dernière sauvegarde il y a plus d’un mois.' : 'Pas encore de sauvegarde.'),
    h('strong', {}, 'Sauvegarder'));
  return el;
}

/* ----- Catégories d'un projet ----- */

const CAT_FOLD_KEY = 'crescent.catFold';
const STATE_FOLD_KEY = 'crescent.stateFold';
function readFolds(storageKey) {
  try { return new Set(JSON.parse(localStorage.getItem(storageKey) || '[]')); } catch { return new Set(); }
}
function toggleFold(storageKey, k) {
  const s = readFolds(storageKey);
  if (s.has(k)) s.delete(k); else s.add(k);
  localStorage.setItem(storageKey, JSON.stringify([...s]));
}

async function chooseCategory(note) {
  const project = await store.getProject(note.projectId);
  if (!project) return;
  const cats = project.categories || [];
  const key = await choiceSheet({
    title: 'Ranger dans quelle catégorie ?',
    message: cats.length ? null : 'Ce projet n’a pas encore de catégorie : crée la première.',
    options: [
      ...cats.map((c) => ({ key: c.id, label: c.name, icon: note.categoryId === c.id ? 'check' : 'projects' })),
      { key: '__none', label: 'Sans catégorie', icon: note.categoryId ? 'close' : 'check' },
      { key: '__new', label: 'Nouvelle catégorie…', icon: 'plus' },
    ],
  });
  if (!key) return;
  let catId = key === '__none' ? null : key;
  if (key === '__new') {
    const name = await promptSheet('Nouvelle catégorie', 'Par exemple : Reviews, Prompts, Devis…');
    if (!name) return;
    catId = store.uid();
    project.categories = [...cats, { id: catId, name }];
    await store.saveProject(project);
    if (notesState?.project?.id === project.id) notesState.project = project;
  }
  note.categoryId = catId || undefined;
  if (!catId) delete note.categoryId;
  await store.setNoteCategory(note.id, catId);
  toast(catId ? `Rangée dans « ${project.categories.find((c) => c.id === catId).name} »` : 'Note sans catégorie');
  refreshList();
}

function promptSheet(title, placeholder, value = '') {
  return new Promise((resolve) => {
    const input = h('input', { class: 'field', placeholder, value });
    const close = (v) => { overlay.remove(); resolve(v); };
    const overlay = h('div', { class: 'overlay' },
      h('form', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', onsubmit: (e) => { e.preventDefault(); close(input.value.trim() || null); } },
        h('h2', {}, title), input,
        h('div', { class: 'sheet-actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Annuler'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, 'OK'),
        ),
      ),
    );
    closeOutside(overlay, () => close(null));
    openDialog(overlay, () => close(null));
    input.focus();
    input.select();
  });
}

function manageCategories(project) {
  const listEl = h('div', { class: 'cat-list' });
  const paint = () => {
    const cats = project.categories || [];
    listEl.replaceChildren(...(cats.length ? cats.map((c, i) => h('div', { class: 'cat-item' },
      h('span', { class: 'cat-name' }, c.name),
      h('button', { class: 'icon-btn', title: 'Monter', 'aria-label': 'Monter', disabled: i === 0, onclick: () => move(i, -1) }, icon('up')),
      h('button', { class: 'icon-btn', title: 'Renommer', 'aria-label': 'Renommer', onclick: () => rename(c) }, icon('edit')),
      h('button', { class: 'icon-btn', title: 'Supprimer', 'aria-label': 'Supprimer', onclick: () => remove(c) }, icon('trash')),
    )) : [h('p', { class: 'muted' }, 'Aucune catégorie pour l’instant.')]));
  };
  const persist = async () => {
    await store.saveProject(project);
    if (notesState?.project?.id === project.id) notesState.project = project;
    paint();
    refreshList();
  };
  const add = async () => {
    const name = await promptSheet('Nouvelle catégorie', 'Par exemple : Reviews, Prompts, Devis…');
    if (!name) return;
    project.categories = [...(project.categories || []), { id: store.uid(), name }];
    await persist();
  };
  const rename = async (c) => {
    const name = await promptSheet('Renommer la catégorie', '', c.name);
    if (!name) return;
    c.name = name;
    await persist();
  };
  const move = async (i, d) => {
    const cats = [...project.categories];
    [cats[i + d], cats[i]] = [cats[i], cats[i + d]];
    project.categories = cats;
    await persist();
  };
  const remove = async (c) => {
    const ok = await confirmSheet({ title: `Supprimer « ${c.name} » ?`, message: 'Les notes de cette catégorie restent dans le projet, sans catégorie.', confirm: 'Supprimer', danger: true });
    if (!ok) return;
    project.categories = project.categories.filter((x) => x.id !== c.id);
    for (const n of await store.listNotes({ projectId: project.id })) if (n.categoryId === c.id) await store.setNoteCategory(n.id, null);
    await persist();
  };
  const close = () => overlay.remove();
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'sheet wide', role: 'dialog', 'aria-modal': 'true' },
      h('h2', {}, `Catégories de « ${project.name} »`),
      h('p', { class: 'muted' }, 'Elles regroupent les notes du projet. Pour ranger une note : son menu ⋯ > Catégorie.'),
      listEl,
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', onclick: add }, icon('plus'), 'Nouvelle catégorie'),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn btn-primary', onclick: close }, 'Fermer'),
      ),
    ),
  );
  openDialog(overlay, close);
  paint();
}

// project : résultat de recherche venu d'un projet, dont on affiche alors le nom.
function noteRow(note, active, project = null) {
  const excerpt = store.noteExcerpt(note);
  const s = store.noteStats(note);
  const selected = notesState?.selected.has(note.id);
  const onclick = (e) => {
    if (!notesState?.selecting) return;
    e.preventDefault();
    if (notesState.selected.has(note.id)) notesState.selected.delete(note.id);
    else notesState.selected.add(note.id);
    e.currentTarget.classList.toggle('selected', notesState.selected.has(note.id));
    updateSelectBar();
  };
  const badges = chips(note).filter(Boolean);
  return h('a', { class: `note-row ${active ? 'active' : ''} ${selected ? 'selected' : ''}`, href: noteHref(note), dataset: { id: note.id }, onclick },
    h('span', { class: 'sel-box' }, icon('check')),
    h('div', { class: 'note-row-title' },
      note.pinned ? icon('pin', 'pin-mark') : null,
      h('span', {}, store.noteTitle(note)),
      note.role === 'main' ? h('span', { class: 'tag' }, 'principale') : null,
    ),
    h('div', { class: 'note-row-sub' },
      project ? h('span', { class: 'note-project' }, projectTile(project, 'mini'), h('span', {}, project.name))
        : h('span', { class: 'date' }, shortDate(note.updatedAt)),
      // Sans titre, la première ligne sert de titre : rien d'autre à montrer n'est pas « Pas de texte ».
      h('span', { class: 'excerpt' }, excerpt || (s.images ? 'Photo' : s.files ? 'Fichier joint' : note.title.trim() ? 'Pas de texte' : '')),
    ),
    badges.length ? h('div', { class: 'note-row-badges' }, ...badges) : null,
  );
}

async function openNote(id) {
  if (!notesState) return;
  if (editor && editor.note.id === id) return;
  await closeEditor();
  const pane = notesState.editorPane;
  notesState.view.classList.toggle('has-note', !!id);
  document.body.classList.toggle('editing', !!id);
  if (!id) {
    pane.replaceChildren(h('div', { class: 'empty editor-empty' },
      icon('notes', 'empty-icon'),
      h('p', {}, 'Choisis une note ou crée-en une nouvelle.'),
      h('button', { class: 'btn btn-primary', onclick: () => newNote() }, icon('plus'), 'Nouvelle note'),
    ));
    markActive(null);
    return;
  }
  const note = await store.getNote(id);
  if (!note) {
    toast('Cette note n’existe plus.');
    location.replace(notesState.projectId ? `#/projects/${notesState.projectId}` : '#/notes');
    return;
  }
  markActive(id);
  if (note.locked && !lock.isUnlocked()) {
    pane.replaceChildren(lockedPane(note));
    return;
  }
  try {
    await store.openLocked(note);
  } catch {
    toast('Impossible d’ouvrir cette note verrouillée.');
    return;
  }
  const back = notesState.projectId ? `#/projects/${notesState.projectId}` : '#/notes';
  editor = createEditor(note, {
    onBack: () => { location.hash = back; },
    onDeleted: () => { editor = null; toast('Note supprimée'); location.hash = back; },
    onChangeProject: (n) => { location.hash = `#/notes/${n.id}`; },
    onToProject: (n) => convertToProject(n),
    onAttach: (n) => attachToProject(n),
    onCategory: (n) => chooseCategory(n),
  });
  pane.replaceChildren(editor.el);
  editor.focusStart();
}

function lockedPane(note) {
  const open = async () => {
    const pw = await passwordSheet({ title: 'Mot de passe des notes', message: `Pour ouvrir « ${store.noteTitle(note)} ».`, check: (v) => lock.unlock(v), confirm: 'Ouvrir' });
    if (pw) { editor = null; await openNote(note.id); }
  };
  return h('div', { class: 'editor locked-view' },
    h('div', { class: 'editor-bar' },
      h('button', { class: 'icon-btn back-btn', 'aria-label': 'Retour', onclick: () => { location.hash = notesState?.projectId ? `#/projects/${notesState.projectId}` : '#/notes'; } }, icon('back')),
    ),
    h('div', { class: 'empty editor-empty' },
      icon('lock', 'empty-icon'),
      h('h2', {}, store.noteTitle(note)),
      h('p', { class: 'muted' }, 'Cette note est verrouillée.'),
      h('button', { class: 'btn btn-primary', onclick: open }, icon('unlock'), 'Ouvrir la note'),
    ),
  );
}

// Le verrou se referme : on ferme la note verrouillée affichée.
lock.lockBus.addEventListener('change', async () => {
  if (!lock.isUnlocked() && editor?.note.locked) {
    const id = editor.note.id;
    await closeEditor();
    if (notesState) await openNote(id);
  }
});

function markActive(id) {
  notesState?.list.querySelectorAll('.note-row').forEach((r) => r.classList.toggle('active', r.dataset.id === id));
}

/* ----- Sélection et export ----- */

function setSelecting(on) {
  if (!notesState) return;
  notesState.selecting = on;
  notesState.selected.clear();
  notesState.view.classList.toggle('selecting', on);
  document.body.classList.toggle('selecting', on);
  notesState.list.querySelectorAll('.note-row.selected').forEach((r) => r.classList.remove('selected'));
  updateSelectBar();
}

function updateSelectBar() {
  if (!notesState) return;
  notesState.selectBar.hidden = !notesState.selecting;
  const n = notesState.selected.size;
  notesState.selCount.textContent = n ? `(${n})` : '';
  notesState.selectBar.querySelector('.btn-primary').disabled = !n;
  notesState.selectBar.querySelector('.sel-delete').disabled = !n;
}

function selectAllVisible() {
  const ids = notesState.visible.map((n) => n.id);
  const all = ids.every((nid) => notesState.selected.has(nid));
  ids.forEach((nid) => (all ? notesState.selected.delete(nid) : notesState.selected.add(nid)));
  notesState.list.querySelectorAll('.note-row').forEach((r) => r.classList.toggle('selected', notesState.selected.has(r.dataset.id)));
  updateSelectBar();
}

async function exportSelected() {
  const notes = notesState.visible.filter((n) => notesState.selected.has(n.id));
  if (!notes.length) return;
  const format = await choiceSheet({
    title: notes.length > 1 ? `Exporter ${notes.length} notes` : 'Exporter cette note',
    message: notes.length > 1 ? 'Tu recevras une archive .zip avec un fichier par note.' : null,
    options: FORMATS,
  });
  if (!format) return;
  await exportNotes(notes, format);
  setSelecting(false);
}

async function deleteSelected() {
  const notes = notesState.visible.filter((n) => notesState.selected.has(n.id));
  if (!notes.length) return;
  const ok = await confirmSheet({
    title: notes.length > 1 ? `Supprimer ${notes.length} notes ?` : 'Supprimer cette note ?',
    message: 'Elles seront supprimées sur tous tes appareils. Pense à les exporter avant si tu veux en garder une copie.',
    confirm: 'Supprimer', danger: true,
  });
  if (!ok) return;
  // On ferme d'abord la note ouverte, pour qu'elle ne soit pas réenregistrée après coup.
  if (notes.some((n) => location.hash.includes(n.id))) {
    location.hash = location.hash.replace(/\/[^/]+$/, '');
    await new Promise((r) => setTimeout(r, 400));
  }
  for (const n of notes) await store.deleteNote(n.id);
  toast(notes.length > 1 ? `${notes.length} notes supprimées` : 'Note supprimée');
  setSelecting(false);
}

/* ---------- Projets ---------- */

async function renderProjects() {
  const projects = await store.listProjects();
  const allTasks = await store.listTasks();
  if (view !== 'projects') return; // on a changé de page entre-temps
  const folded = readFolds(STATE_FOLD_KEY);
  const place = new Map(projects.map((p, i) => [p.id, i]));
  const card = (p) => h('div', { class: `card project-card st-${store.projectState(p).key}`, dataset: { id: p.id } },
    promoteTile(p, place.get(p.id), projects),
    h('div', { class: 'project-card-text' },
      h('h3', {}, h('a', { class: 'card-link', href: `#/projects/${p.id}` }, p.name)),
      dueLine(p, allTasks.filter((t) => t.projectId === p.id)),
      projectProgress(p, allTasks.filter((t) => t.projectId === p.id)),
    ),
    priorityStar(p),
  );
  // Une section repliable par état ; le choix est gardé sur l'appareil.
  const section = ({ state, projects: list }) => {
    const closed = folded.has(state.key);
    const dot = h('span', { class: 'state-dot' });
    dot.style.setProperty('--sc', state.color);
    return h('section', { class: 'state-section', dataset: { state: state.key } },
      h('h2', { class: `cat-head${closed ? ' closed' : ''}` }, h('button', {
        class: 'cat-toggle', type: 'button', 'aria-expanded': String(!closed), title: closed ? 'Déplier' : 'Replier',
        onclick: () => { toggleFold(STATE_FOLD_KEY, state.key); renderProjects(); },
      }, h('span', { class: 'cat-chev' }, icon('down')), dot, h('span', {}, state.label), h('span', { class: 'count' }, String(list.length)))),
      closed ? null : h('div', { class: 'project-grid' }, ...list.map(card)),
    );
  };
  main.replaceChildren(h('div', { class: 'page' },
    pageHeader('Projets', '', [
      h('a', { class: 'icon-btn narrow-only', href: '#/settings', 'aria-label': 'Réglages' }, icon('gear')),
      h('button', { class: 'btn btn-primary wide-only', onclick: createProjectFlow }, icon('plus'), 'Nouveau projet'),
    ]),
    projects.length
      ? h('div', { class: 'state-sections' }, ...store.projectsByState(projects).map(section))
      : h('section', { class: 'panel empty' },
        icon('projects', 'empty-icon'),
        h('p', {}, 'Aucun projet pour l’instant.'),
        h('p', { class: 'muted small' }, 'Crée-en un ici, ou transforme une note existante en projet depuis son menu ⋯.'),
        h('button', { class: 'btn btn-primary', onclick: createProjectFlow }, icon('plus'), 'Nouveau projet'),
      ),
  ));
}

// Ligne d'une carte : ce qui presse dans le projet. Rien pour un projet terminé, abandonné ou sans tâche.
function dueLine(project, tasks) {
  if (!tasks.length || store.isClosed(project)) return null;
  const late = tasks.filter((t) => !t.milestone && dueState(t) === 'late').length;
  if (late) return h('p', { class: 'small late-text' }, `× ${late} en retard`);
  const today = store.todayISO();
  const next = tasks.map((t) => (t.milestone ? store.milestoneDates(t, tasks) : { due: t.due, open: t.status !== 'done' }))
    .filter((d) => d.open && d.due >= today).map((d) => d.due).sort()[0];
  return h('p', { class: 'muted small' }, next ? `Prochaine échéance : ${dayLabel(next).toLowerCase()}` : 'Aucune échéance');
}

// Toucher l'icône d'un projet le fait monter d'une place au classement.
function promoteTile(p, i, projects) {
  const first = i === 0;
  return h('button', {
    class: 'promote', type: 'button', title: first ? 'Premier du classement' : 'Toucher pour monter au classement',
    'aria-label': first ? `${p.name} : premier du classement` : `Monter ${p.name} au classement (place ${i + 1})`,
    onclick: async () => {
      if (first) { toast(`« ${p.name} » est déjà premier`); return; }
      const before = projects.map((x) => x.id);
      const place = await store.promoteProject(p.id);
      toast(`« ${p.name} » passe ${place === 0 ? 'premier' : `${place + 1}e`} du classement`, {
        duration: 5000, action: 'Annuler', onAction: async () => { await store.setRanking(before); if (view === 'projects') renderProjects(); },
      });
      await renderProjects();
      const btn = document.querySelector(`.project-card[data-id="${p.id}"] .promote`);
      btn?.focus({ preventScroll: true });
      btn?.querySelector('.ptile').classList.add('bump');
    },
  }, projectTile(p, 'big', i + 1));
}

// Fenêtre de création / modification : nom, couleur, icône, état, priorité.
function projectSheet(project = {}) {
  return new Promise((resolve) => {
    let color = project.color || 'ambre';
    let iconKey = project.icon || 'sunrise';
    let state = project.id ? store.projectState(project).key : 'depart';
    const statesEl = h('div', { class: 'state-choices' }, ...store.PROJECT_STATES.map((s) => {
      const b = h('button', { type: 'button', class: `state-chip st-${s.key}`, dataset: { key: s.key }, onclick: () => { state = s.key; paintStates(); } }, h('i'), s.label);
      b.style.setProperty('--sc', s.color);
      return b;
    }));
    const paintStates = () => statesEl.querySelectorAll('button').forEach((b) => setPressed(b, b.dataset.key === state));
    let priority = store.isPriority(project);
    const prioEl = h('div', { class: 'state-choices' }, ...[true, false].map((on) => h('button', {
      type: 'button', class: `state-chip prio-chip${on ? ' on' : ''}`, dataset: { on: String(on) }, onclick: () => { priority = on; paintPriority(); },
    }, icon('star'), priorityLabel(on))));
    const paintPriority = () => prioEl.querySelectorAll('button').forEach((b) => {
      setPressed(b, b.dataset.on === String(priority));
    });
    const name = h('input', { class: 'field', placeholder: 'Nom du projet', value: project.name || '' });
    const preview = h('span', { class: 'ptile big' });
    const paint = () => {
      preview.innerHTML = projectIconSVG(iconKey);
      preview.style.setProperty('--pc', store.projectColor({ color }));
      colorsEl.querySelectorAll('button').forEach((b) => setPressed(b, b.dataset.key === color));
      iconsEl.querySelectorAll('button').forEach((b) => {
        setPressed(b, b.dataset.key === iconKey);
        b.style.setProperty('--pc', store.projectColor({ color }));
      });
    };
    const colorsEl = h('div', { class: 'swatches' }, ...store.PROJECT_COLORS.map((c) => {
      const b = h('button', { type: 'button', class: 'swatch', title: c.label, 'aria-label': c.label, dataset: { key: c.key }, onclick: () => { color = c.key; paint(); } });
      b.style.background = c.value;
      return b;
    }));
    const iconsEl = h('div', { class: 'icon-grid' }, ...PROJECT_ICONS.map((ic) => h('button', {
      type: 'button', class: 'icon-choice', title: ic.label, 'aria-label': ic.label, dataset: { key: ic.key }, html: ic.svg,
      onclick: () => { iconKey = ic.key; paint(); },
    })));
    const close = (v) => { overlay.remove(); resolve(v); };
    const overlay = h('div', { class: 'overlay' },
      h('form', {
        class: 'sheet wide', role: 'dialog', 'aria-modal': 'true',
        onsubmit: (e) => { e.preventDefault(); close({ name: name.value.trim() || 'Nouveau projet', color, icon: iconKey, state, priority }); },
      },
      h('div', { class: 'sheet-title-row' }, preview, h('h2', {}, project.id ? 'Modifier le projet' : 'Nouveau projet')),
      name,
      h('div', { class: 'section-label' }, 'Couleur'), colorsEl,
      h('div', { class: 'section-label' }, 'État'), statesEl,
      h('div', { class: 'section-label' }, 'Priorité (les prioritaires s’affichent à gauche sur PC)'), prioEl,
      h('div', { class: 'section-label' }, 'Icône'), iconsEl,
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Annuler'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, project.id ? 'Enregistrer' : 'Créer'),
      )),
    );
    closeOutside(overlay, () => close(null));
    openDialog(overlay, () => close(null));
    paint();
    paintStates();
    paintPriority();
    if (!project.id) name.focus();
  });
}

async function createProjectFlow() {
  const values = await projectSheet();
  if (!values) return;
  const project = await store.createProject(values);
  const mainNote = await store.createNote({ projectId: project.id, role: 'main', title: values.name });
  location.hash = `#/projects/${project.id}/${mainNote.id}`;
}

async function editProject(project) {
  const values = await projectSheet(project);
  if (!values) return;
  Object.assign(project, values);
  await store.saveProject(project);
  view = null; // force le rafraîchissement de l'en-tête
  route();
}

async function convertToProject(note) {
  const values = await projectSheet({ name: store.noteTitle(note) });
  if (!values) return;
  const project = await store.createProject(values);
  note.projectId = project.id;
  note.role = 'main';
  await store.saveNote(note);
  toast(`« ${values.name} » est maintenant un projet`);
  location.hash = `#/projects/${project.id}/${note.id}`;
}

async function attachToProject(note) {
  const projects = await store.listProjects();
  if (!projects.length) {
    toast('Aucun projet pour l’instant : utilise « Transformer en projet ».');
    return;
  }
  const pid = await choiceSheet({
    title: note.projectId ? 'Déplacer vers quel projet ?' : 'Rattacher à quel projet ?',
    message: 'La note quittera la liste Notes et n’apparaîtra plus que dans ce projet.',
    options: projects.filter((p) => p.id !== note.projectId).map((p) => ({ key: p.id, label: p.name, iconEl: projectTile(p) })),
  });
  if (!pid) return;
  note.projectId = pid;
  delete note.role;
  delete note.categoryId;
  await store.saveNote(note);
  toast('Note rattachée au projet');
  location.hash = `#/projects/${pid}/${note.id}`;
}

async function attachExisting(project) {
  const loose = await store.listNotes();
  if (!loose.length) { toast('Toutes tes notes sont déjà dans des projets.'); return; }
  const picked = await pickNotesSheet(loose, `Rattacher des notes à « ${project.name} »`);
  if (!picked?.length) return;
  for (const nid of picked) await store.moveNote(nid, project.id);
  toast(`${picked.length} note${picked.length > 1 ? 's rattachées' : ' rattachée'}`);
  refreshList();
}

function pickNotesSheet(notes, title) {
  return new Promise((resolve) => {
    const chosen = new Set();
    const close = (v) => { overlay.remove(); resolve(v); };
    const list = h('div', { class: 'pick-list' }, ...notes.map((n) => {
      const row = h('button', {
        type: 'button', class: 'pick-row',
        onclick: () => {
          if (chosen.has(n.id)) chosen.delete(n.id); else chosen.add(n.id);
          row.classList.toggle('selected', chosen.has(n.id));
          ok.textContent = chosen.size ? `Rattacher (${chosen.size})` : 'Rattacher';
        },
      }, h('span', { class: 'sel-box' }, icon('check')), h('span', { class: 'pick-text' }, h('strong', {}, store.noteTitle(n)), h('span', { class: 'muted small' }, shortDate(n.updatedAt))));
      return row;
    }));
    const ok = h('button', { class: 'btn btn-primary', onclick: () => close([...chosen]) }, 'Rattacher');
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(null); } },
      h('div', { class: 'sheet wide', role: 'dialog', 'aria-modal': 'true' },
        h('h2', {}, title),
        h('p', { class: 'muted' }, 'Elles quitteront la liste Notes et n’apparaîtront plus que dans ce projet.'),
        list,
        h('div', { class: 'sheet-actions' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Annuler'), ok),
      ),
    );
    openDialog(overlay, () => close(null));
  });
}

function projectMenu(anchor, project) {
  openMenu(anchor, [
    { label: 'Sélectionner des notes', icon: 'select', onClick: () => setSelecting(true) },
    { label: 'Rattacher des notes existantes…', icon: 'attach', onClick: () => attachExisting(project) },
    { label: 'Catégories…', icon: 'projects', onClick: () => manageCategories(project) },
    { label: 'Modifier nom, couleur et icône', icon: 'edit', onClick: () => editProject(project) },
    { label: 'Exporter les notes du projet…', icon: 'export', onClick: async () => {
      const notes = await store.listNotes({ projectId: project.id });
      const format = await choiceSheet({ title: `Exporter « ${project.name} »`, options: FORMATS });
      if (format) exportNotes(notes, format, { archiveName: `${project.name} - ${notes.length} notes.zip` });
    } },
    '-',
    { label: 'Supprimer le projet', icon: 'trash', cls: 'danger', onClick: async () => {
      const ok = await confirmSheet({
        title: `Supprimer « ${project.name} » ?`,
        message: 'Le projet disparaît, mais ses notes sont conservées : elles reviennent dans Notes.',
        confirm: 'Supprimer le projet', danger: true,
      });
      if (!ok) return;
      await closeEditor();
      await store.deleteProject(project.id);
      toast('Projet supprimé, ses notes sont dans Notes');
      location.hash = '#/projects';
    } },
  ]);
}

async function renderSidebarProjects() {
  const projects = await store.listProjects();
  const { projectId } = parseHash();
  const shown = store.workProjects(projects).filter(store.isPriority);
  sidebarProjects.replaceChildren(...(shown.length
    ? shown.map((p) => h('a', { class: `side-project ${p.id === projectId ? 'active' : ''}`, 'aria-current': p.id === projectId ? 'page' : null, href: `#/projects/${p.id}`, dataset: { project: p.id } },
      projectTile(p, 'small'), h('span', {}, p.name)))
    : projects.length ? [h('p', { class: 'muted small' }, 'Aucun projet prioritaire. Touche l’étoile d’un projet dans l’onglet Projets pour l’afficher ici.')]
      : [h('p', { class: 'muted small' }, 'Transforme une note en projet depuis son menu ⋯, ou crée-en un dans Projets.')]));
}

function projectProgress(project, tasks) {
  const pr = store.progress(tasks);
  if (!pr) return h('p', { class: 'muted small' }, 'Aucune tâche');
  return h('div', { class: 'progress-line' }, progressBar(pr.pct, project), h('span', { class: 'muted small' }, `${pr.pct} % · ${pr.done}/${pr.total}`));
}

/* ---------- Tâches ---------- */

// Onglet Tâches : tout ce qui reste à faire, tous projets confondus.
async function renderTasks() {
  await renderAllTasks(main, {
    header: (onNew) => pageHeader('Tâches', '', [
      h('a', { class: 'icon-btn narrow-only', href: '#/settings', 'aria-label': 'Réglages' }, icon('gear')),
      h('button', { class: 'btn btn-primary wide-only', onclick: onNew }, icon('plus'), 'Nouvelle tâche'),
    ]),
  });
}

// Onglet Projets : les tâches d'un seul projet.
async function renderProjectTasks(id) {
  const project = await store.getProject(id);
  if (!project) { location.replace('#/projects'); return; }
  await renderBoard(main, { project, header: projectHeader(project, 'tasks') });
}

// Onglet Projets : le Gantt d'un seul projet.
async function renderProjectGantt(id) {
  const project = await store.getProject(id);
  if (!project) { location.replace('#/projects'); return; }
  await renderGantt(main, { project, header: projectHeader(project, 'gantt') });
}

// En-tête commun aux vues Tâches et Gantt d'un projet.
function projectHeader(project, current) {
  return (onNew) => h('header', { class: 'page-header project-tasks-head' },
    h('div', { class: 'page-title' },
      projectTile(project),
      h('div', {}, h('h1', {}, project.name)),
    ),
    h('div', { class: 'header-actions' },
      projectViews(project, current),
      h('a', { class: 'icon-btn', href: `#/calendar/${project.id}`, 'aria-label': 'Planifier les tâches du projet', title: 'Planifier les tâches du projet' }, icon('today')),
      h('button', { class: 'btn btn-primary wide-only', onclick: onNew }, icon('plus'), 'Nouvelle tâche'),
    ));
}

/* ---------- Calendrier ---------- */

async function renderCalendarView(id) {
  await renderCalendar(main, {
    filter: id === 'none' ? null : id || undefined,
    onFilter: (f) => { location.hash = f === undefined ? '#/calendar' : `#/calendar/${f === null ? 'none' : f}`; },
    header: (onNew) => pageHeader('Calendrier', '', [
      h('a', { class: 'icon-btn narrow-only', href: '#/settings', 'aria-label': 'Réglages' }, icon('gear')),
      h('button', { class: 'btn btn-primary wide-only', onclick: onNew }, icon('plus'), 'Nouvelle session'),
    ]),
  });
}

/* ---------- Réglages ---------- */

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
  if (view === 'settings') renderSettings();
});

function isIOS() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}

async function askPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* ignoré */ }
}

async function renderSettings() {
  const lastSaved = await lastBackup();
  const backupAge = lastSaved ? (Date.now() - lastSaved) / 86400000 : 999;
  let persisted = false;
  let estimate = null;
  try {
    persisted = (await navigator.storage?.persisted?.()) || false;
    estimate = await navigator.storage?.estimate?.();
  } catch { /* ignoré */ }

  const notes = await store.listNotes({ all: true });
  const projects = await store.listProjects();
  const lockSet = await lock.isSetUp();

  let installBlock;
  if (isStandalone()) {
    installBlock = h('p', {}, 'Crescent est installée sur cet appareil.');
  } else if (installPrompt) {
    installBlock = h('div', {},
      h('p', {}, 'Installe Crescent pour l’ouvrir comme une application, même sans réseau.'),
      h('button', { class: 'btn btn-primary', onclick: async () => { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; renderSettings(); } }, icon('download'), 'Installer Crescent'),
    );
  } else if (isIOS()) {
    installBlock = h('ol', { class: 'steps' },
      h('li', {}, 'Ouvre cette page dans Safari.'),
      h('li', {}, 'Touche le bouton Partager (le carré avec une flèche vers le haut).'),
      h('li', {}, 'Choisis « Sur l’écran d’accueil », puis « Ajouter ».'),
    );
  } else {
    installBlock = h('p', {}, 'Dans Chrome ou Edge, utilise l’icône d’installation à droite de la barre d’adresse, ou le menu « Installer Crescent ».');
  }

  const syncSection = h('section', { class: 'panel settings' });
  const archiveSection = h('section', { class: 'panel settings' });
  main.replaceChildren(h('div', { class: 'page narrow' },
    pageHeader('Réglages', `Version ${APP_VERSION}`),
    syncSection,
    h('section', { class: 'panel settings' },
      h('h2', {}, 'Sauvegarde'),
      h('p', { class: 'muted' }, 'Une archive .zip avec tes notes lisibles en Markdown, leurs photos et fichiers, et une copie exacte de tes notes, projets, tâches et sessions de travail. Les notes verrouillées y restent chiffrées. Garde-la sur une clé USB ou un autre disque.'),
      h('p', { class: backupAge > 30 ? 'warn-text' : 'muted small' }, lastSaved ? `Dernière sauvegarde : ${longDate(new Date(lastSaved)).toLowerCase()}.` : 'Aucune sauvegarde faite depuis cet appareil.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn btn-primary', onclick: async () => { await exportEverything(); renderSettings(); } }, icon('export'), 'Tout sauvegarder'),
        h('button', { class: 'btn', onclick: pickRestore }, icon('download'), 'Restaurer une sauvegarde…'),
      ),
      h('p', { class: 'muted small' }, 'La restauration ajoute ce qui manque et reprend les versions plus récentes. Elle n’écrase jamais une note plus récente que celle de la sauvegarde. Pour exporter seulement certaines notes, utilise la sélection dans la liste, le menu ⋯ d’une note ou celui d’un projet.'),
    ),
    archiveSection,
    h('section', { class: 'panel settings' },
      h('h2', {}, 'Notes verrouillées'),
      lockSet
        ? h('p', { class: 'muted' }, lock.isUnlocked()
          ? 'Le verrou est ouvert pour le moment. Il se referme tout seul quand tu quittes l’appli plus de 2 minutes.'
          : 'Le verrou est fermé. Ouvre une note verrouillée pour saisir ton mot de passe.')
        : h('p', { class: 'muted' }, 'Pour verrouiller une note, ouvre-la et choisis « Verrouiller la note » dans son menu ⋯. Tu choisiras alors ton mot de passe.'),
      lockSet && lock.isUnlocked() ? h('button', { class: 'btn', onclick: async () => { await closeEditor(); lock.lockNow(); renderSettings(); } }, icon('lock'), 'Verrouiller maintenant') : null,
    ),
    h('section', { class: 'panel settings' },
      h('h2', {}, 'Cet appareil'),
      installBlock,
      h('p', {}, `${notes.length} note${notes.length > 1 ? 's' : ''} · ${projects.length} projet${projects.length > 1 ? 's' : ''}`,
        estimate?.usage != null ? ` · ${formatSize(estimate.usage)} utilisés` : ''),
      persisted
        ? h('p', { class: 'ok' }, icon('check'), 'Données protégées : le navigateur ne les effacera pas pour faire de la place.')
        : h('div', {},
          h('p', { class: 'muted' }, 'Le navigateur peut, en cas de manque d’espace, effacer les données des sites. Installer Crescent sur l’écran d’accueil réduit fortement ce risque.'),
          h('button', { class: 'btn', onclick: async () => { await askPersistence(); renderSettings(); } }, 'Protéger mes données'),
        ),
    ),
  ));
  archive.renderSettingsSection(archiveSection);
  sync.renderSettingsSection(syncSection, () => { if (view === 'settings') renderSettings(); });
}

function pickRestore() {
  const input = h('input', { type: 'file', accept: '.zip,.json,application/zip,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const ok = await confirmSheet({
      title: 'Restaurer cette sauvegarde ?',
      message: `« ${file.name} » : ce qui manque sur cet appareil est ajouté, et les versions plus récentes que les tiennes sont reprises. Rien de plus récent n’est écrasé.`,
      confirm: 'Restaurer',
    });
    if (!ok) return;
    const busy = toast('Restauration…', { duration: 0 });
    try {
      if (await sync.ready()) await sync.syncNow();
      const c = await restoreBackup(file);
      const parts = [];
      if (c.notes) parts.push(`${c.notes} note${c.notes > 1 ? 's' : ''}`);
      if (c.projects) parts.push(`${c.projects} projet${c.projects > 1 ? 's' : ''}`);
      if (c.tasks) parts.push(`${c.tasks} tâche${c.tasks > 1 ? 's' : ''}`);
      if (c.sessions) parts.push(`${c.sessions} session${c.sessions > 1 ? 's' : ''} de travail`);
      if (c.files) parts.push(`${c.files} photo${c.files > 1 ? 's' : ''} ou fichier${c.files > 1 ? 's' : ''}`);
      let msg = parts.length ? `Restauré : ${parts.join(', ')}.` : 'Rien à restaurer : cet appareil est déjà à jour.';
      if (c.lockedSkipped) msg += ` ${c.lockedSkipped} note${c.lockedSkipped > 1 ? 's verrouillées ignorées' : ' verrouillée ignorée'} (autre mot de passe de verrou).`;
      toast(msg, { duration: 7000 });
      sync.syncNow();
    } catch (err) {
      console.error(err);
      toast(err.message || 'La restauration n’a pas pu se faire.', { duration: 7000 });
    } finally {
      busy.remove();
    }
  });
  input.click();
}

/* ---------- Mises à jour en direct ---------- */

const onDataChange = debounce(async () => {
  paintLate();
  renderSidebarProjects();
  if (notesState) refreshList();
  else if (view === 'projects') renderProjects();
}, 250);

// Tâches en retard, à côté de « Tâches » dans la barre latérale.
async function paintLate() {
  const open = new Set(store.workProjects(await store.listProjects()).map((p) => p.id));
  const n = (await store.listTasks()).filter((t) => !t.milestone && dueState(t) === 'late' && (!t.projectId || open.has(t.projectId))).length;
  lateCount.replaceChildren(...(n ? [h('span', { 'aria-hidden': 'true' }, `× ${n}`), h('span', { class: 'sr-only' }, `${n} en retard`)] : []));
  lateCount.title = n ? `${n} tâche${n > 1 ? 's' : ''} en retard` : '';
}

// Changement venu d'un autre appareil : on redessine aussi le tableau des tâches.
// Pendant l'ajout d'une tâche, on attend que la saisie soit finie.
let redrawTimer = null;
function redrawTasks() {
  clearTimeout(redrawTimer);
  if ((view?.startsWith('tasks:') && isEntering()) || (view?.startsWith('calendar') && isDraggingSession()) || (view?.startsWith('gantt:') && isDraggingBar())) { redrawTimer = setTimeout(redrawTasks, 300); return; }
  if (view === 'tasks:') renderTasks();
  else if (view?.startsWith('tasks:')) renderProjectTasks(parseHash().projectId);
  else if (view?.startsWith('gantt:')) renderProjectGantt(parseHash().projectId);
  else if (view?.startsWith('calendar')) renderCalendarView(parseHash().id);
}
sync.syncBus.addEventListener('pulled', redrawTasks);
store.bus.addEventListener('change', onDataChange);

// Ligne d'état de la synchronisation (barre latérale).
function paintSync() {
  const s = sync.status();
  syncLine.replaceChildren(...(s.text ? [icon('sync', s.busy ? 'spin' : ''), h('span', {}, s.text)] : []));
  syncLine.className = `sync-line ${s.level || ''}`;
  syncAlert.hidden = s.level !== 'error';
  syncAlert.replaceChildren(h('span', {}, `× ${s.text}`), h('strong', {}, 'Voir'));
}
sync.syncBus.addEventListener('status', paintSync);

// Ligne d'état du dossier du PC : un raccourci vers son réglage.
async function paintArchive() {
  const s = await archive.summary();
  archiveLine.replaceChildren(...(s ? [icon('projects'), h('span', {}, s.text)] : []));
  archiveLine.className = `sync-line ${s?.level || ''}`;
}
archive.archiveBus.addEventListener('status', paintArchive);
sync.syncBus.addEventListener('pulled', async () => {
  onDataChange();
  // Une note ouverte modifiée sur un autre appareil : on la recharge si on n'est pas en train d'écrire.
  if (editor && !editor.isDirty()) {
    const fresh = await store.getNote(editor.note.id);
    if (fresh && fresh.updatedAt > editor.note.updatedAt) {
      const id = editor.note.id;
      await closeEditor();
      await openNote(id);
    }
  }
});

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (isDialogOpen()) return;
    if (notesState) document.querySelector('.search-input')?.focus();
    else { pendingSearch = ''; location.hash = '#/notes'; }
  }
});

window.addEventListener('pagehide', () => { editor?.destroy(); });

/* ---------- Hors connexion (service worker) ---------- */

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    // Rien en cours : recharger ne fait perdre ni saisie, ni fenêtre ouverte.
    const isIdle = () => !editor?.isDirty() && !isDialogOpen() && !isEntering() && !notesState?.selecting
      && !document.querySelector('.quick.open') && !document.activeElement?.matches('input, textarea, select, [contenteditable="true"]');
    let shownAt = Date.now(); // dernier retour sur l'application
    let ready = null; // nouvelle version prête, pas encore en service
    const apply = () => ready?.postMessage('skipWaiting');
    const offer = (worker) => {
      ready = worker;
      // À l'ouverture ou en arrière-plan, la mise à jour se fait seule ; sinon on la propose.
      if (isIdle() && (document.hidden || Date.now() - shownAt < 10000)) { apply(); return; }
      toast('Une nouvelle version de Crescent est prête.', {
        action: 'Mettre à jour', duration: 0, onAction: apply,
      });
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
      });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (isIdle()) apply();
        return;
      }
      shownAt = Date.now();
      if (navigator.onLine) reg.update().catch(() => {});
    });
  }).catch((err) => console.warn('Service worker non enregistré', err));
}

onDataChange();
paintSync();
paintArchive();
route();
store.linkExistingMilestones().catch((e) => console.warn(e));
sync.start();
archive.start();
