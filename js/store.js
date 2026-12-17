// Données de l'application : notes et fichiers joints.
// Chaque objet porte un identifiant unique, une date de modification et un
// indicateur de suppression : c'est ce qui permettra la synchronisation sans
// perte entre appareils (étape 2).
import * as db from './db.js';

export const bus = new EventTarget();

export function uid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function deviceId() {
  let row = await db.get('meta', 'deviceId');
  if (!row) {
    row = { key: 'deviceId', value: uid() };
    await db.put('meta', row);
  }
  return row.value;
}

function changed(type, id) {
  bus.dispatchEvent(new CustomEvent('change', { detail: { type, id } }));
}

/* ---------- Notes ---------- */

export const TEXTUAL = ['text', 'check', 'h1', 'h2', 'h3'];

export function newBlock(type = 'text', extra = {}) {
  return { id: uid(), type, text: '', ...extra };
}

export async function createNote(fields = {}) {
  const now = Date.now();
  const note = {
    id: uid(),
    title: '',
    blocks: [newBlock('text')],
    pinned: false,
    projectId: null,
    taskId: null,
    createdAt: now,
    updatedAt: now,
    deleted: false,
    device: await deviceId(),
    ...fields,
  };
  await db.put('notes', note);
  changed('note', note.id);
  return note;
}

export async function getNote(id) {
  const n = await db.get('notes', id);
  return n && !n.deleted ? n : null;
}

export async function listNotes() {
  const all = await db.getAll('notes');
  return all
    .filter((n) => !n.deleted)
    .sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
}

export async function saveNote(note) {
  note.updatedAt = Date.now();
  note.device = await deviceId();
  await db.put('notes', note);
  changed('note', note.id);
  return note;
}

export async function deleteNote(id) {
  const note = await db.get('notes', id);
  if (!note) return;
  note.deleted = true;
  note.updatedAt = Date.now();
  note.blocks = [];
  await db.put('notes', note);
  changed('note', id);
}

export function isEmptyNote(note) {
  if (note.title.trim()) return false;
  return note.blocks.every((b) => TEXTUAL.includes(b.type) && !b.text.trim());
}

export function noteText(note) {
  return note.blocks
    .filter((b) => TEXTUAL.includes(b.type))
    .map((b) => b.text)
    .join('\n');
}

export function noteTitle(note) {
  if (note.title.trim()) return note.title.trim();
  const first = noteText(note).split('\n').find((l) => l.trim());
  return first ? first.trim() : 'Nouvelle note';
}

export function noteExcerpt(note) {
  const lines = noteText(note).split('\n').map((l) => l.trim()).filter(Boolean);
  if (!note.title.trim()) lines.shift();
  return lines.join(' ').slice(0, 220);
}

export function noteStats(note) {
  const checks = note.blocks.filter((b) => b.type === 'check');
  return {
    checks: checks.length,
    checked: checks.filter((b) => b.checked).length,
    images: note.blocks.filter((b) => b.type === 'image').length,
    files: note.blocks.filter((b) => b.type === 'file').length,
  };
}

/* ---------- Fichiers ---------- */

export async function saveFile(blob, name, mime) {
  const file = {
    id: uid(),
    blob,
    name: name || 'fichier',
    mime: mime || blob.type || 'application/octet-stream',
    size: blob.size,
    createdAt: Date.now(),
  };
  await db.put('files', file);
  return file;
}

export async function getFile(id) {
  return db.get('files', id);
}

const urlCache = new Map();
export async function fileURL(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const f = await getFile(id);
  if (!f) return null;
  const url = URL.createObjectURL(f.blob);
  urlCache.set(id, url);
  return url;
}
