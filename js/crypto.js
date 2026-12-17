// Chiffrement sur l'appareil (AES-GCM 256 bits, clé tirée d'un mot de passe par PBKDF2).
// Rien n'est envoyé en clair : seul celui qui connaît le mot de passe peut relire.

const enc = new TextEncoder();
const dec = new TextDecoder();
export const ITERATIONS = 600000;

export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export function toB64(bytes) {
  let s = '';
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(str) {
  const s = atob(str);
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b;
}

export async function deriveKey(password, salt, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytes(key, bytes) {
  const iv = randomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

export async function decryptBytes(key, data) {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, key, b.subarray(12));
  return new Uint8Array(pt);
}

export async function encryptJSON(key, value) {
  return toB64(await encryptBytes(key, enc.encode(JSON.stringify(value))));
}

export async function decryptJSON(key, b64) {
  return JSON.parse(dec.decode(await decryptBytes(key, fromB64(b64))));
}

// Un « témoin » chiffré permet de vérifier un mot de passe sans le stocker.
const PROOF = 'crescent-ok';

export async function makeVerifier(key) {
  return encryptJSON(key, PROOF);
}

export async function checkVerifier(key, verifier) {
  try {
    return (await decryptJSON(key, verifier)) === PROOF;
  } catch {
    return false;
  }
}
