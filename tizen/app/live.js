/**
 * Live TV for the remote. On the page: groups in a line, channels below. While watching:
 *   ▲ ▼ or CH + / −  next / previous channel      OK or ◀   list of channels over the picture
 *   0-9              the channel's number          ▶        pause, favourite, sound
 */
import * as natural from '../src/natural.js';
import * as store from '../src/store.js';
import { AvplayBackend, Html5Backend, hasAvplay } from '../src/backends.js';
import { disambiguate, trackLabel } from '../src/tracks.js';
import { Grid, Row, Stack, button, chip, h, icon, listDialog, loading, progressStrip, toast, topModal } from './ui.js';
import { lastError } from './player.js';

/* global webapis */
const quiet = (fn) => { try { return fn(); } catch (e) { return undefined; } };
const hour = (t) => { const d = new Date(t), m = d.getMinutes(); return (d.getHours() % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (d.getHours() < 12 ? ' AM' : ' PM'); };
const favourites = () => store.load('channels', []);
export const isFavourite = (c) => favourites().indexOf(c.id) >= 0;
function toggleFavourite(c) {
  const l = favourites(), on = l.indexOf(c.id) < 0;
  store.save('channels', on ? l.concat(c.id) : l.filter((x) => x !== c.id));
  toast(on ? c.title + ' is now in My channels' : c.title + ' removed from My channels');
}
const part = (p) => (p && p.to > p.from ? Math.max(0, Math.min(1, (Date.now() - p.from) / (p.to - p.from))) : 0);
const logo = (c, cls) => { const i = h('img', cls || ''); i.alt = ''; i.onerror = () => { i.style.visibility = 'hidden'; }; i.src = c.poster; return i; };

const MINE = 'My channels', ALL = 'All channels';
/** Every channel with its number: its place in the site's own order. */
export async function allChannels(fresh) {
  const l = await natural.channels(fresh);
  l.channels.forEach((c, i) => { c.no = i + 1; });
  return l;
}
const groupsOf = (l) => (l.channels.some(isFavourite) ? [MINE] : []).concat(ALL, l.groups);
const inGroup = (l, g) => (g === MINE ? l.channels.filter(isFavourite) : g === ALL ? l.channels : l.channels.filter((c) => c.group === g));

export function channelCard(c) {
  const on = natural.onNow(c), f = part(on), mid = h('div', 'cmid', [h('div', 'cname', c.title), h('div', 'cnow', on ? on.title : c.sport ? 'Live sport' : c.group)]);
  if (f > 0) mid.appendChild(progressStrip(f));
  return { el: h('div', 'chan', [logo(c), mid, h('div', 'cno', [isFavourite(c) ? icon('star', 28) : null, h('span', '', c.no)])]) };
}

export class LiveScreen {
  constructor(nav) {
    this.nav = nav; this.name = 'live'; this.group = null;
    this.stack = new Stack('under', 0.1);
    this.tabs = this.stack.add(new Row({ key: 'g', cls: 'chips' }));
    this.grid = this.stack.add(new Grid({ key: 'c', cols: 3, w: 512, h: 136, gapX: 24, gapY: 24, tail: 60, render: channelCard, ok: (c) => nav.watch(c, this.group), play: (c) => nav.watch(c, this.group) }));
    this.count = h('small');
    this.note = h('div', 'center');
    this.el = h('div', 'screen live', [h('div', 'pagetitle', [h('span', '', 'Live TV'), this.count]), this.stack.el, this.note]);
  }
  say(el) { this.note.textContent = ''; this.note.style.display = el ? '' : 'none'; if (el) this.note.appendChild(el); }
  async load(fresh) {
    if (!this.list) this.say(loading('Reading the channels'));
    let l;
    try { l = await allChannels(fresh); } catch (e) {
      if (this.list) return;
      this.retry = new Row({ key: 'r', cls: 'buttons', pad: 0 });
      this.retry.set([button('Try again', 'refresh', () => { this.retry = null; this.load(true); }, true)]);
      this.say(h('div', '', [icon('error', 96), h('p', '', e.message), h('div', 'mid', this.retry.el)]));
      if (this.active) this.retry.focus();
      return;
    }
    const first = !this.list;
    this.retry = null; this.list = l;
    this.say(null);
    this.paint();
    if (first && this.active) this.stack.focus(this.stack.zones.indexOf(this.grid)); // straight to the channels
  }
  paint() {
    const names = groupsOf(this.list);
    if (names.indexOf(this.group) < 0) this.group = names[0];
    this.tabs.set(names.map((g) => Object.assign(chip(g, () => { this.group = g; this.grid.cur = 0; this.paint(); }, g === this.group), { id: g })), this.tabs.focused ? null : names.indexOf(this.group));
    const l = inGroup(this.list, this.group);
    this.count.textContent = l.length + (l.length === 1 ? ' channel' : ' channels');
    this.grid.set(l);
    this.stack.sync();
  }
  show() { this.load(); clearInterval(this.timer); this.timer = setInterval(() => { if (!document.hidden) this.load(); }, 60000); }
  hide() { clearInterval(this.timer); }
  focus() { this.active = true; if (this.retry) this.retry.focus(); else if (this.stack.canFocus) this.stack.focus(this.stack.zi); }
  blur() { this.active = false; this.stack.blur(); if (this.retry) this.retry.blur(); }
  handle(k) {
    if (this.retry) return this.retry.handle(k);
    if (!this.list) return false;
    if (k === 'chup' || k === 'chdown') { const n = groupsOf(this.list), i = n.indexOf(this.group) + (k === 'chup' ? 1 : -1); if (n[i]) { this.group = n[i]; this.grid.cur = 0; this.paint(); } return true; }
    return this.stack.handle(k);
  }
  back() { return false; }
}

/** Full screen. The queue is the chosen group, so ▲ ▼ stay among sports, or one's own channels. */
export class LivePlayer {
  constructor(list, channel, group, exit) {
    this.player = true; this.name = 'liveplayer';
    this.list = list; this.group = group && inGroup(list, group).some((c) => c.id === channel.id) ? group : ALL; this.c = channel; this.exit = exit;
    this.lost = 0; this.typed = '';
    this.banner = h('div', 'lbanner'); this.side = h('div', 'lside'); this.spinner = loading(''); this.digits = h('div', 'ldigits');
    this.opts = new Row({ key: 'o', cls: 'pbuttons', pad: 0 });
    this.menu = h('div', 'lmenu', this.opts.el);
    this.fail = h('div', 'pfail');
    this.el = h('div', 'screen player liveplayer', [this.spinner, this.menu, this.banner, this.side, this.digits, this.fail]);
  }
  get channels() { return inGroup(this.list, this.group); }

  show() {
    document.documentElement.classList.add('playing');
    if (this.backend) return;
    const cb = { ready: () => this.onReady(), buffering: (b) => this.wait(b), ended: () => this.stopped('PLAYER_ERROR_CONNECTION_FAILED'), error: (e) => this.stopped(e), subtitle: () => {} };
    this.backend = hasAvplay() ? new AvplayBackend(cb) : new Html5Backend(cb);
    this.ticker = setInterval(() => this.tick(), 1000);
    this.vis = () => { if (document.hidden) { this.away = true; this.backend.suspend(); } else if (this.away) { this.away = false; this.backend.restore(); this.tune(); } };
    document.addEventListener('visibilitychange', this.vis);
    quiet(() => webapis.appcommon.setScreenSaver(webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_OFF));
    this.zapTo(this.c, 0);
  }
  destroy() {
    this.dead = true; this.gen = -1;
    clearInterval(this.ticker); [this.zapT, this.bannerT, this.numT, this.againT].forEach(clearTimeout);
    document.removeEventListener('visibilitychange', this.vis);
    this.backend.close();
    document.documentElement.classList.remove('playing');
    quiet(() => webapis.appcommon.setScreenSaver(webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_ON));
  }

  // ---------------------------------------------------------------- tuning
  /** The banner changes at once; the picture follows when the pressing stops, so running through the channels is quick. */
  zapTo(c, wait) {
    if (this.playing && this.playing.id !== c.id) this.before = this.playing;
    this.c = c; this.lost = 0;
    this.hideFail();
    this.info(true);
    clearTimeout(this.zapT);
    this.zapT = setTimeout(() => this.tune(), wait == null ? 450 : wait);
  }
  zap(d) {
    const l = this.channels;
    if (!l.length) return;
    const i = l.map((x) => x.id).indexOf(this.c.id);
    this.zapTo(l[(i + d + l.length) % l.length]);
  }
  async tune() {
    const gen = this.gen = (this.gen || 0) + 1, c = this.playing = this.c;
    clearTimeout(this.againT);
    this.ready = false; this.still = 0; this.pausedAt = 0; this.renewAt = 0; this.openedAt = Date.now();
    this.wait(true);
    let s;
    try { s = (await natural.streams(c.url))[0]; } catch (e) { if (gen === this.gen) { if (e.code === 'DOWN') this.stopped(e.message); else this.failed(e.message); } return; }
    if (gen !== this.gen) return;
    store.save('channel', c.id);
    // A link lasts about an hour: a minute before that a new one is taken.
    const left = s.until - Date.now();
    this.renewAt = left > 62000 ? Date.now() + left - 60000 : 0;
    this.openedAt = Date.now();
    this.backend.open(s.url, 0);
  }
  onReady() { this.ready = true; this.readyAt = Date.now(); this.wait(false); this.paintMenu(); }
  wait(b) { this.spinner.style.display = b && !this.failRow ? '' : 'none'; }
  /** The stream broke off: again by itself a few times, a little later each time. */
  stopped(code) {
    if (this.dead || this.failRow) return;
    this.ready = false; this.openedAt = 0;
    lastError.text = code + ' · live ' + this.c.id;
    if (this.lost >= 4) { this.failed(/NOT_SUPPORTED|FORMAT|CODEC/i.test(code) ? "This TV can't play this channel's format." : 'This channel has stopped sending.'); return; }
    this.wait(true);
    const gen = this.gen;
    clearTimeout(this.againT);
    this.againT = setTimeout(() => { if (gen === this.gen) this.tune(); }, [300, 1500, 4000, 8000][this.lost++]);
  }
  failed(text) {
    this.ready = false; this.openedAt = 0;
    this.failRow = new Row({ key: 'f', cls: 'buttons', pad: 0 });
    this.failRow.set([button('Try again', 'refresh', () => this.zapTo(this.c, 0), true), button('Channels', 'list', () => { this.hideFail(); this.openList(); }), button('Back', 'prev', () => this.exit())]);
    this.fail.textContent = '';
    [h('h2', '', this.c.title), h('p', '', text), this.failRow.el].forEach((e) => this.fail.appendChild(e));
    this.fail.className = 'pfail show';
    this.wait(false); this.closeMenu();
    if (!this.stack) this.failRow.focus();
  }
  hideFail() { this.failRow = null; this.fail.className = 'pfail'; }

  tick() {
    if (this.dead || document.hidden) return;
    this.n = (this.n || 0) + 1;
    if (this.n % 60 === 0) allChannels().then((l) => { if (this.dead) return; this.list = l; const c = l.channels.filter((x) => x.id === this.c.id)[0]; if (c) this.c = c; if (this.banner.classList.contains('show')) this.info(); }, () => {});
    if (this.openedAt && !this.ready && Date.now() - this.openedAt > 20000) { this.stopped('PLAYER_ERROR_DID_NOT_START'); return; }
    if (!this.ready) return;
    const t = this.backend.time();
    if (this.backend.playing() && t === this.lastT) { if (++this.still > 8) { this.stopped('PLAYER_ERROR_STALLED'); return; } } else this.still = 0;
    this.lastT = t;
    if (this.lost && Date.now() - this.readyAt > 60000) this.lost = 0;
    if (this.renewAt && Date.now() > this.renewAt && this.backend.playing()) this.tune();
  }
  pause(on) {
    if (!this.ready) return;
    const was = this.backend.playing();
    if (on == null) on = was;
    if (on === !was) return;
    if (on) { this.pausedAt = Date.now(); this.backend.pause(); toast('Paused', 1500); }
    else if (Date.now() - this.pausedAt > 45000) this.tune(); // the old part is gone from the server
    else this.backend.play();
    setTimeout(() => this.paintMenu(), 150);
  }

  // ---------------------------------------------------------------- what is shown
  /** Number, logo, name, what is on now and next; goes away by itself. */
  info(brief) {
    const c = this.c, on = natural.onNow(c), next = c.next && c.next !== on && c.next.from > Date.now() ? c.next : null, mid = h('div', 'lmid', [h('div', 'lname', [h('span', '', c.title), isFavourite(c) ? icon('star', 36) : null]), h('div', 'lnow', on ? on.title : c.group)]);
    if (part(on) > 0) mid.appendChild(progressStrip(part(on)));
    mid.appendChild(h('div', 'lnext', [on && on.to ? 'Until ' + hour(on.to) : '', next ? 'Next: ' + next.title : ''].filter(Boolean).join('   ')));
    this.banner.textContent = '';
    [h('div', 'lno', c.no), logo(c), mid, h('div', 'lhint', [h('div', '', '▲▼  Channel'), h('div', '', 'OK  List'), h('div', '', '▶  Options')])].forEach((e) => this.banner.appendChild(e));
    if (this.stack) return;
    this.banner.classList.add('show');
    clearTimeout(this.bannerT);
    if (!this.menuOpen) this.bannerT = setTimeout(() => this.banner.classList.remove('show'), brief ? 5000 : 6000);
  }
  paintMenu() {
    const b = (name, label, ok, id) => ({ el: h('div', 'cbtn', [icon(name, 48), h('span', '', label)]), ok, id }), fav = isFavourite(this.c), playing = !this.ready || this.backend.playing();
    this.opts.set([b(playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', () => this.pause(), 'p'), b('star', fav ? 'Remove from My channels' : 'Add to My channels', () => { toggleFavourite(this.c); this.paintMenu(); this.info(); }, 's'),
      b('audio', 'Sound', () => this.soundMenu(), 'a'), b('list', 'Channels', () => this.openList(), 'l')].concat(this.before ? [b('replay', this.before.title, () => { this.closeMenu(); this.zapTo(this.before, 0); }, 'b')] : []));
  }
  openMenu() { this.menuOpen = true; this.paintMenu(); this.opts.cur = 0; this.menu.classList.add('show'); this.info(); this.opts.focus(); }
  closeMenu() { if (!this.menuOpen) return; this.menuOpen = false; this.opts.blur(); this.menu.classList.remove('show'); this.banner.classList.remove('show'); }
  soundMenu() {
    const t = this.ready ? this.backend.tracks().filter((x) => x.type === 'AUDIO') : [], cur = this.backend.currentAudio(), labels = disambiguate(t.map(trackLabel));
    listDialog('Sound', t.map((x, i) => ({ label: labels[i], selected: x.index === cur })), (i) => { this.backend.select('AUDIO', t[i].index); });
  }

  // ---------------------------------------------------------------- the list over the picture
  openList() {
    this.closeMenu();
    this.banner.classList.remove('show');
    this.head = h('div', 'lhead');
    this.grid = new Grid({ key: 'l', cols: 1, w: 700, h: 104, gapX: 0, gapY: 8, left: 0, tail: 20, render: channelCard, ok: (c) => { const same = this.playing && c.id === this.playing.id && !this.failRow; this.closeList(); if (same) this.info(true); else this.zapTo(c, 0); } });
    this.stack = new Stack('lstack', 0.4);
    this.stack.add(this.grid);
    this.side.textContent = '';
    [this.head, this.stack.el].forEach((e) => this.side.appendChild(e));
    this.side.classList.add('show');
    this.fillList(this.group);
    this.touch();
  }
  fillList(g) {
    this.group = g;
    const all = groupsOf(this.list), i = all.indexOf(g), l = this.channels;
    this.head.textContent = '';
    [h('i', i > 0 ? '' : 'off', '◀'), h('span', '', g), h('i', i < all.length - 1 ? '' : 'off', '▶')].forEach((e) => this.head.appendChild(e));
    this.grid.set(l, Math.max(0, l.map((c) => c.id).indexOf(this.c.id)));
    this.stack.y = 0;
    this.stack.focus(0);
  }
  closeList() { if (!this.stack) return; clearTimeout(this.idleT); this.stack.blur(); this.stack = null; this.side.classList.remove('show'); if (this.failRow) this.failRow.focus(); }
  /** Forgotten open, the list closes after half a minute. */
  touch() { clearTimeout(this.idleT); this.idleT = setTimeout(() => { if (!this.dead) this.closeList(); }, 30000); }
  listKey(k) {
    this.touch();
    if (k === 'left' || k === 'right') {
      const all = groupsOf(this.list), g = all[all.indexOf(this.group) + (k === 'left' ? -1 : 1)];
      if (g) this.fillList(g);
      return true;
    }
    if (k === 'chup' || k === 'chdown') { const n = this.grid.items.length; this.grid.go(Math.max(0, Math.min(n - 1, this.grid.cur + (k === 'chup' ? -7 : 7)))); this.stack.reveal(); return true; } // a screenful
    if (k === 'up' && this.grid.cur === 0) { this.grid.go(this.grid.items.length - 1); this.stack.reveal(); return true; }
    if (k === 'down' && this.grid.cur === this.grid.items.length - 1) { this.grid.go(0); this.stack.reveal(); return true; }
    return this.stack.handle(k);
  }

  // ---------------------------------------------------------------- the remote
  number(k) {
    this.typed = (this.typed + k).slice(-3);
    const c = this.list.channels[+this.typed - 1];
    this.digits.textContent = '';
    [h('b', '', this.typed), h('span', '', c ? c.title : 'No such channel')].forEach((e) => this.digits.appendChild(e));
    this.digits.classList.add('show');
    clearTimeout(this.numT);
    this.numT = setTimeout(() => this.enterNumber(), 1800);
  }
  enterNumber() {
    clearTimeout(this.numT);
    const c = this.list.channels[+this.typed - 1];
    this.typed = '';
    this.digits.classList.remove('show');
    if (!c || this.dead) return;
    if (this.channels.map((x) => x.id).indexOf(c.id) < 0) this.group = ALL;
    this.zapTo(c, 0);
  }
  handle(k) {
    if (/^[0-9]$/.test(k)) { if (this.stack) this.closeList(); this.closeMenu(); this.number(k); return true; }
    if (this.typed && k === 'ok') { this.enterNumber(); return true; }
    if (k === 'playpause') { this.pause(); return true; }
    if (k === 'play' || k === 'pause') { this.pause(k === 'pause'); return true; }
    if (k === 'stop') { this.exit(); return true; }
    if (this.stack) return this.listKey(k);
    if (k === 'chup' || k === 'next') { this.closeMenu(); this.zap(1); return true; }
    if (k === 'chdown' || k === 'prev') { this.closeMenu(); this.zap(-1); return true; }
    if (k === 'prech') { if (this.before) { this.closeMenu(); this.zapTo(this.before, 0); } return true; }
    if (k === 'chlist' || k === 'guide') { this.openList(); return true; }
    if (k === 'info') { this.info(); return true; }
    if (this.menuOpen) {
      if (k === 'up' || k === 'down') { this.closeMenu(); return true; }
      return this.opts.handle(k);
    }
    if (this.failRow && (k === 'left' || k === 'right' || k === 'ok')) return this.failRow.handle(k);
    if (k === 'up') this.zap(1); else if (k === 'down') this.zap(-1);
    else if (k === 'ok' || k === 'left') this.openList(); else if (k === 'right') this.openMenu();
    return true;
  }
  back() {
    if (this.typed) { clearTimeout(this.numT); this.typed = ''; this.digits.classList.remove('show'); return true; }
    if (this.stack) { this.closeList(); return true; }
    if (this.menuOpen) { this.closeMenu(); return true; }
    if (this.banner.classList.contains('show') && !this.failRow && !topModal()) { this.banner.classList.remove('show'); return true; }
    return false; // leaves the player
  }
}
