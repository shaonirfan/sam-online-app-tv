/** Building blocks: elements, icons, menus, dialogs, notices, posters and the virtual grid. */
import { cachedPoster, posterFor } from '../../tizen/src/catalog.js';
import { displayTitle } from '../../tizen/src/names.js';

/** h('div.cls', {props}, [children]) */
export function h(spec, props, kids) {
  if (props instanceof Node || Array.isArray(props) || typeof props === 'string') { kids = props; props = null; }
  const [tag, ...cls] = spec.split('.'), e = document.createElement(tag || 'div');
  if (cls.length) e.className = cls.join(' ');
  if (tag === 'button') e.type = 'button';
  Object.entries(props || {}).forEach(([k, v]) => {
    if (v == null || v === false) return;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'style') e.style.cssText = v; else if (k in e && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  });
  [].concat(kids == null ? [] : kids).forEach((k) => { if (k != null && k !== false) e.append(k); });
  return e;
}

const ICONS = {
  home: 'M3 9.5 10 4l7 5.5V16a1 1 0 0 1-1 1h-3.5v-5h-5v5H4a1 1 0 0 1-1-1z', film: 'M3 4h14v12H3zM6.5 4v12M13.5 4v12M3 8h3.5M3 12h3.5M13.5 8H17M13.5 12H17', tv: 'M3 4.5h14v9.5H3zM7 17h6',
  live: 'M10 11.2a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 0 0 0 2.4zM7 13a4.2 4.2 0 0 1 0-6M13 7a4.2 4.2 0 0 1 0 6M4.7 15.3a7.5 7.5 0 0 1 0-10.6M15.3 4.7a7.5 7.5 0 0 1 0 10.6', star: 'M10 3l2.1 4.4 4.9.6-3.6 3.4.9 4.8L10 13.9l-4.3 2.3.9-4.8L3 8l4.9-.6z',
  folder: 'M2.5 5.5a1 1 0 0 1 1-1H8l1.8 2h6.7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1z', list: 'M3 5h9M3 9.5h9M3 14h5M14.5 10.5v6M11.5 13.5h6', history: 'M3.5 10a6.5 6.5 0 1 0 2-4.7L3.5 7M3.5 3.5V7H7M10 6.5V10l2.5 1.5',
  settings: 'M3 6h7M14 6h3M3 14h3M10 14h7M12 4v4M8 12v4', search: 'M9 3.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM13 13l4 4', left: 'M12 4.5 6.5 10l5.5 5.5', right: 'M8 4.5 13.5 10 8 15.5', down: 'M5 7.5 10 12.5 15 7.5', close: 'M5 5l10 10M15 5 5 15',
  grid: 'M3.5 3.5h5v5h-5zM11.5 3.5h5v5h-5zM3.5 11.5h5v5h-5zM11.5 11.5h5v5h-5z', rows: 'M3 5h14M3 10h14M3 15h14', check: 'M4 10.5 8 14.5 16 6', plus: 'M10 4v12M4 10h12', more: 'M4.5 10h.01M10 10h.01M15.5 10h.01',
  external: 'M11.5 3.5h5v5M16.5 3.5l-7 7M8 5H4.5a1 1 0 0 0-1 1v9.5a1 1 0 0 0 1 1H14a1 1 0 0 0 1-1V12', refresh: 'M16 10a6 6 0 1 1-1.8-4.3L16 7.5M16 3.5v4h-4', download: 'M10 3.5v9M6 9l4 4 4-4M4 16.5h12',
  play: '!M6 3.8v12.4a.6.6 0 0 0 .9.5l10-6.2a.6.6 0 0 0 0-1l-10-6.2a.6.6 0 0 0-.9.5z', pause: '!M5.5 3.5h3v13h-3zM11.5 3.5h3v13h-3z',
  prev: '!M4.5 4h1.8v12H4.5zM15.5 4.6v10.8a.5.5 0 0 1-.8.4l-7.1-5.4a.5.5 0 0 1 0-.8l7.1-5.4a.5.5 0 0 1 .8.4z', next: '!M13.7 4h1.8v12h-1.8zM4.5 4.6v10.8a.5.5 0 0 0 .8.4l7.1-5.4a.5.5 0 0 0 0-.8L5.3 4.2a.5.5 0 0 0-.8.4z',
  volume: 'M3 8v4h3l4 3.5v-11L6 8zM13 7.5a3.5 3.5 0 0 1 0 5M15.2 5a7 7 0 0 1 0 10', mute: 'M3 8v4h3l4 3.5v-11L6 8zM13.5 8l4 4M17.5 8l-4 4', cc: 'M2.5 4.5h15v11h-15zM8.5 8.7a1.9 1.9 0 1 0 0 2.6M14.5 8.7a1.9 1.9 0 1 0 0 2.6',
  audio: 'M7.5 14.5V5l8-1.5V13M7.5 14.5a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0zM15.5 13a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z', adjust: 'M3 6h9.2M15.8 6H17M3 14h1.2M7.8 14H17M14 4.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6zM6 12.2a1.8 1.8 0 1 1 0 3.6 1.8 1.8 0 0 1 0-3.6z',
  full: 'M3.5 7.5v-4h4M12.5 3.5h4v4M16.5 12.5v4h-4M7.5 16.5h-4v-4', unfull: 'M7.5 3.5v4h-4M16.5 7.5h-4v-4M12.5 16.5v-4h4M3.5 12.5h4v4', pin: 'M7 3.5h6M8 3.5v5l-2.5 3h9L12 8.5v-5M10 11.5V17', queue: 'M3 5h14M3 10h8M3 15h8M14 9.5v6l4-3z', server: 'M3 4h14v5H3zM3 11h14v5H3zM6 6.5h.01M6 13.5h.01',
};
export function icon(name, size) {
  const d = ICONS[name], solid = d[0] === '!', s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  Object.entries({ viewBox: '0 0 20 20', width: size || 18, height: size || 18, class: solid ? 'ic solid' : 'ic', 'aria-hidden': 'true' }).forEach(([k, v]) => s.setAttribute(k, v));
  p.setAttribute('d', solid ? d.slice(1) : d);
  s.append(p);
  return s;
}
export const button = (label, ic, go, cls) => h('button.btn' + (cls ? '.' + cls : ''), { onclick: go }, [ic && icon(ic, 16), label]);
export const iconButton = (ic, title, go, cls) => h('button.ib' + (cls ? '.' + cls : ''), { title, 'aria-label': title, onclick: go }, icon(ic));

export function clock(ms) {
  const t = Math.max(0, Math.floor((ms || 0) / 1000)), p = (n) => String(n).padStart(2, '0'), hr = Math.floor(t / 3600);
  return (hr ? hr + ':' + p(Math.floor(t / 60) % 60) : Math.floor(t / 60)) + ':' + p(t % 60);
}
export const number = (n) => n.toLocaleString('en-US');

// ------------------------------------------------------------------ notices
let noticeTimer = 0;
export function notice(text, ms, action) {
  const n = document.getElementById('notice');
  n.replaceChildren(h('span', text), ...(action ? [h('button', { onclick: () => { n.className = ''; action.go(); } }, action.label)] : []));
  n.className = 'show';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { n.className = ''; }, ms || 3000);
}
/** Electron wraps errors from the other side in a long prefix. */
export const reason = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '[^']*': (\w*Error: )?/, '');

// ------------------------------------------------------------------ menus
let menuEl = null, menuBack = null;
export const menuOpen = () => !!menuEl;
export function closeMenu() { if (!menuEl) return; menuEl.remove(); menuEl = null; if (menuBack && menuBack.isConnected) menuBack.focus({ preventScroll: true }); }
/** items: {label, go, checked, note, disabled} or '-'. at: an element (opens below / above it) or {x, y}. */
export function menu(at, items) {
  const same = menuEl && menuEl.owner === at;
  closeMenu();
  if (same) return;
  menuBack = document.activeElement;
  const checks = items.some((i) => i && i.checked != null);
  const m = menuEl = h('div.menu', { role: 'menu' }, items.filter(Boolean).map((i) => (i === '-' ? h('hr') : h('button.mi', { role: 'menuitem', disabled: !!i.disabled, onclick: () => { closeMenu(); i.go(); } }, [checks && h('span.tick', i.checked ? icon('check', 14) : ''), h('span.ml', i.label), i.note && h('span.mn', i.note)]))));
  m.owner = at;
  document.body.append(m);
  const r = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y }, w = m.offsetWidth, hh = m.offsetHeight;
  const below = r.bottom + 4 + hh <= innerHeight - 8 || r.top < hh + 12;
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px';
  m.style.top = Math.max(8, below ? Math.min(r.bottom + 4, innerHeight - hh - 8) : r.top - hh - 4) + 'px';
  const on = m.querySelector('.tick .ic');
  (on ? on.closest('.mi') : m.querySelector('.mi:not(:disabled)') || m).focus();
  m.addEventListener('keydown', (e) => {
    const all = [...m.querySelectorAll('.mi:not(:disabled)')], i = all.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus(); }
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); }
    e.stopPropagation();
  });
}
document.addEventListener('pointerdown', (e) => { if (menuEl && !menuEl.contains(e.target) && !(menuEl.owner instanceof Element && menuEl.owner.contains(e.target))) closeMenu(); }, true);
addEventListener('blur', () => closeMenu());
addEventListener('resize', () => closeMenu());

/** A button that shows the chosen option and opens the list. options: [[value, label, note]] */
export function picker(label, options, value, change) {
  const text = h('span'), b = h('button.pick', { 'aria-haspopup': 'menu' }, [label && h('span.pl', label), text, icon('down', 12)]);
  const set = (v) => { value = v; text.textContent = (options.find((o) => o[0] === v) || options[0])[1]; };
  b.addEventListener('click', () => menu(b, options.map(([v, l, note]) => ({ label: l, note, checked: v === value, go: () => { set(v); change(v); } }))));
  b.setOptions = (o, v) => { options = o; set(v); };
  set(value);
  return b;
}

// ------------------------------------------------------------------ dialogs
export function dialog(title, body, buttons, closed) {
  const back = document.activeElement, d = h('dialog.dlg', [h('h2', title), h('div.dbody', body), buttons && buttons.length ? h('div.dbtns', buttons) : null]);
  document.body.append(d);
  d.addEventListener('close', () => { d.remove(); if (closed) closed(); if (back && back.isConnected) back.focus({ preventScroll: true }); });
  d.addEventListener('keydown', (e) => e.stopPropagation());
  d.addEventListener('pointerdown', (e) => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } });
  d.showModal();
  return { el: d, close: () => d.close() };
}

// ------------------------------------------------------------------ posters
/** Loads a title's picture once it is on screen; without one the frame shows the title. */
export function poster(item, cls) {
  const box = h('div.poster' + (cls ? '.' + cls : ''), h('span', displayTitle(item.title)));
  const show = (src) => {
    if (!src) return;
    const i = h('img', { alt: '', decoding: 'async', draggable: 'false' });
    i.onload = () => { box.classList.add('has'); box.append(i); };
    i.src = src;
  };
  const known = item.poster || cachedPoster(item.url);
  if (known) show(known); else setTimeout(() => { if (box.isConnected) posterFor(item.url).then((p) => { if (box.isConnected) show(p); }, () => {}); }, 160);
  return box;
}

// ------------------------------------------------------------------ virtual grid / table
/** Renders only what is visible of a long list. opt: {size() -> {min | cols, ratio?, height, gap}, render(item, i)} */
export class VGrid {
  constructor(scroller, opt) {
    this.scroller = scroller; this.opt = opt; this.items = []; this.live = new Map();
    this.el = h('div.vgrid');
    this.paint = this.paint.bind(this);
    scroller.addEventListener('scroll', this.paint, { passive: true });
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(this.el);
    this.ro.observe(scroller);
    this.el.addEventListener('keydown', (e) => this.key(e));
  }
  set(items) { this.items = items; this.clear(); this.layout(); }
  /** More items at the end; what is already shown stays. */
  more(items) { this.items = items; this.layout(); }
  clear() { this.live.forEach((e) => e.remove()); this.live.clear(); }
  layout() {
    const w = this.el.clientWidth;
    if (!w) return;
    const s = this.opt.size(), cols = s.cols || Math.max(2, Math.floor((w + s.gap) / (s.min + s.gap))), cw = (w - s.gap * (cols - 1)) / cols, rh = (s.ratio ? cw * s.ratio : 0) + s.height + s.gap, sig = [cols, cw, rh].join();
    if (sig !== this.sig) { this.clear(); this.sig = sig; }
    Object.assign(this, { cols, cw, rh, gap: s.gap });
    this.el.style.height = Math.max(0, Math.ceil(this.items.length / cols) * rh - s.gap) + 'px';
    this.paint();
  }
  above() { return this.scroller.getBoundingClientRect().top - this.el.getBoundingClientRect().top; }
  paint() {
    if (!this.cols || !this.el.isConnected) return;
    const top = this.above(), vh = this.scroller.clientHeight;
    const a = Math.max(0, Math.floor((top - 300) / this.rh)) * this.cols, z = Math.min(this.items.length, Math.ceil((top + vh + 300) / this.rh) * this.cols);
    this.live.forEach((e, i) => { if ((i < a || i >= z) && !e.contains(document.activeElement)) { e.remove(); this.live.delete(i); } });
    for (let i = a; i < z; i++) {
      if (this.live.has(i)) continue;
      const e = this.opt.render(this.items[i], i);
      e.style.cssText += ';position:absolute;width:' + this.cw + 'px;height:' + (this.rh - this.gap) + 'px;transform:translate(' + (i % this.cols) * (this.cw + this.gap) + 'px,' + Math.floor(i / this.cols) * this.rh + 'px)';
      e.dataset.i = i;
      this.live.set(i, e);
      this.el.append(e);
    }
  }
  key(e) {
    const c = e.target.closest('[data-i]'), d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -this.cols, ArrowDown: this.cols }[e.key];
    if (!c || !d || e.altKey || e.ctrlKey) return;
    e.preventDefault(); e.stopPropagation();
    const i = +c.dataset.i + d;
    if (i < 0 || i >= this.items.length) return;
    const y = Math.floor(i / this.cols) * this.rh, top = this.above(), vh = this.scroller.clientHeight;
    if (y < top + 8) this.scroller.scrollTop += y - top - 8; else if (y + this.rh > top + vh) this.scroller.scrollTop += y + this.rh - top - vh + 8;
    this.paint();
    if (this.live.get(i)) this.live.get(i).focus({ preventScroll: true });
  }
  destroy() { this.ro.disconnect(); this.scroller.removeEventListener('scroll', this.paint); }
}
