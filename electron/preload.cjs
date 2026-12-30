const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tansu', {
  http: (r) => ipcRenderer.invoke('http', r),
  getSecret: (k) => ipcRenderer.invoke('secret:get', k),
  setSecret: (k, v) => ipcRenderer.invoke('secret:set', k, v),
  pickFolder: () => ipcRenderer.invoke('folder:pick'),
  folder: () => ipcRenderer.invoke('folder:get'),
  update: {
    get: () => ipcRenderer.invoke('update:get'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    install: () => ipcRenderer.invoke('update:install'),
    listen: (f) => { ipcRenderer.on('update:state', (_e, s) => f(s)); },
  },
  fs: (op, ...args) => ipcRenderer.invoke('fs', op, args),
});
