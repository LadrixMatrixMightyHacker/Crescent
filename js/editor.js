// Éditeur de note : titre, paragraphes, cases à cocher, photos et fichiers.
import { h, icon, debounce, formatSize, fullDate, compressImage, toast, confirmSheet, openViewer } from './util.js';
import * as store from './store.js';

const MAX_SYNC_SIZE = 50 * 1024 * 1024; // limite par fichier de l'offre gratuite de synchro

const isTextual = (b) => b.type === 'text' || b.type === 'check';

function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${ta.scrollHeight}px`;
}

export function createEditor(note, { onBack, onDeleted } = {}) {
  let dirty = false;
  let lastFocus = null; // { id, start, end }

  const save = debounce(async () => {
    if (!dirty) return;
    dirty = false;
    await store.saveNote(note);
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
      toast(note.pinned ? 'Note épinglée en haut de la liste' : 'Note désépinglée');
    },
  }, icon('pin'));

  const photoInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => addFiles(e.target, true) });
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => addFiles(e.target, false) });

  const header = h('div', { class: 'editor-bar' },
    h('button', { class: 'icon-btn back-btn', 'aria-label': 'Retour aux notes', onclick: () => onBack?.() }, icon('back')),
    h('div', { class: 'tools' },
      h('button', { class: 'tool', onmousedown: keepFocus, onclick: toggleChecklist, title: 'Liste à cocher' }, icon('checklist'), h('span', {}, 'Liste')),
      h('button', { class: 'tool', onmousedown: keepFocus, onclick: () => photoInput.click(), title: 'Ajouter une photo' }, icon('photo'), h('span', {}, 'Photo')),
      h('button', { class: 'tool', onmousedown: keepFocus, onclick: () => fileInput.click(), title: 'Joindre un fichier' }, icon('clip'), h('span', {}, 'Fichier')),
    ),
    h('div', { class: 'spacer' }),
    pinBtn,
    h('button', { class: 'icon-btn', title: 'Supprimer', 'aria-label': 'Supprimer la note', onclick: removeNote }, icon('trash')),
    photoInput, fileInput,
  );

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

  const blocksEl = h('div', { class: 'blocks' });
  blocksEl.addEventListener('click', (e) => {
    // Un clic dans le vide sous le texte place le curseur à la fin.
    if (e.target === blocksEl) {
      const last = [...note.blocks].reverse().find(isTextual);
      if (last) focusBlock(last.id, 'end');
    }
  });

  const root = h('div', { class: 'editor' }, header, h('div', { class: 'editor-scroll' }, h('div', { class: 'editor-page' }, meta, title, blocksEl)));

  /* ----- Blocs ----- */
  function normalize() {
    if (!note.blocks.length) note.blocks.push(store.newBlock('text'));
    if (!isTextual(note.blocks[note.blocks.length - 1])) note.blocks.push(store.newBlock('text'));
  }

  const index = (id) => note.blocks.findIndex((b) => b.id === id);

  function render() {
    normalize();
    blocksEl.replaceChildren(...note.blocks.map(renderBlock));
    requestAnimationFrame(() => blocksEl.querySelectorAll('textarea').forEach(autosize));
  }

  function focusBlock(id, pos = 'end') {
    const ta = blocksEl.querySelector(`textarea[data-id="${id}"]`);
    if (!ta) return;
    ta.focus();
    const p = pos === 'end' ? ta.value.length : Math.min(pos, ta.value.length);
    ta.setSelectionRange(p, p);
  }

  function textArea(b, placeholder) {
    const ta = h('textarea', { rows: 1, 'data-id': b.id, placeholder, class: 'block-input' });
    ta.value = b.text;
    ta.addEventListener('input', () => { b.text = ta.value; autosize(ta); touch(); });
    const remember = () => { lastFocus = { id: b.id, start: ta.selectionStart, end: ta.selectionEnd }; };
    ta.addEventListener('focus', remember);
    ta.addEventListener('keyup', remember);
    ta.addEventListener('mouseup', remember);
    ta.addEventListener('blur', remember);
    ta.addEventListener('keydown', (e) => onKey(e, b, ta));
    return ta;
  }

  function renderBlock(b, i) {
    if (b.type === 'text') {
      const onlyBlock = note.blocks.length === 1;
      return h('div', { class: 'block block-text' }, textArea(b, onlyBlock ? 'Écris ta note…' : ''));
    }
    if (b.type === 'check') {
      const box = h('button', {
        class: `checkbox ${b.checked ? 'checked' : ''}`, role: 'checkbox', 'aria-checked': String(!!b.checked), 'aria-label': 'Cocher',
        onclick: () => {
          b.checked = !b.checked;
          row.classList.toggle('done', b.checked);
          box.classList.toggle('checked', b.checked);
          box.setAttribute('aria-checked', String(b.checked));
          touch();
        },
      }, icon('check'));
      const row = h('div', { class: `block block-check ${b.checked ? 'done' : ''}` }, box, textArea(b, 'Élément'));
      return row;
    }
    if (b.type === 'image') {
      const img = h('img', { alt: 'Photo', loading: 'lazy' });
      store.fileURL(b.fileId).then((url) => {
        if (url) img.src = url;
        else img.replaceWith(h('div', { class: 'missing' }, 'Photo pas encore disponible sur cet appareil'));
      });
      img.addEventListener('click', async () => openViewer(await store.fileURL(b.fileId), b.name));
      return h('figure', { class: 'block block-image' }, img, removeButton(b));
    }
    if (b.type === 'file') {
      return h('div', { class: 'block block-file' },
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

  function removeButton(b) {
    return h('button', {
      class: 'remove-btn', 'aria-label': 'Retirer', title: 'Retirer',
      onclick: async () => {
        const ok = await confirmSheet({
          title: b.type === 'image' ? 'Retirer cette photo ?' : 'Retirer ce fichier ?',
          confirm: 'Retirer', danger: true,
        });
        if (!ok) return;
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

  function onKey(e, b, ta) {
    const start = ta.selectionStart;
    const end = ta.selectionEnd;

    if (e.key === 'Enter' && !e.shiftKey && b.type === 'check' && !e.isComposing) {
      e.preventDefault();
      if (!b.text.trim()) {
        // Entrée sur un élément vide : on sort de la liste.
        b.type = 'text';
        delete b.checked;
        render();
        focusBlock(b.id, 0);
      } else {
        const next = store.newBlock('check', { checked: false });
        next.text = b.text.slice(end);
        b.text = b.text.slice(0, start);
        note.blocks.splice(index(b.id) + 1, 0, next);
        render();
        focusBlock(next.id, 0);
      }
      touch();
      return;
    }

    if (e.key === 'Backspace' && start === 0 && end === 0) {
      if (b.type === 'check') {
        e.preventDefault();
        b.type = 'text';
        delete b.checked;
        render();
        focusBlock(b.id, 0);
        touch();
        return;
      }
      const i = index(b.id);
      const prev = note.blocks[i - 1];
      if (prev && isTextual(prev)) {
        e.preventDefault();
        const pos = prev.text.length;
        prev.text += b.text;
        note.blocks.splice(i, 1);
        render();
        focusBlock(prev.id, pos);
        touch();
      }
      return;
    }

    if (e.key === 'ArrowUp' && start === 0) {
      const prev = note.blocks.slice(0, index(b.id)).reverse().find(isTextual);
      if (prev) { e.preventDefault(); focusBlock(prev.id, 'end'); }
      else { e.preventDefault(); title.focus(); }
    }
    if (e.key === 'ArrowDown' && end === ta.value.length) {
      const next = note.blocks.slice(index(b.id) + 1).find(isTextual);
      if (next) { e.preventDefault(); focusBlock(next.id, 0); }
    }
  }

  function toggleChecklist() {
    const target = lastFocus && note.blocks.find((x) => x.id === lastFocus.id);
    if (!target || !isTextual(target)) {
      const last = note.blocks[note.blocks.length - 1];
      if (last.type === 'text' && !last.text) {
        last.type = 'check';
        last.checked = false;
        render();
        focusBlock(last.id, 0);
      } else {
        const nb = store.newBlock('check', { checked: false });
        note.blocks.push(nb);
        render();
        focusBlock(nb.id, 0);
      }
      touch();
      return;
    }

    if (target.type === 'check') {
      target.type = 'text';
      delete target.checked;
      render();
      focusBlock(target.id, lastFocus.start);
      touch();
      return;
    }

    // Paragraphe : la ligne où se trouve le curseur devient un élément à cocher.
    const t = target.text;
    const pos = Math.min(lastFocus.start, t.length);
    const lineStart = t.lastIndexOf('\n', pos - 1) + 1;
    let lineEnd = t.indexOf('\n', pos);
    if (lineEnd === -1) lineEnd = t.length;
    const pieces = [];
    if (lineStart > 0) pieces.push({ ...store.newBlock('text'), text: t.slice(0, lineStart - 1) });
    const check = { ...store.newBlock('check', { checked: false }), text: t.slice(lineStart, lineEnd) };
    pieces.push(check);
    if (lineEnd < t.length) pieces.push({ ...store.newBlock('text'), text: t.slice(lineEnd + 1) });
    note.blocks.splice(index(target.id), 1, ...pieces);
    render();
    focusBlock(check.id, pos - lineStart);
    touch();
  }

  async function addFiles(input, asImage) {
    const files = [...input.files];
    input.value = '';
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
    if (after) lastFocus = { id: after.id, start: 0, end: 0 };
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

  render();
  requestAnimationFrame(() => autosize(title));

  return {
    el: root,
    note,
    focusStart() {
      if (!note.title && store.isEmptyNote(note)) title.focus();
    },
    async destroy() {
      document.removeEventListener('visibilitychange', onHide);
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
