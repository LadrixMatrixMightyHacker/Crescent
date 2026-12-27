// Import automatique des Reviews : les fichiers « Reviews - AAAA-MM-JJ.json » (format
// sauvegarde) déposés dans le sous-dossier « Reviews auto » du dossier du PC.
//
// - Le dossier est seulement lu : aucun fichier n'y est modifié ni effacé.
// - Une Review déjà connue de Crescent, même supprimée, n'est jamais reprise.
import * as db from './db.js';
import * as store from './store.js';
import { toast } from './util.js';

const FOLDER = 'Reviews auto';
const FILE = /^Reviews - .+\.json$/i; // ni etat.json, ni resume.json, ni attente.json
const CATEGORY = 'Reviews';

let waiting = [];
// Fichiers pas encore importables, avec la raison (affichés dans Réglages).
export const pending = () => waiting;

async function reviewFiles(root) {
  const files = [];
  try {
    const dir = await root.getDirectoryHandle(FOLDER);
    for await (const e of dir.values()) if (e.kind === 'file' && FILE.test(e.name)) files.push(await e.getFile());
  } catch (err) {
    if (err.name !== 'NotFoundError' && err.name !== 'TypeMismatchError') throw err;
  }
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

// Même projet, même titre, même texte : la même Review, quel que soit son identifiant.
async function contentKey(note) {
  const text = JSON.stringify([note.projectId || null, (note.title || '').trim(), note.blocks.map((b) => [b.type, b.text || ''])]);
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// La catégorie donnée par le fichier si elle existe, sinon « Reviews », créée au besoin.
async function categoryFor(project, wanted) {
  const cats = project.categories || [];
  const found = cats.find((c) => c.id === wanted) || cats.find((c) => /^reviews?$/i.test(c.name.trim()));
  if (found) return found.id;
  const created = { id: store.uid(), name: CATEGORY };
  project.categories = [...cats, created];
  await store.saveProject(project);
  return created.id;
}

async function addReview(raw) {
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
  if (note.projectId) note.categoryId = await categoryFor(await store.getProject(note.projectId), categoryId);
  await db.put('notes', note);
  store.changed('note', note.id);
  await store.syncNoteTasks(note);
  return note;
}

// Importe les Reviews nouvelles. À appeler une fois la synchronisation passée :
// Crescent sait alors ce qui a été supprimé ou modifié sur tes autres appareils.
export async function importReviews(root) {
  const seen = (await db.get('meta', 'reviewsSeen'))?.value || { files: {}, contents: [] };
  const stamp = (f) => `${f.size}:${f.lastModified}`;
  const fresh = (await reviewFiles(root)).filter((f) => seen.files[f.name] !== stamp(f));
  waiting = [];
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
      added.push(await addReview(n));
      contents.add(key);
      seen.contents.push(key);
    }
    if (complete) seen.files[file.name] = stamp(file);
    else waiting.push(`${file.name} (projet introuvable dans Crescent)`);
    await db.put('meta', { key: 'reviewsSeen', value: seen });
  }
  if (added.length) {
    toast(added.length === 1 ? `Review importée : ${store.noteTitle(added[0])}` : `${added.length} Reviews importées`, { duration: 6000 });
  }
}
