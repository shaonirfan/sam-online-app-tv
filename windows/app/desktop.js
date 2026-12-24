/** Windows entry point: the TV app plus mouse, wheel and keyboard shortcuts. */
/* global sam */
import '../../tizen/app/main.js';
import { topModal } from '../../tizen/app/ui.js';
import { setVolume, toggleFullscreen, toggleMute, ui } from './platform.js';
import { sound } from './backends.js';

const root = document.documentElement;
root.classList.add('desktop');

/** The 1920x1080 page sits in the middle of windows with another shape. */
const centre = () => { document.body.style.left = Math.max(0, (innerWidth - 1920) / 2) + 'px'; document.body.style.top = Math.max(0, (innerHeight - 1080) / 2) + 'px'; };
addEventListener('resize', centre);
centre();

const player = () => { const s = ui.current && ui.current(); return s && s.player ? s : null; };
const up = (el, test) => { while (el && el !== document) { if (test(el)) return el; el = el.parentNode; } return null; };

/** The focusable thing under the pointer: {zone, i, stack}. */
function target(el) {
  let item = null;
  const box = up(el, (e) => { if (e.zone) return true; item = e; return false; });
  if (!box || !item) return null;
  const zone = box.zone, i = item.at != null ? item.at : zone.items.map((x) => x.el).indexOf(up(el, (e) => e.parentNode === zone.track));
  if (i < 0 || !zone.items[i]) return null;
  const s = up(box, (e) => e.stack);
  return { zone, i, stack: s && s.stack };
}
function point(t) {
  if (ui.rail.open) ui.rail.hide();
  if (t.zone.focused && t.zone.cur === t.i) return;
  const s = ui.current();
  if (!topModal() && s.pointed && t.stack) s.pointed();
  if (t.stack) t.stack.point(t.zone, t.i); else t.zone.point(t.i);
}

// ------------------------------------------------------------------ pointer
const railEl = () => document.querySelector('.rail');
let lastX = -1, lastY = -1, drag = null, clicks = 0, arrowRow = null;
document.addEventListener('mousemove', (e) => {
  if (Math.abs(e.clientX - lastX) + Math.abs(e.clientY - lastY) < 3) return;
  lastX = e.clientX; lastY = e.clientY;
  ui.touched();
  root.classList.remove('idle');
  if (!up(e.target, (x) => x.press)) railEl().classList.remove('shut'); // folded after a click until the pointer has left
  const p = player();
  if (drag) { drag(e); return; }
  if (p && !topModal()) { p.lastTouch = Date.now(); if (!p.controls && !p.error && !p.upRow) { p.focusBar = false; p.showControls(); } }
  const t = target(e.target);
  if (t && (!p || topModal() || !p.focusBar || t.zone === p.row)) { if (p && t.zone === p.row) p.focusBar = false; point(t); }
  arrows(e.target);
});
const barAt = (p, e) => { const r = p.bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (p.dur || 0); };
document.addEventListener('mousedown', (e) => {
  if (e.button === 3) { ui.back(); return; }
  const p = player();
  if (e.button !== 0 || !p || topModal() || !p.ready || !up(e.target, (x) => x === p.bar)) return;
  // Drag along the bar; the jump happens on release.
  drag = (m) => { p.scrub = barAt(p, m); p.lastTouch = Date.now(); p.paintTime(); };
  drag(e);
});
document.addEventListener('mouseup', () => {
  if (!drag) return;
  const p = player();
  drag = null; clicks = -1;
  setTimeout(() => { clicks = 0; }, 0);
  if (p && p.scrub != null) { const to = p.scrub; p.scrub = null; p.seek(to); p.showControls(); }
});
let single = 0;
document.addEventListener('click', (e) => {
  if (clicks < 0 || e.target.tagName === 'INPUT') return;
  const arrow = up(e.target, (x) => x.turn);
  if (arrow) { arrow.turn(); return; }
  const menu = up(e.target, (x) => x.press);
  if (menu) { menu.press(); railEl().classList.add('shut'); return; }
  const t = target(e.target);
  if (t) { point(t); t.zone.press(); return; }
  const m = topModal();
  if (m) { if (!up(e.target, (x) => x.classList && x.classList.contains('dialog'))) m.back(); return; }
  const p = player();
  // One click pauses, two make it full screen.
  if (p && !p.error && !p.upRow && !up(e.target, (x) => x === p.bar)) { clearTimeout(single); if (e.detail < 2) single = setTimeout(() => { p.toggle(); p.showControls(); }, 230); }
});
document.addEventListener('dblclick', (e) => { if (player() && !topModal() && !target(e.target) && !up(e.target, (x) => x.press || x === player().bar)) { clearTimeout(single); toggleFullscreen(); } });
document.addEventListener('contextmenu', (e) => e.preventDefault());

document.addEventListener('wheel', (e) => {
  ui.touched();
  const p = player(), d = e.deltaMode ? e.deltaY * 40 : e.deltaY, dx = e.deltaMode ? e.deltaX * 40 : e.deltaX;
  if (p && !topModal()) { setVolume(sound.volume + (d < 0 ? 5 : -5)); return; }
  const row = up(e.target, (x) => x.zone && x.zone.scrollBy);
  if (row && (e.shiftKey || Math.abs(dx) > Math.abs(d))) { row.zone.scrollBy(dx || d); return; }
  const s = up(e.target, (x) => x.stack) || (!topModal() && ui.current().stack && ui.current().stack.el);
  if (s && s.stack) s.stack.scrollBy(d * 2);
}, { passive: true });

/** ‹ › at the ends of the poster row under the pointer. */
const make = (side) => { const a = document.createElement('div'); a.className = 'arrow ' + side; a.innerHTML = '<svg viewBox="0 0 24 24" width="72" height="72"><path d="' + (side === 'l' ? 'M15.4 7.4L14 6l-6 6 6 6 1.4-1.4L10.8 12z' : 'M8.6 16.6L10 18l6-6-6-6-1.4 1.4L13.2 12z') + '"/></svg>'; return a; };
const L = make('l'), R = make('r');
function arrows(el) {
  const at = up(el, (x) => x.zone && x.zone.scrollBy && x.classList.contains('posters'));
  if (at === arrowRow) return;
  arrowRow = at;
  [L, R].forEach((a) => a.parentNode && a.parentNode.removeChild(a));
  if (!at) return;
  const z = at.zone, w = at.clientWidth, paint = () => { L.style.display = z.x > 0 ? '' : 'none'; R.style.display = z.x < z.track.scrollWidth + 96 - w - 1 ? '' : 'none'; };
  L.turn = () => { z.scrollBy(-w * 0.8); paint(); };
  R.turn = () => { z.scrollBy(w * 0.8); paint(); };
  at.appendChild(L); at.appendChild(R);
  paint();
}

// ------------------------------------------------------------------ keyboard
addEventListener('keydown', (e) => {
  const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  const c = e.keyCode, s = ui.current(), typing = document.activeElement && document.activeElement.tagName === 'INPUT';
  if (c === 122) { stop(); toggleFullscreen(); return; }
  if (e.altKey && c === 13) { stop(); toggleFullscreen(); return; }
  if (e.altKey && c === 37) { stop(); ui.back(); return; }
  if (e.ctrlKey && c === 70) { stop(); const r = document.querySelector('.ritem'); if (r && !topModal() && s.name && s.name !== 'folder') r.press(); return; }
  if (typing) return;
  if (e.ctrlKey || e.metaKey) { e.stopImmediatePropagation(); return; } // Ctrl+V goes to the paste handler
  if (topModal()) { if (c === 32 || c === 8) { stop(); if (c === 8) ui.back(); } return; }
  const p = player();
  if (!p) { if (c === 8 && s.name !== 'search') { stop(); ui.back(); } return; }
  if (p.error || p.upRow) return;
  const go = { 32: () => { p.toggle(); p.showControls(); }, 75: () => { p.toggle(); p.showControls(); }, 70: toggleFullscreen, 77: toggleMute, 67: () => p.subtitleMenu(), 65: () => p.audioMenu(), 78: () => p.next(), 80: () => p.prev(), 187: () => setVolume(sound.volume + 5), 107: () => setVolume(sound.volume + 5), 189: () => setVolume(sound.volume - 5), 109: () => setVolume(sound.volume - 5), 8: () => p.exit() }[c]
    // With the buttons hidden, up and down are the volume; Tab brings the buttons back.
    || (!p.controls && (c === 38 || c === 40) ? () => setVolume(sound.volume + (c === 38 ? 5 : -5)) : null)
    || (c === 9 ? () => { p.focusBar = false; p.showControls(); } : null)
    || (c === 27 && fullscreen ? () => { toggleFullscreen(); } : null);
  if (go) { stop(); go(); }
}, true);
addEventListener('paste', (e) => { const s = ui.current(); if (s.setQuery && !topModal()) s.setQuery((e.clipboardData.getData('text') || '').replace(/\s+/g, ' ').trim()); });
let fullscreen = false;
sam.onFullscreen((on) => { fullscreen = on; });
sam.window('isFullscreen').then((x) => { fullscreen = x; });

// ------------------------------------------------------------------ housekeeping
let awake = false;
setInterval(() => {
  const p = player(), playing = !!p && p.isPlaying();
  root.classList.toggle('idle', playing && !p.controls && p.scrub == null && !topModal());
  if (playing !== awake) { awake = playing; sam.window('awake', playing); }
}, 400);
sam.onClosing(() => { const p = player(); if (p) p.save(); });
