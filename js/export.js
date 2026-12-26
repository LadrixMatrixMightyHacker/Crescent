// Copier, coller et exporter des notes (Markdown, texte, page web, archive .zip).
import * as store from './store.js';
import { toast } from './util.js';
import * as lock from './lock.js';
import * as db from './db.js';

const HEADING_MD = { h1: '## ', h2: '### ', h3: '#### ' };

function letters(n) {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

// Numérotation automatique des titres : 1, 1.1, 1.1.A
export function numbering(blocks) {
  let a = 0;
  let b = 0;
  let c = 0;
  const map = new Map();
  for (const bl of blocks) {
    if (bl.type === 'h1') { a += 1; b = 0; c = 0; map.set(bl.id, `${a}`); }
    else if (bl.type === 'h2') { b += 1; c = 0; map.set(bl.id, `${Math.max(a, 1)}.${b}`); }
    else if (bl.type === 'h3') { c += 1; map.set(bl.id, `${Math.max(a, 1)}.${Math.max(b, 1)}.${letters(c)}`); }
  }
  return map;
}



/* ---------- Noms de fichiers ---------- */

export function safeName(name, fallback = 'note') {
  const clean = (name || '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return clean || fallback;
}

function uniqueName(name, used) {
  if (!used.has(name.toLowerCase())) { used.add(name.toLowerCase()); return name; }
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})${ext}`;
    if (!used.has(candidate.toLowerCase())) { used.add(candidate.toLowerCase()); return candidate; }
  }
}

export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* ---------- Texte brut (copier) ---------- */

export function noteToText(note) {
  const nums = numbering(note.blocks);
  const out = [];
  if (note.title.trim()) out.push(note.title.trim(), '');
  for (const b of note.blocks) {
    if (b.type === 'check') out.push(`${b.checked ? '☑' : '☐'} ${b.text}`);
    else if (b.type === 'h1' || b.type === 'h2' || b.type === 'h3') out.push('', `${nums.get(b.id)} ${b.text}`);
    else if (b.type === 'image') out.push(`[Photo : ${b.name || 'photo'}]`);
    else if (b.type === 'file') out.push(`[Fichier : ${b.name}]`);
    else out.push(b.text);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export async function copyNote(note) {
  const text = noteToText(note);
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Note copiée : tu peux la coller où tu veux');
}

/* ---------- Copier un passage ---------- */

// Un passage est une liste de morceaux de blocs { type, text, num, … }.
const escapeHTML = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function piecesToText(pieces) {
  const out = [];
  for (const p of pieces) {
    if (p.type === 'image') out.push(`[Photo : ${p.name || 'photo'}]`);
    else if (p.type === 'file') out.push(`[Fichier : ${p.name}]`);
    else if (p.openStart || p.type === 'text') out.push(p.text);
    else if (p.type === 'check') out.push(`${p.checked ? '☑' : '☐'} ${p.text}`);
    else {
      if (out.length && out[out.length - 1]) out.push('');
      out.push(`${p.num} ${p.text}`);
    }
  }
  return out.join('\n');
}

// Version mise en forme (Word, mail…). Les blocs d'origine voyagent avec, pour
// retrouver titres, cases et photos en collant dans une autre note.
export function piecesToHTML(pieces) {
  const body = pieces.map((p) => {
    if (p.type === 'image' || p.type === 'file' || p.type === 'check') return `<p>${escapeHTML(piecesToText([p]))}</p>`;
    const text = escapeHTML(p.text).replace(/\n/g, '<br>');
    if (p.type === 'text' || p.openStart) return `<p>${p.italic ? `<i>${text}</i>` : text}</p>`;
    return `<${p.type}>${p.num} ${text}</${p.type}>`;
  }).join('');
  return `<div data-crescent="${encodeURIComponent(JSON.stringify(pieces))}">${body}</div>`;
}

export function piecesFromHTML(html) {
  const m = /data-crescent="([^"]+)"/.exec(html || '');
  if (!m) return null;
  try {
    const list = JSON.parse(decodeURIComponent(m[1]));
    const ok = list.filter((p) => p && (store.TEXTUAL.includes(p.type) ? typeof p.text === 'string' : ['image', 'file'].includes(p.type) && typeof p.fileId === 'string'));
    return ok.length ? ok : null;
  } catch {
    return null;
  }
}

/* ---------- Coller : texte → blocs ---------- */

const RE_CHECK_MD = /^\s*(?:[-*+]\s+)?\[( |x|X)\]\s?(.*)$/;
const RE_CHECK_OPEN = /^\s*[☐□◻]\s?(.*)$/;
const RE_CHECK_DONE = /^\s*[☑☒✓✔✅]\s?(.*)$/;
const RE_HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;

// Indique si le texte collé contient des listes ou des titres à reconnaître.
export function hasStructure(text) {
  return text.split(/\r?\n/).some((l) => RE_CHECK_MD.test(l) || RE_CHECK_OPEN.test(l) || RE_CHECK_DONE.test(l) || RE_HEADING.test(l));
}

export function textToBlocks(text) {
  const blocks = [];
  let para = null;
  const flush = () => { if (para) { blocks.push(para); para = null; } };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    let m;
    if ((m = line.match(RE_CHECK_MD))) {
      flush();
      blocks.push(store.newBlock('check', { text: m[2], checked: m[1] !== ' ' }));
    } else if ((m = line.match(RE_CHECK_DONE))) {
      flush();
      blocks.push(store.newBlock('check', { text: m[1], checked: true }));
    } else if ((m = line.match(RE_CHECK_OPEN))) {
      flush();
      blocks.push(store.newBlock('check', { text: m[1], checked: false }));
    } else if ((m = line.match(RE_HEADING))) {
      flush();
      const level = Math.min(3, m[1].length);
      blocks.push(store.newBlock(`h${level}`, { text: m[2] }));
    } else if (para) {
      para.text += `\n${line}`;
    } else {
      para = store.newBlock('text', { text: line });
    }
  }
  flush();
  // Lignes vides en bord de paragraphe : inutiles.
  for (const b of blocks) if (b.type === 'text') b.text = b.text.replace(/^\n+|\n+$/g, '');
  return blocks.filter((b, i) => b.type !== 'text' || b.text || i === blocks.length - 1);
}

/* ---------- Markdown ---------- */

function noteToMarkdown(note, assetDir, used) {
  const lines = [`# ${store.noteTitle(note)}`, ''];
  const nums = numbering(note.blocks);
  const it = (b, t) => (b.italic && t.trim() ? t.split('\n').map((l) => (l.trim() ? `*${l}*` : l)).join('\n') : t);
  const assets = [];
  let prev = null;
  for (const b of note.blocks) {
    if (b.type === 'check') {
      lines.push(`- [${b.checked ? 'x' : ' '}] ${it(b, b.text)}`);
    } else {
      if (prev === 'check') lines.push('');
      if (HEADING_MD[b.type]) lines.push(`${HEADING_MD[b.type]}${nums.get(b.id)} ${it(b, b.text)}`, '');
      else if (b.type === 'image' || b.type === 'file') {
        const fname = uniqueName(safeName(b.name, b.type === 'image' ? 'photo.jpg' : 'fichier'), used);
        const path = `${assetDir}/${fname}`;
        assets.push({ path, fileId: b.fileId });
        const href = encodeURI(path);
        lines.push(b.type === 'image' ? `![${fname}](${href})` : `[${fname}](${href})`, '');
      } else if (b.text.trim()) lines.push(it(b, b.text), '');
    }
    prev = b.type;
  }
  return { md: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n', assets };
}

/* ---------- Page web autonome (avec photos) ---------- */

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function noteToHTML(note) {
  const nums = numbering(note.blocks);
  const em = (b, html) => (b.italic ? `<em>${html}</em>` : html);
  const parts = [];
  let list = false;
  for (const b of note.blocks) {
    if (b.type !== 'check' && list) { parts.push('</ul>'); list = false; }
    if (b.type === 'check') {
      if (!list) { parts.push('<ul class="checks">'); list = true; }
      parts.push(`<li class="${b.checked ? 'done' : ''}"><span class="box">${b.checked ? '✓' : ''}</span>${em(b, esc(b.text))}</li>`);
    } else if (b.type === 'h1') parts.push(`<h2 class="h1">${nums.get(b.id)} ${em(b, esc(b.text))}</h2>`);
    else if (b.type === 'h2') parts.push(`<h3 class="h2">${nums.get(b.id)} ${em(b, esc(b.text))}</h3>`);
    else if (b.type === 'h3') parts.push(`<h4 class="h3">${nums.get(b.id)} ${em(b, esc(b.text))}</h4>`);
    else if (b.type === 'image') {
      const f = await store.getFile(b.fileId);
      if (f) parts.push(`<figure><img src="${await blobToDataURL(f.blob)}" alt="${esc(b.name || 'Photo')}"></figure>`);
    } else if (b.type === 'file') {
      parts.push(`<p class="file">📎 ${esc(b.name)}</p>`);
    } else if (b.text.trim()) {
      parts.push(`<p>${em(b, esc(b.text).replace(/\n/g, '<br>'))}</p>`);
    }
  }
  if (list) parts.push('</ul>');
  const title = esc(store.noteTitle(note));
  const date = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(new Date(note.updatedAt));
  return `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:720px;margin:40px auto;padding:0 20px;color:#141414;line-height:1.55;font-size:17px}
h1{font-size:30px;margin:0 0 4px}.date{color:#777;font-size:14px;margin-bottom:28px}
.h1{font-size:23px;text-decoration:underline;text-underline-offset:4px;margin:28px 0 8px}.h2{font-size:20px;margin:24px 0 6px}.h3{font-size:17px;font-style:italic;margin:20px 0 6px}
p{margin:0 0 12px}ul.checks{list-style:none;padding:0;margin:0 0 12px}ul.checks li{display:flex;gap:10px;align-items:flex-start;margin:4px 0}
.box{flex:none;width:18px;height:18px;border:1.5px solid #888;border-radius:5px;display:inline-flex;align-items:center;justify-content:center;font-size:13px;margin-top:3px}
li.done{color:#999;text-decoration:line-through}li.done .box{background:#86c9a0;border-color:#86c9a0;color:#0b1a10}
figure{margin:14px 0}img{max-width:100%;border-radius:10px}.file{color:#555}
</style></head><body>
<h1>${title}</h1><div class="date">Exportée de Crescent · modifiée le ${esc(date)}</div>
${parts.join('\n')}
</body></html>
`;
}

/* ---------- Archive .zip (sans compression, lisible partout) ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { time, date };
}

export async function makeZip(entries) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const { time, date } = dosDateTime();
  for (const e of entries) {
    const data = typeof e.data === 'string' ? enc.encode(e.data) : new Uint8Array(await e.data.arrayBuffer());
    const name = enc.encode(e.name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // noms en UTF-8
    local.setUint16(8, 0, true);
    local.setUint16(10, time, true);
    local.setUint16(12, date, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);
    chunks.push(local.buffer, name, data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint16(10, 0, true);
    cen.setUint16(12, time, true);
    cen.setUint16(14, date, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(cen.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((s, c) => s + (c.byteLength ?? c.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, end.buffer], { type: 'application/zip' });
}

/* ---------- Enregistrer dans Téléchargements ---------- */

export async function saveBlob(blob, filename) {
  const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
  const touch = window.matchMedia('(pointer: coarse)').matches;
  // Sur téléphone, la feuille de partage permet « Enregistrer dans Fichiers ».
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: filename });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  toast(`« ${filename} » enregistré dans tes téléchargements`);
}

/* ---------- Exports ---------- */

export const FORMATS = [
  { key: 'md', label: 'Markdown', hint: 'Texte avec titres et cases, photos et fichiers à côté', icon: 'notes' },
  { key: 'html', label: 'Page web', hint: 'S’ouvre partout, photos incluses, imprimable en PDF', icon: 'web' },
  { key: 'txt', label: 'Texte brut', hint: 'Le texte seul, sans photos', icon: 'text' },
];

async function buildEntries(notes, format, multi) {
  const entries = [];
  const usedNotes = new Set();
  const usedAssets = new Set();
  let skipped = 0;
  for (let note of notes) {
    if (note.locked) {
      // Une note verrouillée n'est exportée que si le verrou est ouvert.
      if (!lock.isUnlocked()) { skipped += 1; continue; }
      note = await store.openLocked({ ...note });
    }
    const base = uniqueName(safeName(store.noteTitle(note)), usedNotes);
    if (format === 'md') {
      const { md, assets } = noteToMarkdown(note, multi ? `pieces-jointes/${base}` : 'pieces-jointes', usedAssets);
      entries.push({ name: `${base}.md`, data: md });
      for (const a of assets) {
        const f = await store.getFile(a.fileId);
        if (f) entries.push({ name: a.path, data: f.blob });
      }
    } else if (format === 'html') {
      entries.push({ name: `${base}.html`, data: await noteToHTML(note) });
    } else {
      entries.push({ name: `${base}.txt`, data: noteToText(note) });
    }
  }
  if (skipped) toast(`${skipped} note${skipped > 1 ? 's verrouillées n’ont' : ' verrouillée n’a'} pas été exportée${skipped > 1 ? 's' : ''} : ouvre d’abord le verrou.`, { duration: 6000 });
  return entries;
}

const MIME = { md: 'text/markdown', html: 'text/html', txt: 'text/plain' };

export async function exportNotes(notes, format, { archiveName } = {}) {
  if (!notes.length) return;
  const busy = toast('Préparation de l’export…', { duration: 0 });
  try {
    const entries = await buildEntries(notes, format, notes.length > 1);
    if (!entries.length) return;
    if (entries.length === 1) {
      const e = entries[0];
      await saveBlob(new Blob([e.data], { type: `${MIME[format]};charset=utf-8` }), e.name);
    } else {
      const zipName = archiveName || (notes.length === 1
        ? `${safeName(store.noteTitle(notes[0]))}.zip`
        : `Crescent - ${notes.length} notes - ${today()}.zip`);
      await saveBlob(await makeZip(entries), zipName);
    }
  } catch (err) {
    console.error(err);
    toast('L’export n’a pas pu se faire. Réessaie, ou exporte moins de notes à la fois.', { duration: 6000 });
  } finally {
    busy.remove();
  }
}

// Sauvegarde complète : toutes les notes lisibles en Markdown, plus une copie
// exacte des données (notes, projets, tâches, sessions, photos, fichiers) pour pouvoir
// tout restaurer avec « Restaurer une sauvegarde ».
export async function exportEverything() {
  const busy = toast('Préparation de la sauvegarde…', { duration: 0 });
  try {
    const clean = (r) => { const { syncedAt, blob, uploaded, needsBlob, ...rest } = r; return rest; };
    const alive = (list) => list.filter((r) => !r.deleted).map(clean);
    const notes = alive(await db.getAll('notes'));
    const projects = alive(await db.getAll('projects'));
    const tasks = alive(await db.getAll('tasks'));
    const sessions = alive(await db.getAll('sessions'));
    const fileRecs = (await db.getAll('files')).filter((f) => !f.deleted);
    const lockMeta = await db.get('meta', 'lock');
    // Les notes verrouillées restent chiffrées dans la sauvegarde (pas de copie lisible).
    const entries = await buildEntries(notes.filter((n) => !n.locked), 'md', true);
    const files = [];
    for (const f of fileRecs) {
      files.push(clean(f));
      if (f.blob) entries.push({ name: `donnees/fichiers/${f.id}`, data: f.blob });
    }
    const raw = {
      app: 'Crescent', version: 5, exportedAt: new Date().toISOString(),
      projects, tasks, sessions, notes, files, lock: lockMeta ? clean(lockMeta) : null,
    };
    entries.push({ name: 'crescent-donnees.json', data: JSON.stringify(raw, null, 2) });
    await saveBlob(await makeZip(entries), `Crescent - sauvegarde - ${today()}.zip`);
    await db.put('meta', { key: 'lastBackup', value: Date.now() });
  } catch (err) {
    console.error(err);
    toast('La sauvegarde n’a pas pu se faire.', { duration: 6000 });
  } finally {
    busy.remove();
  }
}

export async function lastBackup() {
  return (await db.get('meta', 'lastBackup'))?.value || 0;
}

/* ---------- Restauration ---------- */

// Lecture d'une archive .zip (rangée telle quelle ou compressée).
async function readZip(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let e = buf.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e -= 1;
  if (e < 0) throw new Error('Ce fichier n’est pas une archive .zip.');
  const count = dv.getUint16(e + 10, true);
  let p = dv.getUint32(e + 16, true);
  const out = new Map();
  const utf8 = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = utf8.decode(buf.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
    out.set(name, { method, data: buf.subarray(start, start + csize) });
  }
  return out;
}

async function unzipEntry(entry) {
  if (entry.method === 0) return entry.data;
  if (entry.method === 8 && typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([entry.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  throw new Error('Format de compression non pris en charge.');
}

// Restaure une sauvegarde : chaque élément est repris s'il est absent ou plus
// récent que celui de l'appareil. Rien de plus récent n'est écrasé.
export async function restoreBackup(file) {
  let data;
  let zip = null;
  if (/\.json$/i.test(file.name) || file.type === 'application/json') {
    data = JSON.parse(await file.text());
  } else {
    zip = await readZip(file);
    const json = zip.get('crescent-donnees.json');
    if (!json) throw new Error('Cette archive ne contient pas de données Crescent (fichier crescent-donnees.json absent).');
    data = JSON.parse(new TextDecoder().decode(await unzipEntry(json)));
  }
  if (data?.app !== 'Crescent' || !Array.isArray(data.notes)) throw new Error('Ce fichier ne vient pas de Crescent.');

  const counts = { notes: 0, projects: 0, tasks: 0, sessions: 0, files: 0, same: 0, lockedSkipped: 0 };
  const localLock = await db.get('meta', 'lock');
  let sameLock = true;
  if (data.lock) {
    if (!localLock) await db.put('meta', { ...data.lock, key: 'lock', syncedAt: 0 });
    else sameLock = localLock.salt === data.lock.salt;
  }
  const take = async (storeName, rec, kind) => {
    const cur = await db.get(storeName, rec.id);
    if (cur && !cur.deleted && (cur.updatedAt || 0) >= (rec.updatedAt || 0)) { counts.same += 1; return false; }
    await db.put(storeName, { ...rec, syncedAt: 0 });
    counts[kind] += 1;
    return true;
  };
  for (const p of data.projects || []) await take('projects', p, 'projects');
  for (const t of data.tasks || []) await take('tasks', t, 'tasks');
  for (const s of data.sessions || []) await take('sessions', s, 'sessions');
  for (const n of data.notes) {
    if (n.locked && n.sealed && !sameLock) { counts.lockedSkipped += 1; continue; }
    await take('notes', n, 'notes');
  }
  for (const f of data.files || []) {
    const entry = zip?.get(`donnees/fichiers/${f.id}`);
    const cur = await db.get('files', f.id);
    if (cur?.blob && (cur.updatedAt || 0) >= (f.updatedAt || 0)) { counts.same += 1; continue; }
    if (!entry) continue;
    const bytes = await unzipEntry(entry);
    await db.put('files', { ...f, blob: new Blob([bytes], { type: f.sealed ? 'application/octet-stream' : f.mime }), uploaded: false, needsBlob: false, syncedAt: 0 });
    counts.files += 1;
  }
  store.changed('restore', null);
  return counts;
}
