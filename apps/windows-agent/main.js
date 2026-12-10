const path = require('path');
const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, shell, dialog, screen } = require('electron');
const { pathToFileURL } = require('url');
const fs = require('fs');
const log = (m) => { try { fs.appendFileSync(path.join(app.getPath('userData'), 'log.txt'), new Date().toISOString() + ' ' + m + '\n'); } catch {} };
process.on('uncaughtException', (e) => { log('ERR ' + (e.stack || e)); dialog.showErrorBox('CallRadar error', String(e.stack || e)); });
process.on('unhandledRejection', (e) => { log('REJ ' + (e && e.stack || e)); dialog.showErrorBox('CallRadar error', String(e && e.stack || e)); });
// Only one CallRadar at a time: a newly started copy makes the running copy close, then takes over.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  log('another copy is running; asking it to close');
  if (process.argv.includes('--retried')) app.exit(0);
  else setTimeout(() => { app.relaunch({ args: process.argv.slice(1).concat('--retried') }); app.exit(0); }, 2500);
} else app.on('second-instance', () => { log('a newer copy started; closing this one'); app.exit(0); });
const makeStore = require('./store');
const cloud = require('./cloud-sync');
const crypto = require('crypto');
const dismissed = new Map(); // callId:at -> stage the user closed; window stays closed until the next stage
let L, B, store, settingsStore, outboxStore, settings = {}, calls = [], tray, alertWin, calWin;
const state = { get calls() { return calls; }, set calls(v) { calls = v; }, outbox: [] };
let cloudStatus = { lastSync: 0, error: '', offline: false }, syncing = false, syncTimer = null;
const DEFAULTS = { cloudUrl: 'https://callradar.tracey-greene.workers.dev', cloudToken: '', snoozeMinutes: 5, launchAtLogin: false, soundEnabled: true,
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
const sid = (x) => String(x);
const cloudOn = () => !!settings.cloudToken;
function enqueue(ops) { if (!cloudOn() || !ops.length) return; state.outbox.push(...ops); outboxStore.save(state.outbox); queueSync(); }
function queueSync() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 300); }
const statusOut = () => ({ connected: cloudOn(), url: settings.cloudUrl, lastSync: cloudStatus.lastSync, pending: state.outbox.length, error: cloudStatus.error, offline: cloudStatus.offline });
async function syncNow() {
  if (!cloudOn() || syncing) return statusOut();
  syncing = true;
  try {
    const r = await cloud.sync({ url: settings.cloudUrl, token: settings.cloudToken, state, log });
    cloudStatus = { lastSync: r.ok ? Date.now() : cloudStatus.lastSync, error: r.ok ? '' : r.error, offline: !!r.offline };
    outboxStore.save(state.outbox);
    if (r.ok && r.changed) { persist(); tick(); if (calWin && !calWin.isDestroyed()) calWin.webContents.send('calls-changed'); }
  } catch (e) { log('SYNC ' + (e.stack || e)); cloudStatus = { ...cloudStatus, error: 'Sync problem', offline: true }; }
  syncing = false;
  return statusOut();
}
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
  if (!gotLock) return;
  L = require(fs.existsSync(path.join(__dirname, 'core', 'lifecycle.cjs')) ? './core/lifecycle.cjs' : '../../packages/core/lifecycle.cjs');
  B = require(fs.existsSync(path.join(__dirname, 'core', 'business-days.cjs')) ? './core/business-days.cjs' : '../../packages/calendar/business-days.cjs');
  store = makeStore(app.getPath('userData'));
  settingsStore = makeStore(app.getPath('userData'), 'settings.json', {});
  calls = store.load();
  outboxStore = makeStore(app.getPath('userData'), 'outbox.json', []);
  state.outbox = outboxStore.load();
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
  setInterval(syncNow, 15000); syncNow();
});
ipcMain.handle('calls', () => calls);
ipcMain.handle('days', () => B.upcomingBusinessDays(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone, 7));
ipcMain.handle('add-call', (_e, c) => {
  const need = ['name', 'job', 'topic', 'phone'];
  for (const k of need) if (!String(c[k] || '').trim()) return { error: 'Missing ' + k };
  if (!Number.isFinite(c.at)) return { error: 'Missing date or time' };
  if (!/\d{7,}/.test(String(c.phone).replace(/\D/g, '').padEnd(7, 'x'))) return { error: 'Phone number looks wrong' };
  const call = { id: crypto.randomUUID(), name: c.name.trim(), job: c.job.trim(), topic: c.topic.trim(), phone: c.phone.trim(), notes: (c.notes || '').trim(), at: c.at, status: 'scheduled' };
  calls.push(call); persist(); enqueue(cloud.opsFor('add', call)); tick(); return { call };
});
ipcMain.handle('update-call', (_e, id, patch) => {
  const i = calls.findIndex(c => sid(c.id) === sid(id)); if (i < 0) return { error: 'Not found' };
  const now = Date.now(); let c = calls[i];
  const ed = ['name', 'job', 'topic', 'phone', 'notes'].filter(k => k in patch);
  enqueue(cloud.opsFor(patch.action, c, patch.action === 'reschedule' ? { at: patch.at } : patch.action === 'edit' ? Object.fromEntries(ed.map(k => [k, String(patch[k]).trim()])) : {}));
  if (patch.action === 'reschedule') c = L.reschedule(c, patch.at);
  else if (patch.action === 'initiated') c = L.callInitiated(c, now);
  else if (patch.action === 'complete') c = L.complete(c, now);
  else if (patch.action === 'cancel') c = { ...c, status: 'canceled' };
  else if (patch.action === 'missed') c = { ...c, status: 'missed' };
  else if (patch.action === 'edit') c = { ...c, ...Object.fromEntries(['name', 'job', 'topic', 'phone', 'notes'].filter(k => k in patch).map(k => [k, String(patch[k]).trim()])) };
  calls[i] = c; persist(); tick(); return { call: c };
});
ipcMain.handle('delete-call', (_e, id) => { const gone = calls.find(c => sid(c.id) === sid(id)); calls = calls.filter(c => sid(c.id) !== sid(id)); persist(); if (gone) enqueue(cloud.opsFor('delete', gone)); tick(); return true; });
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
ipcMain.handle('cloud-status', () => statusOut());
ipcMain.handle('cloud-sync', () => syncNow());
ipcMain.handle('cloud-connect', async (_e, pin) => {
  try {
    const token = await cloud.login({ url: settings.cloudUrl, pin: String(pin || '') });
    const first = !cloudOn();
    settings = { ...settings, cloudToken: token }; settingsStore.save(settings);
    if (first) { calls = calls.map(c => c.test ? c : { ...c, id: sid(c.id) }); persist(); state.outbox.push(...cloud.migrationOps(calls)); outboxStore.save(state.outbox); }
    cloudStatus = { lastSync: 0, error: '', offline: false };
    return { ...(await syncNow()), ok: true };
  } catch (e) { return { ...statusOut(), ok: false, error: String(e.message || e).replace(/^Error: /, '') }; }
});
ipcMain.handle('cloud-disconnect', () => { settings = { ...settings, cloudToken: '' }; settingsStore.save(settings); state.outbox = []; outboxStore.save([]); cloudStatus = { lastSync: 0, error: '', offline: false }; return statusOut(); });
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
  if (name === 'primary') { calls[i] = a.v.stage === 'initial' ? L.acknowledge(a.c) : a.v.stage === 'imminent' ? L.acknowledgeImminent(a.c) : L.callInitiated(a.c, now);
    enqueue(cloud.opsFor(a.v.stage === 'initial' ? 'acknowledge' : a.v.stage === 'imminent' ? 'acknowledgeImminent' : 'initiated', a.c)); }
  if (name === 'snooze') { const m = arg || settings.snoozeMinutes || 5; calls[i] = L.snooze(a.c, now, m); enqueue(cloud.opsFor('snooze', a.c, { minutes: m })); }
  if (name === 'reschedule') { calls[i] = L.reschedule(a.c, arg); enqueue(cloud.opsFor('reschedule', a.c, { at: arg })); }
  if (name === 'complete') { calls[i] = L.complete(a.c, now); enqueue(cloud.opsFor('complete', a.c)); }
  if (name === 'call') shell.openExternal('tel:' + String(a.c.phone).replace(/[^\d+]/g, ''));
  persist(); tick();
});
app.on('window-all-closed', (e) => e.preventDefault()); // keep running in tray
