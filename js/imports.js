// Imports automatiques : des notes au format sauvegarde, déposées dans un sous-dossier
// du dossier du PC. Pour en ajouter un, il suffit d'une ligne dans SOURCES.
// Les livrables avec leurs fichiers (Setup, Backup…) passent par livrables.js.
//
// - Le dossier est seulement lu : aucun fichier n'y est modifié ni effacé.
// - Une note déjà connue de Crescent, même supprimée, n'est jamais reprise.
import * as db from './db.js';
import * as store from './store.js';
import * as livrables from './livrables.js';
import { toast } from './util.js';

// folder : le sous-dossier lu ; file : les seuls fichiers pris en compte ;
// category : où ranger une note dont le fichier ne donne pas de catégorie valable
// (sameCategory reconnaît celle qui existe déjà) ; one, many : le message affiché.
const SOURCES = [
  {
    folder: 'Reviews auto',
    file: /^Reviews - .+\.json$/i, // ni etat.json, ni resume.json, ni attente.json
    category: 'Reviews',
    sameCategory: /^reviews?$/i,
    one: 'Review importée',
    many: 'Reviews importées',
  },
];

let waiting = [];
// Fichiers pas encore importables, avec la raison (affichés dans Réglages).
export const pending = () => waiting;

// Le sous-dossier est cherché dans le dossier du PC, puis dans son dossier « Setup ».
async function openFolder(root, name) {
  for (const parts of [[name], ['Setup', name]]) {
    try {
      let dir = root;
      for (const p of parts) dir = await dir.getDirectoryHandle(p);
      return dir;
    } catch (err) {
      if (err.name !== 'NotFoundError' && err.name !== 'TypeMismatchError') throw err;
    }
  }
  return null;
}

async function sourceFiles(root, source) {
  const files = [];
  const dir = await openFolder(root, source.folder);
  if (!dir) return files;
  for await (const e of dir.values()) if (e.kind === 'file' && source.file.test(e.name)) files.push(await e.getFile());
  const base = (f) => f.name.slice(0, -5); // sans « .json » : l'original passe avant sa copie « (2) »
  return files.sort((a, b) => base(a).localeCompare(base(b)));
}

async function readNotes(file) {
  let data = null;
  try { data = JSON.parse(await file.text()); } catch (err) { if (!(err instanceof SyntaxError)) throw err; }
  const valid = data?.app === 'Crescent' && Array.isArray(data.notes)
    && data.notes.every((n) => n && typeof n.id === 'string' && n.id && Array.isArray(n.blocks));
  return valid ? data.notes.filter((n) => !n.deleted && !n.locked) : null;
}

// Même projet, même titre, même texte : la même note, quel que soit son identifiant.
async function contentKey(note) {
  const text = JSON.stringify([note.projectId || null, (note.title || '').trim(), note.blocks.map((b) => [b.type, b.text || ''])]);
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// La catégorie donnée par le fichier si elle existe, sinon celle de la source, créée au besoin.
async function categoryFor(project, wanted, source) {
  const cats = project.categories || [];
  const found = cats.find((c) => c.id === wanted) || cats.find((c) => source.sameCategory.test(c.name.trim()));
  if (found) return found.id;
  const created = { id: store.uid(), name: source.category };
  project.categories = [...cats, created];
  await store.saveProject(project);
  return created.id;
}

async function addNote(raw, source) {
  const { sealed, role, syncedAt, categoryId, ...rest } = raw;
  const now = Date.now();
  const note = {
    ...rest,
    title: String(raw.title || ''),
    blocks: raw.blocks.map((b) => ({ ...b, id: b.id || store.uid(), type: b.type || 'text', text: b.text || '' })),
    pinned: !!raw.pinned,
    projectId: raw.projectId || null,
    taskId: raw.taskId || null,
    createdAt: raw.createdAt || now,
    updatedAt: raw.updatedAt || now,
    deleted: false,
    device: await store.deviceId(),
  };
  if (note.projectId) note.categoryId = await categoryFor(await store.getProject(note.projectId), categoryId, source);
  await db.put('notes', note);
  store.changed('note', note.id);
  await store.syncNoteTasks(note);
  return note;
}

// Importe les notes nouvelles de chaque source. À appeler une fois la synchronisation passée :
// Crescent sait alors ce qui a été supprimé ou modifié sur tes autres appareils.
// pc : où est le dossier d'un projet et comment y ranger un fichier (voir livrables.js).
export async function importAll(root, pc) {
  waiting = [];
  for (const source of SOURCES) await importSource(root, source);
  await livrables.tidyContexts();
  const base = await openFolder(root, livrables.FOLDER);
  const added = base ? await livrables.receiveAll(base, pc, waiting) : [];
  await livrables.storeLater(pc);
  if (added.length) toast(added.length === 1 ? `Importé : ${store.noteTitle(added[0])}` : `${added.length} livrables importés`, { duration: 6000 });
}

async function importSource(root, source) {
  const seen = (await db.get('meta', 'importsSeen'))?.value || { files: {}, contents: [] };
  const path = (f) => `${source.folder}/${f.name}`;
  const stamp = (f) => `${f.size}:${f.lastModified}`;
  const fresh = (await sourceFiles(root, source)).filter((f) => seen.files[path(f)] !== stamp(f));
  if (!fresh.length) return;

  const contents = new Set(seen.contents);
  for (const n of await db.getAll('notes')) if (!n.deleted && !n.locked) contents.add(await contentKey(n));
  const added = [];
  for (const file of fresh) {
    const notes = await readNotes(file);
    if (!notes) { waiting.push(`${file.name} (fichier illisible ou incomplet)`); continue; }
    let complete = true;
    for (const n of notes) {
      const key = await contentKey(n);
      if (await db.get('notes', n.id) || contents.has(key)) continue; // une note supprimée garde son identifiant
      if (n.projectId && !(await store.getProject(n.projectId))) { complete = false; continue; }
      added.push(await addNote(n, source));
      contents.add(key);
      seen.contents.push(key);
    }
    if (complete) seen.files[path(file)] = stamp(file);
    else waiting.push(`${file.name} (projet introuvable dans Crescent)`);
    await db.put('meta', { key: 'importsSeen', value: seen });
  }
  if (added.length) {
    toast(added.length === 1 ? `${source.one} : ${store.noteTitle(added[0])}` : `${added.length} ${source.many}`, { duration: 6000 });
  }
}
