// Livrables déposés par Claude dans « Livrables auto », un dossier par livrable :
//
//   Livrables auto/<nom libre>/livrable.json   écrit en dernier
//   Livrables auto/<nom libre>/<fichiers>      ceux que livrable.json énumère
//
//   { "app": "Crescent", "type": "Setup", "projet": "Mist", "annexe": null,
//     "texte": "…", "fichiers": ["install.ps1", "web/index.html"] }
//
// Crescent s'occupe du reste, selon la « Fiche d'identité projets » : projet, catégorie,
// titre, numéro, fichiers joints à la note et rangés dans le dossier du projet.
import * as db from './db.js';
import * as store from './store.js';
import { safeName, textToBlocks } from './export.js';

export const FOLDER = 'Livrables auto';
const MANIFEST = 'livrable.json';
const MAX_JOINED = 50 * 1024 * 1024; // au-delà, un fichier ne se synchronise pas

// category : la catégorie du projet (same reconnaît celle qui existe déjà) ; single : pas
// de numéro au premier ; folder : le dossier du PC, avec la liste des fichiers dans la note.
const TYPES = {
  prompt: { title: 'Prompt', category: 'Prompts', same: /^prompts?$/ },
  'identite graphique': { title: 'Identité graphique', category: 'Identité graphique', same: /^identites? graphiques?$/ },
  review: { title: 'Review', category: 'Reviews', same: /^reviews?$/ },
  resume: { title: 'Résumé', category: 'Passation', same: /^passations?$/ },
  setup: { title: 'Setup', category: 'Passation', same: /^passations?$/, single: true, folder: 'Setup' },
  backup: { title: 'Backup', category: 'Passation', same: /^passations?$/, single: true, folder: 'Backup' },
};

const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
const shortName = (project) => project.name.split(' - ')[0].trim();
const isAnnex = (category) => /^annexe\s*-/.test(norm(category.name));

const IMAGES = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/avif': '.avif', 'image/bmp': '.bmp' };

// L'extension d'une image, ou '' si ce n'en est pas une.
export function imageExt(name, mime) {
  const m = /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.exec(name || '');
  return m ? m[0].toLowerCase() : IMAGES[mime] || '';
}

// Une note d'identité graphique : archive.js copie ses images sur le PC.
export function isGraphic(note, category) {
  return TYPES['identite graphique'].same.test(norm(category?.name)) || /^identite graphique\b/.test(norm(note.title));
}

// Un livrable qui ne peut pas entrer pour l'instant : la raison est affichée dans Réglages.
class Waiting extends Error {}

async function hash(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

// Toujours le même identifiant pour le même dépôt : une note supprimée reste donc reconnue.
async function idFor(text) {
  const h = [...(await hash(text)).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20)}`;
}

async function findProject(wanted) {
  const projects = await store.listProjects();
  const full = projects.filter((p) => norm(p.name) === norm(wanted));
  const found = full.length ? full : projects.filter((p) => norm(shortName(p)) === norm(String(wanted || '').split(' - ')[0]));
  if (!found.length) throw new Waiting(`projet « ${wanted || '?'} » introuvable dans Crescent`);
  if (found.length > 1) throw new Waiting(`plusieurs projets s’appellent « ${wanted} »`);
  return found[0];
}

async function ensureCategory(project, matches, name) {
  const found = (project.categories || []).find((c) => matches(c));
  if (found) return found;
  const created = { id: store.uid(), name };
  project.categories = [...(project.categories || []), created];
  await store.saveProject(project);
  return created;
}

// « Setup - Mist », puis « Setup 02 - Mist » ; « Review 01 - Mist », puis « Review 02 - Mist ».
async function nextTitle(type, project, category, subject) {
  const annexes = new Set((project.categories || []).filter(isAnnex).map((c) => c.id));
  const inScope = isAnnex(category) ? (n) => n.categoryId === category.id : (n) => !annexes.has(n.categoryId);
  const pattern = new RegExp(`^${norm(type.title)}(?: (\\d+))? ?-`);
  let last = 0;
  for (const n of await store.listNotes({ projectId: project.id })) {
    const m = inScope(n) && norm(n.title).match(pattern);
    if (m) last = Math.max(last, Number(m[1] || 1));
  }
  const number = type.single && !last ? '' : ` ${String(last + 1).padStart(2, '0')}`;
  return `${type.title}${number} - ${subject}`;
}

async function openFile(dir, path) {
  const parts = String(path).split('/');
  try {
    let d = dir;
    for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p);
    return await (await d.getFileHandle(parts[parts.length - 1])).getFile();
  } catch (err) {
    if (err.name === 'NotAllowedError') throw err;
    throw new Waiting(`fichier « ${path} » absent`);
  }
}

async function readManifest(dir) {
  let handle;
  try {
    handle = await dir.getFileHandle(MANIFEST);
  } catch (err) {
    if (err.name === 'NotFoundError') return null; // dépôt en cours
    throw err;
  }
  const file = await handle.getFile();
  return { text: await file.text(), stamp: `${file.size}:${file.lastModified}` };
}

function parse(text) {
  let data = null;
  try { data = JSON.parse(text); } catch { /* signalé juste après */ }
  const files = data?.fichiers ?? [];
  if (data?.app !== 'Crescent' || typeof (data.texte ?? '') !== 'string' || !Array.isArray(files)) throw new Waiting('livrable.json illisible ou incomplet');
  const type = TYPES[norm(data.type)];
  if (!type) throw new Waiting(`type « ${data.type || '?'} » inconnu`);
  if (!(data.texte || '').trim() && !files.length) throw new Waiting('livrable vide');
  return { ...data, type, texte: data.texte || '', fichiers: files };
}

async function receive(dir, name, text, pc) {
  const data = parse(text);
  const id = await idFor(`${name}\n${text}`);
  if (await db.get('notes', id)) return null; // déjà importé, même si tu l'as supprimé depuis
  const { type } = data;
  const project = await findProject(data.projet);
  const files = [];
  for (const path of data.fichiers) files.push({ path, file: await openFile(dir, path) });

  const annexName = String(data.annexe || '').replace(/^\s*annexe\s*-\s*/i, '').trim();
  const category = annexName
    ? await ensureCategory(project, (c) => isAnnex(c) && norm(c.name).replace(/^annexe ?- ?/, '') === norm(annexName), `Annexe - ${annexName}`)
    : await ensureCategory(project, (c) => type.same.test(norm(c.name)), type.category);
  const annex = annexName && category.name.replace(/^\s*annexe\s*-\s*/i, '').trim();
  const folder = [await pc.projectDir(project.id), annex && safeName(annex), type.folder || safeName(annex ? type.category : category.name)].filter(Boolean).join('/');
  // Les images d'une identité graphique sont copiées par archive.js, au nom de la note.
  // Avec une page web, tout reste ensemble : elle peut en avoir besoin.
  const web = files.some((f) => /\.html?$/i.test(f.path));
  const byArchive = (f) => type === TYPES['identite graphique'] && !web && f.file.size <= MAX_JOINED && imageExt(f.path, f.file.type);
  for (const f of files) if (!byArchive(f)) await pc.save(`${folder}/${f.path}`, f.file);

  const blocks = data.texte.trim() ? textToBlocks(data.texte.trim()) : [];
  const joined = files.filter((f) => f.file.size <= MAX_JOINED);
  const large = files.filter((f) => f.file.size > MAX_JOINED);
  const line = (f) => `- ${f.path}${large.includes(f) ? ' (sur le PC seulement : plus de 50 Mo)' : ''}`;
  const listed = type.folder ? files : large;
  if (listed.length) {
    blocks.push(store.newBlock('h1', { text: `Dossier ${folder.split('/').slice(2).join('/')} sur le PC` }));
    blocks.push(store.newBlock('text', { text: listed.map(line).join('\n') }));
  }
  for (const { file } of joined) {
    // Une vraie copie : la note garde son fichier même si le dépôt est effacé ensuite.
    const saved = await store.saveFile(new Blob([await file.arrayBuffer()], { type: file.type }), file.name, file.type);
    blocks.push(store.newBlock('file', { fileId: saved.id, name: file.name, size: file.size, mime: file.type }));
  }
  const title = await nextTitle(type, project, category, annex || shortName(project));
  const note = await store.createNote({ id, title, blocks, projectId: project.id, categoryId: category.id });
  await store.syncNoteTasks(note);
  return note;
}

// base : le dossier « Livrables auto ». pc : où est le dossier d'un projet, et comment y ranger un fichier.
export async function receiveAll(base, pc, waiting) {
  const dirs = [];
  for await (const e of base.values()) if (e.kind === 'directory') dirs.push(e);
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
  const seen = (await db.get('meta', 'livrablesSeen'))?.value || {};
  const added = [];
  for (const dir of dirs) {
    try {
      const manifest = await readManifest(dir);
      if (!manifest || seen[dir.name] === manifest.stamp) continue;
      const note = await receive(dir, dir.name, manifest.text, pc);
      if (note) added.push(note);
      seen[dir.name] = manifest.stamp;
      await db.put('meta', { key: 'livrablesSeen', value: seen });
    } catch (err) {
      if (err.name === 'NotAllowedError') throw err; // autorisation retirée
      if (!(err instanceof Waiting)) console.warn('Livrable', dir.name, err);
      waiting.push(`${dir.name} (${err instanceof Waiting ? err.message : 'un fichier n’a pas pu être copié, peut-être ouvert ailleurs'})`);
    }
  }
  return added;
}
