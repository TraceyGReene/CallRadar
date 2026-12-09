const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  onAlert: (cb) => ipcRenderer.on('alert', (_e, data) => cb(data)),
  action: (name, arg) => ipcRenderer.invoke('action', name, arg),
  getCalls: () => ipcRenderer.invoke('calls'),
  open: (win) => ipcRenderer.invoke('open', win),
  close: () => ipcRenderer.invoke('close-window'),
});
