// Archivage automatique dans un dossier du PC (Chrome ou Edge sur ordinateur) :
// les notes en .txt et un classeur Excel par projet.
//
// Le dossier choisi/
//   Notes/                     les notes sans projet
//   Projets/Tous les projets.xlsx   Gantt et tâches de tous les projets
//   Projets/<rang> - <projet>/          l'Excel (Gantt et tâches) et la note principale
//     <catégorie>/             les notes de cette catégorie
//     Notes sans catégorie/
//
// Les images jointes à une « Identité graphique » sont copiées à côté de sa note, à son nom.
//
// - Sens unique : Crescent écrit dans le dossier, il n'y relit jamais de données.
//   Seule exception : les fichiers déposés pour les imports automatiques (voir imports.js
//   et livrables.js), que les livrables rangent aussi dans le dossier de leur projet.
// - On ne remplace et on n'efface que ce qui est inscrit dans l'index (créé par
//   Crescent), et on n'efface que si Crescent sait que l'élément a été supprimé,
//   déplacé ou verrouillé : un appareil encore vide n'efface donc rien.
// - Une note verrouillée n'est jamais écrite.
import * as db from './db.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { importAll, pending } from './imports.js';
import { isGraphic, imageExt } from './livrables.js';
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
  if (state.text.startsWith('Déplacement')) return { level: '', text: 'Dossier du PC : déplacement en cours' };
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

// Brouillon que le navigateur laisse à côté d'un fichier si on l'arrête en pleine écriture.
const DRAFT = '.crswap';
const dropDraft = (dir, name) => dir.removeEntry(name + DRAFT).catch(() => {});

async function writeFile(root, path, data) {
  const [dirs, name] = split(path);
  const dir = await openDir(root, dirs, true);
  await dropDraft(dir, name);
  const file = await dir.getFileHandle(name, { create: true });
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
    if (j?.app === 'Crescent' && j.files) return { files: j.files, dirs: j.dirs || [], moves: j.moves || [], plan: j.plan || [] };
  } catch (err) {
    if (err.name !== 'NotFoundError' && !(err instanceof SyntaxError)) throw err;
  }
  return { files: {}, dirs: [], moves: [], plan: [] };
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

// Images d'une note, sans l'aperçu d'un original joint aussi (« planche.jpg » et « planche.png »).
function noteImages(note) {
  const stem = (b) => (b.name || '').replace(/\.[^.]+$/, '').toLowerCase();
  const images = note.blocks.filter((b) => b.fileId && imageExt(b.name, b.type === 'image' ? 'image/jpeg' : b.mime));
  const originals = new Set(images.filter((b) => b.type === 'file').map(stem));
  return images.filter((b) => b.type === 'file' || !originals.has(stem(b)));
}

async function wantedImages(note, dir, base) {
  const images = noteImages(note);
  const out = [];
  for (const b of images) {
    const f = await db.get('files', b.fileId);
    const detail = images.length > 1 ? ` - ${safeName((b.name || '').replace(/\.[^.]+$/, ''), 'image').slice(0, 40)}` : '';
    out.push({
      key: `image:${note.id}/${b.fileId}`,
      dir,
      base: fileBase(base + detail, 'Image'),
      ext: imageExt(b.name, b.type === 'image' ? 'image/jpeg' : b.mime),
      content: `${b.fileId}:${f?.blobRev || 0}`,
      data: async () => f.blob,
      missing: !f?.blob || !!f.sealed, // pas encore reçue par la synchronisation
    });
  }
  return out;
}

async function wantedFiles() {
  const wanted = [];
  const dirs = ['Notes', 'Projets'];
  const ranked = await store.listProjects();
  const rank = new Map(ranked.map((p, i) => [p.id, i + 1])); // le numéro de la médaille
  const projects = [...ranked].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
  const dirOf = new Map(); // projet -> dossier
  const nameOf = new Map(); // projet -> nom sans le rang
  const catDir = new Map(); // « projet/catégorie » -> dossier
  const projectName = namer();
  for (const p of projects) {
    nameOf.set(p.id, projectName(fileBase(p.name, 'Projet')));
    const dir = `Projets/${rank.get(p.id)} - ${nameOf.get(p.id)}`;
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
    if (!dir) {
      wanted.push({ ...file, key: `note:${n.id}`, dir: 'Notes', base });
      if (isGraphic(n)) wanted.push(...await wantedImages(n, 'Notes', base));
    } else if (n.role === 'main') wanted.push({ ...file, key: `pnote:${n.id}`, dir, base: fileBase(`Note principale - ${base}`, 'Note principale') });
    else {
      const place = catDir.get(`${n.projectId}/${n.categoryId || ''}`) || catDir.get(`${n.projectId}/`);
      wanted.push({ ...file, key: `pnote:${n.id}`, dir: place, base });
      const category = projects.find((p) => p.id === n.projectId).categories?.find((c) => c.id === n.categoryId);
      if (isGraphic(n, category)) wanted.push(...await wantedImages(n, place, base));
    }
  }
  const next = await store.nextSessions();
  const spans = await store.sessionSpans();
  // Les dates d'une tâche sont celles de sa première et de sa dernière session ; un jalon garde la sienne.
  const tasks = (await store.listTasks()).map((t) => ({ ...t, status: store.taskStatus(t, next), ...(t.milestone ? {} : spans.get(t.id) || { start: null, due: null }) }));
  const facts = (project, list) => [
    project && [project.name, project.color, project.state, project.categories],
    list.map((t) => [t.id, t.title, t.status, t.start, t.due, t.notes, !!t.milestone, t.milestoneId, t.categoryId, t.doneAt, isLate(t)]),
  ];
  for (const p of projects) {
    const dir = dirOf.get(p.id);
    const list = tasks.filter((t) => t.projectId === p.id);
    wanted.push({ key: `project:${p.id}`, dir, base: nameOf.get(p.id), ext: '.xlsx', content: JSON.stringify(facts(p, list)), data: () => projectWorkbook(p, list) });
  }
  if (projects.length || tasks.length) {
    wanted.push({
      key: 'all:', dir: 'Projets', base: 'Tous les projets', ext: '.xlsx',
      content: JSON.stringify([...ranked, null].map((p) => facts(p, tasks.filter((t) => (t.projectId || null) === (p?.id || null))))),
      data: () => generalWorkbook(ranked, tasks),
    });
  }
  return { wanted, dirs, dirOf };
}

// Garde le nom déjà attribué s'il convient encore, sinon en cherche un libre.
// planned : chemins qu'un passage interrompu allait écrire, donc à nous.
async function pickPath(root, w, current, taken, planned) {
  if (current) {
    const [dirs, name] = split(current);
    const stem = name.slice(0, -w.ext.length);
    const rest = stem.startsWith(w.base) ? stem.slice(w.base.length) : null;
    if (dirs.join('/') === w.dir && name.endsWith(w.ext) && rest !== null && /^( \(\d+\))?$/.test(rest)) return current;
  }
  for (let i = 1; ; i++) {
    const path = `${w.dir && `${w.dir}/`}${w.base}${i > 1 ? ` (${i})` : ''}${w.ext}`;
    if (taken.has(path.toLowerCase())) continue;
    if (planned.has(path) || !(await exists(root, path))) return path;
  }
}

/* ---------- Documents personnels d'un dossier de projet renommé ---------- */

async function hasEntry(dir, name) {
  for (const get of ['getFileHandle', 'getDirectoryHandle']) {
    try {
      await dir[get](name);
      return true;
    } catch (err) {
      if (err.name === 'TypeMismatchError') return true;
      if (err.name !== 'NotFoundError') throw err;
    }
  }
  return false;
}

async function sameContent(a, b) {
  if (a.size !== b.size) return false;
  const STEP = 8 * 1024 * 1024;
  for (let i = 0; i < a.size; i += STEP) {
    const [x, y] = await Promise.all([a, b].map(async (f) => new Uint8Array(await f.slice(i, i + STEP).arrayBuffer())));
    if (x.length !== y.length || x.some((v, k) => v !== y[k])) return false;
  }
  return true;
}

// Ce qu'un déplacement interrompu a pu laisser sous ce nom : 'copy' (copie
// complète), 'empty' (fichier vide, pas encore rempli) ou null.
async function leftByUs(dst, name, file) {
  try {
    const there = await (await dst.getFileHandle(name)).getFile();
    if (file.size && !there.size) return 'empty';
    return (await sameContent(there, file)) ? 'copy' : null;
  } catch (err) {
    if (err.name === 'NotFoundError' || err.name === 'TypeMismatchError') return null;
    throw err;
  }
}

// Déplace un fichier sans jamais en remplacer un autre. L'original n'est effacé
// qu'une fois la copie complète ; s'il ne peut pas l'être, la copie est retirée.
async function moveFile(src, handle, dst) {
  const dot = handle.name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [handle.name.slice(0, dot), handle.name.slice(dot)] : [handle.name, ''];
  let name = handle.name;
  if (name.endsWith(DRAFT)) { await src.removeEntry(name); return; } // jamais un document : une écriture interrompue
  const file = await handle.getFile();
  const before = await leftByUs(dst, name, file);
  if (before === 'copy') { await src.removeEntry(handle.name); return; }
  if (!before) for (let i = 2; await hasEntry(dst, name); i++) name = `${stem} (${i})${ext}`;
  await dropDraft(dst, name);
  try {
    const copy = await dst.getFileHandle(name, { create: true });
    await file.stream().pipeTo(await copy.createWritable());
    if (!(await sameContent(await copy.getFile(), file))) throw new Error('copie incomplète');
    const now = await handle.getFile();
    if (now.size !== file.size || now.lastModified !== file.lastModified) throw new Error('modifié pendant la copie');
    await src.removeEntry(handle.name);
  } catch (err) {
    // L'original est-il toujours là ? Sinon la copie est la seule : on la garde.
    if (await hasEntry(src, handle.name)) await dst.removeEntry(name).catch(() => {});
    throw err;
  }
}

async function dropEmpty(parent, name, path, stuck) {
  try {
    await parent.removeEntry(name);
  } catch (err) {
    if (err.name === 'NotAllowedError') throw err;
    if (err.name !== 'NotFoundError') stuck.push(path);
  }
}

// Nombre de fichiers d'un dossier, sous-dossiers compris (0 s'il n'existe plus).
async function countFiles(root, path) {
  const count = async (dir) => {
    let n = 0;
    for await (const e of dir.values()) n += e.kind === 'file' ? 1 : await count(e);
    return n;
  };
  try {
    return await count(await openDir(root, path.split('/')));
  } catch (err) {
    if (err.name === 'NotFoundError' || err.name === 'TypeMismatchError') return 0;
    throw err;
  }
}

// Déplace ce qui reste d'un ancien dossier de projet. Renvoie les noms restés sur place.
// stuck reçoit les dossiers que le navigateur dit encore remplis alors qu'il n'y
// montre plus rien : il cache certains fichiers, comme les raccourcis Windows.
async function moveLeftovers(src, openDst, path, ours, made, stuck, onFile) {
  const left = [];
  const entries = [];
  for await (const e of src.values()) entries.push(e);
  for (const e of entries) {
    const p = `${path}/${e.name}`;
    if (ours.has(p.toLowerCase())) { left.push(e.name); continue; }
    try {
      if (e.kind === 'file') {
        onFile();
        await moveFile(src, e, await openDst());
        continue;
      }
      const openSub = async () => (await openDst()).getDirectoryHandle(e.name, { create: true });
      if (!made.has(p)) await openSub(); // un dossier créé par toi suit, même vide
      const rest = await moveLeftovers(e, openSub, p, ours, made, stuck, onFile);
      left.push(...rest);
      if (!rest.length) await dropEmpty(src, e.name, p, stuck);
    } catch (err) {
      if (err.name === 'NotAllowedError') throw err;
      console.warn('Déplacement', p, err);
      left.push(e.name);
    }
  }
  return left;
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
    if (kind === 'image') return notes.has(id.split('/')[0]);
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
  const { files: index, dirs: oldDirs, moves, plan: oldPlan } = await readIndex(root);
  const present = await presentFiles(root, index);
  const made = new Set(oldDirs); // dossiers créés par Crescent
  const taken = new Set(Object.values(index).map((f) => f.path.toLowerCase()));
  const failed = [];
  const stuck = [];
  let plan = oldPlan;
  let written = 0;
  let touched = false;
  const saveIndex = () => writeFile(root, INDEX, JSON.stringify({ app: 'Crescent', files: index, dirs: [...made], moves, plan }, null, 1));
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
    const { wanted, dirs, dirOf } = await wantedFiles();
    // Projets dont le dossier change de nom (rang ou titre).
    for (const [id, to] of dirOf) {
      const file = index[`project:${id}`];
      const from = file && split(file.path)[0].join('/');
      if (from && from !== to && !moves.some((m) => m.id === id && m.from === from)) moves.push({ id, from });
    }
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
    // On choisit d'abord tous les noms et on les note : après un arrêt brutal, le
    // passage suivant reconnaît ainsi ses propres fichiers.
    const planned = new Set(oldPlan);
    const jobs = [];
    for (const w of wanted) {
      if (w.missing) continue;
      const cur = index[w.key];
      const sig = await signature(w.content);
      const path = await pickPath(root, w, cur?.path, taken, planned);
      if (!force && cur?.sig === sig && cur.path === path && present.has(path)) continue;
      taken.add(path.toLowerCase());
      jobs.push({ w, cur, sig, path });
    }
    plan = [...new Set([...oldPlan, ...jobs.filter((j) => j.cur?.path !== j.path).map((j) => j.path)])];
    if (plan.length) { touched = true; await saveIndex(); }
    for (const { w, cur, sig, path } of jobs) {
      const ok = await attempt(path, async () => writeFile(root, path, await w.data()));
      if (!ok) continue;
      written += 1;
      touched = true;
      index[w.key] = { path, sig };
      if (cur && cur.path !== path && !(await attempt(cur.path, () => removeFile(root, cur.path)))) {
        index[`old:${cur.path}`] = { path: cur.path, sig: '' };
      }
    }
    const have = new Set(Object.values(index).map((f) => f.path));
    // Prévus par un passage interrompu, mais devenus inutiles depuis.
    for (const x of oldPlan) {
      if (have.has(x) || jobs.some((j) => j.path === x)) continue;
      touched = true;
      await attempt(x, () => removeFile(root, x));
      await removeFile(root, x + DRAFT).catch(() => {});
    }
    plan = plan.filter((x) => !have.has(x) && jobs.some((j) => j.path === x));
    // Anciennes copies qui étaient ouvertes ailleurs au moment du changement de nom.
    for (const [k, f] of Object.entries(index)) {
      if (!k.startsWith('old:') || failed.includes(split(f.path)[1])) continue;
      if (await attempt(f.path, () => removeFile(root, f.path))) { delete index[k]; touched = true; }
    }
    // Tes propres documents suivent leur projet dans son nouveau dossier.
    if (moves.length) {
      touched = true;
      await saveIndex();
      const current = new Set([...dirOf.values()].map((d) => d.toLowerCase()));
      const ours = new Set(Object.values(index).map((f) => f.path.toLowerCase()));
      // Les petits dossiers d'abord : un énorme dossier ne fait pas attendre les autres.
      const sizes = new Map();
      for (const m of moves) sizes.set(m, current.has(m.from.toLowerCase()) ? 0 : await countFiles(root, m.from));
      const total = [...sizes.values()].reduce((a, b) => a + b, 0);
      let done = 0;
      let shownAt = 0;
      const onFile = () => {
        done += 1;
        if (total < 20 || Date.now() - shownAt < 1000) return;
        shownAt = Date.now();
        setState('', `Déplacement de tes documents : ${Math.min(done, total)} sur ${total}. Laisse Crescent ouvert ; sinon, il reprendra à la prochaine ouverture.`);
      };
      for (const m of [...moves].sort((a, b) => sizes.get(a) - sizes.get(b))) {
        const to = dirOf.get(m.id);
        let left = [];
        if (to && !current.has(m.from.toLowerCase())) {
          try {
            const src = await openDir(root, m.from.split('/'));
            left = await moveLeftovers(src, () => openDir(root, to.split('/'), true), m.from, ours, made, stuck, onFile);
            const [up, name] = split(m.from);
            if (!left.length) await dropEmpty(await openDir(root, up), name, m.from, stuck);
          } catch (err) {
            if (err.name !== 'NotFoundError') throw err; // déjà parti
          }
        }
        failed.push(...left);
        if (!left.length && !stuck.some((x) => x === m.from || x.startsWith(`${m.from}/`))) moves.splice(moves.indexOf(m), 1);
      }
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
    if (touched) await saveIndex();
  }
  if (!failed.length) {
    const canDrop = await disposable();
    const { wanted } = await wantedFiles();
    const keep = new Set(wanted.map((w) => w.key));
    for (const name of old) await clearOld(dir, name, (k) => keep.has(k) || canDrop(k) || k.startsWith('old:'));
  }
  return { written, failed, stuck };
}

// Où un import range ses fichiers : dans le dossier actuel du projet. Un fichier déjà là
// sous le même nom part dans « Anciennes versions » ; il n'est jamais effacé.
async function importTarget(dir) {
  const { root } = await locate(dir);
  const { files } = await readIndex(root);
  return {
    async projectDir(id) {
      const file = files[`project:${id}`];
      return file ? split(file.path)[0].join('/') : (await wantedFiles()).dirOf.get(id);
    },
    async save(path, file) {
      const [dirs, name] = split(path);
      const folder = await openDir(root, dirs, true);
      if (await hasEntry(folder, name)) {
        const old = await folder.getFileHandle(name);
        if (await sameContent(await old.getFile(), file)) return;
        await moveFile(folder, old, await folder.getDirectoryHandle('Anciennes versions', { create: true }));
      }
      await writeFile(root, path, file);
    },
  };
}

// Les imports passent après une synchronisation réussie, sinon une note modifiée
// ou supprimée sur un autre appareil reviendrait. Un souci ici n'empêche pas d'écrire.
async function receiveImports(dir) {
  try {
    const { level, busy } = sync.status();
    if ((await sync.ready()) && (level !== 'ok' || busy)) return;
    await importAll(dir, await importTarget(dir));
  } catch (err) {
    console.warn('Imports', err);
  }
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
    const res = await navigator.locks.request('crescent-archive', async () => {
      await receiveImports(dir);
      return writeAll(dir, force);
    });
    const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date());
    if (res.failed.length) {
      setState('warn', `Pas encore à jour : ${res.failed.slice(0, 3).join(', ')}${res.failed.length > 3 ? '…' : ''}. Ferme ce fichier s’il est ouvert, ou raccourcis son nom s’il est très long ; je réessaie tout seul.`);
      schedule(60000);
      return false;
    }
    if (res.stuck.length) {
      setState('warn', `Dossier à jour à ${time}, mais « ${res.stuck[0]} » n’a pas pu être retiré. Il est ouvert ailleurs, ou contient un élément que le navigateur ne sait pas déplacer, comme un raccourci ou un fichier caché : déplace-le toi-même.`);
      return true;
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
  const what = 'Un dossier « Notes » pour tes notes sans projet, et un dossier « Projets » avec un Excel général et un dossier par projet, numéroté selon ton classement (Excel, note principale, un dossier par catégorie, avec les images des identités graphiques), remis à jour à chaque synchronisation tant que Crescent est ouvert sur ton PC.';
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
      h('details', { class: 'how' }, h('summary', {}, 'Comment faire ?'), h('ol', { class: 'steps' },
        h('li', {}, 'Clique le bouton ci-dessous.'),
        h('li', {}, 'Choisis ou crée le dossier, par exemple « 9 - Projets » : Crescent y range tout directement. Documents, Bureau et Téléchargements sont refusés tels quels, mais un dossier à l’intérieur convient.'),
        h('li', {}, 'Accepte quand le navigateur demande à modifier les fichiers.'),
      )),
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
    pending().length ? h('p', { class: 'sync-state warn' }, `Imports en attente : ${pending().join(', ')}.`) : '',
    h('p', { class: 'muted small' }, 'Les Reviews du sous-dossier « Reviews auto » et les livrables de « Livrables auto » entrent tout seuls dans Crescent. Pour le reste, sens unique : modifier un de ces fichiers ne change rien dans Crescent, et ta modification sera remplacée. Une note supprimée ou verrouillée dans Crescent disparaît aussi du dossier. Les documents que tu y ajoutes toi-même ne sont jamais effacés : ils suivent leur projet quand son numéro ou son nom change. Tu peux renommer ce dossier : il suffira de le choisir à nouveau ici.'),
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
