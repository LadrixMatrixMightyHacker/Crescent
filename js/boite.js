// Boîte de réception en ligne : Claude y dépose un livrable, avec ses fichiers, même PC éteint.
// Crescent le prend, sur n'importe quel appareil synchronisé, puis vide la boîte.
//
// Le texte y est lisible par le serveur tant que Crescent n'est pas passé. Ensuite, la note est
// chiffrée comme les autres.
import * as db from './db.js';
import * as store from './store.js';
import { receiveOnline, waitingReason } from './livrables.js';
import { toast } from './util.js';

const DONE = 'boiteFaite'; // déjà importés ici, à retirer de la boîte une fois la note envoyée
let waiting = [];
// Livrables qui ne peuvent pas encore entrer, avec la raison (affichés dans Réglages).
export const pending = () => waiting;

const done = async () => (await db.get('meta', DONE))?.value || [];
const label = (l) => [l?.type || 'Livrable', l?.projet || l?.sujet].filter(Boolean).join(' - ');

async function download(rest, id, numero) {
  const r = await rest(`rpc/lire_fichier?livrable=${id}&numero=${numero}`, { headers: { Accept: 'application/octet-stream' } });
  return r.arrayBuffer();
}

// À appeler juste après une réception : Crescent connaît alors tes projets et tes notes à jour.
export async function receiveInbox(rest) {
  const rows = await (await rest('rpc/prendre_livrables', { method: 'POST', body: '{}' })).json();
  rows.sort((a, b) => a.depose_le.localeCompare(b.depose_le));
  const later = [];
  const added = [];
  for (const row of rows) {
    try {
      const note = await receiveOnline(row, (numero) => download(rest, row.id, numero));
      if (note) added.push(note);
      await db.put('meta', { key: DONE, value: [...new Set([...await done(), row.id])] });
    } catch (err) {
      const reason = waitingReason(err);
      if (!reason) console.warn('Livrable en ligne', row.id, err);
      later.push(`${label(row.livrable)} (${reason || 'erreur, réessai bientôt'})`);
      await rest(`livrables?id=eq.${row.id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ pris_le: null }) });
    }
  }
  waiting = later;
  if (added.length) toast(added.length === 1 ? `Importé : ${store.noteTitle(added[0])}` : `${added.length} livrables importés`, { duration: 6000 });
  return added.length;
}

// À appeler après l'envoi : les notes sont sur le serveur, chiffrées ; la boîte peut être vidée.
export async function emptyInbox(rest) {
  const ids = await done();
  if (!ids.length) return;
  await rest(`livrables?id=in.(${ids.join(',')})`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
  const left = (await done()).filter((id) => !ids.includes(id));
  await db.put('meta', { key: DONE, value: left });
}
