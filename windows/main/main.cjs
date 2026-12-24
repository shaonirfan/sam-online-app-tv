/**
 * Two windows glued together: a normal Windows window that mpv draws the video in, and on top of it a
 * see-through one with the app's pages. While something plays the pages turn transparent, as on the TV.
 */
const { app, BaseWindow, BrowserWindow, dialog, ipcMain, nativeTheme, powerSaveBlocker, screen, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { Mpv, findMpv } = require('./mpv.cjs');
const { raise } = require('./stack.cjs');
const pot = require('./potplayer.cjs');
const update = require('./update.cjs');

if (process.env.SAM_DATA) app.setPath('userData', process.env.SAM_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
nativeTheme.themeSource = 'dark';
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let host, ui, mpv, awake = -1, newer = null;
const file = () => path.join(app.getPath('userData'), 'window.json');
const saved = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch (e) { return {}; } };
const state = {};
const remember = () => { try { fs.writeFileSync(file(), JSON.stringify(state)); } catch (e) { /* not worth stopping for */ } };
const send = (name, data) => { if (ui && !ui.isDestroyed()) ui.webContents.send(name, data); };

const onTop = () => { if (host && !host.isDestroyed()) { const id = host.getNativeWindowHandle(); if (id.length >= 8) raise(Number(id.readBigInt64LE())); } };

/** The pages are laid out for 1920x1080 and zoomed to whatever the window is. */
function fit() {
  if (!host || host.isDestroyed() || ui.isDestroyed() || host.isMinimized()) return;
  const b = host.getContentBounds();
  if (b.width < 50 || b.height < 50) return;
  ui.setBounds(b);
  onTop();
  ui.webContents.setZoomFactor(Math.max(0.25, Math.min(b.width / 1920, b.height / 1080)));
  if (!host.isFullScreen() && !host.isMaximized()) state.bounds = host.getBounds();
  state.maximized = host.isMaximized();
}

function create() {
  Object.assign(state, saved());
  const area = screen.getPrimaryDisplay().workAreaSize, w = Math.min(1440, Math.round(area.width * 0.85)), b = state.bounds;
  const visible = b && screen.getAllDisplays().some((d) => b.x < d.bounds.x + d.bounds.width - 100 && b.x + b.width > d.bounds.x + 100 && b.y >= d.bounds.y - 10 && b.y < d.bounds.y + d.bounds.height - 60);
  host = new BaseWindow({ width: w, height: Math.round(w * 9 / 16), useContentSize: true, ...(visible ? { ...b, useContentSize: false } : {}), minWidth: 800, minHeight: 480, title: 'SAM Online TV', backgroundColor: '#0B0B0F', show: false, autoHideMenuBar: true, icon: path.join(__dirname, 'icon.png') });
  host.setMenu(null);
  ui = new BrowserWindow({
    parent: host, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true, show: false, title: 'SAM Online TV',
    // Only our own bundled page runs here; it reads the media servers directly, which send no CORS headers.
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: false, backgroundThrottling: false },
  });
  ui.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ui.webContents.on('will-navigate', (e) => e.preventDefault());
  ui.webContents.on('did-finish-load', () => { fit(); ui.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}); });
  ui.webContents.on('before-input-event', (e, i) => { if ((i.control && /^[-+=0rw]$/i.test(i.key)) || (i.key === 'F5')) e.preventDefault(); });
  ui.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));
  ui.once('ready-to-show', () => {
    if (state.maximized) host.maximize();
    host.show(); fit(); ui.show(); ui.focus();
    if (state.fullscreen) host.setFullScreen(true);
    setTimeout(() => mpv.start().catch(() => {}), 1500); // ready before the first Play
  });
  ['move', 'resize', 'restore', 'show', 'maximize', 'unmaximize'].forEach((e) => host.on(e, fit));
  const full = (on) => { state.fullscreen = on; fit(); send('fullscreen', on); ui.focus(); };
  host.on('enter-full-screen', () => full(true));
  host.on('leave-full-screen', () => full(false));
  // Keys belong to the pages; wait until a press on the title bar is over, so dragging still works.
  let t = 0;
  const giveFocus = (ms) => { clearTimeout(t); t = setTimeout(() => { if (host && !host.isDestroyed() && host.isFocused()) ui.focus(); }, ms); };
  host.on('focus', () => giveFocus(250));
  host.on('will-move', () => clearTimeout(t));
  host.on('moved', () => giveFocus(30));
  host.on('close', () => { remember(); send('closing'); });
  host.on('closed', () => { host = null; app.quit(); });
  ui.on('close', (e) => { if (host) { e.preventDefault(); host.close(); } });

  const id = host.getNativeWindowHandle();
  mpv = new Mpv(findMpv(process.resourcesPath), id.length >= 8 ? id.readBigUInt64LE().toString() : String(id.readUInt32LE()), (e) => {
    if (/^(idle|start-file|file-loaded|video-reconfig|playback-restart)$/.test(e.event)) onTop();
    send('mpv', e);
  });
}

const COMMANDS = { loadfile: 1, stop: 1, seek: 1, set_property: 1, get_property: 1 };
ipcMain.handle('mpv', (_, c) => {
  if (!Array.isArray(c) || !COMMANDS[c[0]] || (c[0] === 'loadfile' && !/^https?:\/\//.test(c[1]))) throw new Error('Not allowed');
  return mpv.command(c);
});
ipcMain.handle('window', (_, what, on) => {
  if (what === 'fullscreen') host.setFullScreen(on == null ? !host.isFullScreen() : !!on);
  if (what === 'isFullscreen') return host.isFullScreen();
  if (what === 'quit') host.close();
  if (what === 'awake') {
    if (on && awake < 0) awake = powerSaveBlocker.start('prevent-display-sleep');
    if (!on && awake >= 0) { powerSaveBlocker.stop(awake); awake = -1; }
  }
  return null;
});
ipcMain.handle('info', () => ({ version: app.getVersion(), os: 'Windows ' + process.getSystemVersion(), portable: !!process.env.PORTABLE_EXECUTABLE_DIR }));

let potBusy = false;
ipcMain.handle('pot', async (_, what, o) => {
  if (what === 'find') return pot.find(state.pot);
  if (what === 'choose') {
    const r = await dialog.showOpenDialog(host, { title: 'Where is PotPlayer?', filters: [{ name: 'PotPlayer', extensions: ['exe'] }], properties: ['openFile'] });
    if (r.canceled) return null;
    if (!pot.isPot(r.filePaths[0])) throw new Error('That file is not PotPlayer');
    state.pot = r.filePaths[0]; remember();
    return state.pot;
  }
  if (what === 'play') {
    if (potBusy) throw new Error('PotPlayer is already open');
    const exe = await pot.find(state.pot);
    if (!exe) throw new Error("PotPlayer isn't installed on this computer");
    await pot.play(exe, o, (pos, dur) => send('pot', { url: o.url, pos, dur }), () => { potBusy = false; send('pot', { url: o.url, closed: true }); });
    potBusy = true;
  }
  return null;
});
ipcMain.handle('update', async (_, what) => {
  if (what === 'check') { newer = await update.check(app.getVersion()); return newer && newer.version; }
  if (!newer) return null;
  if (process.env.PORTABLE_EXECUTABLE_DIR) { shell.openExternal(newer.page); return 'page'; } // the portable copy can't replace itself
  const f = await update.download(newer, app.getPath('temp'), (p) => send('download', p));
  spawn(f, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => host.close(), 300);
  return 'installing';
});

app.on('second-instance', () => { if (host) { if (host.isMinimized()) host.restore(); host.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { if (mpv) mpv.quit(); });
app.whenReady().then(create);
