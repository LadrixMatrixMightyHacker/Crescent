// Éditeur de note : titre, paragraphes, cases à cocher, photos et fichiers.
import { h, icon, debounce, formatSize, fullDate, compressImage, toast, confirmSheet, openViewer, openMenu, choiceSheet, passwordSheet, closeOutside, openDialog } from './util.js';
import * as store from './store.js';
import * as lock from './lock.js';
import { copyNote, exportNotes, FORMATS, hasStructure, textToBlocks, numbering, piecesToText, piecesToHTML, piecesFromHTML } from './export.js';
import { rangeLabel, dueSign } from './tasks.js';

const MAX_SYNC_SIZE = 50 * 1024 * 1024; // limite par fichier de l'offre gratuite de synchro

const HEADINGS = ['h1', 'h2', 'h3'];
const isHeading = (b) => HEADINGS.includes(b.type);
const isTextual = (b) => b.type === 'text' || b.type === 'check' || isHeading(b);
const PLACEHOLDER = { h1: 'Titre', h2: 'Sous-titre', h3: 'Intertitre', check: 'Élément' };
// Du moins important au plus important : texte, 1.1.A, 1.1, 1.
const LEVELS = ['text', 'h3', 'h2', 'h1'];

function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight}px`;
}

export function createEditor(note, { onBack, onDeleted, onChangeProject, onToProject, onAttach, onCategory } = {}) {
  let dirty = false;
  let lastFocus = null; // { id, start, end }

  const save = debounce(async () => {
    if (!dirty) return;
    dirty = false;
    try {
      await store.saveNote(note);
    } catch (err) {
      console.error(err);
      dirty = true;
      return;
    }
    meta.textContent = `Modifiée le ${fullDate(note.updatedAt)}`;
  }, 400);

  function touch() {
    dirty = true;
    save();
  }

  /* ----- En-tête ----- */
  const keepFocus = (e) => e.preventDefault(); // garde le curseur dans le texte
  const pinBtn = h('button', {
    class: `icon-btn ${note.pinned ? 'active' : ''}`, title: 'Épingler', 'aria-label': 'Épingler', 'aria-pressed': String(note.pinned),
    onclick: () => {
      note.pinned = !note.pinned;
      pinBtn.classList.toggle('active', note.pinned);
      pinBtn.setAttribute('aria-pressed', String(note.pinned));
      touch();
      if (note.projectId) toast(note.pinned ? 'Note épinglée : elle s’affiche aussi dans Notes' : 'Note désépinglée : elle reste dans son projet');
      else toast(note.pinned ? 'Note épinglée en haut de la liste' : 'Note désépinglée');
    },
  }, icon('pin'));

  const photoInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => addFiles(e.target, true) });
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => addFiles(e.target, false) });

  // Bouton d'outil qui garde le clavier ouvert (souris et doigt).
  function tool(iconName, label, title, action, cls = 'tool') {
    const btn = h('button', { class: cls, title, 'aria-label': title, type: 'button' }, icon(iconName), h('span', {}, label));
    let touched = false;
    btn.addEventListener('mousedown', keepFocus);
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); touched = true; btn.classList.add('pressed'); }, { passive: false });
    btn.addEventListener('touchend', (e) => {
      btn.classList.remove('pressed');
      if (!touched) return;
      touched = false;
      e.preventDefault();
      const t = e.changedTouches[0];
      const r = btn.getBoundingClientRect();
      if (t.clientX >= r.left && t.clientX <= r.right && t.clientY >= r.top - 10 && t.clientY <= r.bottom + 10) action(btn);
    });
    btn.addEventListener('click', () => action(btn));
    return btn;
  }

  const toolset = (withExport) => [
    tool('up', 'Monter', 'Monter d’un niveau (titre plus important)', () => shiftLevel(1)),
    tool('down', 'Descendre', 'Descendre d’un niveau', () => shiftLevel(-1)),
    tool('italic', 'Italique', 'Italique (Ctrl+I)', toggleItalic),
    h('span', { class: 'tool-sep' }),
    tool('checklist', 'Liste', 'Liste à cocher', toggleChecklist),
    tool('photo', 'Photo', 'Ajouter une photo', () => photoInput.click()),
    tool('clip', 'Fichier', 'Joindre un fichier', () => fileInput.click()),
    withExport ? tool('export', 'Exporter', 'Exporter la note', exportThis) : null,
  ];

  const header = h('div', { class: 'editor-bar' },
    h('button', { class: 'icon-btn back-btn', 'aria-label': 'Retour', onclick: () => onBack?.() }, icon('back')),
    h('div', { class: 'tools' }, ...toolset(false)),
    h('div', { class: 'spacer' }),
    pinBtn,
    h('button', { class: 'icon-btn', title: 'Plus d’actions', 'aria-label': 'Plus d’actions', onclick: (e) => moreMenu(e.currentTarget) }, icon('more')),
    h('button', { class: 'icon-btn', title: 'Supprimer', 'aria-label': 'Supprimer la note', onclick: removeNote }, icon('trash')),
    photoInput, fileInput,
  );

  // Sur téléphone, les outils sont dans une barre fixe en haut, sous l'en-tête.
  const kbBar = h('div', { class: 'kb-bar' }, ...toolset(true));
  const vv = window.visualViewport;
  const phone = window.matchMedia('(max-width: 899px)');
  // Clavier ouvert : la note occupe juste la partie visible de l'écran, pour que
  // les outils restent en haut et que le texte ne passe pas sous le clavier.
  function fitScreen() {
    if (!vv) return;
    const keyboard = phone.matches && vv.scale < 1.05 && root.contains(document.activeElement) && window.innerHeight - vv.height > 80;
    const height = keyboard ? `${vv.height}px` : '';
    const resized = root.style.height !== height;
    root.style.height = height;
    root.style.transform = keyboard && vv.offsetTop > 0 ? `translateY(${vv.offsetTop}px)` : '';
    if (resized && keyboard && document.activeElement === blocksEl) showCaret();
  }
  vv?.addEventListener('resize', fitScreen);
  vv?.addEventListener('scroll', fitScreen);

  /* ----- Corps ----- */
  const meta = h('div', { class: 'editor-meta' }, `Modifiée le ${fullDate(note.updatedAt)}`);
  const title = h('textarea', { class: 'editor-title', rows: 1, placeholder: 'Titre', 'aria-label': 'Titre' });
  title.value = note.title;
  title.addEventListener('input', () => { note.title = title.value; autosize(title); touch(); });
  title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = note.blocks.find(isTextual);
      if (first) focusBlock(first.id, 0);
    }
  });
  title.addEventListener('focus', () => { lastFocus = null; });

  // Toute la note est une seule zone de saisie : la sélection peut ainsi
  // traverser les paragraphes, les titres, les listes et les photos.
  const blocksEl = h('div', {
    class: 'blocks', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Contenu de la note', autocapitalize: 'sentences',
  });
  blocksEl.addEventListener('click', (e) => {
    // Un clic dans le vide sous le texte place le curseur à la fin.
    if (e.target === blocksEl && window.getSelection().isCollapsed) {
      const last = [...note.blocks].reverse().find(isTextual);
      if (last) focusBlock(last.id, 'end');
    }
  });

  const badges = h('div', { class: 'editor-badges' });
  const root = h('div', { class: 'editor' }, header, kbBar, h('div', { class: 'editor-scroll' }, h('div', { class: 'editor-page' }, meta, badges, title, blocksEl)));
  root.addEventListener('focusin', fitScreen);
  root.addEventListener('focusout', () => setTimeout(fitScreen)); // le clavier peut se fermer sans prévenir

  function renderBadges() {
    badges.replaceChildren(...[
      note.locked ? h('span', { class: 'chip' }, icon('lock'), 'Note verrouillée') : null,
      note.role === 'main' ? h('span', { class: 'chip' }, 'Note principale du projet') : null,
    ].filter(Boolean));
  }

  /* ----- Blocs ----- */
  function normalize() {
    if (!note.blocks.length) note.blocks.push(store.newBlock('text'));
    if (!isTextual(note.blocks[note.blocks.length - 1])) note.blocks.push(store.newBlock('text'));
  }

  const index = (id) => note.blocks.findIndex((b) => b.id === id);
  let nums = new Map();

  function render() {
    normalize();
    // « Atteint » n'a de sens que pour un jalon : un titre redevenu texte ne le garde pas.
    for (const b of note.blocks) if (b.type !== 'h1') delete b.done;
    nums = numbering(note.blocks);
    blocksEl.replaceChildren(...note.blocks.map((b, i) => {
      const el = renderBlock(b, i);
      if (b.italic) el.classList.add('italic');
      return el;
    }));
    renderBadges();
    if (document.activeElement === blocksEl && lastFocus && index(lastFocus.id) >= 0) focusBlock(lastFocus.id, lastFocus.start);
  }

  // Lit le texte affiché dans un élément. Si (node, offset) est donné, renvoie
  // aussi la position correspondante dans ce texte.
  function scan(el, node = null, offset = 0) {
    let text = '';
    let br = false; // un <br> final ne compte pas : il sert à afficher la ligne vide
    let pos = null;
    const flush = () => { if (br) { text += '\n'; br = false; } };
    const visit = (n) => {
      if (n.nodeType === Node.TEXT_NODE) {
        if (n.data) flush();
        if (n === node) pos = text.length + offset;
        text += n.data;
        return;
      }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      if (n !== el && n.getAttribute('contenteditable') === 'false') {
        if (node && n.contains(node)) pos = text.length;
        return;
      }
      if (n.nodeName === 'BR') { flush(); br = true; if (n === node) pos = text.length; return; }
      if (n !== el && (n.nodeName === 'DIV' || n.nodeName === 'P') && (text || br)) { br = false; text += '\n'; }
      const kids = [...n.childNodes];
      kids.forEach((k, i) => {
        if (n === node && i === offset) pos = text.length + (br ? 1 : 0);
        visit(k);
      });
      if (n === node && offset >= kids.length) pos = text.length;
    };
    visit(el);
    return { text, pos: pos == null ? text.length : Math.min(pos, text.length) };
  }

  const wrapperOf = (id) => blocksEl.querySelector(`:scope > [data-id="${id}"]`);
  const inputOf = (id) => blocksEl.querySelector(`.block-input[data-id="${id}"]`);
  const lengthOf = (b) => (isTextual(b) ? b.text.length : 1);

  function paintText(el, text) {
    el.replaceChildren(...(text ? [document.createTextNode(text)] : []), ...(!text || text.endsWith('\n') ? [h('br')] : []));
    el.classList.toggle('is-empty', !text);
  }

  // Position dans la page → { i: numéro du bloc, off: position dans son texte }.
  // Pour une photo ou un fichier, off vaut 0 (avant) ou 1 (après).
  function domToPos(node, offset) {
    if (node === blocksEl) {
      if (offset < note.blocks.length) return { i: offset, off: 0 };
      const i = note.blocks.length - 1;
      return { i, off: lengthOf(note.blocks[i]) };
    }
    let w = node;
    while (w.parentNode !== blocksEl) w = w.parentNode;
    const i = Math.min([...blocksEl.childNodes].indexOf(w), note.blocks.length - 1);
    const b = note.blocks[i];
    if (!isTextual(b)) return { i, off: node === w && offset === 0 ? 0 : 1 };
    return { i, off: Math.min(scan(w, node, offset).pos, b.text.length) };
  }

  function posToDom({ i, off }) {
    const b = note.blocks[i];
    if (!isTextual(b)) return [blocksEl, i + (off ? 1 : 0)];
    const el = inputOf(b.id);
    let left = off;
    for (const n of el.childNodes) {
      if (n.nodeType !== Node.TEXT_NODE) continue;
      if (left <= n.length) return [n, left];
      left -= n.length;
    }
    return [el, 0];
  }

  // Sélection actuelle dans la note, dans l'ordre du texte : { a, b }.
  function getSel() {
    const s = window.getSelection();
    if (!s.rangeCount) return null;
    const r = s.getRangeAt(0);
    if (!blocksEl.contains(r.startContainer) || !blocksEl.contains(r.endContainer)) return null;
    const a = domToPos(r.startContainer, r.startOffset);
    let b = domToPos(r.endContainer, r.endOffset);
    if (b.i > a.i && b.off === 0) {
      // Un triple clic déborde au début du bloc suivant : on s'arrête avant.
      const end = { i: b.i - 1, off: lengthOf(note.blocks[b.i - 1]) };
      if (end.i > a.i || end.off > a.off) b = end;
    }
    return { a, b };
  }

  const isCollapsed = ({ a, b }) => a.i === b.i && a.off === b.off;

  function setCaret(pos) {
    if (document.activeElement !== blocksEl) blocksEl.focus({ preventScroll: true });
    const [node, offset] = posToDom(pos);
    window.getSelection().collapse(node, offset);
    onSelection();
    showCaret();
  }

  function focusBlock(id, pos = 'end') {
    const i = index(id);
    if (i < 0 || !isTextual(note.blocks[i])) return;
    const len = note.blocks[i].text.length;
    setCaret({ i, off: pos === 'end' ? len : Math.min(pos, len) });
  }

  // Garde le curseur visible, au-dessus du clavier.
  function showCaret() {
    const box = blocksEl.closest('.editor-scroll');
    const s = window.getSelection();
    if (!box || !s.rangeCount) return;
    const r = s.getRangeAt(0);
    const node = r.startContainer;
    const rect = r.getClientRects()[0] || (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement).getBoundingClientRect();
    const view = box.getBoundingClientRect();
    const bottom = Math.min(view.bottom, vv ? vv.offsetTop + vv.height : Infinity) - 12;
    if (rect.bottom > bottom) box.scrollTop += rect.bottom - bottom;
    else if (rect.top < view.top + 8) box.scrollTop -= view.top + 8 - rect.top;
  }

  function onSelection() {
    if (document.activeElement !== blocksEl) return;
    const sel = getSel();
    if (!sel) return;
    const b = note.blocks[sel.a.i];
    if (isTextual(b)) lastFocus = { id: b.id, start: sel.a.off, end: sel.b.i === sel.a.i ? sel.b.off : b.text.length };
    const cur = wrapperOf(b.id);
    if (cur?.classList.contains('current')) return;
    blocksEl.querySelector(':scope > .current')?.classList.remove('current');
    cur?.classList.add('current');
  }

  /* ----- Annuler / rétablir ----- */
  const past = [];
  let future = [];
  let snapped = false; // une seule photo de l'état par action
  let undoToast = null;

  const state = () => ({ blocks: structuredClone(note.blocks), focus: lastFocus && { ...lastFocus } });

  // À appeler avant chaque modification. Les frappes qui se suivent sont groupées.
  function snapshot(typing = false) {
    if (snapped) return;
    snapped = true;
    queueMicrotask(() => { snapped = false; });
    const now = Date.now();
    const last = past[past.length - 1];
    if (typing && last?.typing === lastFocus?.id && last && now - last.at < 1000 && !future.length) { last.at = now; return; }
    past.push({ ...state(), typing: typing ? lastFocus?.id : null, at: now });
    if (past.length > 100) past.shift();
    future = [];
  }

  function travel(from, to) {
    const entry = from.pop();
    if (!entry) return;
    to.push({ ...state(), typing: null, at: 0 });
    note.blocks = entry.blocks;
    lastFocus = entry.focus;
    render();
    if (entry.focus) focusBlock(entry.focus.id, entry.focus.start);
    touch();
  }
  const undo = () => { undoToast?.remove(); travel(past, future); };
  const redo = () => travel(future, past);

  /* ----- Modifier le texte ----- */

  // Efface la sélection et renvoie la position du curseur (sans réafficher).
  function removeRange({ a, b }) {
    const A = note.blocks[a.i];
    const B = note.blocks[b.i];
    if (a.i === b.i && isTextual(A)) {
      A.text = A.text.slice(0, a.off) + A.text.slice(b.off);
      return a;
    }
    const head = isTextual(A) ? A.text.slice(0, a.off) : '';
    const tail = isTextual(B) ? B.text.slice(b.off) : '';
    const joined = head ? A : tail ? B : store.newBlock('text');
    joined.text = head + tail;
    const before = !isTextual(A) && a.off > 0 ? [A] : [];
    const after = !isTextual(B) && b.off === 0 ? [B] : [];
    const count = b.i - a.i + 1;
    note.blocks.splice(a.i, count, ...before, joined, ...after);
    if (count > 1) offerUndo(past[past.length - 1]);
    return { i: a.i + before.length, off: head.length };
  }

  function offerUndo(entry) {
    undoToast?.remove();
    undoToast = toast('Passage effacé', {
      action: 'Annuler', duration: 6000,
      onAction: () => { while (past.includes(entry)) undo(); },
    });
  }

  // Remplace la sélection par du texte simple.
  function replaceSel(sel, text, typing = false) {
    snapshot(typing);
    const single = sel.a.i === sel.b.i && isTextual(note.blocks[sel.a.i]);
    const at = removeRange(sel);
    const b = note.blocks[at.i];
    b.text = b.text.slice(0, at.off) + text + b.text.slice(at.off);
    if (single) paintText(inputOf(b.id), b.text);
    else render();
    setCaret({ i: index(b.id), off: at.off + text.length });
    touch();
    return b;
  }

  // Après une saisie faite par le navigateur, reporte la page dans la note.
  function readBack(composing) {
    const kids = [...blocksEl.childNodes];
    const intact = kids.length === note.blocks.length && note.blocks.every((b, i) => {
      if (kids[i].dataset?.id !== b.id) return false;
      if (!isTextual(b)) return true;
      const el = kids[i].querySelector(':scope > .block-input');
      return el && [...el.childNodes].every((n) => n.nodeType === Node.TEXT_NODE || n.nodeName === 'BR')
        && [...kids[i].childNodes].every((n) => n === el || n.nodeType === Node.ELEMENT_NODE && n.getAttribute('contenteditable') === 'false');
    });
    if (intact) {
      note.blocks.forEach((b, i) => {
        if (!isTextual(b)) return;
        const el = kids[i].querySelector(':scope > .block-input');
        const { text } = scan(el);
        if (!composing && (!text || text.endsWith('\n')) && el.lastChild?.nodeName !== 'BR') el.append(h('br'));
        if (text === b.text) return;
        b.text = text;
        el.classList.toggle('is-empty', !text);
      });
      return;
    }
    if (composing) return; // on attend la fin du mot pour ne pas gêner le clavier

    // Le navigateur a changé la structure : on relit tout, puis on réaffiche.
    const s = window.getSelection();
    let caret = null;
    const seen = new Set();
    const blocks = [];
    for (const k of kids) {
      const known = note.blocks.find((b) => b.id === k.dataset?.id && !seen.has(b.id));
      if (known && !isTextual(known)) { seen.add(known.id); blocks.push(known); continue; }
      const inside = s.rangeCount && k.contains(s.focusNode);
      const { text, pos } = scan(k, inside ? s.focusNode : null, s.focusOffset);
      if (!known && !text && !inside) continue;
      const b = known || store.newBlock('text');
      seen.add(b.id);
      b.text = text;
      blocks.push(b);
      if (inside) caret = { id: b.id, pos };
    }
    note.blocks = blocks;
    render();
    if (caret) focusBlock(caret.id, caret.pos);
  }

  function textBox(b, placeholder) {
    const el = h('div', { 'data-id': b.id, 'data-placeholder': placeholder, class: 'block-input' });
    paintText(el, b.text);
    return el;
  }

  function renderBlock(b, i) {
    if (b.type === 'text') {
      const onlyBlock = note.blocks.length === 1;
      return h('div', { class: 'block block-text', 'data-id': b.id }, textBox(b, onlyBlock ? 'Écris ta note…' : ''));
    }
    if (isHeading(b)) {
      const ms = b.type === 'h1' && note.role === 'main' && note.projectId;
      let dateBtn = null;
      if (ms) {
        dateBtn = h('button', { class: 'check-date ms-date', type: 'button', contenteditable: 'false', title: 'Date du jalon', onclick: () => editDates(b, dateBtn) });
        paintDate(b, dateBtn);
      }
      return h('div', { class: `block block-heading block-${b.type} ${ms ? 'is-milestone' : ''} ${ms && b.done ? 'ms-done' : ''}`, 'data-id': b.id },
        h('span', { class: 'num', 'aria-hidden': 'true', contenteditable: 'false' }, nums.get(b.id) || ''),
        textBox(b, PLACEHOLDER[b.type]), dateBtn);
    }
    if (b.type === 'check') {
      const box = h('button', {
        class: `checkbox ${b.checked ? 'checked' : ''}`, type: 'button', contenteditable: 'false', role: 'checkbox', 'aria-checked': String(!!b.checked), 'aria-label': 'Cocher',
        onclick: () => {
          snapshot();
          b.checked = !b.checked;
          row.classList.toggle('done', b.checked);
          box.classList.toggle('checked', b.checked);
          box.setAttribute('aria-checked', String(b.checked));
          paintMilestones();
          touch();
        },
      }, icon('check'));
      const dateBtn = h('button', { class: 'check-date', type: 'button', contenteditable: 'false', title: 'Dates de début et de fin (en fait une tâche)', onclick: () => editDates(b, dateBtn) });
      paintDate(b, dateBtn);
      const row = h('div', { class: `block block-check ${b.checked ? 'done' : ''}`, 'data-id': b.id }, box, textBox(b, PLACEHOLDER.check), dateBtn);
      return row;
    }
    if (b.type === 'image') {
      const img = h('img', { alt: 'Photo', loading: 'lazy' });
      store.fileURL(b.fileId).then((url) => {
        if (url) img.src = url;
        else img.replaceWith(h('div', { class: 'missing' }, 'Photo pas encore disponible sur cet appareil'));
      });
      img.addEventListener('click', async () => openViewer(await store.fileURL(b.fileId), b.name));
      return h('figure', { class: 'block block-image', 'data-id': b.id, contenteditable: 'false' }, img, removeButton(b));
    }
    if (b.type === 'file') {
      return h('div', { class: 'block block-file', 'data-id': b.id, contenteditable: 'false' },
        h('button', { class: 'file-chip', onclick: () => openFile(b) },
          icon('file'),
          h('span', { class: 'file-name' }, b.name),
          h('span', { class: 'file-size' }, formatSize(b.size || 0)),
        ),
        removeButton(b),
      );
    }
    return h('div', {});
  }

  // Un jalon suit ses tâches : les cases datées écrites sous son titre, et les
  // tâches du projet qui lui sont rattachées ailleurs.
  let otherTasks = [];
  function milestoneDates(b) {
    const id = store.milestoneId(b.id);
    const kids = [];
    for (const x of note.blocks.slice(index(b.id) + 1)) {
      if (x.type === 'h1') break;
      if (x.type === 'check' && x.text.trim()) kids.push({ milestoneId: id, start: x.start, due: x.due, status: x.checked ? 'done' : 'todo' });
    }
    return store.milestoneDates({ id, start: b.start, due: b.due, status: b.done ? 'done' : 'todo' }, [...kids, ...otherTasks]);
  }
  function paintMilestones() {
    for (const btn of blocksEl.querySelectorAll('.ms-date')) {
      const b = note.blocks.find((x) => x.id === btn.closest('.block')?.dataset.id);
      if (b) paintDate(b, btn);
    }
  }
  if (note.role === 'main' && note.projectId) {
    store.listTasks({ projectId: note.projectId }).then((list) => {
      otherTasks = list.filter((t) => t.noteId !== note.id);
      paintMilestones();
    });
  }

  function paintDate(b, btn) {
    const ms = b.type === 'h1';
    const { start, due, open } = ms ? milestoneDates(b) : { start: b.start, due: b.due, open: !b.checked };
    const set = start || due;
    btn.classList.toggle('set', !!set);
    let label = '';
    if (set) {
      label = rangeLabel(start, due);
    }
    const late = !!(open && due && due < store.todayISO());
    btn.classList.toggle('late', late);
    const sign = late ? dueSign('late') : [];
    btn.replaceChildren(...(ms ? [h('span', { class: 'ms-diamond' }, '◆'), ...sign] : late ? sign : [icon('today')]), ...(label ? [h('span', {}, label)] : ms ? [h('span', {}, 'Jalon')] : []));
  }

  function editDates(b, btn) {
    if (b.type === 'h1') return editMilestone(b, btn);
    const start = h('input', { class: 'field', type: 'date', value: b.start || '' });
    const due = h('input', { class: 'field', type: 'date', value: b.due || '' });
    const err = h('p', { class: 'form-error', hidden: true });
    const close = () => overlay.remove();
    const apply = (s0, d0) => {
      snapshot();
      if (s0) b.start = s0; else delete b.start;
      if (d0) b.due = d0; else delete b.due;
      paintDate(b, btn);
      paintMilestones();
      touch();
      close();
    };
    const overlay = h('div', { class: 'overlay' },
      h('form', {
        class: 'sheet', role: 'dialog', 'aria-modal': 'true',
        onsubmit: (e) => {
          e.preventDefault();
          if (start.value && due.value && start.value > due.value) { err.textContent = 'Le début est après la fin.'; err.hidden = false; return; }
          apply(start.value, due.value);
          if (start.value || due.value) toast(note.projectId ? 'Visible aussi dans les tâches du projet et dans le Calendrier' : 'Visible aussi dans le Calendrier');
        },
      },
      h('h2', {}, 'Dates'),
      h('p', { class: 'muted' }, b.text.trim() ? `« ${b.text.trim()} »` : 'Cette case à cocher'),
      h('div', { class: 'date-row' },
        h('label', {}, h('span', { class: 'section-label' }, 'Début'), start),
        h('label', {}, h('span', { class: 'section-label' }, 'Fin'), due),
      ),
      h('p', { class: 'muted small' }, note.projectId ? 'Les cases à cocher d’un projet sont des tâches : elles apparaissent dans sa vue Tâches et dans le Calendrier.' : 'Avec une date, cette case devient une tâche : elle apparaît dans le Calendrier.'),
      err,
      h('div', { class: 'sheet-actions' },
        b.start || b.due ? h('button', { class: 'btn btn-ghost danger-text', type: 'button', onclick: () => apply('', '') }, 'Retirer les dates') : null,
        h('span', { class: 'grow' }),
        h('button', { class: 'btn', type: 'button', onclick: close }, 'Annuler'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer'),
      )),
    );
    closeOutside(overlay, close);
    openDialog(overlay, close);
    (b.start ? due : start).focus();
  }

  function editMilestone(b, btn) {
    const dates = milestoneDates(b);
    const due = h('input', { class: 'field', type: 'date', value: b.due || '' });
    const done = h('input', { type: 'checkbox', checked: !!b.done });
    const close = () => overlay.remove();
    const overlay = h('div', { class: 'overlay' },
      h('form', {
        class: 'sheet', role: 'dialog', 'aria-modal': 'true',
        onsubmit: (e) => {
          e.preventDefault();
          snapshot();
          if (due.value) b.due = due.value; else delete b.due;
          if (done.checked) b.done = true; else delete b.done;
          delete b.start;
          paintDate(b, btn);
          btn.closest('.block')?.classList.toggle('ms-done', !!b.done);
          touch();
          close();
        },
      },
      h('h2', {}, 'Jalon'),
      h('p', { class: 'muted' }, `« ${(nums.get(b.id) || '')} ${b.text.trim()} »`),
      h('p', { class: 'muted small' }, 'Les titres de niveau 1 de la note principale sont les jalons du projet : ils apparaissent en losange dans le Calendrier et dans les tâches du projet.'),
      dates.auto
        ? h('div', { class: 'stack-tight ms-auto' }, h('div', { class: 'section-label' }, 'Dates'), h('p', {}, rangeLabel(dates.start, dates.due)),
          h('p', { class: 'muted small' }, 'Automatiques : du début de la première tâche du jalon à la fin de la dernière.'))
        : h('label', {}, h('span', { class: 'section-label' }, 'Date'), due),
      h('label', { class: 'reveal' }, done, 'Jalon atteint'),
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onclick: close }, 'Annuler'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer'),
      )),
    );
    closeOutside(overlay, close);
    openDialog(overlay, close);
    if (!dates.auto) due.focus();
  }

  function removeButton(b) {
    return h('button', {
      class: 'remove-btn', 'aria-label': 'Retirer', title: 'Retirer',
      onclick: async () => {
        const ok = await confirmSheet({
          title: b.type === 'image' ? 'Retirer cette photo ?' : 'Retirer ce fichier ?',
          confirm: 'Retirer', danger: true,
        });
        if (!ok) return;
        snapshot();
        note.blocks.splice(index(b.id), 1);
        mergeAdjacentText();
        render();
        touch();
      },
    }, icon('close'));
  }

  // Deux paragraphes qui se suivent après le retrait d'une photo sont réunis.
  function mergeAdjacentText() {
    for (let i = note.blocks.length - 1; i > 0; i--) {
      const a = note.blocks[i - 1];
      const b = note.blocks[i];
      if (a.type === 'text' && b.type === 'text') {
        a.text = [a.text, b.text].filter(Boolean).join('\n');
        note.blocks.splice(i, 1);
      }
    }
  }

  async function openFile(b) {
    const url = await store.fileURL(b.fileId);
    if (!url) { toast('Fichier pas encore disponible sur cet appareil'); return; }
    const a = h('a', { href: url, download: b.name, target: '_blank', rel: 'noopener' });
    document.body.append(a);
    a.click();
    a.remove();
  }

  /* ----- Clavier ----- */

  // Vrai si toute la sélection est dans le texte d'un seul bloc : le navigateur
  // peut alors faire la saisie lui-même (corrections, accents, dictée…).
  function inOneBlock() {
    const s = window.getSelection();
    if (!s.rangeCount) return false;
    const r = s.getRangeAt(0);
    const box = (n) => (n.nodeType === Node.ELEMENT_NODE ? n : n.parentElement)?.closest('.block-input');
    return !!box(r.startContainer) && box(r.startContainer) === box(r.endContainer);
  }

  blocksEl.addEventListener('beforeinput', (e) => {
    const type = e.inputType;
    if (type === 'historyUndo') { e.preventDefault(); undo(); return; }
    if (type === 'historyRedo') { e.preventDefault(); redo(); return; }
    if (type.startsWith('format')) { e.preventDefault(); if (type === 'formatItalic') toggleItalic(); return; }
    const sel = getSel();
    if (!sel) return;
    if (e.isComposing || type === 'insertCompositionText') { snapshot(true); return; }
    if (type === 'insertParagraph' || type === 'insertLineBreak') {
      e.preventDefault();
      enter(sel, type === 'insertLineBreak');
      return;
    }
    if (type.startsWith('delete')) {
      if (!isCollapsed(sel)) {
        if (inOneBlock()) { snapshot(); return; }
        e.preventDefault();
        replaceSel(sel, '');
        return;
      }
      const { i, off } = sel.a;
      const b = note.blocks[i];
      if (type.endsWith('Forward') ? off >= lengthOf(b) : off === 0) {
        e.preventDefault();
        if (type.endsWith('Forward')) joinNext(i);
        else joinPrevious(i);
      } else if (inOneBlock()) snapshot(true);
      else e.preventDefault();
      return;
    }
    if (inOneBlock()) { snapshot(isCollapsed(sel)); return; }
    const text = e.data ?? e.dataTransfer?.getData('text/plain');
    e.preventDefault();
    if (text) replaceSel(sel, text);
  });

  blocksEl.addEventListener('compositionstart', () => {
    // Clavier de téléphone : on efface nous-mêmes un passage de plusieurs blocs.
    const sel = getSel();
    if (sel && !isCollapsed(sel) && !inOneBlock()) replaceSel(sel, '');
  });

  blocksEl.addEventListener('input', (e) => {
    readBack(e.isComposing);
    touch();
    if (e.isComposing) return;
    const sel = getSel();
    if (sel && isCollapsed(sel)) markdownShortcut(note.blocks[sel.a.i], sel.a.off);
  });
  blocksEl.addEventListener('compositionend', () => {
    readBack(false);
    touch();
  });

  function enter(sel, soft) {
    snapshot();
    let at = sel.a;
    if (!isCollapsed(sel)) {
      at = removeRange(sel);
      render();
    }
    const b = note.blocks[at.i];
    if (soft || b.type === 'text' || !isTextual(b)) {
      replaceSel({ a: at, b: at }, isTextual(b) ? '\n' : '');
      return;
    }
    if (b.type === 'check' && !b.text.trim()) {
      // Entrée sur un élément vide : on sort de la liste.
      b.type = 'text';
      delete b.checked;
      render();
      focusBlock(b.id, 0);
    } else {
      // Une case de plus dans une liste ; du texte normal après un titre.
      const next = b.type === 'check' ? store.newBlock('check', { checked: false }) : store.newBlock('text');
      next.text = b.text.slice(at.off);
      b.text = b.text.slice(0, at.off);
      if (!b.text.trim()) delete b.done; // titre vidé : le prochain jalon écrit ici est à faire
      note.blocks.splice(at.i + 1, 0, next);
      render();
      focusBlock(next.id, 0);
    }
    touch();
  }

  // Effacer en début de bloc : retire le style, ou réunit avec le bloc d'avant.
  function joinPrevious(i) {
    const b = note.blocks[i];
    const prev = note.blocks[i - 1];
    if (b.type === 'check' || isHeading(b)) {
      snapshot();
      b.type = 'text';
      delete b.checked;
      render();
      focusBlock(b.id, 0);
      touch();
    } else if (isTextual(b) && prev && isTextual(prev)) {
      snapshot();
      const pos = prev.text.length;
      prev.text += b.text;
      note.blocks.splice(i, 1);
      render();
      focusBlock(prev.id, pos);
      touch();
    }
  }

  // Suppr en fin de bloc : le bloc suivant remonte.
  function joinNext(i) {
    const b = note.blocks[i];
    const next = note.blocks[i + 1];
    if (!next || !isTextual(b) || !isTextual(next)) return;
    snapshot();
    const pos = b.text.length;
    const kept = b.text ? b : next;
    kept.text = b.text + next.text;
    note.blocks.splice(i, 2, kept);
    render();
    focusBlock(kept.id, pos);
    touch();
  }

  blocksEl.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const key = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (key === 'i') { e.preventDefault(); toggleItalic(); return; }
      if (key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (key === 'y') { e.preventDefault(); redo(); return; }
    }
    if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || !key.startsWith('arrow')) return;
    const sel = getSel();
    if (!sel || !isCollapsed(sel)) return;
    const { i, off } = sel.a;
    if ((key === 'arrowup' || key === 'arrowleft') && off === 0) {
      const prev = note.blocks.slice(0, i).reverse().find(isTextual);
      if (prev) { e.preventDefault(); focusBlock(prev.id, 'end'); }
      else if (key === 'arrowup') { e.preventDefault(); title.focus(); }
    }
    if ((key === 'arrowdown' || key === 'arrowright') && off >= lengthOf(note.blocks[i])) {
      const next = note.blocks.slice(i + 1).find(isTextual);
      if (next) { e.preventDefault(); focusBlock(next.id, 0); }
    }
  });

  // Toucher une case, une date ou une photo ne déplace pas le curseur et
  // n'ouvre pas le clavier.
  blocksEl.addEventListener('mousedown', (e) => {
    const el = e.target.closest('[contenteditable="false"]');
    if (el && blocksEl.contains(el)) e.preventDefault();
  });

  /* ----- Copier, couper, coller ----- */

  // Morceaux de blocs compris dans la sélection.
  function selectedPieces({ a, b }) {
    const out = [];
    for (let i = a.i; i <= b.i; i++) {
      const bl = note.blocks[i];
      const from = i === a.i ? a.off : 0;
      const to = i === b.i ? b.off : lengthOf(bl);
      if (!isTextual(bl)) {
        if (from < to) out.push({ type: bl.type, fileId: bl.fileId, name: bl.name, size: bl.size, mime: bl.mime });
        continue;
      }
      const { id: _id, ...rest } = bl;
      out.push({
        ...rest, text: bl.text.slice(from, to), num: nums.get(bl.id),
        openStart: from > 0 || undefined, openEnd: to < bl.text.length || undefined,
      });
    }
    return out;
  }

  function onCopy(e) {
    const sel = getSel();
    if (!sel || isCollapsed(sel) || !e.clipboardData) return;
    e.preventDefault();
    const pieces = selectedPieces(sel);
    if (pieces.length === 1 && isTextual(pieces[0])) {
      // Dans un seul bloc : exactement le texte choisi, sans numéro ni case.
      e.clipboardData.setData('text/plain', pieces[0].text);
    } else {
      e.clipboardData.setData('text/plain', piecesToText(pieces));
      e.clipboardData.setData('text/html', piecesToHTML(pieces));
    }
    if (e.type === 'cut') replaceSel(sel, '');
  }
  blocksEl.addEventListener('copy', onCopy);
  blocksEl.addEventListener('cut', onCopy);
  blocksEl.addEventListener('paste', onPaste);
  blocksEl.addEventListener('dragstart', (e) => e.preventDefault());
  blocksEl.addEventListener('drop', (e) => {
    e.preventDefault();
    const text = e.dataTransfer?.getData('text/plain');
    const p = document.caretPositionFromPoint?.(e.clientX, e.clientY);
    const r = p ? null : document.caretRangeFromPoint?.(e.clientX, e.clientY);
    const node = p?.offsetNode || r?.startContainer;
    if (!text || !node || !blocksEl.contains(node)) return;
    const at = domToPos(node, p ? p.offset : r.startOffset);
    replaceSel({ a: at, b: at }, text);
  });

  // Change le style du bloc où se trouve le curseur (ou de sa ligne, dans un paragraphe).
  function setType(type, force = false) {
    snapshot();
    const target = lastFocus && note.blocks.find((x) => x.id === lastFocus.id);
    const fresh = () => store.newBlock(type, type === 'check' ? { checked: false } : {});
    if (!target || !isTextual(target)) {
      const last = note.blocks[note.blocks.length - 1];
      let b = last;
      if (last.type === 'text' && !last.text) {
        last.type = type;
        if (type === 'check') last.checked = false;
      } else {
        b = fresh();
        note.blocks.push(b);
      }
      render();
      focusBlock(b.id, 0);
      touch();
      return;
    }

    if (target.type !== 'text' || !target.text.includes('\n')) {
      // Bloc d'une seule ligne : on change juste son style.
      const pos = lastFocus.start;
      target.type = !force && target.type === type ? 'text' : type;
      if (target.type === 'check') target.checked = !!target.checked;
      else delete target.checked;
      render();
      focusBlock(target.id, pos);
      touch();
      return;
    }

    // Paragraphe de plusieurs lignes : seule la ligne du curseur change de style.
    const t = target.text;
    const pos = Math.min(lastFocus.start, t.length);
    const lineStart = t.lastIndexOf('\n', pos - 1) + 1;
    let lineEnd = t.indexOf('\n', pos);
    if (lineEnd === -1) lineEnd = t.length;
    const pieces = [];
    if (lineStart > 0) pieces.push({ ...store.newBlock('text'), text: t.slice(0, lineStart - 1) });
    const changed = { ...fresh(), text: t.slice(lineStart, lineEnd) };
    pieces.push(changed);
    if (lineEnd < t.length) pieces.push({ ...store.newBlock('text'), text: t.slice(lineEnd + 1) });
    note.blocks.splice(index(target.id), 1, ...pieces);
    render();
    focusBlock(changed.id, pos - lineStart);
    touch();
  }

  function toggleChecklist() {
    setType('check');
  }

  // ▲ / ▼ : texte → 1.1.A → 1.1 → 1 (et inversement).
  function shiftLevel(dir) {
    const target = lastFocus && note.blocks.find((x) => x.id === lastFocus.id);
    const current = target && isTextual(target) ? (target.type === 'check' ? 'text' : target.type) : 'text';
    const i = LEVELS.indexOf(current);
    const next = LEVELS[Math.min(LEVELS.length - 1, Math.max(0, i + dir))];
    if (target && next === target.type) {
      toast(dir > 0 ? 'Déjà au niveau le plus haut (1)' : 'Déjà en texte normal');
      if (target) focusBlock(target.id, lastFocus.start);
      return;
    }
    if (target && target.type === 'check' && dir < 0) return;
    snapshot();
    if (target && target.type === 'check') { delete target.checked; delete target.start; delete target.due; }
    if (target && target.type === 'check') target.type = 'text';
    setType(next, true);
  }

  function toggleItalic() {
    const target = lastFocus && note.blocks.find((x) => x.id === lastFocus.id);
    if (!target || !isTextual(target)) { toast('Place d’abord le curseur dans un paragraphe'); return; }
    snapshot();
    target.italic = !target.italic;
    if (!target.italic) delete target.italic;
    render();
    focusBlock(target.id, lastFocus.start);
    touch();
  }

  async function moreMenu(anchor) {
    const items = [
      { label: 'Copier toute la note', icon: 'copy', onClick: () => copyNote(note) },
      { label: 'Exporter…', icon: 'export', onClick: exportThis },
      '-',
    ];
    if (!note.projectId) {
      items.push({ label: 'Transformer en projet', icon: 'projects', onClick: async () => { await save.flush(); onToProject?.(note); } });
      items.push({ label: 'Rattacher à un projet…', icon: 'attach', onClick: async () => { await save.flush(); onAttach?.(note); } });
    } else {
      items.push({ label: 'Catégorie…', icon: 'projects', onClick: async () => { await save.flush(); onCategory?.(note); } });
      if (note.role !== 'main') {
        items.push({ label: 'Changer de projet…', icon: 'attach', onClick: async () => { await save.flush(); onAttach?.(note); } });
        items.push({ label: 'Retirer du projet', icon: 'detach', onClick: detachFromProject });
      }
    }
    items.push(note.locked
      ? { label: 'Retirer le verrou', icon: 'unlock', onClick: () => setLocked(false) }
      : { label: 'Verrouiller la note', icon: 'lock', onClick: () => setLocked(true) });
    if (note.locked) items.push({ label: 'Verrouiller maintenant', icon: 'lock', onClick: async () => { await save.flush(); lock.lockNow(); } });
    openMenu(anchor, items);
  }

  async function detachFromProject() {
    note.projectId = null;
    delete note.role;
    dirty = true;
    await save.flush();
    toast('Note remise dans Notes');
    onChangeProject?.(note);
  }

  async function setLocked(on) {
    if (on) {
      if (!(await lock.isSetUp())) {
        const pw = await passwordSheet({
          title: 'Choisis le mot de passe des notes',
          message: 'Il servira pour toutes tes notes verrouillées. Note-le bien : s’il est oublié, personne ne pourra ouvrir ces notes, moi compris.',
          create: true,
          confirm: 'Verrouiller',
        });
        if (!pw) return;
        await lock.setUp(pw);
      } else if (!lock.isUnlocked()) {
        const pw = await passwordSheet({ title: 'Mot de passe des notes', check: (v) => lock.unlock(v) });
        if (!pw) return;
      }
      note.locked = true;
      dirty = true;
      await save.flush();
      renderBadges();
      toast('Note verrouillée. Elle se refermera quand tu quitteras l’appli.');
    } else {
      note.locked = false;
      delete note.locked;
      dirty = true;
      await save.flush();
      renderBadges();
      toast('Verrou retiré');
    }
  }

  async function exportThis() {
    await save.flush();
    const format = await choiceSheet({ title: 'Exporter cette note', options: FORMATS });
    if (format) exportNotes([note], format);
  }

  // Raccourcis à la frappe : « # », « ## », « ### » et « [] » en début de ligne.
  function markdownShortcut(b, pos) {
    if (b.type !== 'text') return;
    const t = b.text;
    const lineStart = t.lastIndexOf('\n', pos - 1) + 1;
    const before = t.slice(lineStart, pos);
    const m = before.match(/^(#{1,3}) $|^(\[\]|\[ \]|-\s?\[\s?\]) $/);
    if (!m) return;
    const type = m[1] ? `h${m[1].length}` : 'check';
    snapshot();
    b.text = t.slice(0, lineStart) + t.slice(pos);
    lastFocus = { id: b.id, start: lineStart, end: lineStart };
    if (!b.text.includes('\n')) {
      b.type = type;
      if (type === 'check') b.checked = false;
      render();
      focusBlock(b.id, 0);
      touch();
      return;
    }
    setType(type);
  }

  function onPaste(e) {
    const cd = e.clipboardData;
    const sel = getSel();
    if (!cd || !sel) return;
    e.preventDefault();
    const pieces = piecesFromHTML(cd.getData('text/html'));
    if (pieces) { pastePieces(pieces); return; }
    const images = [...(cd.files || [])].filter((f) => f.type.startsWith('image/'));
    if (images.length) {
      if (!isCollapsed(sel)) replaceSel(sel, '');
      addFiles({ files: images, value: '' }, true);
      return;
    }
    const text = cd.getData('text/plain').replace(/\r\n?/g, '\n');
    if (!text) return;
    const parsed = hasStructure(text) ? textToBlocks(text) : [];
    if (parsed.length) insertBlocks(sel, parsed);
    else replaceSel(sel, text);
  }

  // Passage copié depuis Crescent : on recrée les blocs, et on duplique les
  // photos et fichiers pour que chaque note garde les siens.
  async function pastePieces(pieces) {
    const blocks = [];
    for (const p of pieces) {
      if (isTextual(p)) {
        const extra = { text: p.text };
        for (const k of ['italic', 'checked', 'start', 'due', 'done']) if (p[k]) extra[k] = p[k];
        if (p.type === 'check') extra.checked = !!p.checked;
        blocks.push(store.newBlock(p.type, extra));
        continue;
      }
      const f = await store.getFile(p.fileId);
      if (!f) continue;
      const saved = await store.saveFile(f.blob, f.name, f.mime);
      blocks.push(store.newBlock(p.type, { fileId: saved.id, name: f.name, ...(p.type === 'file' ? { size: f.size, mime: f.mime } : {}) }));
    }
    const sel = getSel();
    if (blocks.length && sel && !deleted) insertBlocks(sel, blocks, pieces[0].openStart, pieces[pieces.length - 1].openEnd);
  }

  // Insère des blocs à la place de la sélection. openStart / openEnd : le
  // premier / dernier morceau était coupé, il se fond dans le texte autour.
  function insertBlocks(sel, blocks, openStart = false, openEnd = false) {
    snapshot();
    const at = isCollapsed(sel) ? sel.a : removeRange(sel);
    const b = note.blocks[at.i];
    let last = blocks[blocks.length - 1];
    let focusPos = lengthOf(last);
    if (!isTextual(b)) {
      note.blocks.splice(at.i + (at.off ? 1 : 0), 0, ...blocks);
    } else {
      const before = b.text.slice(0, at.off);
      const after = b.text.slice(at.off);
      const list = [...blocks];
      const out = [];
      if (before) {
        const first = list[0];
        if (isTextual(first) && (openStart || first.type === 'text')) {
          b.text = before + first.text;
          list.shift();
          if (last === first) { last = b; focusPos = b.text.length; }
        } else b.text = before.replace(/\n$/, '');
        out.push(b);
      }
      out.push(...list);
      if (after) {
        const melt = isTextual(last) && (openEnd || last.type === 'text') && (before || b.type === 'text');
        if (melt) last.text += after;
        else if (before) out.push({ ...store.newBlock('text'), text: after.replace(/^\n/, '') });
        else { b.text = after.replace(/^\n/, ''); out.push(b); }
      }
      note.blocks.splice(at.i, 1, ...out);
    }
    render();
    if (isTextual(last)) focusBlock(last.id, focusPos);
    else setCaret({ i: index(last.id), off: 1 });
    touch();
  }

  async function addFiles(input, asImage) {
    const files = [...input.files];
    try { input.value = ''; } catch { /* objet simple lors d'un collage */ }
    if (!files.length) return;
    const busy = toast(files.length > 1 ? `Ajout de ${files.length} éléments…` : 'Ajout en cours…', { duration: 0 });
    const newBlocks = [];
    try {
      for (const f of files) {
        if (asImage && f.type.startsWith('image/')) {
          const blob = await compressImage(f);
          const name = blob === f ? f.name : `${(f.name || 'photo').replace(/\.[^.]+$/, '')}.jpg`;
          const saved = await store.saveFile(blob, name, blob.type);
          newBlocks.push(store.newBlock('image', { fileId: saved.id, name }));
        } else {
          if (f.size > MAX_SYNC_SIZE) {
            toast(`« ${f.name} » dépasse 50 Mo : il restera sur cet appareil sans être synchronisé.`, { duration: 6000 });
          }
          const saved = await store.saveFile(f, f.name, f.type);
          newBlocks.push(store.newBlock('file', { fileId: saved.id, name: f.name, size: f.size, mime: f.type }));
        }
      }
    } catch (err) {
      console.error(err);
      toast("Impossible d'ajouter ce fichier : l'espace de stockage est peut-être plein.", { duration: 6000 });
    } finally {
      busy.remove();
    }
    if (!newBlocks.length) return;

    snapshot();
    let at = note.blocks.length;
    const target = lastFocus && index(lastFocus.id);
    if (target != null && target >= 0) {
      const b = note.blocks[target];
      // Photo insérée au milieu d'un paragraphe : on le coupe au curseur.
      if (b.type === 'text' && lastFocus.start > 0 && lastFocus.start < b.text.length) {
        const rest = { ...store.newBlock('text'), text: b.text.slice(lastFocus.start).replace(/^\n/, '') };
        b.text = b.text.slice(0, lastFocus.start).replace(/\n$/, '');
        note.blocks.splice(target + 1, 0, rest);
      }
      at = b.type === 'text' && !b.text ? target : target + 1;
      if (b.type === 'text' && !b.text) note.blocks.splice(target, 1);
    } else {
      const last = note.blocks[note.blocks.length - 1];
      if (last && last.type === 'text' && !last.text) { note.blocks.pop(); at = note.blocks.length; }
    }
    note.blocks.splice(at, 0, ...newBlocks);
    normalize();
    render();
    const after = note.blocks.slice(at + newBlocks.length).find(isTextual);
    if (after) {
      lastFocus = { id: after.id, start: 0, end: 0 };
      if (document.activeElement === blocksEl) focusBlock(after.id, 0);
    }
    touch();
  }

  async function removeNote() {
    const ok = await confirmSheet({
      title: 'Supprimer cette note ?',
      message: 'Elle disparaîtra de tous tes appareils.',
      confirm: 'Supprimer', danger: true,
    });
    if (!ok) return;
    dirty = false;
    await store.deleteNote(note.id);
    deleted = true;
    onDeleted?.();
  }

  let deleted = false;
  const onHide = () => { if (document.visibilityState === 'hidden') save.flush(); };
  document.addEventListener('visibilitychange', onHide);
  document.addEventListener('selectionchange', onSelection);

  render();
  requestAnimationFrame(() => autosize(title));

  return {
    el: root,
    note,
    isDirty: () => dirty || document.activeElement?.closest?.('.editor') === root || !!document.querySelector('.overlay'),
    focusStart() {
      if (!note.title && store.isEmptyNote(note)) title.focus();
    },
    async destroy() {
      document.removeEventListener('visibilitychange', onHide);
      document.removeEventListener('selectionchange', onSelection);
      undoToast?.remove();
      vv?.removeEventListener('resize', fitScreen);
      vv?.removeEventListener('scroll', fitScreen);
      if (deleted) return;
      const hasFiles = note.blocks.some((b) => !isTextual(b));
      if (store.isEmptyNote(note) && !hasFiles) {
        // Note restée vide : on ne la garde pas.
        dirty = false;
        await store.deleteNote(note.id);
        return;
      }
      await save.flush();
    },
  };
}
