const { contextBridge, ipcRenderer } = require('electron');
const on = (name) => (cb) => { const f = (_, d) => cb(d); ipcRenderer.on(name, f); return () => ipcRenderer.removeListener(name, f); };
contextBridge.exposeInMainWorld('sam', {
  mpv: (...c) => ipcRenderer.invoke('mpv', c), window: (what, v) => ipcRenderer.invoke('window', what, v),
  pot: (what, o) => ipcRenderer.invoke('pot', what, o), subtitle: (...a) => ipcRenderer.invoke('subtitle', ...a), savesub: (name, text) => ipcRenderer.invoke('savesub', name, text), screenshot: (name) => ipcRenderer.invoke('screenshot', name),
  natural: (o) => ipcRenderer.invoke('natural', o), update: (what) => ipcRenderer.invoke('update', what), info: () => ipcRenderer.invoke('info'),
  onMpv: on('mpv'), onPot: on('pot'), onDownload: on('download'), onFullscreen: on('fullscreen'), onClosing: on('closing'), onTheme: on('theme'),
});
// Set only by the tests: fake servers instead of the real ones.
if (process.env.SAM_PREVIEW) contextBridge.exposeInMainWorld('SAM_PREVIEW', JSON.parse(process.env.SAM_PREVIEW));
