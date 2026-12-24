// Archivage automatique dans un dossier du PC (Chrome ou Edge sur ordinateur) :
// les notes en .txt et un classeur Excel par projet.
//
// - Sens unique : Crescent écrit dans le dossier, il n'y relit jamais de données.
// - Tout est rangé dans un sous-dossier « Crescent ». On ne remplace et on
//   n'efface que des fichiers inscrits dans l'index (créés par Crescent).
// - Une note supprimée garde sa dernière copie. Une note verrouillée n'est jamais
//   écrite, et sa copie lisible est effacée si elle existait.
//
// Un second dossier, séparé, est réservé à Claude : il ne reçoit que les projets
// cochés. C'est un miroir : ce qui est décoché, supprimé ou déplacé en disparaît.
import * as db from './db.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { noteToText, safeName } from './export.js';
import { projectWorkbook } from './xlsx.js';
import { h, icon, toast, confirmSheet } from './util.js';

const INDEX = 'index-crescent.json';
const FORMAT = 1; // à augmenter si la présentation des fichiers change
const OPTS = { mode: 'readwrite' };


const target = (fields) => ({ level: '', text: '', running: false, again: false, timer: null, ...fields });
const ARCHIVE = target({ meta: 'archiveDir', root: 'Crescent', mirror: false });
const CLAUDE = target({ meta: 'claudeDir', root: 'Crescent pour Claude', mirror: true });

function setState(t, level, text) {
  t.level = level;
  t.text = text;
}

// Sur téléphone, on ne propose pas l'archivage : l'iPhone ne sait pas le faire.
export function supported() {
  return typeof window.showDirectoryPicker === 'function' && !window.matchMedia('(pointer: coarse)').matches;
}

const getDir = async (t) => (await db.get('meta', t.meta))?.value || null;

// Projets que Claude peut lire (choix propre à ce PC).
const claudeProjects = async () => new Set((await db.get('meta', 'claudeProjects'))?.value || []);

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
  // Un dossier de projet devenu vide disparaît ; sinon le navigateur refuse, et c'est voulu.
  if (dirs.length > 1) {
    try { await (await openDir(root, dirs.slice(0, -1))).removeEntry(dirs[dirs.length - 1]); } catch { /* pas vide */ }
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
    if (j?.app === 'Crescent' && j.files) return j.files;
  } catch (err) {
    if (err.name !== 'NotFoundError' && !(err instanceof SyntaxError)) throw err;
  }
  return {};
}

/* ---------- Ce qui doit être dans le dossier ---------- */

// only : ensemble de projets à garder, ou null pour tout prendre.
async function wantedFiles(only) {
  const wanted = [];
  const projects = (await store.listProjects()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.id.localeCompare(b.id));
  const dirOf = new Map();
  const used = new Set();
  for (const p of projects) {
    const base = fileBase(p.name, 'Projet');
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} (${i})`;
    used.add(name.toLowerCase());
    dirOf.set(p.id, `Projets/${name}`);
  }
  for (const n of await store.listNotes({ all: true })) {
    if (n.locked || store.isEmptyNote(n) || (only && !only.has(n.projectId))) continue;
    const text = noteToText(n);
    wanted.push({
      key: `note:${n.id}`, dir: dirOf.get(n.projectId) || 'Notes', base: fileBase(store.noteTitle(n), 'Note'), ext: '.txt',
      content: text, data: async () => `\ufeff${text.replace(/\n/g, '\r\n')}`,
    });
  }
  const tasks = await store.listTasks();
  const book = (project, list, dir, base) => wanted.push({
    key: `project:${project?.id || 'none'}`, dir, base, ext: '.xlsx',
    content: JSON.stringify([
      project && [project.name, project.color, project.state, project.categories],
      list.map((t) => [t.id, t.title, t.status, t.start, t.due, t.notes, !!t.milestone, t.milestoneId, t.categoryId, t.doneAt]),
    ]),
    data: () => projectWorkbook(project, list),
  });
  for (const p of projects) {
    if (only && !only.has(p.id)) continue;
    const dir = dirOf.get(p.id);
    book(p, tasks.filter((t) => t.projectId === p.id), dir, split(dir)[1]);
  }
  const loose = tasks.filter((t) => !t.projectId);
  if (loose.length && !only) book(null, loose, 'Projets', 'Tâches sans projet');
  return wanted;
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
    const path = `${w.dir}/${w.base}${i > 1 ? ` (${i})` : ''}${w.ext}`;
    if (!taken.has(path.toLowerCase()) && !(await exists(root, path))) return path;
  }
}

/* ---------- Archivage ---------- */

async function writeAll(t, dir, force, only) {
  const root = await dir.getDirectoryHandle(t.root, { create: true });
  const index = await readIndex(root);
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
    // Notes verrouillées : aucune copie lisible ne doit rester.
    for (const n of await db.getAll('notes')) {
      const old = n.locked && index[`note:${n.id}`];
      if (!old) continue;
      if (await attempt(old.path, () => removeFile(root, old.path))) { delete index[`note:${n.id}`]; touched = true; }
    }
    const wanted = await wantedFiles(only);
    if (t.mirror) {
      const keep = new Set(wanted.map((w) => w.key));
      for (const [k, f] of Object.entries(index)) {
        if (keep.has(k) || k.startsWith('old:') || failed.includes(split(f.path)[1])) continue;
        if (await attempt(f.path, () => removeFile(root, f.path))) { delete index[k]; touched = true; }
      }
    }
    for (const w of wanted) {
      const cur = index[w.key];
      const sig = await signature(w.content);
      const path = await pickPath(root, w, cur?.path, taken);
      if (!force && cur?.sig === sig && cur.path === path) continue;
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
  } finally {
    if (touched) await writeFile(root, INDEX, JSON.stringify({ app: 'Crescent', files: index }, null, 1));
  }
  return { written, failed };
}

async function run(t, { force = false, only } = {}) {
  if (!supported()) return false;
  const dir = await getDir(t);
  if (!dir) return false;
  if (t.running) { t.again = true; return false; }
  t.running = true;
  try {
    if ((await dir.queryPermission(OPTS)) !== 'granted') {
      setState(t, 'warn', 'En pause : le navigateur redemande ton autorisation.');
      return false;
    }
    // Une seule fenêtre de Crescent écrit à la fois.
    const res = await navigator.locks.request('crescent-archive', async () => writeAll(t, dir, force, only || (t.mirror ? await claudeProjects() : null)));
    const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date());
    if (res.failed.length) {
      setState(t, 'warn', `Pas encore à jour : ${res.failed.slice(0, 3).join(', ')}${res.failed.length > 3 ? '…' : ''}. Ferme ce fichier s’il est ouvert ; je réessaie tout seul.`);
      schedule(t, 60000);
      return false;
    }
    setState(t, 'ok', `Dossier à jour à ${time}`);
    return true;
  } catch (err) {
    console.error(err);
    if (err.name === 'NotAllowedError') setState(t, 'warn', 'En pause : le navigateur redemande ton autorisation.');
    else if (err.name === 'NotFoundError') setState(t, 'error', 'Dossier introuvable : il a peut-être été déplacé ou renommé. Choisis-le à nouveau.');
    else setState(t, 'error', 'L’archivage n’a pas pu se faire. Il sera retenté au prochain changement.');
    return false;
  } finally {
    t.running = false;
    if (t.again) { t.again = false; schedule(t, 1000); }
  }
}

function schedule(t, ms = 5000) {
  clearTimeout(t.timer);
  t.timer = setTimeout(() => run(t), ms);
}

// Attend la fin d'une écriture en cours, puis en lance une complète.
async function runNow(t, opts) {
  clearTimeout(t.timer);
  while (t.running) await new Promise((r) => setTimeout(r, 100));
  return run(t, opts);
}

async function allow(t) {
  const dir = await getDir(t);
  if (dir && (await dir.requestPermission(OPTS)) === 'granted') await runNow(t);
}

export async function start() {
  if (!supported()) return;
  for (const t of [ARCHIVE, CLAUDE]) {
    store.bus.addEventListener('change', () => schedule(t));
    sync.syncBus.addEventListener('pulled', () => schedule(t, 2000));
    const dir = await getDir(t);
    if (!dir) continue;
    schedule(t, 3000);
    if ((await dir.queryPermission(OPTS)) !== 'granted') {
      toast(`Le dossier « ${t.root} » attend ton autorisation.`, { action: 'Autoriser', duration: 15000, onAction: () => allow(t).catch(console.warn) });
    }
  }
}

/* ---------- Réglages ---------- */

async function choose(t, rerender) {
  let dir;
  try {
    dir = await window.showDirectoryPicker({ id: t.mirror ? 'crescent-claude' : 'crescent-archive', mode: 'readwrite', startIn: 'documents' });
  } catch (err) {
    if (err.name !== 'AbortError') toast('Ce dossier n’a pas pu être ouvert. Choisis-en un autre, par exemple dans Documents.', { duration: 6000 });
    return;
  }
  const old = await getDir(t);
  if (t.mirror && old && !(await old.isSameEntry(dir)) && !(await runNow(t, { only: new Set() }))) {
    toast('Les copies de l’ancien dossier de Claude n’ont pas pu être effacées : supprime-les toi-même.', { duration: 9000 });
  }
  await db.put('meta', { key: t.meta, value: dir });
  setState(t, '', 'Première copie…');
  rerender();
  if (await runNow(t, { force: true })) toast(`Dossier « ${t.root} » en place`);
  rerender();
}

async function stop(t, rerender) {
  const ok = await confirmSheet(t.mirror
    ? { title: 'Retirer l’accès de Claude ?', message: 'Les copies des projets sont effacées de son dossier. Rien ne change dans Crescent ni dans ton dossier d’archivage.', confirm: 'Retirer' }
    : { title: 'Arrêter l’archivage ?', message: 'Les fichiers déjà créés restent dans ton dossier, mais ne seront plus mis à jour.', confirm: 'Arrêter' });
  if (!ok) return;
  if (t.mirror && !(await runNow(t, { only: new Set() }))) {
    toast('Les copies n’ont pas toutes pu être effacées. Ferme les fichiers ouverts ou redonne l’autorisation, puis recommence.', { duration: 9000 });
    rerender();
    return;
  }
  clearTimeout(t.timer);
  await db.remove('meta', t.meta);
  if (t.mirror) await db.remove('meta', 'claudeProjects');
  setState(t, '', '');
  rerender();
}

async function folderControls(t, dir, rerender) {
  const granted = (await dir.queryPermission(OPTS)) === 'granted';
  return [
    h('p', {}, `Dossier : ${dir.name} › ${t.root}`),
    t.text ? h('p', { class: `sync-state ${t.level}` }, t.text) : '',
    h('div', { class: 'row' },
      granted
        ? h('button', { class: 'btn btn-primary', onclick: async () => { if (await runNow(t, { force: true })) toast('Dossier entièrement mis à jour'); rerender(); } }, icon('sync'), 'Tout réécrire maintenant')
        : h('button', { class: 'btn btn-primary', onclick: async () => { await allow(t).catch(console.warn); rerender(); } }, 'Autoriser à nouveau'),
      h('button', { class: 'btn', onclick: () => choose(t, rerender) }, 'Changer de dossier'),
      h('button', { class: 'btn', onclick: () => stop(t, rerender) }, t.mirror ? 'Retirer l’accès' : 'Arrêter'),
    ),
  ];
}

export async function renderSettingsSection(el, rerender) {
  const title = h('h2', {}, 'Archivage dans un dossier du PC');
  const what = 'Tes notes en .txt et un fichier Excel par projet, avec son Gantt, mis à jour tout seuls quand Crescent est ouvert sur ton PC.';
  if (!supported()) {
    el.replaceChildren(title, h('p', { class: 'muted' }, `${what} À activer depuis le PC, dans Chrome ou Edge : ce que tu écris ici y arrivera par la synchronisation.`));
    return;
  }
  const dir = await getDir(ARCHIVE);
  if (!dir) {
    el.replaceChildren(title,
      h('p', { class: 'muted' }, what),
      h('p', { class: 'muted small' }, 'Ces fichiers sont lisibles par toute personne qui utilise ce PC. Les notes verrouillées n’y sont jamais copiées, et les photos restent dans Crescent.'),
      h('button', { class: 'btn btn-primary', onclick: () => choose(ARCHIVE, rerender) }, icon('projects'), 'Choisir le dossier…'),
    );
    return;
  }
  el.replaceChildren(title,
    ...(await folderControls(ARCHIVE, dir, rerender)),
    h('p', { class: 'muted small' }, 'Sens unique : modifier un fichier du dossier ne change rien dans Crescent, et ta modification sera remplacée. Une note supprimée garde sa dernière copie ; une note verrouillée est retirée du dossier.'),
  );
}

export async function renderClaudeSection(el, rerender) {
  const title = h('h2', {}, 'Accès de Claude');
  if (!supported()) {
    el.replaceChildren(title, h('p', { class: 'muted' }, 'Un dossier à part, avec seulement les projets que tu choisis de montrer à Claude. À activer depuis le PC, dans Chrome ou Edge.'));
    return;
  }
  const dir = await getDir(CLAUDE);
  if (!dir) {
    el.replaceChildren(title,
      h('p', { class: 'muted' }, 'Un dossier à part de ton archivage, avec seulement les projets que tu coches. Claude les lit, sans pouvoir modifier Crescent.'),
      h('p', { class: 'muted small' }, 'Rien n’est copié tant que tu n’as coché aucun projet. Les notes verrouillées n’y vont jamais.'),
      h('button', { class: 'btn btn-primary', onclick: () => choose(CLAUDE, rerender) }, icon('projects'), 'Choisir le dossier de Claude…'),
    );
    return;
  }
  const chosen = await claudeProjects();
  const projects = await store.listProjects();
  el.replaceChildren(title,
    h('p', { class: 'muted' }, projects.length ? 'Projets que Claude peut lire :' : 'Aucun projet pour l’instant.'),
    h('div', { class: 'claude-projects' }, ...projects.map((p) => h('label', { class: 'claude-project' },
      h('input', { type: 'checkbox', checked: chosen.has(p.id), onchange: async (e) => {
        if (e.target.checked) chosen.add(p.id); else chosen.delete(p.id);
        await db.put('meta', { key: 'claudeProjects', value: [...chosen] });
        await runNow(CLAUDE);
        rerender();
      } }), h('span', {}, p.name)))),
    ...(await folderControls(CLAUDE, dir, rerender)),
    h('p', { class: 'muted small' }, `Dans l’application Claude, connecte seulement le dossier « ${CLAUDE.root} ». Un projet décoché ou une note supprimée en disparaît, mais Claude garde ce qu’il a déjà lu dans vos conversations.`),
  );
}
