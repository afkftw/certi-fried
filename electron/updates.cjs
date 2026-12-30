// Offers new versions published on the project's GitHub Releases page. Nothing is downloaded until the user asks.
const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

function setupUpdates(send, log = () => {}) {
  let state = { state: 'none', version: app.getVersion() };
  const set = (s) => { state = { version: app.getVersion(), ...s }; send(state); };
  // Only packaged builds know where their updates come from.
  const configured = app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  if (!configured) {
    state = { state: 'unavailable', version: app.getVersion() };
    return { get: () => state, check() {}, download() {}, install() {} };
  }
  const { autoUpdater: u } = require('electron-updater');
  u.autoDownload = false;
  u.autoInstallOnAppQuit = false;
  u.logger = null;
  let next = '';
  const fail = (e) => { log(e); set({ state: 'error', next, message: /ENOTFOUND|ERR_INTERNET|ERR_NAME|ECONNREFUSED|ERR_CONNECTION/.test(String(e?.message)) ? 'Could not reach the update server.' : 'The update did not work. Try again later, or download it from GitHub.' }); };
  u.on('update-available', (i) => { next = i.version; set({ state: 'available', next }); });
  u.on('update-not-available', () => set({ state: 'latest' }));
  u.on('download-progress', (p) => set({ state: 'downloading', next, percent: Math.round(p.percent) }));
  u.on('update-downloaded', () => set({ state: 'ready', next }));
  u.on('error', fail);
  const busy = () => ['checking', 'downloading', 'ready'].includes(state.state);
  const api = {
    get: () => state,
    check() { if (!busy()) { set({ state: 'checking' }); u.checkForUpdates().catch(() => {}); } },
    download() { if (state.state === 'available' || (state.state === 'error' && next)) { set({ state: 'downloading', next, percent: 0 }); u.downloadUpdate().catch(() => {}); } },
    install() { if (state.state === 'ready') u.quitAndInstall(false, true); },
  };
  setTimeout(api.check, 5000);
  setInterval(() => { if (state.state !== 'available') api.check(); }, 6 * 3600_000);
  return api;
}
module.exports = { setupUpdates };
