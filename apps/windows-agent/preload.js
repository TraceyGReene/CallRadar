const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  onAlert: (cb) => ipcRenderer.on('alert', (_e, data) => cb(data)),
  action: (name, arg) => ipcRenderer.invoke('action', name, arg),
  getCalls: () => ipcRenderer.invoke('calls'),
  days: () => ipcRenderer.invoke('days'),
  addCall: (c) => ipcRenderer.invoke('add-call', c),
  updateCall: (id, patch) => ipcRenderer.invoke('update-call', id, patch),
  deleteCall: (id) => ipcRenderer.invoke('delete-call', id),
  getSettings: () => ipcRenderer.invoke('settings-get'),
  setSettings: (p) => ipcRenderer.invoke('settings-set', p),
  phone: (n) => ipcRenderer.invoke('phone', n),
  getSound: () => ipcRenderer.invoke('sound-get'),
  pickSound: () => ipcRenderer.invoke('sound-pick'),
  testCall: () => ipcRenderer.invoke('test-call'),
  open: (win) => ipcRenderer.invoke('open', win),
  close: () => ipcRenderer.invoke('close-window'),
});
