// Notes verrouillées : un seul mot de passe pour toutes les notes verrouillées,
// comme dans Notes sur iPhone. Le contenu est chiffré sur l'appareil.
import * as db from './db.js';
import { deriveKey, randomBytes, toB64, fromB64, makeVerifier, checkVerifier, encryptJSON, decryptJSON, encryptBytes, decryptBytes } from './crypto.js';

let key = null;
let hiddenAt = 0;
const AUTO_LOCK_MS = 2 * 60 * 1000; // reverrouillage après 2 minutes hors de l'appli

export const lockBus = new EventTarget();

export async function getMeta() {
  return db.get('meta', 'lock');
}

export async function isSetUp() {
  return !!(await getMeta());
}

export function isUnlocked() {
  return !!key;
}

export async function setUp(password) {
  const salt = randomBytes(16);
  const k = await deriveKey(password, salt);
  const meta = { key: 'lock', salt: toB64(salt), verifier: await makeVerifier(k), updatedAt: Date.now() };
  await db.put('meta', meta);
  key = k;
  lockBus.dispatchEvent(new Event('change'));
}

export async function unlock(password) {
  const meta = await getMeta();
  if (!meta) return false;
  const k = await deriveKey(password, fromB64(meta.salt));
  if (!(await checkVerifier(k, meta.verifier))) return false;
  key = k;
  lockBus.dispatchEvent(new Event('change'));
  return true;
}

export function lockNow() {
  if (!key) return;
  key = null;
  lockBus.dispatchEvent(new Event('change'));
}

export async function seal(blocks) {
  if (!key) throw new Error('locked');
  return encryptJSON(key, blocks);
}

export async function open(sealed) {
  if (!key) throw new Error('locked');
  return decryptJSON(key, sealed);
}

export async function sealBytes(bytes) {
  if (!key) throw new Error('locked');
  return encryptBytes(key, bytes);
}

export async function openBytes(bytes) {
  if (!key) throw new Error('locked');
  return decryptBytes(key, bytes);
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') hiddenAt = Date.now();
  else if (hiddenAt && Date.now() - hiddenAt > AUTO_LOCK_MS) lockNow();
});
