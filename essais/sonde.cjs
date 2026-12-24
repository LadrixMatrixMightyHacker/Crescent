const { chromium } = require('playwright-core'); const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>sonde</title><body style="height:900px">hi'); }).listen(8141);
(async () => {
  for (const [channel, headless] of [['chrome', true], ['chrome', false], ['msedge', false], ['chromium', true], ['chromium', false]]) {
    try {
      const T = fs.mkdtempSync(path.join(os.homedir(), 'Documents', 'sonde-')); const D = path.join(T, 'd'); const prof = path.join(T, 'prof'); fs.mkdirSync(D); fs.mkdirSync(path.join(prof, 'Default'), { recursive: true });
      const o = 'http://localhost:8141,*'; const t = String((Date.now() + 11644473600000) * 1000); const file = path.join(prof, 'Default', 'Preferences');
      fs.writeFileSync(file, JSON.stringify({ profile: { content_settings: { exceptions: { file_system_access_chooser_data: { [o]: { last_modified: t, setting: { 'chosen-objects': [{ path: D, 'display-name': 'd', 'is-directory': true, readable: true, writable: true }] } } }, file_system_access_extended_permission: { [o]: { last_modified: t, setting: 1 } } } } } }));
      const c = await chromium.launchPersistentContext(prof, { channel, headless }); const p = c.pages()[0]; await p.goto('http://localhost:8141/');
      await p.evaluate(() => { window.log = []; document.addEventListener('dragover', (e) => e.preventDefault()); document.addEventListener('drop', (e) => { e.preventDefault(); e.dataTransfer.items[0].getAsFileSystemHandle().then(async (x) => { window.h = x; log.push(await x.queryPermission({ mode: 'read' }), await x.queryPermission({ mode: 'readwrite' })); }); }); document.addEventListener('click', async () => { log.push('demande'); try { log.push(await h.requestPermission({ mode: 'readwrite' })); } catch (e) { log.push(String(e)); } }); });
      const s = await c.newCDPSession(p); for (const type of ['dragEnter', 'dragOver', 'drop']) await s.send('Input.dispatchDragEvent', { type, x: 100, y: 100, data: { items: [], files: [D], dragOperationsMask: 1 } });
      await p.waitForTimeout(800); await p.mouse.click(50, 50); await p.waitForTimeout(1500); console.log('SONDE', channel, headless, c.browser()?.version(), await p.evaluate(() => navigator.userAgent), JSON.stringify(await p.evaluate(() => log)));
      if (!headless) { const { execFileSync } = require('child_process'); console.log(execFileSync('powershell', ['-NoProfile', '-File', path.join(__dirname, 'ui.ps1')], { encoding: 'utf8' })); console.log('APRES', JSON.stringify(await p.evaluate(() => log))); }
      await c.close(); const e = JSON.parse(fs.readFileSync(file)).profile?.content_settings?.exceptions || {}; console.log('PREFS', JSON.stringify(e.file_system_access_chooser_data), JSON.stringify(e.file_system_access_extended_permission));
    } catch (e) { console.log('SONDE', channel, headless, String(e).slice(0, 400)); }
  }
  process.exit(0);
})();
