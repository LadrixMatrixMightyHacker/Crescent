// Complète une note principale avec celle qu'un livrable apporte (jalons et tâches).
// On ne fait qu'ajouter : aucun texte existant n'est retiré, renommé, coché ni décoché. Chaque
// case garde son identifiant, donc sa tâche, ses dates et sa place dans le Calendrier.
import * as store from './store.js';

const NEW_MARK = /\s*\[\+\]\s*$/; // « [+] » : tâche proposée par le skill de jalonnage
const key = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'")
  .replace(NEW_MARK, '').replace(/^\s*[-–•]\s+/, '').replace(/\s+/g, ' ').trim().toLowerCase();

// Un jalon (titre de niveau 1) et ce qui le suit ; head est null avant le premier.
function sections(blocks) {
  const out = [{ head: null, items: [] }];
  for (const b of blocks) {
    if (b.type === 'h1') out.push({ head: b, items: [] });
    else out[out.length - 1].items.push(b);
  }
  return out;
}

const isBlank = (b) => store.TEXTUAL.includes(b.type) && !(b.text || '').trim();

// Les éléments d'une section à comparer : une case, un sous-titre, ou une ligne de texte.
function units(items) {
  return items.flatMap((b) => (b.type === 'text' ? b.text.split('\n').filter((l) => l.trim()).map((text) => ({ b, text })) : [{ b, text: b.text || '' }]));
}

function mergeItems(items, incoming) {
  const out = [...items];
  const free = units(items).map((u) => ({ ...u, key: key(u.text) }));
  const plan = units(incoming).map((u) => {
    const i = free.findIndex((f) => f.key === key(u.text));
    return { ...u, match: i < 0 ? null : free.splice(i, 1)[0].b };
  });
  let at = 0;
  if (!plan.some((p) => p.match)) { at = out.length; while (at && isBlank(out[at - 1])) at -= 1; }
  let last = null; // dernier texte ajouté : les lignes qui se suivent restent ensemble
  let added = 0;
  for (const p of plan) {
    if (p.match) { at = Math.max(at, out.indexOf(p.match) + 1); last = null; continue; }
    added += 1;
    if (p.b.type === 'text' && last) { last.text += `\n${p.text}`; continue; }
    const block = p.b.type === 'text' ? store.newBlock('text', { text: p.text }) : p.b;
    out.splice(at, 0, block);
    at += 1;
    last = p.b.type === 'text' ? block : null;
  }
  return { items: out, added };
}

// Renvoie { blocks, added } : added compte les jalons, tâches et lignes ajoutés.
export function mergeMain(existing, incoming) {
  const clean = incoming.map((b) => (b.text ? { ...b, text: b.text.replace(NEW_MARK, '') } : b));
  if (existing.every(isBlank)) return { blocks: clean, added: clean.length };
  const mine = sections(existing);
  const free = mine.slice(1);
  let added = 0;
  for (const s of sections(clean)) {
    let target = null;
    if (!s.head) target = mine[0].items.every(isBlank) ? mine[0] : null; // l'introduction en place suffit
    else {
      const i = free.findIndex((m) => key(m.head.text) === key(s.head.text));
      if (i >= 0) [target] = free.splice(i, 1);
      else { mine.push(s); added += 1 + units(s.items).length; }
    }
    if (!target) continue;
    const r = mergeItems(target.items, s.items);
    target.items = r.items;
    added += r.added;
  }
  return { blocks: mine.flatMap((s) => (s.head ? [s.head, ...s.items] : s.items)), added };
}
