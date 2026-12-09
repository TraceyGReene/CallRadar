const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, dialog, screen } = require('electron');
const { pathToFileURL } = require('url');
const fs = require('fs');
const log = (m) => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'log.txt'), new Date().toISOString() + ' ' + m + '\n'); } catch {} };
process.on('uncaughtException', (e) => { log('ERR ' + (e.stack || e)); dialog.showErrorBox('CallRadar error', String(e.stack || e)); });
process.on('unhandledRejection', (e) => { log('REJ ' + (e && e.stack || e)); dialog.showErrorBox('CallRadar error', String(e && e.stack || e)); });
const makeStore = require('./store');
const dismissed = new Map(); // callId:at -> stage the user closed; window stays closed until the next stage
let L, B, store, settingsStore, settings = {}, calls = [], tray, alertWin, calWin;
const DEFAULTS = { snoozeMinutes: 5, launchAtLogin: false, soundEnabled: true,
  soundPath: 'C:\\Users\\TraceyGreene\\Desktop\\AI Agents\\The Private Frequency App\\Instrumentals\\They Reminisce over You (T.R.O.Y.).mp4',
  radarPath: 'C:\\Users\\TraceyGreene\\Desktop\\AI Agents\\The Private Frequency App\\Instrumentals\\sonar-radar sound effect.mp4' };
const fileInfo = (p) => ({ path: p, exists: !!p && fs.existsSync(p), url: p ? pathToFileURL(p).href : '' });
const soundInfo = () => ({ enabled: !!settings.soundEnabled, ...fileInfo(settings.soundPath), radar: fileInfo(settings.radarPath) });

function win(file, w, h, extra = {}) {
  const x = new BrowserWindow({ width: w, height: h, useContentSize: true, frame: false, resizable: false,
    backgroundColor: '#101217', show: false, webPreferences: { preload: path.join(__dirname, 'preload.js'), autoplayPolicy: 'no-user-gesture-required' }, ...extra });
  x.loadFile(path.join(__dirname, 'renderer', file));
  x.webContents.on('did-fail-load', (_e, c, d) => log('LOADFAIL ' + file + ' ' + c + ' ' + d));
  return x;
}
function showAlert() {
  if (!alertWin || alertWin.isDestroyed()) alertWin = win('alert.html', 760, 835, { alwaysOnTop: true });
  alertWin.setAlwaysOnTop(true, 'screen-saver');
  if (!alertWin.isVisible()) alertWin.showInactive(); // do not steal typing focus
}
let splashWin;
function showSplash() {
  splashWin = win('splash.html', 900, 760, { show: true });
  splashWin.once('ready-to-show', () => splashWin.show());
  splashWin.on('closed', () => { splashWin = null; showCalendar(); });
}
function showCalendar() {
  if (!calWin || calWin.isDestroyed()) { const wa = screen.getPrimaryDisplay().workAreaSize; calWin = win('calendar.html', Math.min(1440, wa.width), Math.min(850, wa.height), { resizable: true }); }
  calWin.show();
}
const persist = () => store.save(calls);
const activeCall = (now) => {
  const order = { overdue: 0, due: 1, imminent: 2, initial: 3 };
  return calls.map(c => ({ c, v: L.view(c, now) })).filter(x => x.v.stage !== 'none')
    .sort((a, b) => order[a.v.stage] - order[b.v.stage] || a.c.at - b.c.at)[0];
};
function tick() {
  const now = Date.now(), a = activeCall(now);
  if (!a || dismissed.get(a.c.id + ':' + a.c.at) === a.v.stage) { if (alertWin && !alertWin.isDestroyed()) { alertWin.webContents.send('alert-none'); if (alertWin.isVisible()) alertWin.hide(); } return; }
  showAlert();
  alertWin.webContents.send('alert', { call: a.c, view: a.v, now, sound: soundInfo() });
}
app.whenReady().then(async () => {
  L = require(fs.existsSync(path.join(__dirname, 'core', 'lifecycle.cjs')) ? './core/lifecycle.cjs' : '../../packages/core/lifecycle.cjs');
  B = require(fs.existsSync(path.join(__dirname, 'core', 'business-days.cjs')) ? './core/business-days.cjs' : '../../packages/calendar/business-days.cjs');
  store = makeStore(app.getPath('userData'));
  settingsStore = makeStore(app.getPath('userData'), 'settings.json', {});
  calls = store.load();
  settings = { ...DEFAULTS, ...settingsStore.load() };
  app.setLoginItemSettings({ openAtLogin: !!settings.launchAtLogin }); // off unless the user turns it on in Settings
  tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('CallRadar');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open calendar', click: showCalendar },
    { label: 'Add test call (due in 6 min)', click: () => { calls.push({ id: Date.now(), name: 'Sarah Johnson', job: 'Senior Software Engineer', topic: 'Senior Developer opportunity', phone: '202-555-0142', at: Date.now() + 6 * 60000, status: 'scheduled', test: true }); persist(); } },
    { type: 'separator' }, { label: 'Quit', click: () => app.quit() }]));
  tray.on('click', showCalendar);
  log('started');
  showSplash();
  setInterval(tick, 1000); tick();
});
ipcMain.handle('calls', () => calls);
ipcMain.handle('days', () => B.nextBusinessDays(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone, 6));
ipcMain.handle('add-call', (_e, c) => {
  const need = ['name', 'job', 'topic', 'phone'];
  for (const k of need) if (!String(c[k] || '').trim()) return { error: 'Missing ' + k };
  if (!Number.isFinite(c.at)) return { error: 'Missing date or time' };
  if (!/\d{7,}/.test(String(c.phone).replace(/\D/g, '').padEnd(7, 'x'))) return { error: 'Phone number looks wrong' };
  const call = { id: Date.now() + Math.floor(Math.random() * 1000), name: c.name.trim(), job: c.job.trim(), topic: c.topic.trim(), phone: c.phone.trim(), notes: (c.notes || '').trim(), at: c.at, status: 'scheduled' };
  calls.push(call); persist(); tick(); return { call };
});
ipcMain.handle('update-call', (_e, id, patch) => {
  const i = calls.findIndex(c => c.id === id); if (i < 0) return { error: 'Not found' };
  const now = Date.now(); let c = calls[i];
  if (patch.action === 'reschedule') c = L.reschedule(c, patch.at);
  else if (patch.action === 'initiated') c = L.callInitiated(c, now);
  else if (patch.action === 'complete') c = L.complete(c, now);
  else if (patch.action === 'cancel') c = { ...c, status: 'canceled' };
  else if (patch.action === 'missed') c = { ...c, status: 'missed' };
  else if (patch.action === 'edit') c = { ...c, ...Object.fromEntries(['name', 'job', 'topic', 'phone', 'notes'].filter(k => k in patch).map(k => [k, String(patch[k]).trim()])) };
  calls[i] = c; persist(); tick(); return { call: c };
});
ipcMain.handle('delete-call', (_e, id) => { calls = calls.filter(c => c.id !== id); persist(); tick(); return true; });
ipcMain.handle('settings-get', () => settings);
ipcMain.handle('sound-get', () => soundInfo());
ipcMain.handle('sound-pick', async (_e, kind) => {
  const r = await dialog.showOpenDialog(calWin, { title: kind === 'radar' ? 'Choose the radar sound' : 'Choose your alert song', properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: ['mp3', 'mp4', 'm4a', 'wav', 'aac', 'ogg', 'flac'] }] });
  if (!r.canceled && r.filePaths[0]) { settings[kind === 'radar' ? 'radarPath' : 'soundPath'] = r.filePaths[0]; settingsStore.save(settings); }
  return soundInfo();
});
ipcMain.handle('settings-set', (_e, patch) => {
  settings = { ...settings, ...patch }; settingsStore.save(settings);
  app.setLoginItemSettings({ openAtLogin: !!settings.launchAtLogin }); return settings;
});
ipcMain.handle('phone', (_e, n) => shell.openExternal('tel:' + String(n).replace(/[^\d+]/g, '')));
ipcMain.handle('test-call', (_e, secs) => { calls.push({ id: Date.now(), name: 'Sarah Johnson', job: 'Senior Software Engineer', topic: 'Senior Developer opportunity', phone: '202-555-0142', at: Date.now() + (secs || 303) * 1000, status: 'scheduled', test: true }); persist(); tick(); return true; });
ipcMain.handle('open', (_e, w) => { if (w === 'calendar') showCalendar(); });
ipcMain.handle('close-window', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w === alertWin) { const a = activeCall(Date.now()); if (a) dismissed.set(a.c.id + ':' + a.c.at, a.v.stage); }
  w?.hide();
});
ipcMain.handle('quit', () => { app.quit(); });
ipcMain.handle('splash-done', () => { if (splashWin && !splashWin.isDestroyed()) splashWin.close(); });
ipcMain.handle('minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
ipcMain.handle('action', (_e, name, arg) => {
  const now = Date.now(), a = activeCall(now); if (!a) return;
  const i = calls.indexOf(a.c);
  if (name === 'primary') calls[i] = a.v.stage === 'initial' ? L.acknowledge(a.c) : a.v.stage === 'imminent' ? L.acknowledgeImminent(a.c) : L.callInitiated(a.c, now);
  if (name === 'snooze') calls[i] = L.snooze(a.c, now, arg || settings.snoozeMinutes || 5);
  if (name === 'reschedule') calls[i] = L.reschedule(a.c, arg);
  if (name === 'complete') calls[i] = L.complete(a.c, now);
  if (name === 'call') shell.openExternal('tel:' + String(a.c.phone).replace(/[^\d+]/g, ''));
  persist(); tick();
});
app.on('window-all-closed', (e) => e.preventDefault()); // keep running in tray
