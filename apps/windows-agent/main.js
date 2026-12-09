const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, dialog } = require('electron');
const fs = require('fs');
const log = (m) => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'log.txt'), new Date().toISOString() + ' ' + m + '\n'); } catch {} };
process.on('uncaughtException', (e) => { log('ERR ' + (e.stack || e)); dialog.showErrorBox('CallRadar error', String(e.stack || e)); });
process.on('unhandledRejection', (e) => { log('REJ ' + (e && e.stack || e)); dialog.showErrorBox('CallRadar error', String(e && e.stack || e)); });
const makeStore = require('./store');
let L, store, calls = [], tray, alertWin, calWin;

function win(file, w, h, extra = {}) {
  const x = new BrowserWindow({ width: w, height: h, useContentSize: true, frame: false, resizable: false,
    backgroundColor: '#101217', show: false, webPreferences: { preload: path.join(__dirname, 'preload.js') }, ...extra });
  x.loadFile(path.join(__dirname, 'renderer', file));
  x.webContents.on('did-fail-load', (_e, c, d) => log('LOADFAIL ' + file + ' ' + c + ' ' + d));
  return x;
}
function showAlert() {
  if (!alertWin || alertWin.isDestroyed()) alertWin = win('alert.html', 760, 835, { alwaysOnTop: true });
  alertWin.setAlwaysOnTop(true, 'screen-saver');
  if (!alertWin.isVisible()) alertWin.showInactive(); // do not steal typing focus
}
function showCalendar() {
  if (!calWin || calWin.isDestroyed()) calWin = win('calendar.html', 1440, 850);
  calWin.show();
}
const persist = () => store.save(calls);
const activeCall = (now) => {
  const order = { overdue: 0, due: 1, initial: 2 };
  return calls.map(c => ({ c, v: L.view(c, now) })).filter(x => x.v.stage !== 'none')
    .sort((a, b) => order[a.v.stage] - order[b.v.stage] || a.c.at - b.c.at)[0];
};
function tick() {
  const now = Date.now(), a = activeCall(now);
  if (!a) { if (alertWin && !alertWin.isDestroyed() && alertWin.isVisible()) alertWin.hide(); return; }
  showAlert();
  alertWin.webContents.send('alert', { call: a.c, view: a.v, now });
}
app.whenReady().then(async () => {
  L = require(fs.existsSync(path.join(__dirname, 'core', 'lifecycle.cjs')) ? './core/lifecycle.cjs' : '../../packages/core/lifecycle.cjs');
  store = makeStore(app.getPath('userData'));
  calls = store.load();
  app.setLoginItemSettings({ openAtLogin: false }); // autostart only after explicit opt-in (settings screen later)
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('CallRadar');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open calendar', click: showCalendar },
    { label: 'Add test call (due in 6 min)', click: () => { calls.push({ id: Date.now(), name: 'Sarah Johnson', job: 'Senior Software Engineer', topic: 'Senior Developer opportunity', phone: '202-555-0142', at: Date.now() + 6 * 60000, status: 'scheduled' }); persist(); } },
    { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]));
  tray.on('click', showCalendar);
  log('started');
  showCalendar();
  setInterval(tick, 1000); tick();
});
ipcMain.handle('calls', () => calls);
ipcMain.handle('open', (_e, w) => { if (w === 'calendar') showCalendar(); });
ipcMain.handle('close-window', (e) => BrowserWindow.fromWebContents(e.sender)?.hide());
ipcMain.handle('action', (_e, name, arg) => {
  const now = Date.now(), a = activeCall(now); if (!a) return;
  const i = calls.indexOf(a.c);
  if (name === 'primary') calls[i] = a.v.stage === 'initial' ? L.acknowledge(a.c) : L.callInitiated(a.c, now);
  if (name === 'snooze') calls[i] = L.snooze(a.c, now, arg || 5);
  if (name === 'reschedule') calls[i] = L.reschedule(a.c, arg);
  if (name === 'complete') calls[i] = L.complete(a.c, now);
  if (name === 'call') shell.openExternal('tel:' + String(a.c.phone).replace(/[^\d+]/g, ''));
  persist(); tick();
});
app.on('window-all-closed', (e) => e.preventDefault()); // keep running in tray
