// Essai du déplacement sur un vrai disque. Usage : node essai.cjs <dossier de l'app>
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const os = require('os'); const http = require('http'); const crypto = require('crypto'); const { spawn, execSync } = require('child_process');
let APP = path.resolve(process.argv[2], '362f154'); const WIN = process.platform === 'win32'; const sleep = (t) => new Promise((r) => setTimeout(r, t));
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

const all = () => { const m = new Map(); for (const f of walk(LP(D))) if (!f.endsWith(path.sep) && !f.endsWith('.crswap')) { const h = sha(f); m.set(h, [...(m.get(h) || []), f]); } return m; };
const intact = (tag) => { const m = all(); const lost = [...perso].filter(([h]) => !m.has(h)).map(([, n]) => n); const twice = [...perso.keys()].filter((h) => m.get(h)?.length > 1).length; ok(`${tag} : rien de perdu`, !lost.length, `${lost.length} perdus, ${twice} en double pendant le déplacement ${lost.slice(0, 5)}`); return m; };
const lance = () => page.evaluate(async () => { (await import('/js/archive.js')).archiveNow(); }).catch(() => {});
const coupe = async (ms) => { lance(); await sleep(ms); kill(); await sleep(700); await ctx.close().catch(() => {}); };
const finir = async () => { for (let i = 0; i < 400; i++) { const r = await go(); if (r?.[0]) return r; await sleep(2000); } return null; };
const where = () => fs.readdirSync(path.join(D, 'Projets')).filter((x) => /Sunrise/.test(x)).join(' | ');
const N = +(process.env.NB || 1324);
(async () => {
  console.log(os.version?.()); await open(true);
  await page.evaluate(async () => { const s = await import('/js/store.js'); for (const n of ['Sunrise', 'Mist', 'Méridian']) { const q = await s.createProject({ name: n, state: 'encours', categories: [{ id: 'c', name: "Bibliothèque d'image" }] }); await s.createNote({ title: `Note ${n}`, projectId: q.id, categoryId: 'c', blocks: [s.newBlock('text', { text: n })] }); await new Promise((r) => setTimeout(r, 5)); } });
  await page.getByRole('button', { name: 'Choisir le dossier…' }).click(); await sleep(1000); bubble(); await sleep(2500); console.log(await go(), where());
  const X = `${where()}/exercises-dataset/exercises-dataset-main`; const S = where();
  put(`${S}/Annexes/a.mp4`, crypto.randomBytes(5e6)); put(`${S}/exercises.zip`, crypto.randomBytes(40e6)); put(`${S}/serveur.js`, 'srv'); put(`${X}/data/exercises.json`, crypto.randomBytes(3e6)); put(`${X}/data/exercises.schema.json`, 'schema'); put(`${X}/README.md`, 'readme');
  for (let i = 1; i <= N; i++) { const n = String(i).padStart(4, '0'); put(`${X}/images/${n}.jpg`, crypto.randomBytes(8000)); put(`${X}/videos/${n}.gif`, crypto.randomBytes(100000)); }
  const total = perso.size; console.log(total, 'documents dans', S); await ctx.close();
  let k = 0; const t0 = Date.now();
  const etape = async (v, coupes, up1) => { APP = path.resolve(process.argv[2], v); for (const ms of coupes) { await open(false); await allow(); if (up1) { await up(up1); up1 = null; } await coupe(ms); k += 1; intact(`${v} coupure ${k} (${ms} ms)`); console.log('  ', Math.round((Date.now() - t0) / 1000), 's', where()); } };
  const C = (process.env.COUPES || '1500,4000,9000').split(',').map(Number);
  await etape('139aaac', C); // passage aux dossiers numérotés avec la 1.3.12
  await etape('1d29368', C); // suite avec la 1.3.13
  await etape('1d29368', C, 'Mist'); // changement de rang alors que le déplacement n'est pas fini
  await etape('1d29368', [C[1]], 'Sunrise');
  await etape('139aaac', [C[0]], 'Méridian'); // retour à l'ancienne version, encore en cache
  await open(false); await allow(); APP = path.resolve(process.argv[2], '1d29368'); await ctx.close(); await open(false); await allow(); console.log(await finir(), Math.round((Date.now() - t0) / 1000), 's');
  const m = intact('à la fin'); ok('à la fin : aucun double', [...perso.keys()].every((h) => m.get(h)?.length === 1)); ok('à la fin : un seul dossier Sunrise', !where().includes('|'), where()); ok('à la fin : arborescence complète', fs.readdirSync(path.join(D, 'Projets', where().split(' | ')[0], 'exercises-dataset/exercises-dataset-main/images')).length === N);
  await ctx.close(); const bad = results.filter(([c]) => !c); console.log(`\n${results.length - bad.length}/${results.length} vérifications réussies`); process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); kill(); process.exit(2); });
