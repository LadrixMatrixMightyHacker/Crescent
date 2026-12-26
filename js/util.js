// Petits outils partagés : création d'éléments, icônes, dates, images.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(2)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const P = (d) => `<path d="${d}"/>`;
const svg = (inner, extra = '') =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${inner}</svg>`;

export const icons = {
  // Logo Crescent : croissant de lune qui se lève sur l'horizon.
  logo: `<svg viewBox="0 0 64 44" aria-hidden="true"><defs><clipPath id="cr-sky"><rect width="64" height="27"/></clipPath><mask id="cr-cut"><rect width="64" height="44" fill="#fff"/><circle cx="40.5" cy="14.6" r="12.6" fill="#000"/></mask></defs><g clip-path="url(#cr-sky)"><circle cx="34.5" cy="19.5" r="14" fill="#EDE8DA" mask="url(#cr-cut)"/></g><line x1="6" y1="27" x2="58" y2="27" stroke="#F4F4F2" stroke-width="3.6" stroke-linecap="round"/><line x1="23" y1="34.5" x2="41" y2="34.5" stroke="#5A5A62" stroke-width="3.6" stroke-linecap="round"/></svg>`,
  today: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/>' + P('M3.5 10h17M8 3v4M16 3v4')),
  clock: svg('<circle cx="12" cy="12" r="8.5"/>' + P('M12 7.5V12l3 2')),
  tasks: svg('<rect x="4" y="4" width="16" height="16" rx="2.5"/>' + P('m8.5 12.2 2.4 2.4 4.8-5')),
  notes: svg(P('M7 3.5h7.5L19 8v12.5H7Z') + P('M14.5 3.5V8H19M10 12.5h6M10 16h6')),
  projects: svg(P('M3.5 6.5a2 2 0 0 1 2-2h4l2 2.5h7a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z')),
  search: svg('<circle cx="11" cy="11" r="6.5"/>' + P('m20 20-4.2-4.2')),
  plus: svg(P('M12 5v14M5 12h14'), 'stroke-width="2"'),
  back: svg(P('m14.5 5-7 7 7 7'), 'stroke-width="2"'),
  trash: svg(P('M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5')),
  pin: svg(P('M9 3.5h6l-1 5 3.5 3.5v1.5h-11V12L10 8.5ZM12 13.5V20.5')),
  photo: svg('<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/>' + P('m4 17.5 5-4.5 4 3.5 2.5-2 4.5 4')),
  clip: svg(P('m19.5 11.5-7.4 7.4a4.8 4.8 0 0 1-6.8-6.8l7.7-7.7a3.2 3.2 0 0 1 4.5 4.5l-7.6 7.6a1.6 1.6 0 0 1-2.3-2.3l7-7')),
  checklist: svg('<rect x="3.5" y="4.5" width="5" height="5" rx="1"/><rect x="3.5" y="14.5" width="5" height="5" rx="1"/>' + P('m4.8 17 1.2 1.2 2-2.2M12 7h8.5M12 17h8.5')),
  gear: svg('<circle cx="12" cy="12" r="3"/>' + P('M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z')),
  close: svg(P('M6 6l12 12M18 6 6 18'), 'stroke-width="2"'),
  check: svg(P('m5 12.5 4.5 4.5L19 7.5'), 'stroke-width="2.4"'),
  file: svg(P('M7 3.5h7.5L19 8v12.5H7Z') + P('M14.5 3.5V8H19')),
  download: svg(P('M12 4v11M7 10.5l5 5 5-5M5 20h14')),
  flag: svg(P('M6 21V4M6 4h11l-2 4 2 4H6')),
  star: svg(P('m12 3.8 2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8Z')),
  up: svg('<path d="M12 6.5 19 17H5Z" fill="currentColor" stroke-width="1.2"/>'),
  down: svg('<path d="M12 17.5 5 7h14Z" fill="currentColor" stroke-width="1.2"/>'),
  italic: svg(P('M10.5 5h7M6.5 19h7M14 5l-4 14'), 'stroke-width="2"'),
  lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/>' + P('M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5M12 14.5v2.5')),
  unlock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/>' + P('M8.5 10.5V8a3.5 3.5 0 0 1 6.8-1.2M12 14.5v2.5')),
  attach: svg(P('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1')),
  detach: svg(P('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7M4 4l16 16')),
  gantt: svg(P('M4 3.5v17M8 7h8M8 12h11M8 17h6')),
  rotate: svg('<rect x="3" y="8" width="18" height="11" rx="2"/>' + P('M7 4.5h6.5a3 3 0 0 1 3 3M14.5 6l2 1.5 1.5-2')),
  expand: svg(P('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5')),
  sync: svg(P('M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1M17.5 3.5v3.4h-3.4M6.5 20.5v-3.4h3.4')),
  edit: svg(P('m15 4.5 4.5 4.5L9 19.5l-5 1 1-5Z')),
  more: svg('<circle cx="5.5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18.5" cy="12" r="1.3" fill="currentColor"/>'),
  heading: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><text x="12" y="17.5" text-anchor="middle" font-size="15" font-weight="700" fill="currentColor" font-family="-apple-system, Segoe UI, Roboto, sans-serif">Aa</text></svg>',
  text: svg(P('M5 7h14M5 12h14M5 17h9')),
  copy: svg('<rect x="8.5" y="8.5" width="11" height="11" rx="2"/>' + P('M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5')),
  export: svg(P('M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14')),
  select: svg('<circle cx="12" cy="12" r="8"/>' + P('m8.5 12.2 2.4 2.4 4.6-4.8')),
  web: svg('<circle cx="12" cy="12" r="8.5"/>' + P('M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17')),
};

let logoCount = 0;
export function icon(name, cls = '') {
  let markup = icons[name];
  // Chaque logo a ses propres identifiants : un masque défini dans un élément caché ne s'afficherait pas.
  if (name === 'logo') {
    logoCount += 1;
    markup = markup.replaceAll('cr-sky', `cr-sky-${logoCount}`).replaceAll('cr-cut', `cr-cut-${logoCount}`);
  }
  return h('span', { class: `icon ${cls}`, html: markup });
}

/* ---------- Dates (français) ---------- */

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

export function longDate(d = new Date()) {
  return capital(new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(d));
}

function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

// Médaille du classement, en bas à gauche de l'icône : or, argent, bronze, puis un numéro.
export function medal(place) {
  return h('span', { class: `medal m${Math.min(place, 4)}`, title: `${place}${place === 1 ? 'er' : 'e'} au classement` }, String(place));
}

export function shortDate(ts) {
  const d = new Date(ts);
  const now = new Date();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(d);
  if (sameDay(d, now)) return time;
  if (sameDay(d, yesterday)) return 'Hier';
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
  return new Intl.DateTimeFormat('fr-FR', opts).format(d);
}

export function fullDate(ts) {
  return new Intl.DateTimeFormat('fr-FR', {
    day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(new Date(ts));
}

/* ---------- Divers ---------- */

export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2).replace('.', ',')} Go`;
}

export function debounce(fn, ms) {
  let t;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.flush = () => {
    clearTimeout(t);
    return fn();
  };
  return wrapped;
}

// Réduit une photo (2000 px de côté au plus, JPEG) : plus légère à stocker et à synchroniser.
export async function compressImage(file, maxSide = 2000, quality = 0.82) {
  try {
    let source;
    let w;
    let hgt;
    if ('createImageBitmap' in window) {
      source = await createImageBitmap(file, { imageOrientation: 'from-image' });
      w = source.width;
      hgt = source.height;
    } else {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = URL.createObjectURL(file);
      });
      w = source.naturalWidth;
      hgt = source.naturalHeight;
    }
    const scale = Math.min(1, maxSide / Math.max(w, hgt));
    const cw = Math.round(w * scale);
    const ch = Math.round(hgt * scale);
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    canvas.getContext('2d').drawImage(source, 0, 0, cw, ch);
    if (source.close) source.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || (blob.size > file.size && scale === 1)) return file;
    return blob;
  } catch {
    return file;
  }
}

/* ---------- Messages et fenêtres ---------- */

export function toast(message, { action, onAction, duration = 3500 } = {}) {
  let host = document.querySelector('.toasts');
  if (!host) {
    host = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
    document.body.append(host);
  }
  const el = h('div', { class: 'toast' }, h('span', {}, message));
  if (action) {
    el.append(h('button', { class: 'toast-action', onclick: () => { el.remove(); onAction?.(); } }, action));
  }
  host.append(el);
  if (duration) setTimeout(() => el.remove(), duration);
  return el;
}

// Ouvre une fenêtre : la page derrière devient inactive, Échap ferme, et le focus revient
// d'où il venait. `close` est la fermeture « Annuler » de la fenêtre.
const dialogs = [];
function paintInert() {
  const top = dialogs[dialogs.length - 1];
  const app = document.querySelector('.app');
  if (app) app.inert = dialogs.length > 0;
  for (const d of dialogs) d.overlay.inert = d !== top;
}

export function openDialog(overlay, close) {
  const opener = document.activeElement;
  const openerId = opener?.closest?.('[data-id]')?.dataset.id;
  const me = { overlay, close, filled: false };
  const mark = () => { me.filled = true; };
  overlay.addEventListener('input', (e) => { if (e.target.type !== 'search') mark(); });
  overlay.addEventListener('click', (e) => {
    if (e.target.closest('.segmented button, .state-choices button, .swatch, .icon-choice, .quick-chip, .pick-row')) mark();
  });
  const title = overlay.querySelector('h2');
  if (title) {
    title.id = `dlg-${++dialogCount}`;
    title.tabIndex = -1;
    overlay.querySelector('[role=dialog]')?.setAttribute('aria-labelledby', title.id);
  }
  const drop = overlay.remove.bind(overlay);
  overlay.remove = () => {
    drop();
    const i = dialogs.indexOf(me);
    if (i < 0) return;
    dialogs.splice(i, 1);
    paintInert();
    // Pas de retour dans un champ de texte : sur téléphone, le clavier se rouvrirait.
    const typing = (el) => el?.matches?.('input, textarea, [contenteditable="true"]');
    if (opener?.isConnected && opener !== document.body && !typing(opener)) opener.focus({ preventScroll: true });
    // L'écran est souvent redessiné juste après : on retrouve alors la même carte.
    if (openerId && !typing(opener)) {
      setTimeout(() => {
        if (dialogs.length || document.activeElement !== document.body) return;
        const el = document.querySelector(`.app [data-id="${CSS.escape(openerId)}"]`);
        (el?.matches('a, button, [tabindex]') ? el : el?.querySelector('a, button'))?.focus({ preventScroll: true });
      }, 250);
    }
  };
  document.body.append(overlay);
  dialogs.push(me);
  paintInert();
  title?.focus({ preventScroll: true });
}
let dialogCount = 0;
export const isDialogOpen = () => dialogs.length > 0;

document.addEventListener('keydown', async (e) => {
  const top = dialogs[dialogs.length - 1];
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !top) return;
  if (e.target.type === 'search' && e.target.value) return; // Échap vide d'abord la recherche
  e.preventDefault();
  if (top.filled && !(await confirmSheet({ title: 'Abandonner les modifications ?', confirm: 'Abandonner', danger: true }))) return;
  top.close();
});

// Rend un bouton actif ou non, à l'écran comme pour un lecteur d'écran.
export function setPressed(btn, on) {
  btn.classList.toggle('active', on);
  btn.setAttribute('aria-pressed', String(on));
}

// Une carte se comporte comme un bouton : Entrée et Espace l'ouvrent.
export const isOpenKey = (e, card) => e.target === card && (e.key === 'Enter' || e.key === ' ');

// Fenêtre de saisie : un toucher à côté la ferme, sauf si on a déjà rempli
// quelque chose (sur téléphone, ce toucher sert souvent à fermer le calendrier).
export function closeOutside(overlay, close) {
  let filled = false;
  const mark = () => { filled = true; };
  overlay.addEventListener('input', mark);
  overlay.addEventListener('change', mark);
  overlay.addEventListener('click', (e) => {
    if (e.target.closest('.segmented button')) mark();
    if (e.target === overlay && !filled) close();
  });
}

export function confirmSheet({ title, message, confirm = 'Confirmer', danger = false }) {
  return new Promise((resolve) => {
    const close = (v) => { overlay.remove(); resolve(v); };
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(false); } },
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' },
        h('h2', {}, title),
        message ? h('p', { class: 'muted' }, message) : null,
        h('div', { class: 'sheet-actions' },
          h('button', { class: 'btn', onclick: () => close(false) }, 'Annuler'),
          h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, onclick: () => close(true) }, confirm),
        ),
      ),
    );
    openDialog(overlay, () => close(false));
    overlay.querySelector('.btn-danger, .btn-primary').focus();
  });
}

export function openViewer(url, name) {
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: 'viewer', onclick: (e) => { if (e.target === overlay || e.target.tagName === 'IMG') close(); } },
    h('img', { src: url, alt: name || 'Photo' }),
    h('div', { class: 'viewer-bar' },
      h('a', { class: 'btn', href: url, download: name || 'photo.jpg' }, icon('download'), 'Enregistrer'),
      h('button', { class: 'btn', onclick: close }, icon('close'), 'Fermer'),
    ),
  );
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
}

// Menu contextuel accroché à un bouton (ou feuille en bas d'écran sur téléphone).
export function openMenu(anchor, items) {
  document.querySelector('.menu-layer')?.remove();
  const close = () => { layer.remove(); window.removeEventListener('resize', close); };
  const menu = h('div', { class: 'menu', role: 'menu' },
    ...items.map((it) => it === '-' ? h('div', { class: 'menu-sep' }) : h('button', {
      class: `menu-item ${it.cls || ''}`, role: 'menuitem',
      onmousedown: (e) => e.preventDefault(),
      onclick: () => { close(); it.onClick(); },
    }, it.icon ? icon(it.icon) : null, h('span', {}, it.label), it.hint ? h('span', { class: 'menu-hint' }, it.hint) : null)),
  );
  const layer = h('div', { class: 'menu-layer', onmousedown: (e) => { if (e.target === layer) { e.preventDefault(); close(); } } }, menu);
  document.body.append(layer);
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = Math.min(Math.max(8, r.right - mw), window.innerWidth - mw - 8);
  if (r.left + mw < window.innerWidth - 8 && r.left < window.innerWidth / 2) left = r.left;
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  window.addEventListener('resize', close);
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); anchor.focus?.(); }
  });
  menu.querySelector('.menu-item')?.focus({ preventScroll: true });
  return close;
}

// Feuille de choix : renvoie la clé de l'option choisie, ou null.
export function choiceSheet({ title, message, options }) {
  return new Promise((resolve) => {
    const close = (v) => { overlay.remove(); resolve(v); };
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(null); } },
      h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' },
        h('h2', {}, title),
        message ? h('p', { class: 'muted' }, message) : null,
        h('div', { class: 'choices' }, ...options.map((o) => h('button', { class: 'choice', onclick: () => close(o.key) },
          o.iconEl || (o.icon ? icon(o.icon) : null),
          h('span', { class: 'choice-text' }, h('strong', {}, o.label), o.hint ? h('span', { class: 'muted small' }, o.hint) : null),
        ))),
        h('div', { class: 'sheet-actions' }, h('button', { class: 'btn', onclick: () => close(null) }, 'Annuler')),
      ),
    );
    openDialog(overlay, () => close(null));
  });
}

// Champ secret : masqué, mais sans proposition de mot de passe généré par le
// navigateur (un mot de passe inventé par le navigateur, on ne le connaît pas).
const MASK = typeof CSS !== 'undefined' && CSS.supports && CSS.supports('-webkit-text-security', 'disc');
export function secretInput(placeholder) {
  return h('input', {
    class: 'field secret', type: MASK ? 'text' : 'password', placeholder,
    autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
    'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-form-type': 'other',
  });
}

// Case « Afficher » pour voir ce qu'on tape.
export function revealToggle(...inputs) {
  const box = h('input', { type: 'checkbox' });
  box.addEventListener('change', () => {
    for (const i of inputs.filter(Boolean)) {
      i.classList.toggle('shown', box.checked);
      if (!MASK) i.type = box.checked ? 'text' : 'password';
    }
  });
  return h('label', { class: 'reveal' }, box, 'Afficher ce que je tape');
}

// Demande un mot de passe (avec confirmation si on le crée). Renvoie le texte ou null.
export function passwordSheet({ title, message, create = false, confirm = 'Valider', check }) {
  return new Promise((resolve) => {
    const err = h('p', { class: 'form-error', hidden: true });
    const pw = secretInput('Mot de passe');
    const pw2 = create ? secretInput('Le retaper') : null;
    const close = (v) => { overlay.remove(); resolve(v); };
    const submit = async (e) => {
      e?.preventDefault();
      err.hidden = true;
      if (!pw.value) return;
      if (create && pw.value.length < 4) { err.textContent = 'Au moins 4 caractères.'; err.hidden = false; return; }
      if (create && pw.value !== pw2.value) { err.textContent = 'Les deux mots de passe sont différents.'; err.hidden = false; return; }
      if (check) {
        btn.disabled = true;
        const ok = await check(pw.value);
        btn.disabled = false;
        if (!ok) { err.textContent = 'Mot de passe incorrect.'; err.hidden = false; pw.select(); return; }
      }
      close(pw.value);
    };
    const btn = h('button', { class: 'btn btn-primary', type: 'submit' }, confirm);
    const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(null); } },
      h('form', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', onsubmit: submit },
        h('h2', {}, title),
        message ? h('p', { class: 'muted' }, message) : null,
        pw, pw2, revealToggle(pw, pw2), err,
        h('div', { class: 'sheet-actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Annuler'),
          btn,
        ),
      ),
    );
    openDialog(overlay, () => close(null));
    pw.focus();
  });
}
