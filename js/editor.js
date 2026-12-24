// Éditeur de note : titre, paragraphes, cases à cocher, photos et fichiers.
import { h, icon, debounce, formatSize, fullDate, compressImage, toast, confirmSheet, openViewer, openMenu, choiceSheet, passwordSheet } from './util.js';
import * as store from './store.js';
import * as lock from './lock.js';
import { copyNote, exportNotes, FORMATS, hasStructure, textToBlocks, numbering } from './export.js';
import { dayLabel } from './tasks.js';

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
      toast(note.pinned ? 'Note épinglée en haut de la liste' : 'Note désépinglée');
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

  // Sur téléphone, les outils sont dans une barre collée au-dessus du clavier.
  const kbBar = h('div', { class: 'kb-bar' }, ...toolset(true));
  const vv = window.visualViewport;
  function placeBar() {
    if (!vv) return;
    const offset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    kbBar.style.transform = offset ? `translateY(${-offset}px)` : '';
  }
  vv?.addEventListener('resize', placeBar);
  vv?.addEventListener('scroll', placeBar);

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

  const badges = h('div', { class: 'editor-badges' });
  const root = h('div', { class: 'editor' }, header, h('div', { class: 'editor-scroll' }, h('div', { class: 'editor-page' }, meta, badges, title, blocksEl)), kbBar);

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
    ta.addEventListener('input', () => {
      b.text = ta.value;
      autosize(ta);
      touch();
      markdownShortcut(b, ta);
    });
    ta.addEventListener('paste', (e) => onPaste(e, b, ta));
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
    if (isHeading(b)) {
      const ms = b.type === 'h1' && note.role === 'main' && note.projectId;
      let dateBtn = null;
      if (ms) {
        dateBtn = h('button', { class: 'check-date ms-date', type: 'button', title: 'Date du jalon (Gantt)', onclick: () => editDates(b, dateBtn) });
        paintDate(b, dateBtn);
      }
      return h('div', { class: `block block-heading block-${b.type} ${ms ? 'is-milestone' : ''} ${ms && b.done ? 'ms-done' : ''}` },
        h('span', { class: 'num', 'aria-hidden': 'true' }, nums.get(b.id) || ''),
        textArea(b, PLACEHOLDER[b.type]), dateBtn);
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
      const dateBtn = h('button', { class: 'check-date', type: 'button', title: 'Dates de début et de fin (en fait une tâche)', onclick: () => editDates(b, dateBtn) });
      paintDate(b, dateBtn);
      const row = h('div', { class: `block block-check ${b.checked ? 'done' : ''}` }, box, textArea(b, PLACEHOLDER.check), dateBtn);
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

  function paintDate(b, btn) {
    const set = b.start || b.due;
    const ms = b.type === 'h1';
    btn.classList.toggle('set', !!set);
    let label = '';
    if (set) {
      const late = !(ms ? b.done : b.checked) && b.due && b.due < store.todayISO();
      btn.classList.toggle('late', !!late);
      label = b.start && b.due && b.start !== b.due ? `${dayLabel(b.start)} → ${dayLabel(b.due)}` : dayLabel(b.due || b.start);
    }
    btn.replaceChildren(ms ? h('span', { class: 'ms-diamond' }, '◆') : icon('today'), ...(label ? [h('span', {}, label)] : ms ? [h('span', {}, 'Jalon')] : []));
  }

  function editDates(b, btn) {
    if (b.type === 'h1') return editMilestone(b, btn);
    const start = h('input', { class: 'field', type: 'date', value: b.start || '' });
    const due = h('input', { class: 'field', type: 'date', value: b.due || '' });
    const err = h('p', { class: 'form-error', hidden: true });
    const close = () => overlay.remove();
    const apply = (s0, d0) => {
      if (s0) b.start = s0; else delete b.start;
      if (d0) b.due = d0; else delete b.due;
      paintDate(b, btn);
      touch();
      close();
    };
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
      h('form', {
        class: 'sheet', role: 'dialog', 'aria-modal': 'true',
        onsubmit: (e) => {
          e.preventDefault();
          if (start.value && due.value && start.value > due.value) { err.textContent = 'Le début est après la fin.'; err.hidden = false; return; }
          apply(start.value, due.value);
          if (start.value || due.value) toast('Visible aussi dans Tâches et dans le Gantt');
        },
      },
      h('h2', {}, 'Dates'),
      h('p', { class: 'muted' }, b.text.trim() ? `« ${b.text.trim()} »` : 'Cette case à cocher'),
      h('div', { class: 'date-row' },
        h('label', {}, h('span', { class: 'section-label' }, 'Début'), start),
        h('label', {}, h('span', { class: 'section-label' }, 'Fin'), due),
      ),
      h('p', { class: 'muted small' }, note.projectId ? 'Les cases à cocher d’un projet sont des tâches : elles apparaissent dans Tâches et, avec des dates, dans le Gantt.' : 'Avec une date, cette case devient une tâche : elle apparaît dans Tâches, Aujourd’hui et le Gantt.'),
      err,
      h('div', { class: 'sheet-actions' },
        b.start || b.due ? h('button', { class: 'btn btn-ghost danger-text', type: 'button', onclick: () => apply('', '') }, 'Retirer les dates') : null,
        h('span', { class: 'grow' }),
        h('button', { class: 'btn', type: 'button', onclick: close }, 'Annuler'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer'),
      )),
    );
    document.body.append(overlay);
    (b.start ? due : start).focus();
  }

  function editMilestone(b, btn) {
    const due = h('input', { class: 'field', type: 'date', value: b.due || '' });
    const done = h('input', { type: 'checkbox', checked: !!b.done });
    const close = () => overlay.remove();
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
      h('form', {
        class: 'sheet', role: 'dialog', 'aria-modal': 'true',
        onsubmit: (e) => {
          e.preventDefault();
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
      h('p', { class: 'muted small' }, 'Les titres de niveau 1 de la note principale sont les jalons du projet : ils apparaissent en losange dans le Gantt et dans Tâches.'),
      h('label', {}, h('span', { class: 'section-label' }, 'Date'), due),
      h('label', { class: 'reveal' }, done, 'Jalon atteint'),
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onclick: close }, 'Annuler'),
        h('button', { class: 'btn btn-primary', type: 'submit' }, 'Enregistrer'),
      )),
    );
    document.body.append(overlay);
    due.focus();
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

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      lastFocus = { id: b.id, start, end };
      toggleItalic();
      return;
    }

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

    if (e.key === 'Enter' && !e.shiftKey && isHeading(b) && !e.isComposing) {
      // Entrée après un titre : on repart sur du texte normal.
      e.preventDefault();
      const next = store.newBlock('text');
      next.text = b.text.slice(end);
      b.text = b.text.slice(0, start);
      if (!b.text.trim()) delete b.done; // titre vidé : le prochain jalon écrit ici est à faire
      note.blocks.splice(index(b.id) + 1, 0, next);
      render();
      focusBlock(next.id, 0);
      touch();
      return;
    }

    if (e.key === 'Backspace' && start === 0 && end === 0) {
      if (b.type === 'check' || isHeading(b)) {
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

  // Change le style du bloc où se trouve le curseur (ou de sa ligne, dans un paragraphe).
  function setType(type, force = false) {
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
    if (target && target.type === 'check') { delete target.checked; delete target.start; delete target.due; }
    if (target && target.type === 'check') target.type = 'text';
    setType(next, true);
  }

  function toggleItalic() {
    const target = lastFocus && note.blocks.find((x) => x.id === lastFocus.id);
    if (!target || !isTextual(target)) { toast('Place d’abord le curseur dans un paragraphe'); return; }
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
  function markdownShortcut(b, ta) {
    if (b.type !== 'text') return;
    const pos = ta.selectionStart;
    const t = b.text;
    const lineStart = t.lastIndexOf('\n', pos - 1) + 1;
    const before = t.slice(lineStart, pos);
    const m = before.match(/^(#{1,3}) $|^(\[\]|\[ \]|-\s?\[\s?\]) $/);
    if (!m) return;
    const type = m[1] ? `h${m[1].length}` : 'check';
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

  function onPaste(e, b, ta) {
    const cd = e.clipboardData;
    if (!cd) return;
    const images = [...(cd.files || [])].filter((f) => f.type.startsWith('image/'));
    if (images.length) {
      e.preventDefault();
      lastFocus = { id: b.id, start: ta.selectionStart, end: ta.selectionEnd };
      addFiles({ files: images, value: '' }, true);
      return;
    }
    const text = cd.getData('text/plain');
    if (!text || !hasStructure(text)) return; // collage normal
    e.preventDefault();
    const parsed = textToBlocks(text);
    if (!parsed.length) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = b.text.slice(0, start);
    const after = b.text.slice(end);
    const i = index(b.id);
    let insertAt = i + 1;
    if (!before && b.type === 'text') {
      note.blocks.splice(i, 1);
      insertAt = i;
    } else {
      b.text = before.replace(/\n$/, '');
    }
    note.blocks.splice(insertAt, 0, ...parsed);
    const last = parsed[parsed.length - 1];
    let focusPos = last.text.length;
    if (after) {
      if (last.type === 'text') last.text += after;
      else note.blocks.splice(insertAt + parsed.length, 0, { ...store.newBlock('text'), text: after.replace(/^\n/, '') });
    }
    render();
    focusBlock(last.id, focusPos);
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
    isDirty: () => dirty || document.activeElement?.closest?.('.editor') === root,
    focusStart() {
      if (!note.title && store.isEmptyNote(note)) title.focus();
    },
    async destroy() {
      document.removeEventListener('visibilitychange', onHide);
      vv?.removeEventListener('resize', placeBar);
      vv?.removeEventListener('scroll', placeBar);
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
