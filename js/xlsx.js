// Fabrique les classeurs Excel, un par projet et un pour tous : une feuille « Gantt » (cases colorées)
// et une feuille « Tâches » (liste à filtrer). Aucun outil extérieur : un .xlsx
// est une archive .zip de fichiers XML.
import { makeZip } from './export.js';
import * as store from './store.js';

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const DAY = 86400000;
const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const esc = (s) => String(s)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// 1 → A, 27 → AA
function colName(n) {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/* ---------- Dates ---------- */

// Les jours sont comptés en UTC pour ignorer les changements d'heure.
const toDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY; };
const fromDay = (n) => new Date(n * DAY);
const serial = (day) => day + 25569; // numéro de jour d'Excel
const isoLocal = (ts) => store.todayISO(new Date(ts));

/* ---------- Couleurs ---------- */

function mix(hex, target, part) {
  const ch = (h, i) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(ch(hex, i) * (1 - part) + ch(target, i) * part).toString(16).padStart(2, '0')).join('')}`;
}

// Les couleurs de Crescent sont faites pour un fond noir : on fonce les plus claires.
function palette(color) {
  let base = color;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16));
  if (0.299 * r + 0.587 * g + 0.114 * b > 200) base = mix(base, '#000000', 0.3);
  return { todo: mix(base, '#ffffff', 0.6), planned: base, done: mix(base, '#000000', 0.45), ms: '#3a3a42' };
}

/* ---------- Styles ---------- */

function styleBook() {
  const fonts = ['<font><sz val="11"/><name val="Calibri"/></font>'];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const formats = [];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const known = new Map();
  const at = (list, xml) => { const i = list.indexOf(xml); return i >= 0 ? i : list.push(xml) - 1; };
  const rgb = (hex) => `FF${hex.slice(1).toUpperCase()}`;
  return {
    id(s) {
      const k = JSON.stringify(s);
      if (known.has(k)) return known.get(k);
      const font = at(fonts, `<font>${s.bold ? '<b/>' : ''}<sz val="${s.size || 11}"/>${s.color ? `<color rgb="${rgb(s.color)}"/>` : ''}<name val="Calibri"/></font>`);
      const fill = s.fill ? at(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${rgb(s.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
      const border = s.line ? at(borders, `<border><left/><right/><top/><bottom style="thin"><color rgb="${rgb(s.line)}"/></bottom><diagonal/></border>`) : 0;
      const fmt = s.fmt ? 164 + at(formats, s.fmt) : 0;
      const align = s.align || s.indent || s.wrap
        ? `<alignment vertical="center"${s.align ? ` horizontal="${s.align}"` : ''}${s.indent ? ` horizontal="left" indent="${s.indent}"` : ''}${s.wrap ? ' wrapText="1"' : ''}/>`
        : '<alignment vertical="center"/>';
      const id = xfs.push(`<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`) - 1;
      known.set(k, id);
      return id;
    },
    xml() {
      const group = (tag, list) => `<${tag} count="${list.length}">${list.join('')}</${tag}>`;
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats.length ? group('numFmts', formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`)) : ''}${group('fonts', fonts)}${group('fills', fills)}${group('borders', borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${group('cellXfs', xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="3"><dxf><font><b/><color rgb="FFD0342C"/></font></dxf><dxf><font><b/><color rgb="FFFFFFFF"/></font><fill><patternFill patternType="solid"><fgColor rgb="FFD0342C"/><bgColor rgb="FFD0342C"/></patternFill></fill></dxf><dxf><border><left style="thin"><color rgb="FFD0342C"/></left></border></dxf></dxfs></styleSheet>`;
    },
  };
}

/* ---------- Feuilles ---------- */

// Une cellule : { v: texte ou nombre, s: style }.
function sheetXML({ rows, widths, freeze, merges = [], filter, rules = [], landscape }, styles) {
  const body = rows.map((row, r) => {
    const cells = row.cells.map((c, i) => {
      if (!c) return '';
      const ref = `${colName(i + 1)}${r + 1}`;
      const s = c.s ? ` s="${styles.id(c.s)}"` : '';
      if (c.v == null || c.v === '') return s ? `<c r="${ref}"${s}/>` : '';
      if (typeof c.v === 'number') return `<c r="${ref}"${s}><v>${c.v}</v></c>`;
      return `<c r="${ref}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(c.v.slice(0, 32000))}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}"${row.height ? ` ht="${row.height}" customHeight="1"` : ''}>${cells}</row>`;
  }).join('');
  const { col, row } = freeze;
  const pane = `<pane${col ? ` xSplit="${col}"` : ''} ySplit="${row}" topLeftCell="${colName(col + 1)}${row + 1}" activePane="${col ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="18" customHeight="1"/><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData>${filter ? `<autoFilter ref="${filter}"/>` : ''}${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}${rules.map((x, i) => `<conditionalFormatting sqref="${x.ref}"><cfRule type="expression" dxfId="${x.dxf}" priority="${i + 1}"><formula>${esc(x.formula)}</formula></cfRule></conditionalFormatting>`).join('')}<pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

const HEAD = { bold: true, fill: '#ececf0', line: '#b9b9c2' };
const LINE = '#e4e4ea';
const DATE = 'dd/mm/yyyy';

function span(t) {
  const a = t.start || t.due;
  const b = t.due || t.start;
  if (!a || !b) return null;
  return a <= b ? [toDay(a), toDay(b)] : [toDay(b), toDay(a)];
}

// Chaque jalon suivi de ses tâches, puis les tâches sans jalon.
function arrange(tasks) {
  const milestones = store.sortMilestones(tasks);
  const ids = new Set(milestones.map((m) => m.id));
  const plain = tasks.filter((t) => !t.milestone);
  const out = [];
  for (const m of milestones) {
    const kids = plain.filter((t) => t.milestoneId === m.id);
    // Un jalon va de la première session de ses tâches à sa date, ou à la dernière session s'il n'en a pas.
    const spans = kids.map(span).filter(Boolean);
    const own = span(m)?.[1];
    const end = own ?? Math.max(...spans.map((s) => s[1]));
    out.push({
      t: m,
      // Un jalon n'est atteint que si toutes ses tâches le sont.
      status: m.status === 'done' && !store.milestoneReached(m, kids) ? 'todo' : m.status,
      span: own || spans.length ? [Math.min(end, ...spans.map((s) => s[0])), end] : null,
    });
    for (const k of kids) out.push({ t: k, status: k.status, span: span(k), parent: m });
  }
  for (const t of plain) if (!ids.has(t.milestoneId)) out.push({ t, status: t.status, span: span(t) });
  return out;
}

export const isLate = (t) => t.status !== 'done' && !!t.due && t.due < store.todayISO();

const statusLabel = (key) => store.TASK_STATUSES.find((s) => s.key === key)?.label || 'À faire';

// Colonnes du temps : jours, semaines ou mois selon la durée du projet.
function timeline(list) {
  const spans = list.map((x) => x.span).filter(Boolean);
  if (!spans.length) return { mode: 'day', slots: [] };
  const min = Math.min(...spans.map((s) => s[0]));
  const max = Math.max(...spans.map((s) => s[1]));
  const length = max - min;
  const mode = length <= 180 ? 'day' : length <= 1100 ? 'week' : 'month';
  const slots = [];
  if (mode === 'month') {
    const a = fromDay(min);
    for (let i = 0; ; i++) {
      const from = Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + i, 1) / DAY;
      if (from > max) break;
      slots.push({ from, to: Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + i + 1, 1) / DAY - 1 });
    }
  } else {
    const step = mode === 'day' ? 1 : 7;
    const from = mode === 'day' ? min - 2 : min - ((fromDay(min).getUTCDay() + 6) % 7);
    for (let d = from; d <= max + step * 2; d += step) slots.push({ from: d, to: d + step - 1 });
  }
  return { mode, slots };
}

// Une ligne de titre par projet, du début de sa première tâche à la fin de la dernière.
function projectRow({ project, list, tasks }) {
  const spans = list.map((x) => x.span).filter(Boolean);
  const pr = store.progress(tasks);
  return {
    head: project?.name || 'Sans projet',
    status: pr ? `${pr.pct} %` : '',
    span: spans.length ? [Math.min(...spans.map((s) => s[0])), Math.max(...spans.map((s) => s[1]))] : null,
  };
}

// groups : [{ project, list, tasks }]. general : le classeur de tous les projets.
function ganttSheet(title, subtitle, groups, general) {
  // Seules les tâches datées ont leur place dans le Gantt.
  const lines = [];
  for (const g of groups) {
    const colors = palette(store.projectColor(g.project));
    const list = g.list.filter((x) => x.span);
    if (general && list.length) lines.push({ ...projectRow(g), colors });
    for (const x of list) lines.push({ ...x, colors });
  }
  const undated = groups.reduce((n, g) => n + g.list.filter((x) => !x.span).length, 0);
  const { mode, slots } = timeline(lines);
  const colors = palette(general ? '#8a8a94' : store.projectColor(groups[0].project));
  const first = 5; // colonne E
  const top = 5; // première ligne de tâche
  const rows = [];
  const merges = [];
  rows.push({ height: 28, cells: [{ v: title, s: { bold: true, size: 16 } }] });
  const missing = undated ? ` · ${undated} sans dates, dans la feuille Tâches` : '';
  rows.push({ cells: [{ v: `${subtitle}${missing} · Copie de Crescent : ce que tu changes ici ne revient pas dans l’app et sera remplacé.`, s: { color: '#6b6b72' } }] });

  // Légende à gauche, mois (ou années) à droite.
  const months = [
    { v: 'À faire', s: { fill: colors.todo, align: 'center' } },
    { v: 'Planifiée', s: { fill: colors.planned, align: 'center' } },
    { v: 'Fait', s: { fill: colors.done, color: '#ffffff', align: 'center' } },
    { v: 'Jalon ◆', s: { fill: colors.ms, color: '#ffffff', align: 'center' } },
  ];
  const groupOf = (s) => { const d = fromDay(s.from); return mode === 'month' ? `${d.getUTCFullYear()}` : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
  for (let i = 0; i < slots.length;) {
    const label = groupOf(slots[i]);
    let j = i;
    while (j < slots.length && groupOf(slots[j]) === label) { months.push({ v: j === i ? label : null, s: { ...HEAD, align: 'left' } }); j += 1; }
    if (mode !== 'month' && j - i < 3) months[months.length - (j - i)].v = null; // pas la place d'écrire le mois
    if (j - i > 1) merges.push(`${colName(first + i)}3:${colName(first + j - 1)}3`);
    i = j;
  }
  rows.push({ cells: months });
  rows.push({
    cells: [
      ...['Tâche', 'Statut', 'Début', 'Fin'].map((v) => ({ v, s: HEAD })),
      ...slots.map((s) => ({ v: serial(s.from), s: { ...HEAD, size: 9, align: 'center', fmt: mode === 'month' ? 'mmm' : 'd' } })),
    ],
  });

  for (const { t, head, status, span: sp, parent, colors: own } of lines) {
    const ms = !!t?.milestone;
    const base = { line: LINE, ...(head ? { bold: true, fill: own.todo } : ms ? { bold: true, fill: '#f4f4f7' } : {}) };
    rows.push({
      cells: [
        { v: head || `${ms ? '◆ ' : ''}${t.title}`, s: { ...base, ...(parent ? { indent: 2 } : general && !head ? { indent: 1 } : {}) } },
        { v: head ? status : statusLabel(status), s: base },
        { v: serial(sp[0]), s: { ...base, fmt: DATE, align: 'center' } },
        { v: serial(sp[1]), s: { ...base, fmt: DATE, align: 'center' } },
        ...slots.map((s) => {
          const on = s.from <= sp[1] && s.to >= sp[0];
          const weekend = mode === 'day' && [0, 6].includes(fromDay(s.from).getUTCDay());
          if (on && head) return { s: { fill: own.done, line: LINE } };
          // Le losange marque la fin du jalon.
          if (on && ms) return { v: sp[1] >= s.from && sp[1] <= s.to ? '◆' : null, s: { fill: own.ms, color: '#ffffff', size: 9, align: 'center', line: LINE } };
          if (on) return { s: { fill: own[status] || own.todo, line: LINE } };
          return { s: { line: LINE, ...(weekend ? { fill: '#f2f2f5' } : {}) } };
        }),
      ],
    });
  }

  const rules = [];
  const last = Math.max(rows.length, top);
  if (lines.length) rules.push({ ref: `D${top}:D${last}`, dxf: 0, formula: `AND($D${top}<>"",$D${top}<TODAY(),$B${top}<>"Fait",$B${top}<>"100 %")` });
  if (slots.length) {
    // La date du jour se place toute seule à chaque ouverture du fichier.
    const a = colName(first);
    const z = colName(first + slots.length - 1);
    const end = mode === 'day' ? `${a}$4+1` : mode === 'week' ? `${a}$4+7` : `EDATE(${a}$4,1)`;
    const now = `AND(${a}$4<=TODAY(),${end}>TODAY())`;
    rules.push({ ref: `${a}4:${z}4`, dxf: 1, formula: now });
    if (lines.length) rules.push({ ref: `${a}${top}:${z}${last}`, dxf: 2, formula: now });
  }
  return { rows, merges, rules, widths: [44, 11, 12, 12, ...slots.map(() => (mode === 'month' ? 5.5 : 3.6))], freeze: { col: 4, row: 4 }, landscape: true };
}

function taskSheet(groups, general) {
  const cell = { line: LINE };
  const date = { line: LINE, fmt: DATE, align: 'center' };
  const day = (iso) => (iso ? serial(toDay(iso)) : null);
  const rows = [{ cells: [...(general ? ['Projet'] : []), 'Titre', 'Type', 'Jalon', 'Catégorie', 'Statut', 'Début', 'Fin', 'Terminé le', 'Description'].map((v) => ({ v, s: HEAD })) }];
  for (const { project, list } of groups) {
    const cat = new Map((project?.categories || []).map((c) => [c.id, c.name]));
    for (const { t, status, span: sp, parent } of list) {
      const late = !t.milestone && isLate(t);
      const dates = t.milestone && sp ? sp.map(serial) : [day(t.start), day(t.due)];
      rows.push({
        cells: [
          ...(general ? [{ v: project?.name || 'Sans projet', s: cell }] : []),
          { v: t.title, s: { ...cell, wrap: true, ...(t.milestone ? { bold: true } : {}) } },
          { v: t.milestone ? 'Jalon' : 'Tâche', s: cell },
          { v: parent?.title || '', s: cell },
          { v: cat.get(t.categoryId) || '', s: cell },
          { v: late ? 'En retard' : statusLabel(status), s: late ? { ...cell, bold: true, color: '#d0342c' } : cell },
          { v: dates[0], s: date },
          { v: dates[1], s: date },
          { v: status === 'done' && t.doneAt ? day(isoLocal(t.doneAt)) : null, s: date },
          { v: t.notes || '', s: { ...cell, wrap: true } },
        ],
      });
    }
  }
  const widths = [...(general ? [26] : []), 44, 9, 30, 20, 11, 12, 12, 12, 60];
  return { rows, widths, freeze: { col: 0, row: 1 }, filter: `A1:${colName(widths.length)}${rows.length}`, landscape: true };
}

/* ---------- Classeur ---------- */

const progressLabel = (tasks) => {
  const pr = store.progress(tasks);
  return pr ? `${pr.pct} % fait (${pr.done}/${pr.total})` : 'Aucune tâche';
};

export function projectWorkbook(project, tasks) {
  const groups = [{ project, tasks, list: arrange(tasks) }];
  return workbook(
    ganttSheet(project.name, `${store.projectState(project).label} · ${progressLabel(tasks)}`, groups, false),
    taskSheet(groups, false),
  );
}

// Tous les projets dans l'ordre du classement, puis les tâches sans projet.
export function generalWorkbook(projects, tasks) {
  const groups = [...projects, null].map((project) => {
    const own = tasks.filter((t) => (t.projectId || null) === (project?.id || null));
    return { project, tasks: own, list: arrange(own) };
  }).filter((g) => g.list.length);
  return workbook(ganttSheet('Tous les projets', progressLabel(tasks), groups, true), taskSheet(groups, true));
}

async function workbook(gantt, list) {
  const styles = styleBook();
  const sheets = [['Gantt', gantt], ['Tâches', list]];
  const parts = sheets.map(([, s]) => sheetXML(s, styles)); // remplit aussi les styles
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const pkg = 'http://schemas.openxmlformats.org/package/2006';
  const sml = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const filter = sheets[1][1].filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');
  const zip = await makeZip([
    { name: '[Content_Types].xml', data: `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${sml}.sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${sml}.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="${sml}.styles+xml"/></Types>` },
    { name: '_rels/.rels', data: `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${sheets.map(([n], i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="1" hidden="1">'Tâches'!${filter}</definedName></definedNames></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `${head}<Relationships xmlns="${pkg}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: styles.xml() },
    ...parts.map((data, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data })),
  ]);
  return new Blob([zip], { type: MIME });
}
