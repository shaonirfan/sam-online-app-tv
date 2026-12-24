/** DOM helpers, icons, posters, the D-pad focus engine (zones in a scrolling stack) and dialogs. */
import { limiter, request } from '../src/http.js';
import { displayTitle } from '../src/names.js';
import { cachedPoster, posterFor } from '../src/catalog.js';

export function h(tag, cls, kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  (Array.isArray(kids) ? kids : kids == null ? [] : [kids]).forEach((k) => { if (k != null) e.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k))); });
  return e;
}

// Material icons (Apache 2.0)
const ICONS = {
  play: 'M8 5v14l11-7z', pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z', next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z', prev: 'M6 6h2v12H6zm3.5 6l8.5 6V6z',
  replay: 'M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z',
  forward: 'M12 5V1l5 5-5 5V7c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6h2c0 4.42-3.58 8-8 8s-8-3.58-8-8 3.58-8 8-8z',
  search: 'M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
  home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
  grid: 'M3 3v8h8V3H3zm6 6H5V5h4v4zm-6 4v8h8v-8H3zm6 6H5v-4h4v4zm4-16v8h8V3h-8zm6 6h-4V5h4v4zm-6 4v8h8v-8h-8zm6 6h-4v-4h4v4z',
  list: 'M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-1 9h-4v4h-2v-4H9V9h4V5h2v4h4v2z',
  settings: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
  info: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z', check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  backspace: 'M22 3H7c-.69 0-1.23.35-1.59.88L0 12l5.41 8.11c.36.53.9.89 1.59.89h15c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-3 12.59L17.59 17 14 13.41 10.41 17 9 15.59 12.59 12 9 8.41 10.41 7 14 10.59 17.59 7 19 8.41 15.41 12 19 15.59z',
  space: 'M18 9v4H6V9H4v6h16V9z',
  keyboard: 'M20 5H4c-1.1 0-1.99.9-1.99 2L2 17c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm-9 3h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zm-1 2H5v-2h2v2zm0-3H5V8h2v2zm9 7H8v-2h8v2zm0-4h-2v-2h2v2zm0-3h-2V8h2v2zm3 3h-2v-2h2v2zm0-3h-2V8h2v2z',
  cc: 'M19 4H5c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1c0 .55-.45 1-1 1H7c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1c0 .55-.45 1-1 1h-3c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1h3c.55 0 1 .45 1 1v1z',
  audio: 'M12 3v9.28c-.47-.17-.97-.28-1.5-.28C8.01 12 6 14.01 6 16.5S8.01 21 10.5 21c2.31 0 4.2-1.75 4.45-4H15V6h4V3h-7z',
  error: 'M11 15h2v2h-2zm0-8h2v6h-2zm.99-5C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8z',
  refresh: 'M17.65 6.35C16.2 4.9 14.21 4 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08c-.82 2.33-3.04 4-5.65 4-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
  server: 'M20 13H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1v-6c0-.55-.45-1-1-1zM7 19c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2zM20 3H4c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h16c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1zM7 9c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z',
  volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z',
  mute: 'M3 9v6h4l5 5V4L7 9H3zm18 .4L19.6 8 17 10.6 14.4 8 13 9.4l2.6 2.6-2.6 2.6 1.4 1.4 2.6-2.6 2.6 2.6 1.4-1.4-2.6-2.6z',
  fullscreen: 'M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z',
  window: 'M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z',
  external: 'M19 19H5V5h7V3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z',
  login: 'M11 7L9.6 8.4l2.6 2.6H2v2h10.2l-2.6 2.6L11 17l5-5-5-5zm9 12h-8v2h8c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2h-8v2h8v14z',
};
export function icon(name, size) {
  const s = document.createElement('i');
  s.className = 'icon';
  s.innerHTML = '<svg viewBox="0 0 24 24" width="' + (size || 44) + '" height="' + (size || 44) + '"><path d="' + ICONS[name] + '"/></svg>';
  return s;
}

export function button(label, iconName, onClick, primary) {
  const e = h('div', 'btn' + (primary ? ' primary' : ''), [icon(iconName), h('span', '', label)]);
  return { el: e, ok: onClick };
}
export function chip(label, onClick, selected) {
  return { el: h('div', 'chip' + (selected ? ' selected' : ''), label), ok: onClick };
}

export function formatDuration(ms) {
  const t = Math.max(0, Math.floor(ms / 1000)), hh = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const p = (n) => (n < 10 ? '0' + n : '' + n);
  return hh > 0 ? hh + ':' + p(m) + ':' + p(s) : m + ':' + p(s);
}

let toastTimer = 0;
export function toast(msg, ms) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, ms || 2600);
}

// ------------------------------------------------------------------ posters
/**
 * Posters are decoded once, shrunk onto a small canvas and the original is dropped: server
 * images can be several megapixels, far too much memory for a TV when a grid holds hundreds.
 */
const cache = {};      // image url -> canvas
let cacheOrder = [];
const decode = limiter(4);
const jobs = {};

function cover(src, sw, sh, w, hgt) {
  const c = document.createElement('canvas');
  c.width = w; c.height = hgt;
  const g = c.getContext('2d'), k = Math.max(w / sw, hgt / sh);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, (w - sw * k) / 2, (hgt - sh * k) / 2, sw * k, sh * k);
  return c;
}

function fetchPoster(url) {
  if (cache[url]) return Promise.resolve(cache[url]);
  if (!jobs[url]) {
    jobs[url] = decode(async () => {
      const r = await request(url, { binary: true, timeout: 15000 });
      if (r.status < 200 || r.status > 299) throw new Error('HTTP ' + r.status);
      const bmp = await createImageBitmap(new Blob([r.data])); // decoded off the UI thread
      const c = cover(bmp, bmp.width, bmp.height, 300, 450);
      if (bmp.close) bmp.close();
      cache[url] = c;
      cacheOrder.push(url);
      if (cacheOrder.length > 90) delete cache[cacheOrder.shift()];
      return c;
    }).then((c) => { delete jobs[url]; return c; }, (e) => { delete jobs[url]; throw e; });
  }
  return jobs[url];
}
export function clearPosterMemory() { cacheOrder = []; Object.keys(cache).forEach((k) => delete cache[k]); }

function copyOf(c) {
  if (!c.parentNode) return c;
  const n = document.createElement('canvas');
  n.width = c.width; n.height = c.height;
  n.getContext('2d').drawImage(c, 0, 0);
  return n;
}

/** A poster box: placeholder with the title until the picture arrives. */
export function posterBox(cls, title) {
  const el = h('div', 'poster ' + (cls || ''), h('span', 'ph', title || ''));
  let current = null;
  return {
    el,
    set(url) {
      if (url === current) return;
      current = url;
      if (!url) return;
      fetchPoster(url).then((c) => {
        if (current !== url) return;
        const old = el.querySelector('canvas');
        if (old) el.removeChild(old);
        el.insertBefore(copyOf(c), el.firstChild);
        el.classList.add('loaded');
      }, () => { /* title placeholder stays */ });
    },
  };
}

/** Poster URL for an item: known at once if cached, otherwise looked up in its folder. */
export function resolvePoster(item, set) {
  const known = item.poster || cachedPoster(item.url);
  if (known) { item.poster = known; set(known); return; }
  posterFor(item.url).then((p) => { if (p) { item.poster = p; set(p); } }, () => {});
}

/** Dimmed, blurred, cross-fading backdrop. The blur is a tiny copy scaled up: free on slow GPUs. */
export function backdrop(cls) {
  const el = h('div', 'backdrop ' + (cls || ''));
  const shade = h('div', 'shade');
  el.appendChild(shade);
  let current = null, layer = null;
  return {
    el,
    set(url) {
      if (url === current) return;
      current = url;
      const old = layer;
      layer = null;
      if (old) { old.classList.remove('on'); setTimeout(() => old.parentNode && old.parentNode.removeChild(old), 700); }
      if (!url) return;
      fetchPoster(url).then((c) => {
        if (current !== url) return;
        const small = document.createElement('canvas'), mid = document.createElement('canvas');
        small.width = 32; small.height = 18; mid.width = 320; mid.height = 180;
        small.getContext('2d').drawImage(c, 0, 90, 300, 169, 0, 0, 32, 18);
        const g = mid.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(small, 0, 0, 320, 180);
        layer = mid;
        el.insertBefore(mid, shade);
        void mid.offsetWidth; // start the fade from 0
        mid.classList.add('on');
      }, () => {});
    },
  };
}

export function progressStrip(f) {
  const bar = h('b');
  bar.style.width = Math.round(f * 100) + '%';
  return h('div', 'strip', bar);
}

/** The 2:3 poster card used in every row and grid. */
export function posterCard(item, opt) {
  opt = opt || {};
  const name = displayTitle(item.title), box = posterBox('', name);
  const el = h('div', 'card', [box.el, h('div', 'name', name)]);
  if (opt.caption) el.appendChild(h('div', 'caption', opt.caption));
  if (opt.progress) box.el.appendChild(progressStrip(opt.progress));
  let started = false;
  return { el, near() { if (!started) { started = true; resolvePoster(item, (u) => box.set(u)); } } };
}

// ------------------------------------------------------------------ zones
const setX = (el, x) => { el.style.transform = 'translate3d(' + -x + 'px,0,0)'; };

/** One horizontal line of focusable things: buttons, chips or posters. */
export class Row {
  /** opt: {key, title, cls, pad, onFocus(item)} */
  constructor(opt) {
    this.opt = opt; this.key = opt.key; this.items = []; this.cur = 0; this.x = 0;
    this.track = h('div', 'track');
    this.el = h('div', 'row ' + (opt.cls || ''), [opt.title ? h('div', 'rowtitle', opt.title) : null, this.track]);
    this.el.zone = this; // lets a mouse find its way back (Windows)
  }
  get enabled() { return this.items.length > 0; }
  /** items: [{el, ok, play?, near?, id?, data?}]; keeps the focused id when the list changes. */
  set(items, cur) {
    const prev = this.items[this.cur], had = this.focused;
    if (had) this.blur();
    this.track.textContent = '';
    items.forEach((i) => this.track.appendChild(i.el));
    this.items = items;
    if (cur != null) this.cur = cur;
    else {
      const at = prev && prev.id ? items.map((i) => i.id).indexOf(prev.id) : -1;
      this.cur = at >= 0 ? at : Math.min(this.cur, Math.max(0, items.length - 1));
    }
    if (had && items.length) this.focus();
  }
  focus() {
    const i = this.items[this.cur];
    if (!i) return;
    this.focused = true;
    i.el.classList.add('focus');
    this.scroll();
    if (this.opt.onFocus) this.opt.onFocus(i.data);
  }
  blur() { this.focused = false; const i = this.items[this.cur]; if (i) i.el.classList.remove('focus'); }
  scroll() {
    const el = this.items[this.cur].el, pad = this.opt.pad == null ? 96 : this.opt.pad, w = this.el.clientWidth, a = el.offsetLeft, b = a + el.offsetWidth;
    const max = Math.max(0, this.track.scrollWidth + pad - w);
    if (this.cur === 0) this.x = 0;
    else if (a - this.x < pad) this.x = a - pad;
    else if (b - this.x > w - pad) this.x = b - w + pad;
    this.x = Math.max(0, Math.min(this.x, Math.max(max, 0)));
    setX(this.track, this.x);
    this.near();
  }
  /** Moves the line without moving the focus; false when it can't go further that way. */
  scrollBy(d) {
    const pad = this.opt.pad == null ? 96 : this.opt.pad, max = Math.max(0, this.track.scrollWidth + pad - this.el.clientWidth), x = Math.max(0, Math.min(max, this.x + d));
    if (Math.abs(x - this.x) < 1) return false;
    this.x = x;
    setX(this.track, x);
    this.near();
    return true;
  }
  /** Focus from a pointer: nothing scrolls under it. */
  point(i) {
    this.blur();
    this.cur = i; this.focused = true;
    this.items[i].el.classList.add('focus');
    if (this.opt.onFocus) this.opt.onFocus(this.items[i].data);
  }
  press() { this.items[this.cur].ok(); }
  /** Loads the posters on screen plus a few ahead. */
  near() {
    const w = this.el.clientWidth || 1776;
    this.items.forEach((i) => { if (i.near && i.el.offsetLeft < this.x + w * 1.4) i.near(); });
  }
  move(d) {
    const n = this.cur + d;
    if (n < 0 || n >= this.items.length) return false;
    this.blur(); this.cur = n; this.focus();
    return true;
  }
  handle(k) {
    if (k === 'left') return this.move(-1);
    if (k === 'right') return this.move(1) || !this.opt.leaveRight;
    const i = this.items[this.cur];
    if (k === 'ok' && i) { i.ok(); return true; }
    if ((k === 'play' || k === 'playpause') && i && i.play) { i.play(); return true; }
    return false;
  }
  rect() { return { y: this.el.offsetTop, h: this.el.offsetHeight }; }
}

/** A virtualised grid (or, with one column, a list): only rows near the screen exist in the DOM. */
export class Grid {
  /** opt: {key, cols, w, h, gapX, gapY, left, cls, render(item, i) -> {el, near?}, ok(item, i), play(item), onFocus} */
  constructor(opt) {
    this.opt = opt; this.key = opt.key; this.items = []; this.cur = 0; this.cells = {};
    this.el = h('div', 'vgrid ' + (opt.cls || ''));
    this.el.zone = this;
    this.top = 0; this.view = 1080;
  }
  get enabled() { return this.items.length > 0; }
  set(items, cur) {
    const prev = this.items[this.cur], had = this.focused;
    this.items = items;
    Object.keys(this.cells).forEach((i) => this.drop(i));
    const o = this.opt, rows = Math.ceil(items.length / o.cols);
    this.el.style.height = (rows ? rows * (o.h + o.gapY) - o.gapY + (o.tail || 0) : 0) + 'px';
    const at = prev && prev.url ? items.map((i) => i.url).indexOf(prev.url) : -1;
    this.cur = cur != null ? cur : at >= 0 ? at : Math.max(0, Math.min(this.cur, items.length - 1));
    this.update(this.top, this.view);
    if (had && items.length) this.focus();
  }
  refresh() { this.set(this.items, this.cur); }
  drop(i) { const c = this.cells[i]; if (c) { this.el.removeChild(c.el); delete this.cells[i]; } }
  cell(i) {
    if (this.cells[i]) return this.cells[i];
    const o = this.opt, c = o.render(this.items[i], i);
    c.el.style.left = (o.left == null ? 96 : o.left) + (i % o.cols) * (o.w + o.gapX) + 'px';
    c.el.style.top = Math.floor(i / o.cols) * (o.h + o.gapY) + 'px';
    c.el.style.width = o.w + 'px';
    c.el.at = i;
    this.el.appendChild(c.el);
    return (this.cells[i] = c);
  }
  /** Creates the rows around the visible part [top, top + view] and drops the rest. */
  update(top, view) {
    this.top = top; this.view = view;
    const o = this.opt, rh = o.h + o.gapY;
    const a = Math.max(0, Math.floor((top - rh) / rh) * o.cols), b = Math.min(this.items.length, Math.ceil((top + view + rh) / rh) * o.cols);
    Object.keys(this.cells).forEach((i) => { if ((+i < a || +i >= b) && +i !== this.cur) this.drop(i); });
    for (let i = a; i < b; i++) { const c = this.cell(i); if (c.near) c.near(); }
  }
  focus() {
    if (!this.items.length) return;
    this.focused = true;
    this.cell(this.cur).el.classList.add('focus');
    if (this.opt.onFocus) this.opt.onFocus(this.items[this.cur]);
  }
  blur() { this.focused = false; const c = this.cells[this.cur]; if (c) c.el.classList.remove('focus'); }
  point(i) { this.blur(); this.cur = i; this.focus(); }
  press() { this.opt.ok(this.items[this.cur], this.cur); }
  go(n) { this.blur(); this.cur = n; this.focus(); return true; }
  handle(k) {
    const c = this.opt.cols, n = this.items.length, i = this.cur;
    if (k === 'left') return i % c > 0 ? this.go(i - 1) : false;
    if (k === 'right') return i % c < c - 1 && i + 1 < n ? this.go(i + 1) : true;
    if (k === 'up') return i >= c ? this.go(i - c) : false;
    if (k === 'down') {
      if (i + c < n) return this.go(i + c);
      return Math.floor(i / c) < Math.floor((n - 1) / c) ? this.go(n - 1) : false;
    }
    if (k === 'ok' && n) { this.opt.ok(this.items[i], i); return true; }
    if ((k === 'play' || k === 'playpause') && this.opt.play && n) { this.opt.play(this.items[i]); return true; }
    return false;
  }
  rect() { return { y: this.el.offsetTop + Math.floor(this.cur / this.opt.cols) * (this.opt.h + this.opt.gapY), h: this.opt.h }; }
}

/** Vertical stack of zones with "pivot" scrolling: the focused row stays near the top of the screen. */
export class Stack {
  constructor(cls, lead) {
    this.content = h('div', 'content');
    this.el = h('div', 'stack ' + (cls || ''), this.content);
    this.el.stack = this;
    this.zones = []; this.zi = 0; this.y = 0; this.lead = lead || 0.12; this.active = false;
  }
  add(zone) { this.zones.push(zone); this.content.appendChild(zone.el); return zone; }
  get zone() { return this.zones[this.zi]; }
  get canFocus() { return this.zones.some((z) => z.enabled); }
  first() { for (let i = 0; i < this.zones.length; i++) if (this.zones[i].enabled) return i; return 0; }
  /** Scrolls without moving the focus (mouse wheel); the next key brings the focus back into view. */
  scrollBy(d) {
    const vh = this.el.clientHeight || 1080;
    this.free = true;
    this.y = Math.max(0, Math.min(this.y + d, Math.max(0, this.content.offsetHeight - vh)));
    this.content.style.transform = 'translate3d(0,' + -Math.round(this.y) + 'px,0)';
    this.reveal();
  }
  /** Focus from a pointer, without scrolling. row: the line itself, which may sit inside a bigger zone. */
  point(row, i) {
    const n = this.zones.map((z) => z === row || z.el.contains(row.el)).indexOf(true), z = this.zones[n];
    if (!z) return;
    if (this.zone && this.zone !== z) this.zone.blur();
    this.zi = n; this.active = true; this.free = true;
    if (z !== row) { z.focused = true; if (z.onFocus) z.onFocus(); }
    row.point(i);
  }
  focus(i) {
    this.free = false;
    if (this.zone) this.zone.blur();
    if (i != null) this.zi = i;
    if (!this.zone || !this.zone.enabled) this.zi = this.first();
    this.active = true;
    if (this.zone && this.zone.enabled) this.zone.focus();
    this.reveal();
  }
  blur() { this.active = false; if (this.zone) this.zone.blur(); }
  /** After content changed: keep focus valid and the scroll position right. */
  sync() {
    if (this.active && this.zone && !this.zone.enabled) this.focus(this.first());
    else if (this.active && this.zone && !this.zone.focused) this.zone.focus();
    this.reveal();
  }
  reveal() {
    const vh = this.el.clientHeight || 1080, z = this.zone;
    if (this.active && !this.free && z && z.enabled) {
      const r = z.rect(), off = r.y - this.y, lead = vh * this.lead;
      if (this.zi === this.first() && !(z instanceof Grid && z.cur >= z.opt.cols)) this.y = 0;
      else if (off < 0 || off + r.h > vh * 0.88) this.y = r.h >= vh - lead ? r.y : r.y - lead;
      this.y = Math.max(0, Math.min(this.y, Math.max(0, this.content.offsetHeight - vh)));
      this.content.style.transform = 'translate3d(0,' + -Math.round(this.y) + 'px,0)';
    }
    this.zones.forEach((q) => {
      const top = q.el.offsetTop - this.y;
      if (q.update) q.update(-top, vh); else if (q.near && q.enabled && top < vh * 1.5 && top > -vh) q.near();
    });
  }
  handle(k) {
    const z = this.zone;
    this.free = false;
    if (z && z.enabled && z.handle(k)) { if (z === this.zone && this.active) this.reveal(); return true; }
    if (k !== 'up' && k !== 'down') return false;
    const d = k === 'up' ? -1 : 1;
    for (let i = this.zi + d; i >= 0 && i < this.zones.length; i += d) if (this.zones[i].enabled) { this.focus(i); return true; }
    return k === 'down';
  }
}

// ------------------------------------------------------------------ dialogs
const modals = [];
export const topModal = () => modals[modals.length - 1] || null;
export function closeModal(m) {
  const i = modals.indexOf(m);
  if (i < 0) return;
  modals.splice(i, 1);
  m.el.parentNode.removeChild(m.el);
}
function openModal(body, cls, handle, onBack) {
  const m = { el: h('div', 'modal', h('div', 'dialog ' + (cls || ''), body)), handle, back: () => { closeModal(m); if (onBack) onBack(); } };
  document.getElementById('modals').appendChild(m.el);
  modals.push(m);
  return m;
}

/** D-pad list dialog. options: [{label, selected}] */
export function listDialog(title, options, onSelect, onDismiss) {
  const grid = new Grid({
    key: 'd', cols: 1, w: 960, h: 88, gapX: 0, gapY: 8, left: 0,
    render: (o) => ({ el: h('div', 'opt' + (o.selected ? ' selected' : ''), [h('span', '', o.label), o.selected ? icon('check') : null]) }),
    ok: (o, i) => { closeModal(m); onSelect(i); },
  });
  const stack = new Stack('dlgstack', 0.4);
  stack.add(grid);
  const m = openModal([h('h2', '', title), options.length ? null : h('p', '', 'Nothing to choose for this video.'), stack.el], 'list', (k) => stack.handle(k), onDismiss);
  stack.el.style.height = Math.min(720, options.length * 96) + 'px';
  const sel = options.map((o) => !!o.selected).indexOf(true);
  grid.set(options, Math.max(0, sel));
  if (options.length) stack.focus(0);
  return m;
}

/** Message with optional buttons: [{label, icon, ok, primary}]; each closes the dialog first. */
export function messageDialog(title, message, buttons, onDismiss) {
  const row = new Row({ key: 'b', cls: 'buttons', pad: 0 });
  const m = openModal([h('h2', '', title), h('p', '', message), row.el], '', (k) => row.handle(k), onDismiss);
  row.set((buttons || []).map((b) => button(b.label, b.icon, () => { closeModal(m); if (b.ok) b.ok(); }, b.primary)));
  if (row.enabled) row.focus();
  return m;
}

/** Username / password form. OK on a field opens the Samsung keyboard. */
export function formDialog(title, message, fields, actions) {
  const inputs = fields.map((f) => {
    const i = h('input');
    i.type = f.password ? 'password' : 'text';
    i.value = f.value || '';
    i.setAttribute('autocomplete', 'off');
    return i;
  });
  const status = h('p', 'status'), row = new Row({ key: 'b', cls: 'buttons', pad: 0 });
  let at = 0; // index of the focused field; fields.length = the button row
  const paint = () => {
    inputs.forEach((i, n) => i.classList.toggle('focus', n === at));
    if (at === inputs.length) row.focus(); else row.blur();
  };
  const step = (d) => { inputs.forEach((i) => i.blur()); at = Math.max(0, Math.min(inputs.length, at + d)); paint(); };
  const body = [h('h2', '', title), h('p', '', message)];
  fields.forEach((f, n) => body.push(h('label', '', f.label), inputs[n]));
  const m = openModal(body.concat([status, row.el]), 'form', (k) => {
    if (k === 'up') { step(-1); return true; }
    if (k === 'down') { step(1); return true; }
    if (at < inputs.length) { if (k === 'ok') { if (document.activeElement === inputs[at]) step(1); else inputs[at].focus(); } return true; }
    return row.handle(k);
  });
  const api = { values: () => inputs.map((i) => i.value), status: (s) => { status.textContent = s; }, close: () => { inputs.forEach((i) => i.blur()); closeModal(m); } };
  // "Done" on the Samsung keyboard moves on; "Cancel" just closes it.
  m.ime = (done) => { if (at < inputs.length) { inputs[at].blur(); if (done) step(1); } };
  row.set(actions(api).map((b) => button(b.label, b.icon, b.ok, b.primary)));
  paint();
  return m;
}

export function loading(message) {
  return h('div', 'center', [h('div', 'dots', [h('i'), h('i'), h('i')]), h('p', '', message)]);
}
