// Livrables déposés par Claude dans « Livrables auto », un dossier par livrable :
//
//   Livrables auto/<nom libre>/livrable.json   écrit en dernier
//   Livrables auto/<nom libre>/<fichiers>      ceux que livrable.json énumère
//
//   { "app": "Crescent", "type": "Setup", "projet": "Mist", "annexe": null,
//     "texte": "…", "fichiers": ["install.ps1", "web/index.html"] }
//
// Un livrable peut aussi arriver par la boîte en ligne, même sans PC (voir boite.js). Ses fichiers sont
// alors joints à la note tout de suite, puis rangés dans le dossier quand le PC est allumé (storeLater).
//
// Crescent s'occupe du reste, selon la « Fiche d'identité projets » : projet, catégorie,
// titre, numéro, fichiers joints à la note et rangés dans le dossier du projet.
//
// Hors projet : "projet": null, "sujet": "Recette de pain". La note va dans l'onglet Notes,
// sans catégorie (« Prompt 01 - Recette de pain »), et ses fichiers dans « Notes/<sujet> ».
//
// Refaire une note existante : "type": "Retouche", "note": "Identité graphique 01", avec le projet.
// Le texte est remplacé (gardé si "texte" est vide) ; les fichiers et les photos restent.
import * as db from './db.js';
import * as store from './store.js';
import { safeName, textToBlocks } from './export.js';
import { mergeMain } from './fusion.js';

export const FOLDER = 'Livrables auto';
const MANIFEST = 'livrable.json';
const MAX_JOINED = 50 * 1024 * 1024; // au-delà, un fichier ne se synchronise pas

// category : la catégorie du projet (same reconnaît celle qui existe déjà) ; single : pas
// de numéro au premier ; folder : le dossier du PC, avec la liste des fichiers dans la note.
// main : la note principale, sans catégorie ni numéro. Si elle existe, elle est complétée.
// photos : les images jointes sont aussi affichées, sous la liste des fichiers.
const TYPES = {
  'note principale': { main: true },
  contexte: { title: 'Contexte', category: 'Contexte', same: /^contextes?$/ },
  prompt: { title: 'Prompt', category: 'Prompts', same: /^prompts?$/ },
  'identite graphique': { title: 'Identité graphique', category: 'Identité graphique', same: /^identites? graphiques?$/, photos: true },
  review: { title: 'Review', category: 'Reviews', same: /^reviews?$/ },
  resume: { title: 'Résumé', category: 'Passation', same: /^passations?$/ },
  setup: { title: 'Setup', category: 'Passation', same: /^passations?$/, single: true, folder: 'Setup' },
  backup: { title: 'Backup', category: 'Passation', same: /^passations?$/, single: true, folder: 'Backup' },
  retouche: { edit: true },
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
// Sans projet, chaque sujet a sa propre numérotation.
async function nextTitle(type, project, category, subject) {
  const annexes = new Set((project?.categories || []).filter(isAnnex).map((c) => c.id));
  const inScope = !project ? (n) => norm(n.title).endsWith(`- ${norm(subject)}`)
    : isAnnex(category) ? (n) => n.categoryId === category.id : (n) => !annexes.has(n.categoryId);
  const pattern = new RegExp(`^${norm(type.title)}(?: (\\d+))? ?-`);
  let last = 0;
  for (const n of await store.listNotes({ projectId: project?.id })) {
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
  if (type.edit) {
    if (!norm(data.note) || files.length) throw new Waiting('retouche sans note à refaire, ou avec des fichiers');
  } else if (!(data.texte || '').trim() && (type.main || !files.length)) throw new Waiting('livrable vide');
  if (type.main && files.length) throw new Waiting('une note principale n’a pas de fichier');
  return { ...data, type, texte: data.texte || '', fichiers: files };
}

// Le texte tel que les skills le donnent : « Contexte - Mist » en première ligne et des titres
// « 1 Objectif », « 2 … ». Crescent a déjà le titre de la note, et numérote lui-même.
function skillText(text, isTitle) {
  const lines = text.trim().split(/\r?\n/);
  const first = lines[0].replace(/^#+\s*/, '').trim();
  const title = isTitle(norm(first)) ? first : '';
  if (title) lines.shift();
  let n = 0;
  const body = lines.map((l) => {
    const m = /^(?:#\s+)?(\d{1,2})[.)]?\s+(\S.*)$/.exec(l);
    if (!m || Number(m[1]) !== n + 1) return l;
    n += 1;
    return `# ${m[2]}`;
  });
  return { title, body: body.join('\n').trim() };
}

const findAnnex = (name) => (c) => isAnnex(c) && norm(c.name).replace(/^annexe ?- ?/, '') === norm(name);
const annexOf = (data) => String(data.annexe || '').replace(/^\s*annexe\s*-\s*/i, '').trim();

// Le sujet d'un livrable sans projet ; à défaut, le début de son texte.
function subjectOf(data) {
  const first = data.texte.split('\n').map((l) => l.replace(/^[#\s-]+/, '').trim()).find(Boolean) || 'Sans projet';
  return String(data.sujet || '').replace(/\s+/g, ' ').trim() || first.slice(0, 60).trim();
}

// Une note ouverte à l'écran serait réenregistrée par-dessus : on attend.
const isOpen = (note) => location.hash.includes(note.id);

const MIMES = { '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.csv': 'text/csv', '.zip': 'application/zip' };

function mimeOf(name) {
  const ext = imageExt(name) || (/\.[^./]+$/.exec(name)?.[0] || '').toLowerCase();
  return Object.keys(IMAGES).find((m) => IMAGES[m] === ext.replace('.jpeg', '.jpg')) || MIMES[ext] || 'application/octet-stream';
}

async function receiveMain(data, project, id, toBlocks) {
  const annexName = project ? annexOf(data) : '';
  const short = !project ? subjectOf(data).split(' - ')[0].trim() : annexName || shortName(project);
  const { title, body } = skillText(data.texte, (t) => t.startsWith(`${norm(short)} - `));
  const category = annexName ? await ensureCategory(project, findAnnex(annexName), `Annexe - ${annexName}`) : null;
  const blocks = toBlocks(body);
  const notes = await store.listNotes({ projectId: project?.id });
  const named = (n) => norm(n.title) === norm(short) || norm(n.title).startsWith(`${norm(short)} - `);
  const note = notes.find((n) => (!project ? named(n) : category ? n.categoryId === category.id && named(n) : n.role === 'main'));
  if (!note) {
    const fields = !project ? {} : category ? { categoryId: category.id } : { role: 'main' };
    const clean = mergeMain([], blocks).blocks;
    const created = await store.createNote({ id, title: title || (project && !category ? project.name : short), blocks: clean, projectId: project?.id || null, ...fields });
    await store.syncNoteTasks(created);
    return created;
  }
  if ((note.livrables || []).includes(id)) return null; // déjà ajouté : ce que tu as retiré depuis ne revient pas
  if (note.locked) throw new Waiting('la note principale est verrouillée');
  if (isOpen(note)) throw new Waiting('la note principale est ouverte : elle sera complétée quand tu la quitteras');
  const { blocks: merged, added } = mergeMain(note.blocks, blocks);
  if (!added) return null;
  return store.saveNote({ ...note, title: note.title.trim() || title || short, blocks: merged, livrables: [...(note.livrables || []), id] });
}

// Le texte, puis les fichiers, puis les photos : celles de la note, et chaque image jointe qui n'y est pas encore.
// Une photo ajoutée ici montre le fichier déjà joint, sans le copier.
function withPhotos(blocks) {
  const stem = (b) => String(b.name || '').replace(/\.[^.]+$/, '').toLowerCase();
  const files = blocks.filter((b) => b.type === 'file');
  const photos = blocks.filter((b) => b.type === 'image');
  for (const f of files) {
    const ext = imageExt(f.name, f.mime);
    if (!ext || ext === '.svg' || photos.some((p) => p.fileId === f.fileId || stem(p) === stem(f))) continue;
    photos.push({ ...store.newBlock('image', { fileId: f.fileId, name: f.name }), id: `${f.id}-photo` });
  }
  return [...blocks.filter((b) => !b.fileId), ...files, ...photos];
}

async function receiveEdit(data, project, id, toBlocks) {
  const wanted = norm(data.note);
  const found = (await store.listNotes({ projectId: project?.id })).filter((n) => norm(n.title) === wanted || norm(n.title).startsWith(`${wanted} - `));
  if (found.length !== 1) throw new Waiting(`${found.length ? 'plusieurs notes' : 'aucune note'} « ${data.note} »`);
  const [note] = found;
  if ((note.livrables || []).includes(id)) return null;
  if (note.locked) throw new Waiting(`la note « ${note.title} » est verrouillée`);
  if (isOpen(note)) throw new Waiting(`la note « ${note.title} » est ouverte : elle sera refaite quand tu la quitteras`);
  const text = data.texte.trim() ? toBlocks(data.texte.trim()) : note.blocks.filter((b) => !b.fileId);
  const blocks = [...text, ...note.blocks.filter((b) => b.fileId)];
  const category = (project?.categories || []).find((c) => c.id === note.categoryId);
  return store.saveNote({ ...note, blocks: isGraphic(note, category) ? withPhotos(blocks) : blocks, livrables: [...(note.livrables || []), id] });
}

// « Contexte - Mist », sans catégorie, devient « Contexte 01 - Mist » dans la catégorie « Contexte ».
// Une seule fois : ensuite, tu ranges ces notes comme tu veux.
export async function tidyContexts() {
  if (await db.get('meta', 'contextesRanges')) return;
  for (const project of await store.listProjects()) {
    const notes = await store.listNotes({ projectId: project.id });
    for (const n of notes) {
      const m = /^\s*contexte\s+-\s+(\S.*)$/i.exec(n.title);
      if (!m || n.locked || n.role === 'main') continue;
      if (isOpen(n)) return; // au prochain passage
      const loose = !(project.categories || []).some((c) => c.id === n.categoryId);
      const category = loose ? await ensureCategory(project, (c) => TYPES.contexte.same.test(norm(c.name)), TYPES.contexte.category) : null;
      const title = `Contexte 01 - ${m[1].trim()}`;
      if (notes.some((o) => norm(o.title) === norm(title))) continue;
      await store.saveNote({ ...n, title, ...(category ? { categoryId: category.id } : {}) });
    }
  }
  await db.put('meta', { key: 'contextesRanges', value: true });
}

// Où va le livrable : sa catégorie, le nom à mettre dans son titre, et le dossier de ses fichiers,
// dans celui du projet (ou du PC s'il n'a pas de projet).
async function placeFor(type, data, project) {
  if (!project) {
    const subject = subjectOf(data);
    return { category: null, subject, folder: `Notes/${safeName(subject).replace(/[. ]+$/, '')}` };
  }
  const annexName = annexOf(data);
  const category = annexName
    ? await ensureCategory(project, findAnnex(annexName), `Annexe - ${annexName}`)
    : await ensureCategory(project, (c) => type.same.test(norm(c.name)), type.category);
  const annex = annexName && category.name.replace(/^\s*annexe\s*-\s*/i, '').trim();
  const folder = [annex && safeName(annex), type.folder || safeName(annex ? type.category : category.name)].filter(Boolean).join('/');
  return { category, subject: annex || shortName(project), folder };
}

// Un dépôt de la boîte en ligne. Renvoie la note, ou null si elle est déjà là.
// Les blocs ont toujours les mêmes identifiants : si deux appareils importent le même dépôt,
// ils obtiennent la même note, et non deux versions en conflit.
// download(numero) : le contenu d'un de ses fichiers.
export async function receiveOnline(row, download) {
  const data = parse(JSON.stringify(row.livrable));
  const received = row.livrable.recus || [];
  const missing = data.fichiers.filter((_, i) => !received.includes(i + 1));
  const open = async (path, i) => {
    const mime = mimeOf(path);
    return new File([await download(i + 1)], path.split('/').pop(), { type: mime });
  };
  return receive(data, await idFor(`en ligne\n${row.id}`), { stable: true, open, missing });
}

// Au PC : range dans son dossier les fichiers des livrables arrivés par la boîte en ligne.
// Une seule fois par note et par PC : un fichier que tu effaces ensuite ne revient pas.
export async function storeLater(pc) {
  const done = (await db.get('meta', 'livrablesRanges'))?.value || [];
  for (const note of await store.listNotes({ all: true })) {
    if (!note.aRanger || note.locked || done.includes(note.id)) continue;
    const { projet, dossier, fichiers } = note.aRanger;
    const base = projet && await pc.projectDir(projet);
    if (projet && !base) continue; // projet supprimé
    const files = [];
    for (const f of fichiers) files.push({ path: f.path, file: await db.get('files', f.fileId) });
    const live = files.filter((f) => f.file && !f.file.deleted);
    if (files.some((f) => !f.file) || live.some((f) => !f.file.blob || f.file.sealed)) continue; // pas encore synchronisés
    try {
      for (const { path, file } of live) await pc.save([base, dossier, path].filter(Boolean).join('/'), file.blob);
    } catch (err) {
      if (err.name === 'NotAllowedError') throw err; // autorisation retirée
      console.warn('Rangement', note.title, err);
      continue;
    }
    done.push(note.id);
    await db.put('meta', { key: 'livrablesRanges', value: done });
  }
}

// La raison d'une attente, ou null pour une vraie erreur.
export const waitingReason = (err) => (err instanceof Waiting ? err.message : null);

// open : lit un fichier du dépôt. pc : le dossier du PC, absent pour un dépôt en ligne, dont les
// fichiers seront rangés plus tard. missing : ceux qui n'ont pas pu être envoyés.
async function receive(data, id, { open, pc, stable = false, missing = [] }) {
  if (await db.get('notes', id)) return null; // déjà importé, même si tu l'as supprimé depuis
  const { type } = data;
  const toBlocks = (text) => textToBlocks(text).map((b, i) => (stable ? { ...b, id: `${id}-${i}` } : b));
  const project = data.projet === null ? null : await findProject(data.projet);
  if (type.main) return receiveMain(data, project, id, toBlocks);
  if (type.edit) return receiveEdit(data, project, id, toBlocks);
  if (type === TYPES.contexte) data.texte = skillText(data.texte, (t) => /^contexte( \d+)? - /.test(t)).body;
  const files = [];
  for (const [i, path] of data.fichiers.entries()) if (!missing.includes(path)) files.push({ path, file: await open(path, i) });

  const { category, subject, folder } = await placeFor(type, data, project);
  // Les images d'une identité graphique sont copiées par archive.js, au nom de la note.
  // Avec une page web, tout reste ensemble : elle peut en avoir besoin.
  const web = files.some((f) => /\.html?$/i.test(f.path));
  const byArchive = (f) => type === TYPES['identite graphique'] && !web && f.file.size <= MAX_JOINED && imageExt(f.path, f.file.type);
  const toStore = files.filter((f) => !byArchive(f));
  const base = pc && project && await pc.projectDir(project.id);
  if (pc) for (const f of toStore) await pc.save([base, folder, f.path].filter(Boolean).join('/'), f.file);

  let blocks = data.texte.trim() ? toBlocks(data.texte.trim()) : [];
  const joined = files.filter((f) => f.file.size <= MAX_JOINED);
  const large = files.filter((f) => f.file.size > MAX_JOINED);
  const line = (f) => `- ${f.path}${large.includes(f) ? ' (sur le PC seulement : plus de 50 Mo)' : ''}`;
  const listed = type.folder ? files : large;
  if (listed.length) {
    blocks.push(store.newBlock('h1', { text: `Dossier ${folder} sur le PC` }));
    blocks.push(store.newBlock('text', { text: listed.map(line).join('\n') }));
  }
  if (missing.length) blocks.push(store.newBlock('text', { text: `Fichiers non reçus, à joindre avec « Fichier » :\n${missing.map((p) => `- ${p}`).join('\n')}` }));
  const fichiers = [];
  for (const f of joined) {
    const { file } = f;
    // Une vraie copie : la note garde son fichier même si le dépôt est effacé ensuite.
    const saved = await store.saveFile(new Blob([await file.arrayBuffer()], { type: file.type }), file.name, file.type, stable ? `${id}-f${files.indexOf(f)}` : undefined);
    if (toStore.includes(f)) fichiers.push({ path: f.path, fileId: saved.id });
    blocks.push(store.newBlock('file', { fileId: saved.id, name: file.name, size: file.size, mime: file.type }));
  }
  if (type.photos) blocks = withPhotos(blocks);
  const title = await nextTitle(type, project, category, subject);
  if (stable) blocks.forEach((b, i) => { b.id = `${id}-${i}`; });
  const aRanger = !pc && fichiers.length ? { aRanger: { projet: project?.id || null, dossier: folder, fichiers } } : {};
  const note = await store.createNote({ id, title, blocks, projectId: project?.id || null, categoryId: category?.id || null, ...aRanger });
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
      const note = await receive(parse(manifest.text), await idFor(`${dir.name}\n${manifest.text}`), { open: (path) => openFile(dir, path), pc });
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
