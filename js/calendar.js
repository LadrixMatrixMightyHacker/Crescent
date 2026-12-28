// Calendrier : les sessions de travail prévues, et les tâches affectées à chacune.
// Un petit mois pour choisir le jour, la semaine (le jour seul sur téléphone), et
// les tâches qui n'ont pas encore de session. Au-dessus de la semaine, les tâches en retard s'il y en a. Sur ordinateur, on glisse une tâche
// sur une session ou sur un jour, d'une session à une autre, et une session d'un jour à l'autre.
import { h, icon, toast, choiceSheet, closeOutside, openDialog, isOpenKey, longDate } from './util.js';
import * as store from './store.js';
import { tile, addDays, parseISO, dayLabel, dateChip, dueSign, dueState, lateTasks, sessionLabel, taskSheet, toggleDone } from './tasks.js';

const MONTHS = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
const WEEKDAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
const DURATIONS = [30, 60, 90, 120, 180, 240];
const DAY_MIN = 1440;
const MAX_MIN = 12 * 60;

let selected = null; // jour choisi
let month = null; // premier jour du mois affiché

/* ---------- Heures et durées ---------- */

const pad = (n) => String(n).padStart(2, '0');
const toMin = (hm) => { const [a, b] = hm.split(':').map(Number); return a * 60 + b; };
const toHM = (min) => { const m = ((min % DAY_MIN) + DAY_MIN) % DAY_MIN; return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };

export function durationLabel(min) {
  const hours = Math.floor(min / 60);
  const rest = min % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${pad(rest)}` : `${hours} h`;
}

const total = (sessions) => sessions.reduce((n, s) => n + s.minutes, 0);
// Horaire et durée sont facultatifs : start vaut '' sans horaire, minutes vaut 0 sans durée.
const timeRange = (s) => (s.start && s.minutes ? `${s.start} – ${toHM(toMin(s.start) + s.minutes)}` : s.start);
const planned = (sessions) => (total(sessions) ? durationLabel(total(sessions)) : `${sessions.length} session${sessions.length > 1 ? 's' : ''}`);
const isPast = store.isPastSession;
const mondayOf = (iso) => addDays(iso, -((parseISO(iso).getDay() + 6) % 7));
const firstOfMonth = (iso) => `${iso.slice(0, 7)}-01`;
const shiftMonth = (iso, n) => { const d = parseISO(iso); return store.todayISO(new Date(d.getFullYear(), d.getMonth() + n, 1)); };

// Heure proposée : à la suite de la dernière session du jour ; sinon la prochaine
// demi-heure aujourd'hui, ou 9 h un autre jour.
function suggestStart(date, sessions) {
  const ends = sessions.filter((s) => s.date === date && s.start).map((s) => toMin(s.start) + s.minutes);
  const now = new Date();
  const soon = date === store.todayISO() ? Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30 : ends.length ? 0 : 540;
  return toHM(Math.min(Math.max(soon, ...ends), DAY_MIN - 30));
}

/* ---------- Projets repliables ---------- */
// Le choix est gardé sur l'appareil, et vaut pour la fiche d'une session comme pour « À planifier ».

const FOLD_KEY = 'crescent.calFold';
const readFold = () => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { return new Set(); } };
const saveFold = (set) => localStorage.setItem(FOLD_KEY, JSON.stringify([...set]));

// Tâches rangées par projet, dans l'ordre donné ; « none » pour celles sans projet.
function groupByProject(tasks, projects) {
  const groups = new Map();
  for (const t of tasks) {
    const project = projects.get(t.projectId) || null;
    const key = project?.id || 'none';
    if (!groups.has(key)) groups.set(key, { key, project, tasks: [] });
    groups.get(key).tasks.push(t);
  }
  return [...groups.values()];
}

function foldHead({ key, project }, closed, count, onToggle) {
  return h('button', {
    class: `cal-fold ${closed ? 'closed' : ''}`, type: 'button', 'aria-expanded': String(!closed), title: closed ? 'Déplier' : 'Replier', dataset: { key },
    onclick: () => {
      const folded = readFold();
      if (folded.has(key)) folded.delete(key); else folded.add(key);
      saveFold(folded);
      onToggle();
    },
  }, h('span', { class: 'cat-chev' }, icon('down')), project ? tile(project, 'mini') : null,
  h('span', { class: 'cal-fold-name' }, project?.name || 'Sans projet'), h('span', { class: 'count' }, count));
}

function foldAll(groups, onToggle) {
  if (groups.length < 2) return null;
  const folded = readFold();
  const anyOpen = groups.some((g) => !folded.has(g.key));
  return h('button', { class: 'cal-fold-all', type: 'button', onclick: () => {
    for (const g of groups) { if (anyOpen) folded.add(g.key); else folded.delete(g.key); }
    saveFold(folded);
    onToggle();
  } }, anyOpen ? 'Tout replier' : 'Tout déplier');
}

/* ---------- Fenêtre d'une session ---------- */

// Renvoie la session enregistrée, ou null si rien n'a changé.
export async function sessionSheet(session = null, defaults = {}) {
  const all = await store.listSessions();
  const tasks = (await store.listTasks()).filter((t) => !t.milestone);
  const projects = await store.listProjects();
  const known = new Set(tasks.map((t) => t.id));
  const next = await store.nextSessions();
  const isNew = !session;
  const day = defaults.date || store.todayISO();
  const s = session || { title: '', minutes: 0, taskIds: [], date: day, start: '', ...defaults };
  const chosen = new Set(s.taskIds.filter((id) => known.has(id)));

  return new Promise((resolve) => {
    const title = h('input', { class: 'field', placeholder: 'Nom (facultatif)', 'aria-label': 'Nom de la session', value: s.title || '' });
    const date = h('input', { class: 'field', type: 'date', value: s.date, required: true });
    const start = h('input', { type: 'time', value: s.start, 'aria-label': 'Début' });
    const end = h('input', { type: 'time', 'aria-label': 'Fin' });
    let timed = !!s.start;
    let minutes = s.minutes;
    const length = h('select', { 'aria-label': 'Durée', onchange: () => { minutes = +length.value; paintTimes(); } });
    const addTime = h('button', { class: 'time-add', type: 'button', onclick: () => {
      timed = true;
      start.value = suggestStart(date.value || day, all.filter((x) => x.id !== s.id));
      paintTimes();
      start.focus();
    } }, 'Ajouter un horaire');
    const dropTime = h('button', { class: 'cal-fold-all', type: 'button', onclick: () => { timed = false; paintTimes(); addTime.focus(); } }, 'Retirer l’horaire');
    const range = h('span', { class: 'time-range' }, start, h('span', { class: 'muted', 'aria-hidden': 'true' }, '→'), end);
    function paintTimes() {
      range.hidden = !timed;
      dropTime.hidden = !timed;
      addTime.hidden = timed;
      if (timed) end.value = minutes ? toHM(toMin(start.value) + minutes) : '';
      // Une durée hors de la liste (1 h 15…) y est ajoutée, pour rester lisible.
      const choices = [...new Set([0, ...DURATIONS, minutes])].sort((a, b) => a - b);
      length.replaceChildren(...choices.map((m) => h('option', { value: m, selected: m === minutes }, m ? durationLabel(m) : minutes ? 'Sans durée' : 'Durée')));
    }
    // Changer le début garde la durée ; changer la fin change la durée (après minuit : le lendemain).
    // Effacer le début (bouton du téléphone) retire l'horaire ; effacer la fin retire la durée.
    start.addEventListener('change', () => { if (!start.value) timed = false; paintTimes(); });
    end.addEventListener('change', () => {
      minutes = end.value ? (toMin(end.value) - toMin(start.value) + DAY_MIN) % DAY_MIN : 0;
      paintTimes();
    });

    // Tâches : celles de la session en tête, puis celles à faire sans session à venir, par projet.
    const countText = h('div', { class: 'section-label' });
    const foldAllSlot = h('span', {});
    const list = h('div', { class: 'pick-list cal-pick' });
    const first = new Set(chosen); // l'ordre ne bouge pas pendant qu'on coche
    const place = new Map(projects.map((p, i) => [p.id, p.id === defaults.projectId ? -1 : i]));
    const at = (t) => place.get(t.projectId) ?? Infinity;
    const projectsById = new Map(projects.map((p) => [p.id, p]));
    const closedIds = new Set(projects.filter((p) => store.isClosed(p) && p.id !== defaults.projectId).map((p) => p.id));
    const todo = tasks.filter((t) => t.status !== 'done' && !closedIds.has(t.projectId));
    const choices = tasks.filter((t) => first.has(t.id) || (todo.includes(t) && !next.has(t.id)));
    const row = (t) => {
      const el = h('button', {
        class: `pick-row ${chosen.has(t.id) ? 'selected' : ''}`, type: 'button', 'aria-pressed': String(chosen.has(t.id)),
        onclick: () => {
          if (chosen.has(t.id)) chosen.delete(t.id); else chosen.add(t.id);
          el.classList.toggle('selected', chosen.has(t.id));
          el.setAttribute('aria-pressed', String(chosen.has(t.id)));
          paintCount();
          paintGroupCounts();
        },
      }, h('span', { class: 'sel-box' }, icon('check')), h('span', { class: 'cal-pick-text' }, h('span', { class: 'cal-pick-title' }, t.title || 'Sans titre'), dateChip(t)));
      return el;
    };
    const paintCount = () => { countText.textContent = chosen.size ? `Tâches de la session (${chosen.size})` : 'Tâches de la session'; };
    // Replié, un projet dit combien de ses tâches sont cochées.
    let groups = [];
    const groupCount = (g) => { const n = g.tasks.filter((t) => chosen.has(t.id)).length; return n ? `${n}/${g.tasks.length}` : String(g.tasks.length); };
    const paintGroupCounts = () => groups.forEach((g) => { list.querySelector(`.cal-fold[data-key="${g.key}"] .count`).textContent = groupCount(g); });
    function paintTasks() {
      const rows = choices.filter((t) => first.has(t.id)).map(row);
      const rest = choices.filter((x) => !first.has(x.id)).sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)) || byDue(a, b));
      groups = groupByProject(rest, projectsById);
      const folded = readFold();
      for (const g of groups) {
        const closed = folded.has(g.key);
        rows.push(foldHead(g, closed, groupCount(g), paintTasks));
        if (!closed) rows.push(...g.tasks.map(row));
      }
      foldAllSlot.replaceChildren(...[foldAll(groups, paintTasks)].filter(Boolean));
      const top = list.scrollTop;
      list.replaceChildren(...(rows.length ? rows : [h('p', { class: 'muted small' }, todo.length ? 'Toutes les tâches à faire sont déjà planifiées.' : 'Aucune tâche à faire pour l’instant.')]));
      list.scrollTop = top;
    }

    const err = h('p', { class: 'form-error', hidden: true });
    const close = (v) => { overlay.remove(); resolve(v); };
    let busy = false;
    const submit = async (e) => {
      e.preventDefault();
      if (busy) return;
      if (timed && minutes > MAX_MIN) {
        err.textContent = 'Une session dure 12 heures au plus : vérifie l’heure de fin.';
        err.hidden = false;
        return;
      }
      busy = true;
      // Une tâche introuvable ici (pas encore synchronisée) reste affectée.
      const taskIds = [...s.taskIds.filter((id) => !known.has(id) || chosen.has(id)), ...[...chosen].filter((id) => !s.taskIds.includes(id))];
      const fields = { title: title.value.trim(), date: date.value, start: timed ? start.value : '', minutes, taskIds };
      close(await (isNew ? store.createSession(fields) : store.updateSession(session.id, fields)));
    };
    const remove = async () => {
      await store.deleteSession(session.id);
      close(session);
      toast('Session supprimée', { duration: 5000, action: 'Annuler', onAction: () => store.restoreSession(session) });
    };

    const overlay = h('div', { class: 'overlay' },
      h('form', { class: 'sheet wide task-sheet', role: 'dialog', 'aria-modal': 'true', onsubmit: submit },
        h('h2', {}, isNew ? 'Nouvelle session de travail' : 'Session de travail'),
        title,
        h('label', { class: 'stack-tight' }, h('span', { class: 'section-label' }, 'Jour'), date),
        h('div', { class: 'stack-tight' },
          h('div', { class: 'cal-pick-top' }, h('span', { class: 'section-label' }, 'Horaire et durée (facultatifs)'), dropTime),
          h('div', { class: 'field time-line' }, icon('clock'), addTime, range, length)),
        h('div', { class: 'cal-pick-top' }, countText, foldAllSlot),
        list,
        err,
        h('div', { class: 'sheet-actions' },
          isNew ? null : h('button', { class: 'btn btn-ghost danger-text', type: 'button', onclick: remove }, icon('trash'), 'Supprimer'),
          h('span', { class: 'grow' }),
          h('button', { class: 'btn', type: 'button', onclick: () => close(null) }, 'Annuler'),
          h('button', { class: 'btn btn-primary', type: 'submit' }, isNew ? 'Ajouter' : 'Enregistrer'),
        )),
    );
    // Cocher une tâche compte comme une saisie : un toucher à côté ne ferme plus.
    overlay.addEventListener('click', (e) => { if (e.target.closest('.pick-row')) overlay.dispatchEvent(new Event('change')); });
    closeOutside(overlay, () => close(null));
    openDialog(overlay, () => close(null));
    paintTimes();
    paintCount();
    paintTasks();
  });
}

const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.order || 0) - (b.order || 0);

/* ---------- Écran ---------- */

let live = null; // conteneur et options du dernier affichage
export async function newSession(defaults = {}) {
  const s = await sessionSheet(null, { date: selected || store.todayISO(), projectId: live?.filter, ...defaults });
  if (s) { show(s.date); refresh(); }
  return s;
}

const LATE_SHOWN = 5; // au-delà, la semaine serait repoussée trop bas
let lateOpen = false; // toute la liste des retards
let pastOpen = false; // jours passés de la semaine en cours, repliés sur ordinateur

function show(iso) {
  const today = store.todayISO();
  if (iso < today && mondayOf(iso) === mondayOf(today)) pastOpen = true;
  selected = iso;
  month = firstOfMonth(iso);
}

const refresh = () => live && document.contains(live.container) && document.body.dataset.view === 'calendar' && renderCalendar(live.container, live);

export async function renderCalendar(container, { filter, onFilter, header }) {
  live = { container, filter, onFilter, header };
  const today = store.todayISO();
  if (!selected) show(today);

  const sessions = await store.listSessions();
  const projectList = await store.listProjects();
  const projects = new Map(projectList.map((p) => [p.id, p]));
  const allTasks = await store.listTasks();
  const inSession = await store.nextSessions();
  if (document.body.dataset.view !== 'calendar' || live.container !== container) return; // on a changé de page entre-temps
  if (filter && !projects.has(filter)) filter = undefined;
  const byId = new Map(allTasks.map((t) => [t.id, t]));
  const tasksOf = (s) => s.taskIds.map((id) => byId.get(id)).filter(Boolean);
  const byDay = new Map();
  for (const s of sessions) {
    if (!byDay.has(s.date)) byDay.set(s.date, []);
    byDay.get(s.date).push(s);
  }
  // Échéances encore ouvertes, tâches et jalons, rangées par jour.
  const dues = new Map();
  for (const t of allTasks) {
    const d = t.milestone ? store.milestoneDates(t, allTasks) : { due: t.due, open: t.status !== 'done' };
    if (!d.due || !d.open) continue;
    if (!dues.has(d.due)) dues.set(d.due, []);
    dues.get(d.due).push(t);
  }
  const colorOf = (t) => store.projectColor(projects.get(t?.projectId) || { color: 'gris' });

  /* Petit mois */
  const pick = (iso) => { show(iso); refresh(); };
  const gridStart = mondayOf(month);
  const weeks = 6; // toujours six lignes : changer de mois ne déplace rien en dessous
  const weekStart = mondayOf(selected);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => {
    const iso = addDays(gridStart, i);
    const list = byDay.get(iso) || [];
    const due = dues.get(iso) || [];
    const label = [longDate(parseISO(iso)), list.length ? `${planned(list)}${total(list) ? ' de travail prévues' : ''}` : '', due.length ? `${due.length} échéance${due.length > 1 ? 's' : ''}${iso < today ? ' en retard' : ''}` : ''].filter(Boolean).join(', ');
    const cell = h('button', {
      class: ['cal-cell', iso.slice(0, 7) !== month.slice(0, 7) && 'out', iso === today && 'today', iso === selected && 'selected', mondayOf(iso) === weekStart && 'in-week'].filter(Boolean).join(' '),
      type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(iso === selected), onclick: () => pick(iso),
    },
    h('span', { class: 'cal-num' }, String(parseISO(iso).getDate())),
    h('span', { class: 'cal-bars' }, ...list.slice(0, 3).map((s) => {
      const bar = h('i', {});
      bar.style.setProperty('--pc', colorOf(tasksOf(s)[0]));
      return bar;
    })),
    due.length ? h('span', { class: `cal-due ${iso < today ? 'late' : ''}` }) : null);
    dropDay(cell, iso);
    return cell;
  });
  const monthEl = h('section', { class: 'panel cal-month' },
    h('div', { class: 'cal-month-head' },
      h('h2', {}, `${MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`),
      selected === today && month === firstOfMonth(today) ? null
        : h('button', { class: 'icon-btn cal-nav', type: 'button', title: 'Revenir à aujourd’hui', 'aria-label': 'Revenir à aujourd’hui', onclick: () => pick(today) }, icon('today')),
      navBtn('Mois précédent', '', () => { month = shiftMonth(month, -1); refresh(); }),
      navBtn('Mois suivant', 'next', () => { month = shiftMonth(month, 1); refresh(); })),
    h('div', { class: 'cal-grid cal-weekdays', 'aria-hidden': 'true' }, ...WEEKDAYS.map((d) => h('span', {}, d))),
    h('div', { class: 'cal-grid' }, ...cells));

  /* Semaine : tous ses jours sur ordinateur, le jour choisi sur téléphone */
  const sessionCard = (s) => {
    const list = tasksOf(s);
    const open = async () => { const r = await sessionSheet(s); if (r) { if (r !== s) show(r.date); refresh(); } };
    const card = h('div', {
      class: `cal-session ${isPast(s) ? 'past' : ''}`, dataset: { id: s.id }, draggable: 'true', tabindex: '0', role: 'button', 'aria-label': `Ouvrir la session${s.start ? ` de ${s.start}` : s.title ? ` « ${s.title} »` : ''}`,
      onclick: open, onkeydown: (e) => { if (isOpenKey(e, card)) { e.preventDefault(); open(); } },
    },
    h('div', { class: 'cal-session-head' },
      h('strong', {}, timeRange(s) || s.title || 'Session'), s.minutes ? h('span', { class: 'muted small' }, durationLabel(s.minutes)) : null,
      s.start && s.title ? h('span', { class: 'cal-session-title' }, s.title) : null,
      h('span', { class: 'cal-edit' }, icon('edit'))),
    ...list.map((t) => {
      const done = t.status === 'done';
      const p = projects.get(t.projectId);
      const line = h('div', { class: `cal-task ${done ? 'done' : ''}`, dataset: { id: t.id }, draggable: done ? null : 'true' },
        h('button', { class: `task-check ${done ? 'on' : ''}`, type: 'button', title: done ? 'Pas faite' : 'Faite', 'aria-label': `${done ? 'Marquer comme pas faite' : 'Marquer comme faite'} : ${t.title}`, onclick: (e) => { e.stopPropagation(); toggleDone(t, refresh); } }, icon('check')),
        h('button', { class: 'cal-task-title', type: 'button', title: 'Ouvrir la tâche', onclick: async (e) => { e.stopPropagation(); if (await taskSheet(t)) refresh(); } }, t.title || 'Sans titre'),
        !done && t.due === s.date ? h('span', { class: `due-flag ${dueState(t)}`, title: 'Échéance ce jour' }, icon('flag'), h('span', { class: 'sr-only' }, 'Échéance ce jour')) : null,
        p ? h('span', { title: p.name }, tile(p, 'mini')) : null,
        done ? null : h('button', { class: 'icon-btn cal-move', type: 'button', title: 'Déplacer vers une autre session', 'aria-label': `Déplacer vers une autre session : ${t.title}`, onclick: (e) => { e.stopPropagation(); moveTask(t, s); } }, icon('move')));
      if (!done) draggable(line, 'task', t.id, s.id);
      return line;
    }),
    list.length ? null : h('span', { class: 'muted small' }, '+ Affecter des tâches'));
    card.style.setProperty('--pc', colorOf(list[0]));
    draggable(card, 'session', s.id);
    dropZone(card, ['task'], ({ id, from }) => { if (from !== s.id) (from ? move(id, from, s.id) : assign(id, s.id)); });
    return card;
  };
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  // Semaine en cours : aujourd'hui en tête, les jours passés tiennent sur une ligne.
  const pastDays = weekStart === mondayOf(today) ? days.filter((d) => d < today) : [];
  const pastLine = () => {
    const name = (iso) => `${WEEKDAY_NAMES[(parseISO(iso).getDay() + 6) % 7]} ${parseISO(iso).getDate()}`;
    const worked = pastDays.flatMap((d) => byDay.get(d) || []);
    const missed = pastDays.reduce((n, d) => n + (dues.get(d)?.length || 0), 0);
    const text = [
      pastDays.length > 1 ? `${name(pastDays[0])} à ${name(pastDays.at(-1)).toLowerCase()}` : name(pastDays[0]),
      worked.length ? `${planned(worked)}${total(worked) ? ' de sessions' : ''}` : '',
      missed ? `${missed} échéance${missed > 1 ? 's dépassées' : ' dépassée'}` : '',
    ].filter(Boolean).join(' · ');
    return h('button', { class: `cal-past ${pastOpen ? '' : 'closed'}`, type: 'button', 'aria-expanded': String(pastOpen), onclick: async () => {
      pastOpen = !pastOpen;
      await refresh();
      container.querySelector('.cal-past')?.focus({ preventScroll: true });
    } }, h('span', { class: 'cat-chev' }, icon('down')), text);
  };
  const dayEl = (iso) => {
    const list = byDay.get(iso) || [];
    // Une échéance déjà travaillée ce jour-là se lit sur sa ligne, dans la session.
    const here = new Set(list.flatMap((s) => s.taskIds));
    const due = (dues.get(iso) || []).filter((t) => !here.has(t.id));
    const folded = pastDays.includes(iso) && !pastOpen;
    const st = dueState({ due: iso, status: 'todo' });
    const el = h('section', { class: `cal-day ${iso === selected ? 'selected' : ''} ${iso < today ? 'past-day' : ''} ${folded ? 'folded' : ''}`, dataset: { day: iso } },
      h('div', { class: 'cal-day-head' },
        h('h3', { class: iso === today ? 'is-today' : '' }, longDate(parseISO(iso))),
        total(list) ? h('span', { class: 'muted small' }, durationLabel(total(list))) : null,
        h('button', { class: 'icon-btn', type: 'button', title: 'Nouvelle session ce jour', 'aria-label': `Nouvelle session, ${longDate(parseISO(iso))}`, onclick: () => newSession({ date: iso }) }, icon('plus'))),
      due.length ? h('div', { class: 'cal-dues' }, ...due.map((t) => h('button', {
        class: `chip date-chip ${st}`, type: 'button', title: 'Échéance : ouvrir', onclick: async () => { if (await taskSheet(t)) refresh(); },
      }, t.milestone ? ['◆', dueSign(st)] : dueSign(st) || icon('flag'), h('span', {}, t.title)))) : null,
      ...list.map(sessionCard),
      list.length ? null : h('p', { class: 'muted small cal-none' }, 'Aucune session prévue.'));
    dropDay(el, iso);
    return el;
  };
  const weekSessions = days.flatMap((d) => byDay.get(d) || []);
  const weekEl = h('section', { class: 'cal-week' },
    h('div', { class: 'cal-week-head' },
      h('div', { class: 'cal-week-title' },
        h('h2', {}, weekStart === mondayOf(today) ? 'Cette semaine' : `Semaine du ${parseISO(weekStart).getDate()} ${MONTHS[parseISO(weekStart).getMonth()].toLowerCase()}`),
        h('span', { class: 'muted cal-total' }, weekSessions.length ? `${planned(weekSessions)} ${weekSessions.length > 1 || total(weekSessions) ? 'prévues' : 'prévue'}` : 'Rien de prévu')),
      navBtn('Semaine précédente', '', () => pick(addDays(selected, -7))),
      navBtn('Semaine suivante', 'next', () => pick(addDays(selected, 7)))),
    pastDays.length ? pastLine() : null,
    ...days.map(dayEl));

  /* Tâches en retard, tous projets confondus : rien du tout s'il n'y en a pas */
  const late = lateTasks(allTasks, projectList);
  const lateRow = (t) => {
    const p = projects.get(t.projectId);
    const session = inSession.get(t.id);
    const row = h('div', { class: 'cal-late-row', dataset: { id: t.id }, draggable: 'true' },
      h('button', { class: 'task-check', type: 'button', title: 'Faite', 'aria-label': `Marquer comme faite : ${t.title}`, onclick: () => toggleDone(t, refresh) }, icon('check')),
      h('button', { class: 'cal-wait-main', type: 'button', title: 'Ouvrir la tâche', onclick: async () => { if (await taskSheet(t)) refresh(); } },
        h('span', { class: 'cal-wait-title' }, t.title || 'Sans titre'), dateChip(t),
        session ? h('span', { class: 'chip', title: 'Prochaine session' }, icon('clock'), h('span', { class: 'sr-only' }, 'Session : '), sessionLabel(session)) : null),
      p ? h('span', { title: p.name }, tile(p, 'mini')) : null,
      session ? null : h('button', { class: 'btn cal-plan', type: 'button', 'aria-label': `Planifier : ${t.title}`, onclick: () => planTask(t) }, 'Planifier'));
    draggable(row, 'task', t.id, session?.id);
    return row;
  };
  const lateEl = late.length ? h('section', { class: 'panel cal-late' },
    h('div', { class: 'cal-waiting-head' }, h('h2', {}, 'En retard', h('span', { class: 'count' }, String(late.length))),
      late.length > LATE_SHOWN ? h('button', { class: 'cal-fold-all', type: 'button', 'aria-expanded': String(lateOpen), onclick: async () => {
        lateOpen = !lateOpen;
        await refresh();
        container.querySelector('.cal-late .cal-fold-all')?.focus({ preventScroll: true });
      } }, lateOpen ? 'Voir moins' : 'Tout voir') : null),
    ...(lateOpen ? late : late.slice(0, LATE_SHOWN)).map(lateRow)) : null;

  /* Tâches sans session à venir */
  const closedIds = new Set(projectList.filter(store.isClosed).map((p) => p.id));
  const place = new Map(store.workProjects(projectList).map((p, i) => [p.id, i]));
  const at = (t) => place.get(t.projectId) ?? 1e9;
  const waiting = allTasks.filter((t) => !t.milestone && t.status !== 'done' && !inSession.has(t.id)
    && (!closedIds.has(t.projectId) || t.projectId === filter)
    && (filter === undefined || (t.projectId || null) === filter))
    .sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)) || byDue(a, b));
  const waitGroups = groupByProject(waiting, projects);
  const folded = readFold();
  const select = h('select', { class: 'field', 'aria-label': 'Projet', onchange: () => onFilter(select.value === 'all' ? undefined : select.value === 'none' ? null : select.value) },
    h('option', { value: 'all' }, 'Tous les projets'),
    ...projectList.map((p) => h('option', { value: p.id, selected: p.id === filter }, p.name)),
    h('option', { value: 'none', selected: filter === null }, 'Sans projet'));
  const waitingRow = (t) => {
    const row = h('div', { class: 'cal-wait', dataset: { id: t.id }, draggable: 'true' },
      h('button', { class: 'cal-wait-main', type: 'button', title: 'Ouvrir la tâche', onclick: async () => { if (await taskSheet(t)) refresh(); } },
        h('span', { class: 'cal-wait-title' }, t.title || 'Sans titre'), dateChip(t)),
      h('button', { class: 'btn cal-plan', type: 'button', 'aria-label': `Planifier : ${t.title}`, onclick: () => planTask(t) }, 'Planifier'));
    draggable(row, 'task', t.id);
    return row;
  };
  const waitEl = h('section', { class: 'panel cal-waiting' },
    h('div', { class: 'cal-waiting-head' }, h('h2', {}, 'À planifier', h('span', { class: 'count' }, String(waiting.length))), foldAll(waitGroups, refresh)),
    projectList.length ? select : null,
    waiting.length ? h('div', { class: 'cal-wait-list' }, ...waitGroups.flatMap((g) => {
      const closed = folded.has(g.key);
      return [foldHead(g, closed, String(g.tasks.length), refresh), ...(closed ? [] : g.tasks.map(waitingRow))];
    }))
      : h('p', { class: 'muted small' }, 'Aucune tâche en attente d’une session.'));

  // Redessiner garde la place dans la liste des tâches.
  const listTop = container.querySelector('.cal-wait-list')?.scrollTop || 0;
  const pageTop = container.scrollTop;
  container.replaceChildren(h('div', { class: 'page cal-page' }, header(() => newSession()),
    h('div', { class: 'cal-layout' }, h('div', { class: 'cal-side' }, monthEl, waitEl), h('div', { class: 'cal-main' }, lateEl, weekEl))));
  container.scrollTop = pageTop;
  const waitList = container.querySelector('.cal-wait-list');
  if (waitList) waitList.scrollTop = listTop;
}

function navBtn(label, cls, onclick) {
  return h('button', { class: `icon-btn cal-nav ${cls}`, type: 'button', title: label, 'aria-label': label, onclick }, icon('back'));
}

/* ---------- Affecter une tâche ---------- */

// Renvoie true si la tâche vient d'être affectée.
async function assign(taskId, sessionId) {
  const s = await store.getSession(sessionId);
  if (!s) return false;
  if (s.taskIds.includes(taskId)) { toast('Cette tâche est déjà dans la session.'); return false; }
  await store.updateSession(sessionId, { taskIds: [...s.taskIds, taskId] });
  toast(`Tâche affectée : ${dayLabel(s.date).toLowerCase()}${s.start ? ` à ${s.start}` : ''}`);
  refresh();
  return true;
}

// Passe une tâche d'une session à une autre.
async function move(taskId, fromId, toId, { isNew = false } = {}) {
  const from = await store.getSession(fromId);
  const to = await store.getSession(toId);
  if (!from || !to) return;
  const had = to.taskIds.includes(taskId);
  const undoTo = isNew || !had; // annuler laisse la tâche là où elle était déjà
  if (!had) await store.updateSession(toId, { taskIds: [...to.taskIds, taskId] });
  await store.updateSession(fromId, { taskIds: from.taskIds.filter((id) => id !== taskId) });
  toast(`Tâche déplacée : ${dayLabel(to.date).toLowerCase()}${to.start ? ` à ${to.start}` : ''}`, { duration: 5000, action: 'Annuler', onAction: async () => {
    const [back, left] = [await store.getSession(fromId), await store.getSession(toId)];
    if (!back) { toast('La session de départ n’existe plus.'); return; }
    if (!back.taskIds.includes(taskId)) await store.updateSession(fromId, { taskIds: [...back.taskIds, taskId] });
    if (left && undoTo) await store.updateSession(toId, { taskIds: left.taskIds.filter((id) => id !== taskId) });
  } });
}

// Déplace une tâche vers une session à créer. Décochée dans la fiche, elle reste où elle était.
async function moveToNew(taskId, fromId, fields = {}) {
  const s = await newSession({ ...fields, taskIds: [taskId] });
  if (s?.taskIds.includes(taskId)) await move(taskId, fromId, s.id, { isNew: true });
}

// Sans glisser (téléphone) : on choisit parmi les prochaines sessions, ou on en crée une.
// Renvoie l'identifiant de la session, « new », ou null.
async function chooseSession(task, exceptId) {
  const next = (await store.listSessions()).filter((s) => !isPast(s) && s.id !== exceptId).slice(0, 8);
  if (!next.length) return 'new';
  return choiceSheet({
    title: exceptId ? 'Déplacer dans quelle session ?' : 'Dans quelle session ?',
    message: task.title,
    options: [{ key: 'new', label: 'Nouvelle session…', icon: 'plus' },
      ...next.map((s) => ({ key: s.id, label: [dayLabel(s.date), timeRange(s) || (s.minutes ? durationLabel(s.minutes) : '')].filter(Boolean).join(', '), hint: s.title || `${s.taskIds.length} tâche${s.taskIds.length > 1 ? 's' : ''}`, icon: 'today' }))],
  });
}

async function moveTask(task, from) {
  const key = await chooseSession(task, from.id);
  if (key === 'new') await moveToNew(task.id, from.id);
  else if (key) await move(task.id, from.id, key);
}

// Renvoie true si la tâche a été planifiée.
export async function planTask(task, fields = {}) {
  const key = await chooseSession(task);
  if (key === 'new') return !!(await newSession({ ...fields, taskIds: [task.id] }));
  return key ? assign(task.id, key) : false;
}

// Retire une tâche de ses sessions à venir ; les sessions passées gardent la trace du travail fait.
export async function unplanTask(task, onChange) {
  const from = (await store.listSessions()).filter((s) => !isPast(s) && s.taskIds.includes(task.id));
  for (const s of from) await store.updateSession(s.id, { taskIds: s.taskIds.filter((id) => id !== task.id) });
  toast(from.length > 1 ? `Tâche retirée de ${from.length} sessions` : 'Tâche retirée de sa session', { duration: 5000, action: 'Annuler', onAction: async () => {
    for (const { id } of from) {
      const s = await store.getSession(id);
      if (s && !s.taskIds.includes(task.id)) await store.updateSession(id, { taskIds: [...s.taskIds, task.id] });
    }
    onChange?.();
  } });
  onChange?.();
}

/* ---------- Glisser-déposer (souris) ---------- */

let dragged = null; // { type: 'task' | 'session', id, from : session d'où vient la tâche }

function draggable(el, type, id, from = null) {
  el.addEventListener('dragstart', (e) => {
    e.stopPropagation(); // une tâche glissée n'emporte pas sa session
    dragged = { type, id, from };
    e.dataTransfer.setData('text/plain', id);
    e.dataTransfer.effectAllowed = 'move';
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => { dragged = null; el.classList.remove('dragging'); });
}

function dropZone(el, types, onDrop) {
  const ok = () => dragged && types.includes(dragged.type);
  el.addEventListener('dragover', (e) => {
    if (!ok()) return;
    e.preventDefault();
    e.stopPropagation(); // une session posée dans un jour passe avant lui
    document.querySelectorAll('.cal-page .over').forEach((x) => x !== el && x.classList.remove('over'));
    el.classList.add('over');
  });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
  el.addEventListener('drop', (e) => {
    if (!ok()) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('over');
    const item = dragged;
    dragged = null;
    onDrop(item);
  });
}

// Sur un jour : une tâche ouvre une nouvelle session, une session change de jour.
function dropDay(el, iso) {
  dropZone(el, ['task', 'session'], async ({ type, id, from }) => {
    if (type === 'task' && from) { await moveToNew(id, from, { date: iso }); return; }
    if (type === 'task') { await newSession({ date: iso, taskIds: [id] }); return; }
    const s = await store.getSession(id);
    if (!s || s.date === iso) return;
    await store.updateSession(id, { date: iso });
    show(iso);
    refresh();
  });
}

// Une suppression annulée depuis le message, ou une tâche rétablie : on redessine.
store.bus.addEventListener('change', (e) => { if (e.detail.type === 'session') refresh(); });

export const isDraggingSession = () => !!dragged;
