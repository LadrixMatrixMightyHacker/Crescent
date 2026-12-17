// Crescent : structure de l'application, navigation et écrans.
import { h, icon, longDate, shortDate, formatSize, debounce, toast, choiceSheet } from './util.js';
import { exportNotes, exportEverything, FORMATS } from './export.js';
import * as store from './store.js';
import { createEditor } from './editor.js';

export const APP_VERSION = '0.2.0';

const NAV = [
  { name: 'today', label: 'Aujourd’hui', icon: 'today' },
  { name: 'tasks', label: 'Tâches', icon: 'tasks' },
  { name: 'notes', label: 'Notes', icon: 'notes' },
  { name: 'projects', label: 'Projets', icon: 'projects' },
  { name: 'gantt', label: 'Gantt', icon: 'gantt' },
];


/* ---------- Squelette ---------- */

const main = h('main', { class: 'main', id: 'main' });
const notesCount = h('span', { class: 'count' });
const offlinePill = h('div', { class: 'offline-pill', hidden: navigator.onLine }, 'Hors connexion · tout reste enregistré ici');

function navLink(item, extra) {
  return h('a', { href: `#/${item.name}`, class: 'nav-link', dataset: { route: item.name } },
    icon(item.icon), h('span', { class: 'label' }, item.label), extra);
}

const sidebar = h('aside', { class: 'sidebar' },
  h('div', { class: 'brand' }, icon('logo', 'brand-icon'), h('span', {}, 'crescent')),
  h('nav', { class: 'nav' },
    ...NAV.map((item) => navLink(item, item.name === 'notes' ? notesCount
      : item.name === 'today' ? null : h('span', { class: 'soon' }, 'bientôt'))),
  ),
  h('div', { class: 'sidebar-section' },
    h('div', { class: 'section-label' }, 'Projets'),
    h('p', { class: 'muted small' }, 'Tes projets apparaîtront ici à l’étape 3.'),
  ),
  h('div', { class: 'sidebar-bottom' },
    h('a', { href: '#/settings', class: 'nav-link', dataset: { route: 'settings' } }, icon('gear'), h('span', { class: 'label' }, 'Réglages')),
  ),
);

const tabbar = h('nav', { class: 'tabbar' },
  ...NAV.map((item) => h('a', { href: `#/${item.name}`, class: 'tab', dataset: { route: item.name } },
    icon(item.icon), h('span', {}, item.label))),
);

const fab = h('button', { class: 'fab', 'aria-label': 'Nouvelle note', onclick: newNote }, icon('plus'));

document.body.append(h('div', { class: 'app' }, sidebar, main, tabbar, fab), offlinePill);

window.addEventListener('online', () => { offlinePill.hidden = true; });
window.addEventListener('offline', () => { offlinePill.hidden = false; });

/* ---------- Navigation ---------- */

let editor = null;
let view = null; // nom de l'écran affiché

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/');
  return { name: parts[0] || 'today', id: parts[1] ? decodeURIComponent(parts[1]) : null };
}

async function closeEditor() {
  if (editor) {
    const e = editor;
    editor = null;
    await e.destroy();
  }
}

async function route() {
  const { name, id } = parseHash();
  document.querySelectorAll('[data-route]').forEach((a) => a.classList.toggle('active', a.dataset.route === name));
  document.body.dataset.view = name;
  document.body.classList.toggle('editing', name === 'notes' && !!id);

  if (name === 'notes' && view === 'notes') {
    await openNote(id);
    return;
  }
  await closeEditor();
  view = name;
  main.scrollTop = 0;
  if (name === 'today') return renderToday();
  if (name === 'notes') return renderNotes(id);
  if (name === 'settings') return renderSettings();
  if (name === 'tasks') return renderSoon('Tâches', 'tasks', 'Les tâches, avec leurs dates et leurs colonnes « à faire, en cours, terminé », arrivent à l’étape 3.');
  if (name === 'projects') return renderSoon('Projets', 'projects', 'Les projets arrivent à l’étape 3, avec leurs tâches et leurs notes rattachées.');
  if (name === 'gantt') return renderSoon('Gantt', 'gantt', 'Le diagramme de Gantt arrive à l’étape 4. Il sera calculé à partir des dates et de l’avancement de tes tâches.');
  location.hash = '#/today';
}

window.addEventListener('hashchange', route);

async function newNote() {
  const note = await store.createNote();
  askPersistence();
  location.hash = `#/notes/${note.id}`;
}

/* ---------- Écran Aujourd’hui ---------- */

function pageHeader(titleText, sub, actions = []) {
  return h('header', { class: 'page-header' },
    h('div', { class: 'page-title' },
      h('span', { class: 'mobile-moon' }, icon('logo', 'logo-mark')),
      h('div', {}, h('h1', {}, titleText), sub ? h('div', { class: 'sub' }, sub) : null),
    ),
    h('div', { class: 'header-actions' }, ...actions),
  );
}

function searchBox(onInput, value = '') {
  const input = h('input', { type: 'search', class: 'search-input', placeholder: 'Rechercher…', 'aria-label': 'Rechercher', value });
  input.addEventListener('input', () => onInput(input.value));
  return h('label', { class: 'search' }, icon('search'), input, h('kbd', { class: 'kbd' }, isMac() ? '⌘K' : 'Ctrl K'));
}

function isMac() {
  return /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
}

function noteCard(note) {
  const excerpt = store.noteExcerpt(note);
  const s = store.noteStats(note);
  return h('a', { class: 'card note-card', href: `#/notes/${note.id}` },
    h('h3', {}, store.noteTitle(note)),
    excerpt ? h('p', { class: 'muted clamp' }, excerpt) : null,
    h('div', { class: 'card-foot' },
      h('span', { class: 'muted small' }, shortDate(note.updatedAt)),
      s.checks ? h('span', { class: 'chip' }, icon('checklist'), `${s.checked}/${s.checks}`) : null,
      s.images ? h('span', { class: 'chip' }, icon('photo'), String(s.images)) : null,
      s.files ? h('span', { class: 'chip' }, icon('clip'), String(s.files)) : null,
    ),
  );
}

async function renderToday() {
  const notes = await store.listNotes();
  const header = pageHeader('Aujourd’hui', longDate(), [
    h('div', { class: 'wide-only' }, searchBox((q) => { location.hash = '#/notes'; pendingSearch = q; })),
    h('a', { class: 'icon-btn narrow-only', href: '#/notes', 'aria-label': 'Rechercher', onclick: () => { pendingSearch = ''; } }, icon('search')),
    h('a', { class: 'icon-btn narrow-only', href: '#/settings', 'aria-label': 'Réglages' }, icon('gear')),
    h('button', { class: 'btn btn-primary wide-only', onclick: newNote }, icon('plus'), 'Nouvelle note'),
  ]);

  const recent = notes.slice(0, 4);
  main.replaceChildren(h('div', { class: 'page' },
    header,
    h('div', { class: 'today-grid' },
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', {}, 'Tâches')),
        h('div', { class: 'empty' },
          icon('tasks', 'empty-icon'),
          h('p', {}, 'Les tâches et les projets arrivent à l’étape 3.'),
          h('p', { class: 'muted small' }, 'Pour l’instant, tu peux faire tes listes dans une note avec des cases à cocher.'),
        ),
      ),
      h('section', { class: 'recent' },
        h('div', { class: 'panel-head plain' }, h('h2', {}, 'Notes récentes'), h('a', { href: '#/notes', class: 'link' }, 'Tout voir')),
        recent.length
          ? h('div', { class: 'cards' }, ...recent.map(noteCard))
          : h('div', { class: 'card empty' },
            h('p', {}, 'Aucune note pour l’instant.'),
            h('button', { class: 'btn btn-primary', onclick: newNote }, icon('plus'), 'Créer ma première note'),
          ),
      ),
    ),
  ));
}

/* ---------- Écran Notes ---------- */

let pendingSearch = null;
let notesState = null;

async function renderNotes(id) {
  const query = pendingSearch ?? '';
  const focusSearch = pendingSearch !== null;
  pendingSearch = null;

  const list = h('div', { class: 'note-list' });
  const countEl = h('span', { class: 'muted' });
  const editorPane = h('section', { class: 'notes-editor-pane' });
  const search = searchBox((q) => { notesState.query = q; refreshList(); }, query);
  const selCount = h('span', { class: 'sel-count' });
  const selectBar = h('div', { class: 'select-bar', hidden: true },
    h('button', { class: 'btn', onclick: () => setSelecting(false) }, 'Annuler'),
    h('button', { class: 'btn', onclick: selectAllVisible }, 'Tout'),
    h('button', { class: 'btn btn-primary', onclick: exportSelected }, icon('export'), h('span', {}, 'Exporter '), selCount),
  );

  const view_ = h('div', { class: 'notes-view' },
    h('section', { class: 'notes-list-pane' },
      h('header', { class: 'list-header' },
        h('div', { class: 'page-title' },
          h('span', { class: 'mobile-moon' }, icon('logo', 'logo-mark')),
          h('div', {}, h('h1', {}, 'Notes'), h('div', { class: 'sub' }, countEl)),
        ),
        h('div', { class: 'list-actions' },
          h('button', { class: 'icon-btn', 'aria-label': 'Sélectionner des notes', title: 'Sélectionner pour exporter', onclick: () => setSelecting(true) }, icon('select')),
          h('button', { class: 'icon-btn', 'aria-label': 'Nouvelle note', title: 'Nouvelle note', onclick: newNote }, icon('plus')),
        ),
      ),
      search,
      list,
      selectBar,
    ),
    editorPane,
  );
  notesState = { query, list, countEl, editorPane, view: view_, selecting: false, selected: new Set(), selectBar, selCount, visible: [] };
  main.replaceChildren(view_);
  await refreshList();
  await openNote(id);
  if (focusSearch) search.querySelector('input').focus();
}

function matches(note, q) {
  if (!q) return true;
  const hay = `${note.title}\n${store.noteText(note)}`.toLocaleLowerCase('fr');
  return q.toLocaleLowerCase('fr').split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

async function refreshList() {
  if (!notesState) return;
  const all = await store.listNotes();
  const notes = all.filter((n) => matches(n, notesState.query));
  notesState.visible = notes;
  const alive = new Set(all.map((n) => n.id));
  for (const id of notesState.selected) if (!alive.has(id)) notesState.selected.delete(id);
  updateSelectBar();
  notesState.countEl.textContent = notesState.query
    ? `${notes.length} sur ${all.length}`
    : `${all.length} note${all.length > 1 ? 's' : ''}`;
  const activeId = editor?.note.id;
  notesState.list.replaceChildren(...(notes.length ? notes.map((n) => noteRow(n, n.id === activeId)) : [
    h('p', { class: 'muted empty-list' }, notesState.query ? 'Aucune note ne correspond.' : 'Aucune note. Appuie sur + pour commencer.'),
  ]));
}

function noteRow(note, active) {
  const s = store.noteStats(note);
  const excerpt = store.noteExcerpt(note);
  const selected = notesState?.selected.has(note.id);
  const onclick = (e) => {
    if (!notesState?.selecting) return;
    e.preventDefault();
    if (notesState.selected.has(note.id)) notesState.selected.delete(note.id);
    else notesState.selected.add(note.id);
    e.currentTarget.classList.toggle('selected', notesState.selected.has(note.id));
    updateSelectBar();
  };
  return h('a', { class: `note-row ${active ? 'active' : ''} ${selected ? 'selected' : ''}`, href: `#/notes/${note.id}`, dataset: { id: note.id }, onclick },
    h('span', { class: 'sel-box' }, icon('check')),
    h('div', { class: 'note-row-title' }, note.pinned ? icon('pin', 'pin-mark') : null, h('span', {}, store.noteTitle(note))),
    h('div', { class: 'note-row-sub' },
      h('span', { class: 'date' }, shortDate(note.updatedAt)),
      h('span', { class: 'excerpt' }, excerpt || (s.images ? 'Photo' : s.files ? 'Fichier joint' : 'Pas de texte')),
    ),
    (s.checks || s.images || s.files) ? h('div', { class: 'note-row-badges' },
      s.checks ? h('span', { class: 'chip' }, icon('checklist'), `${s.checked}/${s.checks}`) : null,
      s.images ? h('span', { class: 'chip' }, icon('photo'), String(s.images)) : null,
      s.files ? h('span', { class: 'chip' }, icon('clip'), String(s.files)) : null,
    ) : null,
  );
}

async function openNote(id) {
  if (!notesState) return;
  if (editor && editor.note.id === id) return;
  await closeEditor();
  const pane = notesState.editorPane;
  notesState.view.classList.toggle('has-note', !!id);
  if (!id) {
    pane.replaceChildren(h('div', { class: 'empty editor-empty' },
      icon('notes', 'empty-icon'),
      h('p', {}, 'Choisis une note ou crée-en une nouvelle.'),
      h('button', { class: 'btn btn-primary', onclick: newNote }, icon('plus'), 'Nouvelle note'),
    ));
    markActive(null);
    return;
  }
  const note = await store.getNote(id);
  if (!note) {
    toast('Cette note n’existe plus.');
    location.replace('#/notes');
    return;
  }
  editor = createEditor(note, {
    onBack: () => { location.hash = '#/notes'; },
    onDeleted: () => { editor = null; toast('Note supprimée'); location.hash = '#/notes'; },
  });
  pane.replaceChildren(editor.el);
  markActive(id);
  editor.focusStart();
}

function setSelecting(on) {
  if (!notesState) return;
  notesState.selecting = on;
  notesState.selected.clear();
  notesState.view.classList.toggle('selecting', on);
  notesState.list.querySelectorAll('.note-row.selected').forEach((r) => r.classList.remove('selected'));
  updateSelectBar();
}

function updateSelectBar() {
  if (!notesState) return;
  notesState.selectBar.hidden = !notesState.selecting;
  const n = notesState.selected.size;
  notesState.selCount.textContent = n ? `(${n})` : '';
  notesState.selectBar.querySelector('.btn-primary').disabled = !n;
}

function selectAllVisible() {
  const ids = notesState.visible.map((n) => n.id);
  const all = ids.every((id) => notesState.selected.has(id));
  ids.forEach((id) => (all ? notesState.selected.delete(id) : notesState.selected.add(id)));
  notesState.list.querySelectorAll('.note-row').forEach((r) => r.classList.toggle('selected', notesState.selected.has(r.dataset.id)));
  updateSelectBar();
}

async function exportSelected() {
  const all = await store.listNotes();
  const notes = all.filter((n) => notesState.selected.has(n.id));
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

function markActive(id) {
  notesState?.list.querySelectorAll('.note-row').forEach((r) => r.classList.toggle('active', r.dataset.id === id));
}

/* ---------- Écrans à venir ---------- */

function renderSoon(title, iconName, text) {
  main.replaceChildren(h('div', { class: 'page' },
    pageHeader(title, 'Bientôt disponible'),
    h('section', { class: 'panel empty soon-panel' },
      icon(iconName, 'empty-icon'),
      h('p', {}, text),
    ),
  ));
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
  let persisted = false;
  let estimate = null;
  try {
    persisted = (await navigator.storage?.persisted?.()) || false;
    estimate = await navigator.storage?.estimate?.();
  } catch { /* ignoré */ }

  const notes = await store.listNotes();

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

  main.replaceChildren(h('div', { class: 'page narrow' },
    pageHeader('Réglages', `Version ${APP_VERSION}`),
    h('section', { class: 'panel settings' },
      h('h2', {}, 'Installer sur cet appareil'),
      installBlock,
    ),
    h('section', { class: 'panel settings' },
      h('h2', {}, 'Stockage sur cet appareil'),
      h('p', {}, `${notes.length} note${notes.length > 1 ? 's' : ''}`,
        estimate?.usage != null ? ` · ${formatSize(estimate.usage)} utilisés` : ''),
      persisted
        ? h('p', { class: 'ok' }, icon('check'), 'Données protégées : le navigateur ne les effacera pas pour faire de la place.')
        : h('div', {},
          h('p', { class: 'muted' }, 'Le navigateur peut, en cas de manque d’espace, effacer les données des sites. Installer Crescent sur l’écran d’accueil réduit fortement ce risque.'),
          h('button', { class: 'btn', onclick: async () => { await askPersistence(); renderSettings(); } }, 'Protéger mes données'),
        ),
    ),
    h('section', { class: 'panel settings' },
      h('h2', {}, 'Exporter mes notes'),
      h('p', { class: 'muted' }, 'Une archive .zip avec toutes tes notes en Markdown, leurs photos et fichiers, et une copie brute des données.'),
      h('button', { class: 'btn', onclick: exportEverything }, icon('export'), 'Tout exporter'),
      h('p', { class: 'muted small' }, 'Pour exporter seulement certaines notes, utilise le bouton de sélection dans la liste des notes, ou le menu ⋯ d’une note.'),
    ),
    h('section', { class: 'panel settings' },
      h('h2', {}, 'Synchronisation'),
      h('p', { class: 'muted' }, 'Arrive à l’étape 2. Pour l’instant, tes notes restent uniquement sur cet appareil.'),
    ),
  ));
}

/* ---------- Mises à jour en direct ---------- */

const onDataChange = debounce(async () => {
  const notes = await store.listNotes();
  notesCount.textContent = notes.length ? String(notes.length) : '';
  if (view === 'notes') refreshList();
  else if (view === 'today') renderToday();
}, 250);
store.bus.addEventListener('change', onDataChange);

document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (view === 'notes') document.querySelector('.search-input')?.focus();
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
    const offer = (worker) => {
      toast('Une nouvelle version de Crescent est prête.', {
        action: 'Mettre à jour', duration: 0, onAction: () => worker.postMessage('skipWaiting'),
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
      if (document.visibilityState === 'visible' && navigator.onLine) reg.update().catch(() => {});
    });
  }).catch((err) => console.warn('Service worker non enregistré', err));
}

onDataChange();
route();
