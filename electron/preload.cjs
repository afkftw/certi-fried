const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tansu', {
  http: (r) => ipcRenderer.invoke('http', r),
  getSecret: (k) => ipcRenderer.invoke('secret:get', k),
  setSecret: (k, v) => ipcRenderer.invoke('secret:set', k, v),
  pickFolder: () => ipcRenderer.invoke('folder:pick'),
  folder: () => ipcRenderer.invoke('folder:get'),
  trust: {
    accept: (host, fingerprint) => ipcRenderer.invoke('trust:accept', host, fingerprint),
    list: () => ipcRenderer.invoke('trust:list'),
    forget: (host) => ipcRenderer.invoke('trust:forget', host),
  },
  clipper: {
    get: () => ipcRenderer.invoke('clipper:get'),
    set: (on) => ipcRenderer.invoke('clipper:set', on),
    renew: () => ipcRenderer.invoke('clipper:renew'),
  },
  /** The desktop shell puts a question to the app, such as "save this clip". */
  onAsk: (f) => { ipcRenderer.on('ask', async (_e, { id, type, data }) => {
    let r; try { r = { ok: await f(type, data) }; } catch (e) { r = { error: String(e?.message ?? e) }; }
    void ipcRenderer.invoke('answer', id, r);
  }); },
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    listen: (f) => { ipcRenderer.on('update:state', (_e, s) => f(s)); },
  },
  fs: (op, ...args) => ipcRenderer.invoke('fs', op, args),
});
