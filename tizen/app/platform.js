/** Samsung specifics: remote keys, device info, exit and the update check. */
import { request } from '../src/http.js';

/* global tizen, webapis, __VERSION__ */
export const version = typeof __VERSION__ === 'undefined' ? 'dev' : __VERSION__;
const quiet = (fn) => { try { return fn(); } catch (e) { return undefined; } };
const isTizen = typeof tizen !== 'undefined';

export const KEYS = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 10009: 'back', 27: 'back', 8: 'erase', 32: ' ',
  415: 'play', 19: 'pause', 413: 'stop', 412: 'rw', 417: 'ff', 10252: 'playpause', 10232: 'prev', 10233: 'next', 10221: 'caption',
  179: 'playpause', // desktop preview
};
for (let i = 0; i < 10; i++) { KEYS[48 + i] = String(i); KEYS[96 + i] = String(i); }
for (let i = 65; i <= 90; i++) KEYS[i] = String.fromCharCode(i + 32);

export function registerKeys() {
  if (!isTizen) return;
  const want = ['MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop', 'MediaRewind', 'MediaFastForward', 'MediaTrackPrevious', 'MediaTrackNext', 'Caption', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
  // One by one: a remote without one of these must not lose the others.
  want.forEach((k) => quiet(() => tizen.tvinputdevice.registerKey(k)));
}

// Hooks the Windows app fills in with its own version of this file.
export const thisDevice = 'TV';
export const attach = () => {};
export const playElsewhere = () => false;
export const playerExtras = () => [];
export const extraSettings = () => [];
export const installUpdate = null;

export function exitApp() { if (isTizen) quiet(() => tizen.application.getCurrentApplication().exit()); else window.close(); }

export function deviceInfo() {
  const model = quiet(() => webapis.productinfo.getRealModel()) || quiet(() => webapis.productinfo.getModel());
  const os = quiet(() => tizen.systeminfo.getCapability('http://tizen.org/feature/platform.version'));
  const chrome = /Chrome\/(\d+)/.exec(navigator.userAgent);
  return [model || 'Browser preview', os ? 'Tizen ' + os : null, chrome ? 'Chromium ' + chrome[1] : null].filter(Boolean).join(' · ');
}

export function isNewer(a, b) {
  const x = a.split('.'), y = b.split('.');
  for (let i = 0; i < 3; i++) if ((+x[i] || 0) !== (+y[i] || 0)) return (+x[i] || 0) > (+y[i] || 0);
  return false;
}

/** Newest Samsung release on GitHub if it's newer than this one, else null. */
export async function checkUpdate() {
  const r = await request('https://api.github.com/repos/shaonirfan/sam-online-app-tv/releases?per_page=40', { timeout: 15000 });
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  let best = null;
  JSON.parse(r.data).forEach((x) => { const m = /^tizen-v([\d.]+)-/.exec(x.tag_name); if (m && !x.draft && (!best || isNewer(m[1], best))) best = m[1]; });
  return best && isNewer(best, version) ? best : null;
}
