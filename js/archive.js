// Archivage automatique dans un dossier du PC (Chrome ou Edge sur ordinateur) :
// les notes en .txt et un classeur Excel par projet.
//
// Le dossier choisi/
//   Notes/                     les notes sans projet
//   Projets/Tous les projets.xlsx   Gantt et tâches de tous les projets
//   Projets/<projet>/          l'Excel (Gantt et tâches) et la note principale
//     <catégorie>/             les notes de cette catégorie
//     Notes sans catégorie/
//
// - Sens unique : Crescent écrit dans le dossier, il n'y relit jamais de données.
// - On ne remplace et on n'efface que ce qui est inscrit dans l'index (créé par
//   Crescent), et on n'efface que si Crescent sait que l'élément a été supprimé,
//   déplacé ou verrouillé : un appareil encore vide n'efface donc rien.
// - Une note verrouillée n'est jamais écrite.
import * as db from './db.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { noteToText, safeName } from './export.js';
import { projectWorkbook, generalWorkbook, isLate } from './xlsx.js';
import { h, icon, toast, confirmSheet } from './util.js';

// Sous-dossiers créés par d'anciennes versions.
const WRAPPER = '9 - Projets'; // 1.3.0 : gardé s'il existe
const LEGACY = 'Crescent'; // 1.1.0 : vidé puis retiré
const INDEX = 'index-crescent.json';
const FORMAT = 3; // à augmenter si la présentation des fichiers change
const OPTS = { mode: 'readwrite' };

export const archiveBus = new EventTarget();
let state = { level: '', text: '' };

function setState(level, text) {
  if (level === 'error' && state.level !== 'error') {
    toast('Crescent n’arrive plus à écrire dans ton dossier du PC.', { action: 'Voir', duration: 15000, onAction: () => { location.hash = '#/settings'; } });
  }
  state = { level, text };
  archiveBus.dispatchEvent(new Event('status'));
}

// Un PC à écran tactile reste un PC : on se fie au système, pas au pointeur.
const onPhone = () => /Android|iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function supported() {
  return typeof window.showDirectoryPicker === 'function' && !onPhone();
}

// Ligne d'état de la barre latérale (null : rien à montrer sur cet appareil).
export async function summary() {
  if (!supported()) return null;
  if (!(await getDir())) return { level: 'warn', text: 'Dossier du PC : à choisir' };
  if (state.level === 'ok') return { level: 'ok', text: state.text.replace('Dossier', 'Dossier du PC') };
  return { level: state.level, text: state.level ? 'Dossier du PC : à vérifier' : 'Dossier du PC : en attente' };
}

const getDir = async () => (await db.get('meta', 'archiveDir'))?.value || null;

/* ---------- Fichiers ---------- */

async function openDir(root, parts, create = false) {
  let dir = root;
  for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
  return dir;
}

const split = (path) => { const parts = path.split('/'); return [parts.slice(0, -1), parts[parts.length - 1]]; };

async function writeFile(root, path, data) {
  const [dirs, name] = split(path);
  const file = await (await openDir(root, dirs, true)).getFileHandle(name, { create: true });
  const out = await file.createWritable();
  try {
    await out.write(data);
    await out.close(); // l'ancien fichier n'est remplacé qu'ici, une fois tout écrit
  } catch (err) {
    await out.abort().catch(() => {});
    throw err;
  }
}

async function exists(root, path) {
  const [dirs, name] = split(path);
  try {
    await (await openDir(root, dirs)).getFileHandle(name);
    return true;
  } catch (err) {
    if (err.name === 'NotFoundError') return false;
    if (err.name === 'TypeMismatchError') return true;
    throw err;
  }
}

async function removeFile(root, path) {
  const [dirs, name] = split(path);
  try {
    await (await openDir(root, dirs)).removeEntry(name);
  } catch (err) {
    if (err.name !== 'NotFoundError') throw err;
  }
}

// Nom accepté par Windows : ni point final, ni nom réservé.
function fileBase(name, fallback) {
  const s = safeName(name, fallback).replace(/[. ]+$/, '') || fallback;
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? `_${s}` : s;
}

async function signature(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${FORMAT}\n${text}`));
  return [...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function readIndex(root) {
  try {
    const j = JSON.parse(await (await (await root.getFileHandle(INDEX)).getFile()).text());
    if (j?.app === 'Crescent' && j.files) return { files: j.files, dirs: j.dirs || [] };
  } catch (err) {
    if (err.name !== 'NotFoundError' && !(err instanceof SyntaxError)) throw err;
  }
  return { files: {}, dirs: [] };
}

/* ---------- Ce qui doit être dans le dossier ---------- */

// Donne à chaque nom une version unique dans son dossier.
function namer() {
  const used = new Set();
  return (base) => {
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})`;
    used.add(name.toLowerCase());
    return name;
  };
}

async function wantedFiles() {
  const wanted = [];
  const dirs = ['Notes', 'Projets'];
  const projects = (await store.listProjects()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
  const dirOf = new Map(); // projet -> dossier
  const catDir = new Map(); // « projet/catégorie » -> dossier
  const projectName = namer();
  for (const p of projects) {
    const dir = `Projets/${projectName(fileBase(p.name, 'Projet'))}`;
    dirOf.set(p.id, dir);
    const catName = namer();
    catDir.set(`${p.id}/`, `${dir}/${catName('Notes sans catégorie')}`);
    for (const c of p.categories || []) catDir.set(`${p.id}/${c.id}`, `${dir}/${catName(fileBase(c.name, 'Catégorie'))}`);
  }
  dirs.push(...dirOf.values(), ...catDir.values());
  for (const n of await store.listNotes({ all: true })) {
    if (n.locked || store.isEmptyNote(n)) continue;
    const text = noteToText(n);
    const base = fileBase(store.noteTitle(n), 'Note');
    const file = { ext: '.txt', content: text, data: async () => `\ufeff${text.replace(/\n/g, '\r\n')}` };
    const dir = dirOf.get(n.projectId);
    if (!dir) wanted.push({ ...file, key: `note:${n.id}`, dir: 'Notes', base });
    else if (n.role === 'main') wanted.push({ ...file, key: `pnote:${n.id}`, dir, base: fileBase(`Note principale - ${base}`, 'Note principale') });
    else wanted.push({ ...file, key: `pnote:${n.id}`, dir: catDir.get(`${n.projectId}/${n.categoryId || ''}`) || catDir.get(`${n.projectId}/`), base });
  }
  const tasks = await store.listTasks();
  const facts = (project, list) => [
    project && [project.name, project.color, project.state, project.categories],
    list.map((t) => [t.id, t.title, t.status, t.start, t.due, t.notes, !!t.milestone, t.milestoneId, t.categoryId, t.doneAt, isLate(t)]),
  ];
  for (const p of projects) {
    const dir = dirOf.get(p.id);
    const list = tasks.filter((t) => t.projectId === p.id);
    wanted.push({ key: `project:${p.id}`, dir, base: split(dir)[1], ext: '.xlsx', content: JSON.stringify(facts(p, list)), data: () => projectWorkbook(p, list) });
  }
  if (projects.length || tasks.length) {
    const ranked = await store.listProjects();
    wanted.push({
      key: 'all:', dir: 'Projets', base: 'Tous les projets', ext: '.xlsx',
      content: JSON.stringify([...ranked, null].map((p) => facts(p, tasks.filter((t) => (t.projectId || null) === (p?.id || null))))),
      data: () => generalWorkbook(ranked, tasks),
    });
  }
  return { wanted, dirs };
}

// Garde le nom déjà attribué s'il convient encore, sinon en cherche un libre.
async function pickPath(root, w, current, taken) {
  if (current) {
    const [dirs, name] = split(current);
    const stem = name.slice(0, -w.ext.length);
    const rest = stem.startsWith(w.base) ? stem.slice(w.base.length) : null;
    if (dirs.join('/') === w.dir && name.endsWith(w.ext) && rest !== null && /^( \(\d+\))?$/.test(rest)) return current;
  }
  for (let i = 1; ; i++) {
    const path = `${w.dir && `${w.dir}/`}${w.base}${i > 1 ? ` (${i})` : ''}${w.ext}`;
    if (!taken.has(path.toLowerCase()) && !(await exists(root, path))) return path;
  }
}

/* ---------- Archivage ---------- */

// Ce qui n'est plus voulu : effaçable seulement si Crescent en connaît la raison.
async function disposable() {
  const notes = new Set((await db.getAll('notes')).map((n) => n.id));
  const projects = new Set((await db.getAll('projects')).filter((p) => p.deleted).map((p) => p.id));
  const anyTask = (await db.getAll('tasks')).length > 0;
  return (key) => {
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    if (kind === 'note' || kind === 'pnote') return notes.has(id);
    if (kind === 'project') return id === 'none' ? anyTask : projects.has(id);
    return false;
  };
}

// Sous-dossier d'une ancienne version, reconnu à son index.
async function oldRoot(dir, name) {
  try {
    const d = await dir.getDirectoryHandle(name);
    await d.getFileHandle(INDEX);
    return d;
  } catch (err) {
    if (err.name === 'NotFoundError' || err.name === 'TypeMismatchError') return null;
    throw err;
  }
}

// Où écrire : directement dans le dossier choisi, sauf si la version 1.3.0 y a
// déjà créé « 9 - Projets ». old : les anciens sous-dossiers à retirer.
async function locate(dir) {
  for await (const _ of dir.keys()) break; // échoue si le dossier a été déplacé ou renommé
  const legacy = await oldRoot(dir, LEGACY);
  const wrapper = await oldRoot(dir, WRAPPER);
  const direct = /^9\s*-\s*projets$/i.test(dir.name) || await exists(dir, INDEX);
  const inside = wrapper && !direct;
  return {
    root: inside ? wrapper : dir,
    label: inside ? `${dir.name} › ${WRAPPER}` : dir.name,
    old: [legacy && LEGACY, wrapper && !inside && WRAPPER].filter(Boolean),
  };
}

// Fichiers de l'index encore présents (un fichier effacé ou un dossier renommé
// à la main est ainsi recréé).
async function presentFiles(root, index) {
  const found = new Set();
  for (const d of new Set(Object.values(index).map((f) => split(f.path)[0].join('/')))) {
    try {
      const dir = await openDir(root, d ? d.split('/') : []);
      for await (const name of dir.keys()) found.add(d ? `${d}/${name}` : name);
    } catch (err) {
      if (err.name !== 'NotFoundError' && err.name !== 'TypeMismatchError') throw err;
    }
  }
  return found;
}

// Retire un ancien sous-dossier, une fois le nouveau rempli. Tes propres
// documents, et ce que cet appareil ne connaît pas, y restent.
async function clearOld(dir, name, known) {
  const root = await dir.getDirectoryHandle(name);
  const { files, dirs } = await readIndex(root);
  const all = new Set(dirs);
  for (const f of Object.values(files)) {
    const parts = split(f.path)[0];
    parts.forEach((_, i) => all.add(parts.slice(0, i + 1).join('/')));
  }
  const left = {};
  for (const [k, f] of Object.entries(files)) {
    try {
      if (!known(k)) throw new Error('inconnu sur cet appareil');
      await removeFile(root, f.path);
    } catch (err) {
      if (err.name === 'NotAllowedError') throw err;
      left[k] = f;
    }
  }
  for (const d of [...all].sort((a, b) => b.length - a.length)) {
    try { await removeFile(root, d); } catch { /* pas vide */ }
  }
  if (Object.keys(left).length) return;
  await removeFile(root, INDEX);
  try { await dir.removeEntry(name); } catch { /* contient tes propres documents */ }
}

async function writeAll(dir, force) {
  const { root, old } = await locate(dir);
  const { files: index, dirs: oldDirs } = await readIndex(root);
  const present = await presentFiles(root, index);
  const made = new Set(oldDirs); // dossiers créés par Crescent
  const taken = new Set(Object.values(index).map((f) => f.path.toLowerCase()));
  const failed = [];
  let written = 0;
  let touched = false;
  const attempt = async (path, fn) => {
    try {
      await fn();
      return true;
    } catch (err) {
      if (err.name === 'NotAllowedError') throw err; // autorisation retirée
      console.warn('Archivage', path, err);
      failed.push(split(path)[1]);
      return false;
    }
  };
  try {
    const { wanted, dirs } = await wantedFiles();
    // D'abord effacer : une note verrouillée ne doit pas laisser de copie lisible.
    const keep = new Set(wanted.map((w) => w.key));
    const canDrop = await disposable();
    for (const [k, f] of Object.entries(index)) {
      if (keep.has(k) || !canDrop(k)) continue;
      if (await attempt(f.path, () => removeFile(root, f.path))) { delete index[k]; touched = true; }
    }
    for (const d of dirs) {
      try {
        await openDir(root, d.split('/'));
      } catch (err) {
        if (err.name !== 'NotFoundError') throw err;
        await openDir(root, d.split('/'), true);
        made.add(d);
        touched = true;
      }
    }
    for (const w of wanted) {
      const cur = index[w.key];
      const sig = await signature(w.content);
      const path = await pickPath(root, w, cur?.path, taken);
      if (!force && cur?.sig === sig && cur.path === path && present.has(path)) continue;
      const ok = await attempt(path, async () => writeFile(root, path, await w.data()));
      if (!ok) continue;
      taken.add(path.toLowerCase());
      written += 1;
      touched = true;
      index[w.key] = { path, sig };
      if (cur && cur.path !== path && !(await attempt(cur.path, () => removeFile(root, cur.path)))) {
        index[`old:${cur.path}`] = { path: cur.path, sig: '' };
      }
    }
    // Anciennes copies qui étaient ouvertes ailleurs au moment du changement de nom.
    for (const [k, f] of Object.entries(index)) {
      if (!k.startsWith('old:') || failed.includes(split(f.path)[1])) continue;
      if (await attempt(f.path, () => removeFile(root, f.path))) { delete index[k]; touched = true; }
    }
    // Dossiers devenus inutiles, du plus profond au moins profond. Le navigateur
    // refuse d'effacer un dossier qui contient encore quelque chose, et c'est voulu.
    const need = new Set([...dirs, ...Object.values(index).map((f) => split(f.path)[0].join('/'))].map((d) => d.toLowerCase()));
    for (const d of [...made].sort((a, b) => b.length - a.length)) {
      if (need.has(d.toLowerCase())) continue;
      try {
        await removeFile(root, d);
        made.delete(d);
        touched = true;
      } catch { /* pas vide */ }
    }
  } finally {
    if (touched) await writeFile(root, INDEX, JSON.stringify({ app: 'Crescent', files: index, dirs: [...made] }, null, 1));
  }
  if (!failed.length) {
    const canDrop = await disposable();
    const { wanted } = await wantedFiles();
    const keep = new Set(wanted.map((w) => w.key));
    for (const name of old) await clearOld(dir, name, (k) => keep.has(k) || canDrop(k) || k.startsWith('old:'));
  }
  return { written, failed };
}

let running = false;
let again = false;

export async function archiveNow({ force = false } = {}) {
  if (!supported()) return false;
  const dir = await getDir();
  if (!dir) return false;
  if (running) { again = true; return false; }
  running = true;
  try {
    if ((await dir.queryPermission(OPTS)) !== 'granted') {
      setState('warn', 'En pause : le navigateur redemande ton autorisation.');
      return false;
    }
    // Une seule fenêtre de Crescent écrit à la fois.
    const res = await navigator.locks.request('crescent-archive', () => writeAll(dir, force));
    const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date());
    if (res.failed.length) {
      setState('warn', `Pas encore à jour : ${res.failed.slice(0, 3).join(', ')}${res.failed.length > 3 ? '…' : ''}. Ferme ce fichier s’il est ouvert ; je réessaie tout seul.`);
      schedule(60000);
      return false;
    }
    setState('ok', `Dossier à jour à ${time}`);
    return true;
  } catch (err) {
    console.error(err);
    if (err.name === 'NotAllowedError') setState('warn', 'En pause : le navigateur redemande ton autorisation.');
    else if (err.name === 'NotFoundError') setState('error', 'Dossier introuvable : il a sans doute été renommé ou déplacé. Choisis-le à nouveau et Crescent reprendra où il en était, sans rien perdre.');
    else setState('error', 'L’archivage n’a pas pu se faire. Il sera retenté au prochain changement.');
    return false;
  } finally {
    running = false;
    if (again) { again = false; schedule(1000); }
  }
}

let timer = null;
function schedule(ms = 5000) {
  clearTimeout(timer);
  timer = setTimeout(() => archiveNow(), ms);
}

async function allow() {
  const dir = await getDir();
  if (dir && (await dir.requestPermission(OPTS)) === 'granted') await archiveNow();
}

export async function start() {
  if (!supported()) return;
  store.bus.addEventListener('change', () => schedule());
  // Après chaque synchronisation réussie, on remet le dossier à jour.
  sync.syncBus.addEventListener('status', () => {
    const s = sync.status();
    if (s.level === 'ok' && !s.busy) schedule(500);
  });
  const dir = await getDir();
  if (!dir) return;
  schedule(3000);
  if ((await dir.queryPermission(OPTS)) !== 'granted') {
    toast('Ton dossier du PC attend ton autorisation.', { action: 'Autoriser', duration: 15000, onAction: () => allow().catch(console.warn) });
  }
}

/* ---------- Réglages ---------- */

let shown = null; // redessine la section si elle est à l'écran
archiveBus.addEventListener('status', () => shown?.());

async function choose(rerender) {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: 'crescent-archive', mode: 'readwrite', startIn: 'documents' });
  } catch (err) {
    if (err.name !== 'AbortError') console.warn(err);
    setState('warn', 'Aucun dossier choisi. Si le navigateur a parlé de « fichiers système », il refuse Documents, Bureau ou Téléchargements eux-mêmes : ouvre-les, puis choisis ou crée un dossier à l’intérieur.');
    rerender();
    return;
  }
  await db.put('meta', { key: 'archiveDir', value: dir });
  setState('', 'Première copie…');
  rerender();
  if (await archiveNow({ force: true })) toast('Ton dossier est en place');
  rerender();
}

export async function renderSettingsSection(el) {
  const rerender = () => (el.isConnected ? renderSettingsSection(el) : null);
  shown = rerender;
  const title = h('h2', {}, 'Dossier de tes projets sur ton PC');
  const what = 'Un dossier « Notes » pour tes notes sans projet, et un dossier « Projets » avec un Excel général et un dossier par projet (Excel, note principale, un dossier par catégorie), remis à jour à chaque synchronisation tant que Crescent est ouvert sur ton PC.';
  if (!supported()) {
    el.replaceChildren(title, h('p', { class: 'muted' }, onPhone()
      ? `${what} À activer depuis le PC : ce que tu écris ici y arrivera par la synchronisation.`
      : `${what} Ce navigateur ne sait pas écrire dans un dossier : ouvre Crescent dans Chrome ou Edge.`));
    return;
  }
  const dir = await getDir();
  const status = state.text ? h('p', { class: `sync-state ${state.level}` }, state.text) : '';
  if (!dir) {
    el.replaceChildren(title,
      h('p', { class: 'muted' }, what),
      h('ol', { class: 'steps' },
        h('li', {}, 'Clique le bouton ci-dessous.'),
        h('li', {}, 'Choisis ou crée le dossier, par exemple « 9 - Projets » : Crescent y range tout directement. Documents, Bureau et Téléchargements sont refusés tels quels, mais un dossier à l’intérieur convient.'),
        h('li', {}, 'Accepte quand le navigateur demande à modifier les fichiers.'),
      ),
      status,
      h('button', { class: 'btn btn-primary', onclick: () => choose(rerender) }, icon('projects'), 'Choisir le dossier…'),
      h('p', { class: 'muted small' }, 'Ces fichiers sont lisibles par toute personne qui utilise ce PC. Les notes verrouillées n’y sont jamais copiées, et les photos restent dans Crescent.'),
    );
    return;
  }
  const granted = (await dir.queryPermission(OPTS)) === 'granted';
  const label = granted ? await locate(dir).then((l) => l.label, () => dir.name) : dir.name;
  el.replaceChildren(title,
    h('p', {}, `Dossier : ${label}`),
    status,
    h('p', { class: 'muted small' }, 'Sens unique : modifier un de ces fichiers ne change rien dans Crescent, et ta modification sera remplacée. Une note supprimée ou verrouillée dans Crescent disparaît aussi du dossier. Les documents que tu y ajoutes toi-même ne sont jamais touchés. Tu peux renommer ce dossier : il suffira de le choisir à nouveau ici.'),
    h('div', { class: 'row' },
      granted
        ? h('button', { class: 'btn btn-primary', onclick: async () => { if (await archiveNow({ force: true })) toast('Dossier entièrement mis à jour'); rerender(); } }, icon('sync'), 'Tout réécrire maintenant')
        : h('button', { class: 'btn btn-primary', onclick: async () => { await allow().catch(console.warn); rerender(); } }, 'Autoriser à nouveau'),
      h('button', { class: 'btn', onclick: () => choose(rerender) }, 'Changer de dossier'),
      h('button', { class: 'btn', onclick: async () => {
        const ok = await confirmSheet({ title: 'Arrêter la mise à jour du dossier ?', message: 'Les fichiers déjà créés restent dans ton dossier, mais ne seront plus mis à jour.', confirm: 'Arrêter' });
        if (!ok) return;
        await db.remove('meta', 'archiveDir');
        setState('', '');
        rerender();
      } }, 'Arrêter'),
    ),
  );
}
