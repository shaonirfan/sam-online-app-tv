/** Windows version of tizen/app/platform.js: keyboard, PotPlayer, updates and the extra player buttons. */
/* global sam, __VERSION__ */
import * as store from '../../tizen/src/store.js';

import { findSubtitles } from '../../tizen/src/subtitles.js';
import { closeModal, messageDialog, toast } from '../../tizen/app/ui.js';
import { sound } from './backends.js';

export const version = __VERSION__;
export const thisDevice = 'PC';

export const KEYS = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 27: 'back', 8: 'erase', 32: ' ',
  179: 'playpause', 178: 'stop', 176: 'next', 177: 'prev',
};
for (let i = 0; i < 10; i++) { KEYS[48 + i] = String(i); KEYS[96 + i] = String(i); }
for (let i = 65; i <= 90; i++) KEYS[i] = String.fromCharCode(i + 32);

export const ui = {}; // main.js: {current, back, rail, touched}
export const attach = (x) => { Object.assign(ui, x); };
export const registerKeys = () => {};
export const exitApp = () => sam.window('quit');

let info = {}, full = false;
sam.info().then((x) => { info = x; });
sam.onFullscreen((on) => { full = on; const s = ui.current && ui.current(); if (s && s.player) s.paint(); });
sam.window('isFullscreen').then((x) => { full = x; });
export const deviceInfo = () => [info.os || 'Windows', 'mpv player', pot.path ? 'PotPlayer found' : null, info.portable ? 'portable copy' : null].filter(Boolean).join(' · ');

export const isNewer = () => false;
export const checkUpdate = () => sam.update('check');
export async function installUpdate(onPart) {
  const off = sam.onDownload(onPart);
  try { return await sam.update('install'); } finally { off(); }
}

// ------------------------------------------------------------------ sound + window
Object.assign(sound, store.load('sound', {}));
export function setVolume(v) {
  sound.volume = Math.max(0, Math.min(130, Math.round(v / 5) * 5));
  if (v > 0) sound.mute = false;
  applySound();
  toast('Volume ' + sound.volume + '%', 900);
}
export function toggleMute() { sound.mute = !sound.mute; applySound(); toast(sound.mute ? 'Muted' : 'Volume ' + sound.volume + '%', 900); }
function applySound() {
  store.save('sound', sound);
  sam.mpv('set_property', 'volume', sound.volume).catch(() => {});
  sam.mpv('set_property', 'mute', sound.mute).catch(() => {});
  const s = ui.current(); if (s.player) s.paint();
}
export const toggleFullscreen = () => sam.window('fullscreen');

// ------------------------------------------------------------------ PotPlayer
export const pot = { path: null };
const findPot = () => sam.pot('find').then((p) => { pot.path = p; }, () => {});
findPot();

/** Plays the plan's current video in PotPlayer. asked: by its button; otherwise only when it's the chosen player. */
export function playElsewhere(plan, asked, after) {
  if (!asked && store.settings.player !== 'pot') return false;
  if (!pot.path) { toast("PotPlayer isn't installed. Playing here instead.", 4000); return false; }
  const it = plan.queue[plan.index];
  let off = null, last = null;
  const save = () => { if (last && last.pos >= 5000) store.saveProgress({ url: it.url, title: it.title, seriesTitle: it.seriesTitle, parentUrl: it.parentUrl, poster: it.poster, pos: last.pos, dur: last.dur, at: Date.now() }); };
  const m = messageDialog('Playing in PotPlayer', it.title + '\nYour place is saved here when you close PotPlayer.', [{ label: 'Close', icon: 'close' }]);
  const finish = () => { if (off) off(); off = null; closeModal(m); save(); after(); };
  off = sam.onPot((e) => {
    if (e.url !== it.url) return;
    if (e.closed) { finish(); return; }
    last = e; save();
  });
  (async () => {
    const sub = plan.sub || ((await findSubtitles(it.url)).filter((s) => s.lang === store.settings.subtitleLanguage || s.lang === 'und')[0] || {}).url;
    await sam.pot('play', { url: it.url, start: plan.start || 0, sub });
  })().catch((e) => { finish(); toast("Couldn't open PotPlayer: " + String(e.message).replace(/^.*Error: /, ''), 5000); });
  return true;
}

export const playerExtras = (player) => [
  pot.path ? { icon: 'external', label: 'PotPlayer', ok: () => player.hand() } : null,
  { icon: sound.mute || !sound.volume ? 'mute' : 'volume', label: '', ok: toggleMute },
  { icon: full ? 'window' : 'fullscreen', label: '', ok: toggleFullscreen },
].filter(Boolean);

export const extraSettings = (paint) => [{
  title: 'Video player: ' + (store.settings.player === 'pot' && pot.path ? 'PotPlayer' : 'Built-in'),
  sub: pot.path ? 'Built-in plays everything here; PotPlayer opens in its own window (click to change)' : "PotPlayer isn't found on this PC. Install it, or click to show where it is",
  go: async () => {
    if (!pot.path) await findPot();
    if (!pot.path) { try { pot.path = await sam.pot('choose'); } catch (e) { toast('That file is not PotPlayer', 4000); } if (!pot.path) { paint(); return; } store.setSetting('player', 'pot'); } else store.setSetting('player', store.settings.player === 'pot' ? 'app' : 'pot');
    paint();
  },
}];
