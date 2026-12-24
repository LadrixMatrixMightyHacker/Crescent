// Essai du déplacement sur un vrai disque. Usage : node essai.cjs <dossier de l'app>
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const os = require('os'); const http = require('http'); const crypto = require('crypto'); const { spawn, execSync } = require('child_process');
const APP = path.resolve(process.argv[2]); const WIN = process.platform === 'win32'; const sleep = (t) => new Promise((r) => setTimeout(r, t));
const BASE = process.platform === 'win32' ? path.join(os.homedir(), 'Documents') : fs.realpathSync.native(os.tmpdir()); fs.mkdirSync(BASE, { recursive: true }); // Chrome refuse AppData
const T = fs.mkdtempSync(path.join(BASE, 'crescent-')); const D = path.join(T, 'Mes documents été', '9 - Projets'); fs.mkdirSync(D, { recursive: true });
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
http.createServer((q, r) => { const f = path.join(APP, q.url.split('?')[0] === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); }); }).listen(8140);
const results = []; const ok = (n, c, d = '') => { results.push([c, n]); console.log(`${c ? 'OK   ' : 'ECHEC'} ${n} ${d}`); };
const sha = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const walk = (d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { o.push(p + path.sep); walk(p, o); } else o.push(p); } return o; };
const rel = (l) => l.map((x) => path.relative(D, x).replace(/\\/g, '/') + (x.endsWith(path.sep) ? '/' : ''));
const LP = (p) => (WIN ? `\\\\?\\${p}` : p);
let ctx; let page; const profile = path.join(T, 'profil');
async function open(first) {
  if (first) { // Autorisation « à chaque visite » déjà donnée pour ce seul dossier d'essai, comme après l'accord de l'utilisateur.
    const o = 'http://localhost:8140,*'; const t = String((Date.now() + 11644473600000) * 1000); fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
    fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ profile: { content_settings: { exceptions: { file_system_access_chooser_data: { [o]: { last_modified: t, setting: { 'chosen-objects': [{ path: D, 'display-name': '9 - Projets', 'is-directory': true, readable: true, writable: true }] } } }, file_system_access_extended_permission: { [o]: { last_modified: t, setting: 1 } } } } } }));
  }
  ctx = await chromium.launchPersistentContext(profile, { headless: !WIN, channel: process.env.CANAL || 'chromium', serviceWorkers: 'block', viewport: { width: 1200, height: 900 } });
  page = ctx.pages()[0]; page.on('console', (m) => { if (m.type() === 'warning' || m.type() === 'error') console.log('   [app]', m.text().slice(0, 200)); });
  await page.addInitScript(() => { window.showDirectoryPicker = async () => { await window.vrai.requestPermission({ mode: 'readwrite' }); return window.vrai; }; });
  await page.goto('http://localhost:8140/#/settings'); await sleep(500);
  if (!first) return;
  await page.evaluate(() => { for (const t of ['dragenter', 'dragover']) document.addEventListener(t, (e) => e.preventDefault()); document.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); console.warn('lâcher', e.dataTransfer.items.length); e.dataTransfer.items[0].getAsFileSystemHandle().then((h) => { console.warn('poignée', String(h)); window.vrai = h; }, (x) => console.error('drop', x)); }); });
  const cdp = await ctx.newCDPSession(page);
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, x: 600, y: 400, data: { items: [], files: [D], dragOperationsMask: 1 } });
  await page.waitForFunction(() => window.vrai, null, { timeout: 5000 });
}
// Clique pour de vrai dans la bulle d'autorisation de Chrome ou Edge.
const bubble = () => { if (WIN) console.log('   bulle :', execSync(`powershell -NoProfile -File "${path.join(__dirname, 'ui.ps1')}"`, { encoding: 'utf8' }).split(/\r?\n/).filter((x) => /CLIC|FENETRE|Allow|Save|Restore/.test(x)).join(' ')); };
const allow = async () => {
  const b = page.getByRole('button', { name: 'Autoriser à nouveau' }); await b.or(page.getByRole('button', { name: 'Tout réécrire maintenant' })).first().waitFor({ timeout: 10000 });
  for (let i = 0; i < 3 && await b.count(); i++) { console.log('   nouvelle autorisation demandée'); await page.bringToFront(); await b.click(); await sleep(1200); if (i === 0 && WIN && !fs.existsSync('ecran.png')) execSync(`powershell -NoProfile -File "${path.join(__dirname, 'ecran.ps1')}"`); bubble(); await sleep(1000); }
};
const go = () => page.evaluate(async () => { const a = await import('/js/archive.js'); for (let i = 0; i < 150; i++) { const r = await a.archiveNow(); const t = document.querySelector('.sync-state:not(:empty)')?.textContent || ''; if (r || ((await a.summary()).level && !/pause/.test(t))) return [r, (await a.summary()).text, document.querySelector('.sync-state:not(:empty)')?.textContent]; await new Promise((x) => setTimeout(x, 200)); } });
const up = (n) => page.evaluate(async (n) => { const s = await import('/js/store.js'); const p = (await s.listProjects()).find((x) => x.name === n); await s.promoteProject(p.id); }, n);
const dirOf = (n) => fs.readdirSync(path.join(D, 'Projets')).filter((x) => x.endsWith(` - ${n}`));
const perso = new Map(); // empreinte -> nom
function put(p, data) { const f = path.join(D, 'Projets', p); fs.mkdirSync(LP(path.dirname(f)), { recursive: true }); fs.writeFileSync(LP(f), data); perso.set(sha(LP(f)), path.basename(p)); return f; }
function check(tag, dups = false) {
  const all = walk(LP(D)).filter((x) => !x.endsWith(path.sep)); const seen = new Map(); for (const f of all) { const h = sha(f); seen.set(h, [...(seen.get(h) || []), f]); }
  const lost = [...perso].filter(([h]) => !seen.has(h)).map(([, n]) => n); const twice = [...perso].filter(([h]) => seen.get(h)?.length > 1).map(([, n]) => n);
  ok(`${tag} : aucun document perdu`, !lost.length, lost.join()); if (!dups) ok(`${tag} : aucun doublon`, !twice.length, twice.join());
  const junk = all.filter((f) => /\.crswap$/.test(f) || (!fs.statSync(f).size && !/vide\.txt$/.test(f))); ok(`${tag} : aucun fichier vide ou temporaire en trop`, !junk.length, junk.map((x) => path.basename(x)).join());
}
const lock = async (f, share) => { if (!WIN) return () => {}; const c = spawn('powershell', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${f.replace(/'/g, "''")}','Open','ReadWrite','${share}'); 'pris'; Start-Sleep 600`]); await new Promise((r, j) => { c.stdout.on('data', r); c.stderr.on('data', (x) => j(new Error(String(x)))); }); return async () => { c.kill(); await sleep(800); }; };
const kill = () => { try { execSync(WIN ? `taskkill /F /T /IM ${process.env.CANAL === 'msedge' ? 'msedge' : 'chrome'}.exe` : `pkill -9 -f -- "--user-data-dir=${profile}"`, { stdio: 'ignore' }); } catch { /* déjà mort */ } };
function fin() {
  const bad = results.filter(([c]) => !c); console.log(`\n${results.length - bad.length}/${results.length} vérifications réussies`); for (const [, n] of bad) console.log('ECHEC', n); process.exit(bad.length ? 1 : 0);
}
(async () => {
  console.log(os.version?.(), os.release()); await open(true);
  await page.evaluate(async () => { const s = await import('/js/store.js'); const B = s.newBlock; for (const n of ['Été à la mer', 'Cuisine']) { const q = await s.createProject({ name: n, state: 'encours', categories: [{ id: 'c', name: 'Devis & plans' }] }); await s.createNote({ title: `Plan ${n}`, projectId: q.id, role: 'main', blocks: [B('text', { text: 'x' })] }); await s.createNote({ title: `Artisan ${n}`, projectId: q.id, categoryId: 'c', blocks: [B('text', { text: n })] }); await s.createTask({ title: 't', projectId: q.id, due: '2027-01-05' }); await new Promise((r) => setTimeout(r, 5)); } });
  await page.getByRole('button', { name: 'Choisir le dossier…' }).click(); await sleep(1000); bubble(); await sleep(2500); console.log(await go()); console.log(rel(walk(D)).join('\n'));
  const E = `1 - Cuisine`; const F = `2 - Été à la mer`; ok('création', fs.existsSync(path.join(D, 'Projets', E, 'Cuisine.xlsx')) && fs.existsSync(path.join(D, 'Projets', F)));
  // 1. documents personnels variés, puis échange des rangs
  put(`${E}/facture.docx`, 'facture'); put(`${E}/Devis & plans/plombier.pdf`, 'pdf'); put(`${E}/Sous dossier/encore/été à Noël – œuvre.xlsx`, 'accents'); put(`${E}/vide.txt`, ''); put(`${E}/video.mp4`, crypto.randomBytes(30e6)); put(`${E}/${'n'.repeat(120)}.docx`, 'long'); put(`${E}/programme.exe`, 'MZfaux'); put(`${E}/script.bat`, 'rem x'); put(`${E}/sans extension`, 'se'); put(`${E}/.cache`, 'point'); put(`${F}/facture.docx`, 'autre facture'); put(`${F}/photo.jpg`, 'jpg'); fs.mkdirSync(path.join(D, 'Projets', E, 'Dossier vide'));
  const ro = put(`${E}/lecture seule.docx`, 'ro'); fs.chmodSync(ro, 0o444);
  await up('Été à la mer'); console.log(await go()); check('échange'); console.log(rel(walk(D)).join('\n')); ok('échange : dossiers renommés', dirOf('Cuisine').join() === '2 - Cuisine' && dirOf('Été à la mer').join() === '1 - Été à la mer', [...dirOf('Cuisine'), ...dirOf('Été à la mer')].join());
  ok('échange : arborescence gardée', fs.existsSync(path.join(D, 'Projets/2 - Cuisine/Sous dossier/encore/été à Noël – œuvre.xlsx')) && fs.existsSync(path.join(D, 'Projets/2 - Cuisine/Dossier vide')));
  const PART = process.env.PARTIE || 'tout';
  if (PART !== 'arrets') {
  // 2. fichiers ouverts : Excel écrit par Crescent et document personnel
  for (const share of ['Read', 'None']) {
    const c = dirOf('Cuisine')[0]; const at = path.join(D, 'Projets', c); const u1 = await lock(path.join(at, 'facture.docx'), share); const u2 = await lock(path.join(at, 'Cuisine.xlsx'), share);
    await up(c.startsWith('2') ? 'Cuisine' : 'Été à la mer'); const r1 = await go(); const r2 = await go(); console.log(r1, r2);
    if (WIN) { ok(`ouvert (${share}) : signalé`, r2[0] === false, r2[2]); ok(`ouvert (${share}) : resté en place`, fs.existsSync(path.join(at, 'facture.docx'))); }
    await u1(); await u2(); console.log(await go()); check(`ouvert (${share}) puis fermé`); ok(`ouvert (${share}) puis fermé : un seul dossier`, dirOf('Cuisine').length === 1, dirOf('Cuisine').join());
  }
  // 3. raccourcis, fichier système, chemin très long
  { const c = dirOf('Cuisine')[0]; put(`${c}/raccourci.lnk`, 'faux lnk'); put(`${c}/site.url`, '[InternetShortcut]\nURL=http://x'); put(`${c}/desktop.ini`, '[x]'); put(`${c}/${'a'.repeat(100)}/${'b'.repeat(100)}/profond.docx`, 'profond');
    await up(c.startsWith('2') ? 'Cuisine' : 'Été à la mer'); console.log(await go()); check('raccourcis'); console.log(rel(walk(LP(D)).map((x) => x.replace('\\\\?\\', ''))).filter((x) => /lnk|url|ini|profond/.test(x)).join('\n')); console.log(dirOf('Cuisine'));
    for (const d of dirOf('Cuisine')) for (const n of ['raccourci.lnk', 'site.url', 'desktop.ini']) { const f = path.join(D, 'Projets', d, n); if (fs.existsSync(f)) { perso.delete(sha(f)); fs.unlinkSync(f); } }
    for (const d of dirOf('Cuisine')) fs.rmSync(LP(path.join(D, 'Projets', d, 'a'.repeat(100))), { recursive: true, force: true }); for (const [h, n] of perso) if (n === 'profond.docx') perso.delete(h);
    console.log(await go()); ok('raccourcis retirés : un seul dossier', dirOf('Cuisine').length === 1, dirOf('Cuisine').join()); }
  }
  if (PART === 'ouverts') { await ctx.close(); return fin(); }
  // 4. arrêts brutaux pendant le déplacement
  for (let i = 0; i < 12; i++) put(`${dirOf('Cuisine')[0]}/gros ${i}.bin`, crypto.randomBytes(12e6));
  let cut = 0;
  for (const ms of [5, 40, 90, 150, 220, 300, 400, 550, 750, 1000]) {
    const c = dirOf('Cuisine')[0]; await up(c.startsWith('2') ? 'Cuisine' : 'Été à la mer'); page.evaluate(async () => { (await import('/js/archive.js')).archiveNow(); }).catch(() => {}); await sleep(ms); kill(); await sleep(600);
    if (dirOf('Cuisine').length > 1) cut += 1; const all = new Set(walk(D).filter((x) => !x.endsWith(path.sep)).map(sha)); ok(`arrêt à ${ms} ms : rien de perdu`, [...perso.keys()].every((h) => all.has(h)));
    await ctx.close().catch(() => {}); await open(false); await allow(); const r = await go(); if (!r?.[0]) console.log(r);
    check(`reprise après ${ms} ms`); const l = rel(walk(D)); ok(`reprise après ${ms} ms : dossiers propres`, dirOf('Cuisine').length === 1 && dirOf('Été à la mer').length === 1 && !l.some((x) => /\(\d\)/.test(x)), [...dirOf('Cuisine'), ...l.filter((x) => /\(\d\)/.test(x))].join());
  }
  ok('des arrêts ont bien coupé un déplacement en cours', cut > 0, `${cut}/10`);
  if (WIN) { // marque « fichier venu d'Internet » et date de modification après un déplacement
    const c = dirOf('Cuisine')[0]; for (const n of ['facture.docx', 'Cuisine.xlsx', 'programme.exe', 'script.bat']) { const f = path.join(D, 'Projets', c, n); let z = 'aucune'; try { z = fs.readFileSync(`${f}:Zone.Identifier`, 'utf8').replace(/\r?\n/g, ' '); } catch { /* pas de marque */ } console.log('marque Internet', n, ':', z, fs.statSync(f).mtime.toISOString()); }
  }
  await ctx.close(); fin();
})().catch((e) => { console.error(e); kill(); process.exit(2); });
