// Synchronisation chiffrée de bout en bout entre tes appareils.
//
// - Tout est chiffré ici, sur l'appareil, avec une clé tirée de ta phrase secrète.
//   Supabase (le serveur) ne reçoit que des blocs illisibles.
// - Chaque appareil garde une copie complète : on travaille hors connexion,
//   et les changements partent / arrivent dès que le réseau revient.
// - Si une même note a été modifiée sur deux appareils hors connexion,
//   les deux versions sont gardées (la tienne devient « … (conflit) »).
import * as db from './db.js';
import * as store from './store.js';
import { deriveKey, randomBytes, toB64, fromB64, makeVerifier, checkVerifier, encryptJSON, decryptJSON, encryptBytes, decryptBytes, ITERATIONS } from './crypto.js';
import { h, icon, toast, confirmSheet, openDialog, secretInput, revealToggle } from './util.js';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import * as boite from './boite.js';

export const syncBus = new EventTarget();

const MAX_FILE = 50 * 1024 * 1024;
const CRYPTO_ROW = '__crypto';
const KINDS = { note: 'notes', project: 'projects', task: 'tasks', session: 'sessions', file: 'files', lock: 'meta' };

let state = { level: '', text: '', busy: false };
let key = null; // clé de chiffrement de la synchro (en mémoire)
let running = false;
let again = false;
let lastSync = 0;

export function configured() {
  return !!(SUPABASE_URL && SUPABASE_KEY);
}

export function status() {
  return state;
}

function setStatus(next) {
  state = { ...state, ...next };
  syncBus.dispatchEvent(new Event('status'));
}

/* ---------- Session (compte Supabase) ---------- */

async function getSession() {
  return (await db.get('meta', 'auth'))?.value || null;
}

async function saveSession(j) {
  const value = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + (j.expires_in || 3600) * 1000,
    user: { id: j.user?.id, email: j.user?.email },
  };
  await db.put('meta', { key: 'auth', value });
  return value;
}

function authError(j, status) {
  const raw = j.msg || j.error_description || j.message || j.error || `Erreur ${status}`;
  if (/invalid login credentials/i.test(raw)) return 'Adresse ou mot de passe incorrect.';
  if (/already registered|already been registered/i.test(raw)) return 'Ce compte existe déjà : utilise « Se connecter ».';
  if (/signups? not allowed|signup is disabled/i.test(raw)) return 'La création de compte est fermée sur ce serveur.';
  if (/password should be at least/i.test(raw)) return 'Le mot de passe doit faire au moins 6 caractères.';
  if (/email not confirmed/i.test(raw)) return 'Adresse pas encore confirmée : désactive « Confirm email » dans Supabase, ou clique le lien reçu par e-mail.';
  return raw;
}

async function auth(path, body) {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(authError(j, r.status));
  return j;
}

export async function signIn(email, password) {
  return saveSession(await auth('token?grant_type=password', { email, password }));
}

export async function signUp(email, password) {
  const j = await auth('signup', { email, password });
  if (!j.access_token) {
    throw new Error('Compte créé. Ouvre l’e-mail de Supabase et clique sur le lien de confirmation (si la page qui s’ouvre affiche une erreur, ce n’est pas grave), puis reviens ici et clique « Se connecter ».');
  }
  return saveSession(j);
}

let refreshing = null;
async function token(force = false) {
  const s = await getSession();
  if (!s) throw new Error('not-signed-in');
  if (!force && s.expires_at - 60000 > Date.now()) return s.access_token;
  refreshing ||= (async () => {
    try {
      const j = await auth('token?grant_type=refresh_token', { refresh_token: s.refresh_token });
      return (await saveSession(j)).access_token;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

export async function signOut() {
  await db.remove('meta', 'auth');
  await db.remove('meta', 'syncKey');
  await db.remove('meta', 'cursor');
  key = null;
  setStatus({ level: '', text: '', busy: false });
}

/* ---------- Appels au serveur ---------- */

async function call(url, opts = {}, retry = true) {
  const headers = { apikey: SUPABASE_KEY, Authorization: `Bearer ${await token()}`, ...opts.headers };
  const r = await fetch(url, { ...opts, headers });
  if (r.status === 401 && retry) {
    await token(true);
    return call(url, opts, false);
  }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.message || j.error || `Erreur serveur ${r.status}`);
  }
  return r;
}

const rest = (path, opts = {}) => call(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts,
  headers: { 'Content-Type': 'application/json', ...opts.headers },
});

async function userId() {
  return (await getSession())?.user?.id;
}

/* ---------- Phrase secrète ---------- */

async function remoteCrypto() {
  const rows = await (await rest(`items?id=eq.${CRYPTO_ROW}&select=payload`)).json();
  return rows[0] ? JSON.parse(rows[0].payload) : null;
}

export async function hasKey() {
  if (key) return true;
  const row = await db.get('meta', 'syncKey');
  if (row?.value) { key = row.value; return true; }
  return false;
}

async function keepKey(k) {
  key = k;
  try {
    // La clé est gardée sur l'appareil sous une forme non exportable.
    await db.put('meta', { key: 'syncKey', value: k });
  } catch { /* certains navigateurs refusent : on la redemandera au prochain lancement */ }
}

export async function setPassphrase(passphrase) {
  const existing = await remoteCrypto();
  if (existing) {
    const k = await deriveKey(passphrase, fromB64(existing.salt), existing.iterations || ITERATIONS);
    if (!(await checkVerifier(k, existing.verifier))) return false;
    await keepKey(k);
    return true;
  }
  const salt = randomBytes(16);
  const k = await deriveKey(passphrase, salt);
  const payload = JSON.stringify({ salt: toB64(salt), verifier: await makeVerifier(k), iterations: ITERATIONS });
  await rest('items?on_conflict=user_id,id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{ user_id: await userId(), id: CRYPTO_ROW, kind: 'crypto', updated_at: Date.now(), deleted: false, payload }]),
  });
  await keepKey(k);
  await resendEverything(); // serveur neuf ou remis à zéro : on lui envoie tout
  return true;
}

// Nouvelle phrase secrète, depuis un appareil qui a déjà tout : on efface la
// copie chiffrée du serveur et on renvoie tout, chiffré avec la nouvelle clé.
export async function changePassphrase(passphrase) {
  if (!key) throw new Error('Cet appareil n’est pas synchronisé.');
  while (running) await new Promise((r) => setTimeout(r, 200));
  running = true; // bloque la synchro automatique pendant le changement
  try {
    await changeKeyNow(passphrase);
  } finally {
    running = false;
  }
  await syncNow({ quiet: false });
}

async function changeKeyNow(passphrase) {
  await pull();
  const salt = randomBytes(16);
  const k = await deriveKey(passphrase, salt);
  const payload = JSON.stringify({ salt: toB64(salt), verifier: await makeVerifier(k), iterations: ITERATIONS });
  await rest(`items?id=neq.${CRYPTO_ROW}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  await rest('items?on_conflict=user_id,id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify([{ user_id: await userId(), id: CRYPTO_ROW, kind: 'crypto', updated_at: Date.now(), deleted: false, payload }]),
  });
  await keepKey(k);
  await resendEverything();
}

// Tout ce qui est sur l'appareil est à renvoyer au serveur.
async function resendEverything() {
  for (const storeName of ['notes', 'projects', 'tasks', 'sessions', 'files']) {
    for (const r of await db.getAll(storeName)) {
      const next = { ...r, syncedAt: 0 };
      if (storeName === 'files') { next.uploaded = false; next.blobRev = Date.now(); }
      await db.put(storeName, next);
    }
  }
  const lockMeta = await db.get('meta', 'lock');
  if (lockMeta) await db.put('meta', { ...lockMeta, syncedAt: 0 });
  await db.remove('meta', 'cursor');
}

/* ---------- Envoi / réception ---------- */

const isDirty = (r) => (r.updatedAt || 0) > (r.syncedAt || 0);

function stripLocal(kind, r) {
  const { syncedAt, blob, uploaded, needsBlob, ...rest_ } = r;
  return rest_;
}

async function localRecords() {
  const out = [];
  for (const n of await db.getAll('notes')) out.push(['note', n.id, n]);
  for (const p of await db.getAll('projects')) out.push(['project', p.id, p]);
  for (const t of await db.getAll('tasks')) out.push(['task', t.id, t]);
  for (const s of await db.getAll('sessions')) out.push(['session', s.id, s]);
  for (const f of await db.getAll('files')) out.push(['file', f.id, f]);
  const lockMeta = await db.get('meta', 'lock');
  if (lockMeta) out.push(['lock', 'lock', lockMeta]);
  return out;
}

async function push() {
  const uid = await userId();
  const dirty = (await localRecords()).filter(([, , r]) => isDirty(r));
  for (let i = 0; i < dirty.length; i += 40) {
    const batch = dirty.slice(i, i + 40);
    const rows = [];
    for (const [kind, id, r] of batch) {
      rows.push({
        user_id: uid,
        id: `${kind}:${id}`,
        kind,
        updated_at: r.updatedAt,
        deleted: !!r.deleted,
        payload: await encryptJSON(key, stripLocal(kind, r)),
      });
    }
    await rest('items?on_conflict=user_id,id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    });
    // Retient quelle version le serveur a reçue (même si on a retapé entre-temps :
    // la suite restera « à envoyer », mais on ne la prendra pas pour un conflit).
    for (const [kind, id, r] of batch) {
      const storeName = KINDS[kind];
      const cur = await db.get(storeName, kind === 'lock' ? 'lock' : id);
      if (cur && cur.updatedAt >= r.updatedAt && (cur.syncedAt || 0) < r.updatedAt) await db.put(storeName, { ...cur, syncedAt: r.updatedAt });
    }
  }
  return dirty.length;
}

function sameContent(a, b) {
  return JSON.stringify([a.title, a.blocks, a.sealed, a.locked]) === JSON.stringify([b.title, b.blocks, b.sealed, b.locked]);
}

async function apply(kind, obj) {
  const storeName = KINDS[kind];
  if (!storeName) return false;
  const id = kind === 'lock' ? 'lock' : obj.id;
  const local = await db.get(storeName, id);
  const remote = { ...obj, syncedAt: obj.updatedAt };
  if (kind === 'lock') remote.key = 'lock';

  if (!local) {
    if (kind === 'file') {
      if (obj.deleted) return false;
      remote.needsBlob = true;
    }
    await db.put(storeName, remote);
    return true;
  }
  if (obj.updatedAt > (local.updatedAt || 0)) {
    if (kind === 'note' && isDirty(local) && !local.deleted && !obj.deleted && !sameContent(local, obj)) {
      // Modifiée des deux côtés : on garde aussi ta version, en copie.
      const now = Date.now();
      await db.put('notes', {
        ...local,
        id: store.uid(),
        title: `${store.noteTitle(local)} (conflit)`,
        role: undefined,
        createdAt: now,
        updatedAt: now,
        syncedAt: 0,
      });
    }
    if (kind === 'file') {
      if ((obj.blobRev || 0) === (local.blobRev || 0)) {
        remote.blob = local.blob;
        remote.uploaded = local.uploaded;
        remote.needsBlob = !local.blob && !obj.deleted;
      } else {
        // Contenu changé ailleurs (photo verrouillée ou déverrouillée) : on le recharge.
        remote.needsBlob = !obj.deleted;
      }
    }
    await db.put(storeName, remote);
    return true;
  }
  if (kind === 'note' && obj.updatedAt < local.updatedAt && isDirty(local) && obj.updatedAt > (local.syncedAt || 0)
      && obj.device !== local.device
      && !local.deleted && !obj.deleted && !sameContent(local, obj)) {
    // L'autre appareil a modifié la note avant toi : ta version gagne, la sienne est gardée en copie.
    const now = Date.now();
    await db.put('notes', {
      ...obj,
      id: store.uid(),
      title: `${store.noteTitle(obj)} (conflit)`,
      role: undefined,
      createdAt: now,
      updatedAt: now,
      syncedAt: 0,
    });
    return true;
  }
  if (obj.updatedAt === local.updatedAt && !local.syncedAt) {
    await db.put(storeName, { ...local, syncedAt: obj.updatedAt });
  }
  return false;
}

class KeyChanged extends Error {
  constructor() { super('Phrase secrète changée sur un autre appareil.'); }
}

async function pull() {
  let cursor = (await db.get('meta', 'cursor'))?.value || 0;
  let changed = 0;
  for (;;) {
    const rows = await (await rest(`items?select=id,kind,seq,payload&seq=gt.${cursor}&order=seq.asc&limit=500`)).json();
    for (const row of rows) {
      cursor = Math.max(cursor, row.seq);
      if (row.id === CRYPTO_ROW) {
        // Phrase secrète changée depuis un autre appareil : on oublie l'ancienne clé.
        let same = false;
        try { same = await checkVerifier(key, JSON.parse(row.payload).verifier); } catch { /* illisible */ }
        if (!same) {
          key = null;
          await db.remove('meta', 'syncKey');
          await db.remove('meta', 'cursor');
          throw new KeyChanged();
        }
        continue;
      }
      let obj;
      try {
        obj = await decryptJSON(key, row.payload);
      } catch {
        continue; // illisible avec cette clé : ignoré
      }
      if (await apply(row.kind, obj)) changed += 1;
    }
    await db.put('meta', { key: 'cursor', value: cursor });
    if (rows.length < 500) break;
  }
  return changed;
}

// Chaque version du contenu a son propre chemin (évite de récupérer l'ancienne).
const objectPath = (uid, f) => `${uid}/${f.id}${f.blobRev ? `-${f.blobRev}` : ''}`;
const objectURL = (uid, f) => `${SUPABASE_URL}/storage/v1/object/files/${objectPath(uid, f)}`;

async function pushFiles() {
  const uid = await userId();
  let n = 0;
  for (const f of await db.getAll('files')) {
    if (!f.blob || f.uploaded || f.deleted || f.tooBig) continue;
    if (f.size > MAX_FILE) {
      await db.put('files', { ...f, tooBig: true });
      continue;
    }
    const data = await encryptBytes(key, new Uint8Array(await f.blob.arrayBuffer()));
    await call(objectURL(uid, f), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-upsert': 'true' },
      body: data,
    });
    const cur = await db.get('files', f.id);
    if (cur && (cur.blobRev || 0) === (f.blobRev || 0)) await db.put('files', { ...cur, uploaded: true });
    n += 1;
  }
  return n;
}

async function pullFiles() {
  const uid = await userId();
  let n = 0;
  for (const f of await db.getAll('files')) {
    if (!f.needsBlob || f.deleted) continue;
    try {
      const r = await call(`${SUPABASE_URL}/storage/v1/object/authenticated/files/${objectPath(uid, f)}`);
      const bytes = await decryptBytes(key, new Uint8Array(await r.arrayBuffer()));
      const cur = await db.get('files', f.id);
      if (!cur || (cur.blobRev || 0) !== (f.blobRev || 0)) continue;
      await db.put('files', { ...cur, blob: new Blob([bytes], { type: f.mime }), needsBlob: false, uploaded: true });
      n += 1;
    } catch (err) {
      if (!/404|not found/i.test(String(err.message))) throw err;
      // Pas encore envoyé par l'autre appareil : on réessaiera.
    }
  }
  return n;
}

/* ---------- Cycle de synchronisation ---------- */

function timeLabel(ts) {
  return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(ts));
}

export async function ready() {
  return configured() && !!(await getSession()) && (await hasKey());
}

// Un souci avec la boîte en ligne n'empêche jamais tes notes de se synchroniser.
async function inbox(step) {
  try {
    return await step(rest);
  } catch (err) {
    console.warn('Boîte en ligne', err);
    return 0;
  }
}

export async function syncNow({ quiet = true } = {}) {
  if (!(await ready())) return;
  if (running) { again = true; return; }
  if (!navigator.onLine) {
    setStatus({ level: 'warn', text: 'Hors connexion · synchro en attente', busy: false });
    return;
  }
  running = true;
  setStatus({ busy: true, text: 'Synchronisation…', level: '' });
  try {
    const pulled = await pull();
    const imported = await inbox(boite.receiveInbox);
    await push();
    await inbox(boite.emptyInbox);
    await pushFiles();
    const files = await pullFiles();
    lastSync = Date.now();
    setStatus({ busy: false, level: 'ok', text: `Synchronisé à ${timeLabel(lastSync)}` });
    if (pulled || imported || files) syncBus.dispatchEvent(new Event('pulled'));
    if (!quiet) toast('Synchronisation terminée');
  } catch (err) {
    if (err instanceof KeyChanged) {
      setStatus({ busy: false, level: 'error', text: 'Phrase secrète changée : entre la nouvelle dans Réglages', error: err.message });
      syncBus.dispatchEvent(new Event('status'));
      return;
    }
    console.error(err);
    const offline = !navigator.onLine || err instanceof TypeError;
    setStatus({
      busy: false,
      level: offline ? 'warn' : 'error',
      text: offline ? 'Hors connexion · synchro en attente' : 'Synchro en erreur · réessai bientôt',
      error: err.message,
    });
    if (err.message === 'not-signed-in') {
      await signOut();
      setStatus({ busy: false, level: 'error', text: 'Synchro arrêtée : reconnecte-toi', error: '' });
    }
  } finally {
    running = false;
    if (again) { again = false; schedule(500); }
  }
}

let timer = null;
function schedule(ms = 2000) {
  clearTimeout(timer);
  timer = setTimeout(() => syncNow(), ms);
}

let started = false;
export async function start() {
  if (started || !configured()) return;
  started = true;
  store.bus.addEventListener('change', () => schedule(2500));
  window.addEventListener('online', () => schedule(500));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') schedule(300);
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') syncNow();
  }, 60000);
  if (await ready()) syncNow();
}

/* ---------- Écran Réglages ---------- */

export async function renderSettingsSection(el, rerender) {
  const title = h('h2', {}, 'Synchronisation entre tes appareils');
  if (!configured()) {
    el.replaceChildren(title, h('p', { class: 'muted' }, 'Pas encore branchée : elle sera active dès que le serveur gratuit sera configuré.'));
    return;
  }
  const session = await getSession();
  const err = h('p', { class: 'form-error', hidden: true });
  const fail = (e) => { err.textContent = e.message || String(e); err.hidden = false; };

  if (!session) {
    const email = h('input', { class: 'field', type: 'email', placeholder: 'Adresse e-mail', autocomplete: 'username' });
    const pw = h('input', { class: 'field', type: 'password', placeholder: 'Mot de passe du compte (6 caractères ou plus)', autocomplete: 'current-password' });
    const go = async (fn) => {
      err.hidden = true;
      if (!email.value || !pw.value) { fail(new Error('Remplis l’adresse et le mot de passe.')); return; }
      try { await fn(email.value.trim(), pw.value); rerender(); } catch (e) { fail(e); }
    };
    el.replaceChildren(title,
      h('p', { class: 'muted' }, 'Connecte cet appareil à ton compte Crescent. La première fois, crée le compte ; sur tes autres appareils, connecte-toi avec la même adresse.'),
      h('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); go(signIn); } },
        email, pw, err,
        h('div', { class: 'row' },
          h('button', { class: 'btn btn-primary', type: 'submit' }, 'Se connecter'),
          h('button', { class: 'btn', type: 'button', onclick: () => go(signUp) }, 'Créer mon compte'),
        ),
      ),
    );
    return;
  }

  if (!(await hasKey())) {
    let exists = null;
    try { exists = await remoteCrypto(); } catch (e) { fail(e); }
    const p1 = secretInput('Phrase secrète');
    const p2 = exists ? null : secretInput('La retaper');
    const submit = async (e) => {
      e.preventDefault();
      err.hidden = true;
      if (!exists && p1.value.length < 10) { fail(new Error('Choisis une phrase d’au moins 10 caractères, par exemple quatre mots au hasard.')); return; }
      if (!exists && p1.value !== p2.value) { fail(new Error('Les deux phrases sont différentes.')); return; }
      btn.disabled = true;
      btn.textContent = 'Vérification…';
      try {
        const ok = await setPassphrase(p1.value);
        if (!ok) { fail(new Error('Phrase secrète incorrecte.')); btn.disabled = false; btn.textContent = 'Valider'; return; }
        toast('Synchronisation activée sur cet appareil');
        rerender();
        syncNow();
      } catch (e2) { fail(e2); btn.disabled = false; btn.textContent = 'Valider'; }
    };
    const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Valider');
    el.replaceChildren(title,
      h('p', {}, `Connecté : ${session.user?.email || ''}`),
      exists
        ? h('p', { class: 'muted' }, 'Entre ta phrase secrète (la même que sur tes autres appareils) pour déchiffrer tes notes.')
        : h('div', { class: 'warn-box' },
          h('strong', {}, 'Choisis ta phrase secrète.'),
          h('p', {}, 'Elle chiffre tout avant l’envoi : personne d’autre, ni Supabase ni moi, ne peut lire tes notes. Si tu la perds, tes données synchronisées seront illisibles. Écris-la sur papier et range-la.'),
        ),
      h('form', { class: 'stack', onsubmit: submit }, p1, p2, revealToggle(p1, p2), err, h('div', { class: 'row' }, btn)),
      exists ? h('p', { class: 'muted small' }, 'Phrase oubliée ? Sur un appareil déjà synchronisé, va dans Réglages > Synchronisation > « Changer la phrase secrète ».') : '',
      h('button', { class: 'btn btn-ghost', onclick: async () => { await signOut(); rerender(); } }, 'Changer de compte'),
    );
    p1.focus();
    return;
  }

  const s = status();
  el.replaceChildren(title,
    h('p', { class: `sync-state ${s.level || ''}` }, icon('sync', s.busy ? 'spin' : ''), s.text || 'Prête'),
    s.level === 'error' && s.error ? h('p', { class: 'muted small' }, `Détail : ${s.error}`) : '',
    boite.pending().length ? h('p', { class: 'sync-state warn' }, `Livrables en attente : ${boite.pending().join(', ')}.`) : '',
    h('p', { class: 'muted' }, `Compte : ${session.user?.email || ''}. Tes notes, projets, photos et fichiers sont chiffrés sur cet appareil avant l’envoi.`),
    h('div', { class: 'row' },
      h('button', { class: 'btn btn-primary', onclick: async () => { await syncNow({ quiet: false }); rerender(); } }, icon('sync'), 'Synchroniser maintenant'),
      h('button', { class: 'btn', onclick: () => changeSheet(rerender) }, 'Changer la phrase secrète'),
      h('button', { class: 'btn', onclick: async () => {
        const ok = await confirmSheet({
          title: 'Déconnecter cet appareil ?',
          message: 'Tes notes restent sur cet appareil, mais elles ne se synchroniseront plus jusqu’à la prochaine connexion.',
          confirm: 'Déconnecter',
        });
        if (ok) { await signOut(); rerender(); }
      } }, 'Déconnecter cet appareil'),
    ),
  );
}

function changeSheet(rerender) {
  const p1 = secretInput('Nouvelle phrase secrète');
  const p2 = secretInput('La retaper');
  const err = h('p', { class: 'form-error', hidden: true });
  const close = () => overlay.remove();
  const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Changer');
  const submit = async (e) => {
    e.preventDefault();
    err.hidden = true;
    const bad = (m) => { err.textContent = m; err.hidden = false; };
    if (p1.value.length < 10) return bad('Au moins 10 caractères, par exemple quatre mots au hasard.');
    if (p1.value !== p2.value) return bad('Les deux phrases sont différentes.');
    btn.disabled = true;
    btn.textContent = 'Changement…';
    try {
      await changePassphrase(p1.value);
      close();
      toast('Phrase secrète changée. Entre la nouvelle sur tes autres appareils.');
      rerender();
    } catch (e2) {
      bad(e2.message || String(e2));
      btn.disabled = false;
      btn.textContent = 'Changer';
    }
  };
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('form', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', onsubmit: submit },
      h('h2', {}, 'Changer la phrase secrète'),
      h('p', { class: 'muted' }, 'Tes notes sont renvoyées au serveur, chiffrées avec la nouvelle phrase. Tes autres appareils te la demanderont. Écris-la sur papier.'),
      p1, p2, revealToggle(p1, p2), err,
      h('div', { class: 'sheet-actions' }, h('button', { class: 'btn', type: 'button', onclick: close }, 'Annuler'), btn),
    ),
  );
  openDialog(overlay, close);
  p1.focus();
}
