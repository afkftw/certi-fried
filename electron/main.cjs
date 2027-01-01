const { app, BrowserWindow, Menu, dialog, ipcMain, net, protocol, safeStorage, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { makeFolder, CHANGED } = require('./folder.cjs');
const { setupUpdates } = require('./updates.cjs');
const { makeTrust } = require('./trust.cjs');
const { makeClipper } = require('./clipper.cjs');
const crypto = require('node:crypto');

// The app was first called Tansu. Notes written then live in that folder, so keep using it where it exists.
const oldData = path.join(app.getPath('appData'), 'Tansu');
if (process.env.TANSU_DATA) app.setPath('userData', process.env.TANSU_DATA); // used by the tests
else if (fs.existsSync(path.join(oldData, 'IndexedDB'))) app.setPath('userData', oldData);
const DIST = path.join(__dirname, '..', 'dist');
const ORIGIN = 'app://tansu';
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

const configFile = () => path.join(app.getPath('userData'), 'desktop.json');
const readConfig = () => { try { return JSON.parse(fs.readFileSync(configFile(), 'utf8')); } catch { return {}; } };
const writeConfig = (patch) => fs.writeFileSync(configFile(), JSON.stringify({ ...readConfig(), ...patch }), { mode: 0o600 });

let win;
function createWindow() {
  const { bounds } = readConfig();
  win = new BrowserWindow({
    width: 1280, height: 820, ...bounds, minWidth: 380, minHeight: 480, show: !process.env.TANSU_HIDDEN,
    title: 'Certi-Fried', icon: path.join(DIST, 'icon.png'), backgroundColor: '#f6f4ef',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, offscreen: !!process.env.TANSU_HIDDEN },
  });
  win.on('close', () => writeConfig({ bounds: win.getNormalBounds() }));
  // Links open in the user's browser; the app window never leaves the app.
  const external = (url) => { if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/')) { e.preventDefault(); external(url); } });
  win.webContents.on('context-menu', (_e, p) => {
    const items = p.dictionarySuggestions.map((s) => ({ label: s, click: () => win.webContents.replaceMisspelling(s) }));
    if (items.length) items.push({ type: 'separator' });
    if (p.isEditable) items.push({ role: 'cut' });
    if (p.isEditable || p.selectionText) items.push({ role: 'copy' });
    if (p.isEditable) items.push({ role: 'paste' });
    if (items.length) Menu.buildFromTemplate(items).popup();
  });
  win.loadURL(ORIGIN + '/index.html');
}

const handle = (name, fn) => ipcMain.handle(name, (e, ...args) => {
  if (!e.senderFrame || !e.senderFrame.url.startsWith(ORIGIN + '/')) throw new Error('Not allowed');
  return fn(...args);
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(() => {
    Menu.setApplicationMenu(process.env.TANSU_DEV ? undefined : null);
    protocol.handle('app', (req) => {
      const file = path.normalize(path.join(DIST, decodeURIComponent(new URL(req.url).pathname)));
      if (!file.startsWith(DIST + path.sep)) return new Response('', { status: 403 });
      return net.fetch(pathToFileURL(file).toString()).catch(() => new Response('', { status: 404 }));
    });
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));

    const trust = makeTrust(() => readConfig().certificates ?? {}, (certificates) => writeConfig({ certificates }));
    handle('trust:accept', (host, fingerprint) => trust.accept(String(host), String(fingerprint)));
    handle('trust:list', () => trust.list());
    handle('trust:forget', (host) => trust.forget(String(host)));
    handle('http', async (r) => {
      if (!/^https?:\/\//i.test(r.url)) return { error: 'Only http and https addresses are supported.' };
      try {
        const a = await trust.fetch(r.url, { method: r.method, headers: r.headers, body: r.body, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(60000) });
        return { status: a.status, headers: Object.fromEntries(a.headers), body: new Uint8Array(await a.arrayBuffer()) };
      } catch (e) {
        const host = new URL(r.url).host;
        const m = String(e.message);
        if (/CERT/.test(m)) return { error: `The security certificate of ${host} is not trusted by this computer.`, certificate: trust.refused(new URL(r.url).hostname) };
        if (e.name === 'TimeoutError') return { error: `${host} took too long to answer.` };
        return { error: `Could not reach ${host} (${m.replace(/^net::/, '')}).` };
      }
    });
    // The tests run without a keyring and only store made-up passwords.
    if (process.env.TANSU_HIDDEN && process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
    const sessionOnly = new Map();
    handle('secret:get', (k) => {
      if (sessionOnly.has(k)) return sessionOnly.get(k);
      const v = readConfig().secrets?.[k];
      if (!v) return '';
      try { return safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { return ''; }
    });
    handle('secret:set', (k, v) => {
      const secrets = { ...readConfig().secrets };
      sessionOnly.delete(k);
      if (v && !safeStorage.isEncryptionAvailable()) {
        // Without a keyring, keep it in memory rather than write it to disk in the clear.
        sessionOnly.set(k, String(v));
        delete secrets[k];
        writeConfig({ secrets });
        return false;
      }
      if (v) {
        secrets[k] = safeStorage.encryptString(String(v)).toString('base64');
      } else delete secrets[k];
      writeConfig({ secrets });
      return true;
    });
    handle('folder:get', () => readConfig().folder ?? null);
    handle('folder:pick', async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Choose the notes folder on your NAS', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled) return null;
      writeConfig({ folder: r.filePaths[0] });
      return r.filePaths[0];
    });
    handle('fs', async (op, args) => {
      const { folder } = readConfig();
      if (!folder) return { error: 'No folder has been chosen yet.' };
      const f = makeFolder(folder);
      if (!Object.hasOwn(f, op)) return { error: 'Unknown operation' };
      try { return { ok: await f[op](...args) }; } catch (e) {
        if (e === CHANGED) return { changed: true };
        return { error: e.code === 'ENOENT' ? `The folder ${folder} is not available. Is the NAS share mounted?` : e.message };
      }
    });
    createWindow();
    const waiting = new Map();
    const ask = (type, data) => new Promise((ok, no) => {
      if (!win || win.isDestroyed()) return no(new Error('The Certi-Fried window is closed.'));
      const id = crypto.randomUUID();
      const timer = setTimeout(() => { waiting.delete(id); no(new Error('Certi-Fried is still starting. Try again in a moment.')); }, 20000);
      waiting.set(id, (r) => { clearTimeout(timer); waiting.delete(id); if (r.error) no(new Error(r.error)); else ok(r.ok); });
      win.webContents.send('ask', { id, type, data });
    });
    handle('answer', (id, r) => waiting.get(id)?.(r));
    const clipper = makeClipper(() => readConfig().clipper, (c) => writeConfig({ clipper: c }), ask);
    handle('clipper:get', () => clipper.state());
    handle('clipper:set', (on) => clipper.set(on));
    handle('clipper:renew', () => clipper.renew());
    void clipper.start();
    const updates = setupUpdates((s) => { if (!win.isDestroyed()) win.webContents.send('update:state', s); });
    handle('update:get', () => updates.get());
    handle('update:check', () => updates.check());
    handle('update:download', () => updates.download());
    handle('update:install', () => updates.install());
  });
}
