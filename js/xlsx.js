// Fabrique un classeur Excel par projet : une feuille « Gantt » (cases colorées)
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
function palette(project) {
  let base = store.projectColor(project);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(base.slice(i, i + 2), 16));
  if (0.299 * r + 0.587 * g + 0.114 * b > 200) base = mix(base, '#000000', 0.3);
  return { todo: mix(base, '#ffffff', 0.6), doing: base, done: mix(base, '#000000', 0.45), ms: '#3a3a42' };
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
    // Un jalon va du début de sa première tâche à la fin de la dernière.
    const dated = kids.map(span).filter(Boolean);
    const spans = dated.length ? dated : [span(m)].filter(Boolean);
    out.push({
      t: m,
      // Un jalon n'est atteint que si toutes ses tâches le sont.
      status: m.status === 'done' && !store.milestoneReached(m, kids) ? 'doing' : m.status,
      span: spans.length ? [Math.min(...spans.map((s) => s[0])), Math.max(...spans.map((s) => s[1]))] : null,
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

function ganttSheet(project, list, progress) {
  const colors = palette(project);
  const { mode, slots } = timeline(list);
  const first = 5; // colonne E
  const top = 5; // première ligne de tâche
  const rows = [];
  const merges = [];
  const state = project ? `${store.projectState(project).label} · ` : '';
  rows.push({ height: 28, cells: [{ v: project?.name || 'Tâches sans projet', s: { bold: true, size: 16 } }] });
  const note = `${state}${progress ? `${progress.pct} % fait (${progress.done}/${progress.total})` : 'Aucune tâche'} · Copie de Crescent : ce que tu changes ici ne revient pas dans l’app et sera remplacé.`;
  rows.push({ cells: [{ v: note, s: { color: '#6b6b72' } }] });

  // Légende à gauche, mois (ou années) à droite.
  const months = [
    { v: 'À faire', s: { fill: colors.todo, align: 'center' } },
    { v: 'En cours', s: { fill: colors.doing, align: 'center' } },
    { v: 'Fait', s: { fill: colors.done, color: '#ffffff', align: 'center' } },
    { v: 'Jalon ◆', s: { fill: colors.ms, color: '#ffffff', align: 'center' } },
  ];
  const groupOf = (s) => { const d = fromDay(s.from); return mode === 'month' ? `${d.getUTCFullYear()}` : `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
  for (let i = 0; i < slots.length;) {
    const label = groupOf(slots[i]);
    let j = i;
    while (j < slots.length && groupOf(slots[j]) === label) { months.push({ v: j === i ? label : null, s: { ...HEAD, align: 'left' } }); j += 1; }
    if (j - i > 1) merges.push(`${colName(first + i)}3:${colName(first + j - 1)}3`);
    i = j;
  }
  rows.push({ cells: months });
  rows.push({
    cells: [
      ...['Tâche', 'Statut', 'Début', 'Échéance'].map((v) => ({ v, s: HEAD })),
      ...slots.map((s) => ({ v: serial(s.from), s: { ...HEAD, size: 9, align: 'center', fmt: mode === 'month' ? 'mmm' : 'd' } })),
    ],
  });

  for (const { t, status, span: sp, parent } of list) {
    const ms = !!t.milestone;
    const base = { line: LINE, ...(ms ? { bold: true, fill: '#f4f4f7' } : {}) };
    const own = sp ? sp[1] : null; // le losange marque la fin du jalon
    rows.push({
      cells: [
        { v: `${ms ? '◆ ' : ''}${t.title}`, s: { ...base, ...(parent ? { indent: 2 } : {}) } },
        { v: statusLabel(status), s: base },
        { v: sp ? serial(sp[0]) : null, s: { ...base, fmt: DATE, align: 'center' } },
        { v: sp ? serial(sp[1]) : null, s: { ...base, fmt: DATE, align: 'center' } },
        ...slots.map((s) => {
          const on = sp && s.from <= sp[1] && s.to >= sp[0];
          const weekend = mode === 'day' && [0, 6].includes(fromDay(s.from).getUTCDay());
          if (on && ms) return { v: own != null && own >= s.from && own <= s.to ? '◆' : null, s: { fill: colors.ms, color: '#ffffff', size: 9, align: 'center', line: LINE } };
          if (on) return { s: { fill: colors[status] || colors.todo, line: LINE } };
          return { s: { line: LINE, ...(weekend ? { fill: '#f2f2f5' } : {}) } };
        }),
      ],
    });
  }

  const rules = [];
  const last = Math.max(rows.length, top);
  if (list.length) rules.push({ ref: `D${top}:D${last}`, dxf: 0, formula: `AND($D${top}<>"",$D${top}<TODAY(),$B${top}<>"Fait")` });
  if (slots.length) {
    // La date du jour se place toute seule à chaque ouverture du fichier.
    const a = colName(first);
    const z = colName(first + slots.length - 1);
    const end = mode === 'day' ? `${a}$4+1` : mode === 'week' ? `${a}$4+7` : `EDATE(${a}$4,1)`;
    const now = `AND(${a}$4<=TODAY(),${end}>TODAY())`;
    rules.push({ ref: `${a}4:${z}4`, dxf: 1, formula: now });
    if (list.length) rules.push({ ref: `${a}${top}:${z}${last}`, dxf: 2, formula: now });
  }
  return { rows, merges, rules, widths: [44, 11, 12, 12, ...slots.map(() => (mode === 'month' ? 5.5 : 3.6))], freeze: { col: 4, row: 4 }, landscape: true };
}

function taskSheet(project, list) {
  const cat = new Map((project?.categories || []).map((c) => [c.id, c.name]));
  const cell = { line: LINE };
  const date = { line: LINE, fmt: DATE, align: 'center' };
  const day = (iso) => (iso ? serial(toDay(iso)) : null);
  const rows = [{ cells: ['Titre', 'Type', 'Jalon', 'Catégorie', 'Statut', 'Début', 'Échéance', 'Terminé le', 'Description'].map((v) => ({ v, s: HEAD })) }];
  for (const { t, status, span: sp, parent } of list) {
    const late = !t.milestone && isLate(t);
    const dates = t.milestone && sp ? sp.map(serial) : [day(t.start), day(t.due)];
    rows.push({
      cells: [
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
  return { rows, widths: [44, 9, 30, 20, 11, 12, 12, 12, 60], freeze: { col: 0, row: 1 }, filter: `A1:I${rows.length}`, landscape: true };
}

/* ---------- Classeur ---------- */

// project : null pour les tâches sans projet.
export async function projectWorkbook(project, tasks) {
  const styles = styleBook();
  const list = arrange(tasks);
  const sheets = [
    ['Gantt', ganttSheet(project, list, store.progress(tasks))],
    ['Tâches', taskSheet(project, list)],
  ];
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
