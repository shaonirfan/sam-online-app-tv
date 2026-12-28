/** Home, Search, Categories, My List, Settings and the folder / title screens. */
import { keyDialog } from './geminikey.js';
import { categories, mergedAt, serverName, sourceFor } from '../src/servers.js';
import { decode, displayTitle, folderUrl, lastSegment, normalize, titleKey, year } from '../src/names.js';
import { HttpError, limiter } from '../src/http.js';
import * as natural from '../src/natural.js';
import { mergeHits, problem, signIn } from './natural.js';
import { allChannels, channelCard, isFavourite } from './live.js';
import * as catalog from '../src/catalog.js';
import * as scraper from '../src/scraper.js';
import * as search from '../src/search.js';
import * as store from '../src/store.js';
import * as online from '../src/opensubtitles.js';
import { language } from '../src/tracks.js';
import { checkUpdate, deviceInfo, version } from './platform.js';
import { crashed, lastError } from './player.js';
import { Grid, Row, Stack, backdrop, button, chip, clearPosterMemory, formDialog, formatDuration, h, icon, loading, messageDialog, posterBox, posterCard, progressStrip, resolvePoster, toast } from './ui.js';

const VIEW = 1776; // screen width right of the navigation rail

/** nav: {open(item), play(plan), quickPlay(item), top(name)} */
const cardItem = (nav, item, opt) => {
  const c = posterCard(item, opt);
  return { el: c.el, near: c.near, id: item.url, data: item, ok: (opt && opt.ok) || (() => nav.open(item)), play: () => nav.quickPlay(item) };
};

function errorState(message, retry) {
  const row = new Row({ key: 'e', cls: 'buttons', pad: 0 });
  if (retry) row.set([button('Try again', 'refresh', retry, true)]);
  const el = h('div', 'center error', [icon('error', 112), h('p', '', message), h('p', 'muted', 'Make sure this TV is on a SAM Online / BDIX connection.'), row.el]);
  return { el, row };
}

// ==================================================================== Home
class Hero {
  constructor(nav, onFocus) {
    this.onFocus = onFocus;
    this.nav = nav; this.key = 'hero'; this.items = []; this.at = 0;
    this.back = backdrop('hero');
    this.poster = h('div', 'heroposter');
    this.text = h('div', 'herotext');
    this.dots = h('div', 'herodots');
    this.row = new Row({ key: 'hb', cls: 'buttons', pad: 0 });
    this.el = h('div', 'hero empty', [this.back.el, this.poster, h('div', 'heroshade'), h('div', 'heroleft', [this.text, this.row.el]), this.dots]);
    this.row.set([
      button('Play', 'play', () => nav.quickPlay(this.items[this.at]), true),
      button('More Info', 'info', () => nav.open(this.items[this.at])),
    ]);
  }
  get enabled() { return this.items.length > 0; }
  set(items) { this.items = items; this.el.classList.toggle('empty', !items.length); this.show(0); }
  show(i) {
    this.at = (i + this.items.length) % this.items.length;
    const it = this.items[this.at], name = displayTitle(it.title), y = year(it.title), at = this.at;
    this.text.textContent = '';
    [h('div', 'kicker', it.subtitle), h('div', 'big', name), y ? h('div', 'meta', y) : null].forEach((e) => e && this.text.appendChild(e));
    const box = posterBox('sharp', name), old = this.poster.firstChild;
    this.poster.appendChild(box.el);
    if (old) setTimeout(() => old.parentNode && old.parentNode.removeChild(old), 400);
    resolvePoster(it, (u) => { box.set(u); if (this.at === at) this.back.set(u); });
    this.dots.textContent = '';
    this.items.forEach((_, n) => this.dots.appendChild(h('i', n === this.at ? 'on' : '')));
  }
  focus() { this.focused = true; this.row.focus(); this.onFocus(); }
  blur() { this.focused = false; this.row.blur(); }
  handle(k) {
    if (this.row.handle(k === 'right' ? 'none' : k)) return true;
    if (k === 'right') {
      if (!this.row.move(1)) { this.show(this.at + 1); this.row.blur(); this.row.cur = 0; this.row.focus(); }
      return true;
    }
    if (k === 'left' && this.at > 0) { this.show(this.at - 1); return true; }
    if (k === 'play' || k === 'playpause') { this.nav.quickPlay(this.items[this.at]); return true; }
    return false;
  }
  rect() { return { y: this.el.offsetTop, h: this.el.offsetHeight }; }
}

export class HomeScreen {
  constructor(nav) {
    this.nav = nav; this.name = 'home';
    this.bg = backdrop();
    this.stack = new Stack('');
    this.el = h('div', 'screen home', [this.bg.el, this.stack.el]);
    const onFocus = (it) => this.setBackdrop(it);
    this.hero = this.stack.add(new Hero(nav, () => this.setBackdrop(null)));
    this.cont = this.stack.add(new Row({ key: 'continue', cls: 'posters', title: 'Continue Watching', onFocus }));
    this.mylist = this.stack.add(new Row({ key: 'mylist', cls: 'posters', title: 'My List', onFocus }));
    this.live = this.stack.add(new Row({ key: 'live', cls: 'chanrow', title: 'Live TV', onFocus: () => this.setBackdrop(null) }));
    this.nbd = [['movie', 'New Movies on Natural BD'], ['series', 'New Series on Natural BD']].map(([kind, title]) => { const row = new Row({ key: 'n' + kind, cls: 'posters', title, onFocus }); return { kind, row }; });
    [this.live].concat(this.nbd.map((n) => n.row)).forEach((r) => { r.el.style.display = 'none'; });
    const saved = catalog.savedRows();
    this.rows = categories.map((c, i) => {
      if (i === 1) this.nbd.forEach((n) => this.stack.add(n.row)); // after the first category
      const row = this.stack.add(new Row({ key: c.id, cls: 'posters', title: c.name, onFocus }));
      const r = { cat: c, row, items: saved[c.id] || [], loading: true };
      this.fill(r);
      return r;
    });
    this.library();
    this.channels();
    this.buildHero();
    this.refresh();
    this.rotate = setInterval(() => {
      if (!store.settings.heroAutoRotate || this.hidden || document.hidden || this.stack.y > 200 || this.hero.items.length < 2 || Date.now() - nav.lastKey() < 7000) return;
      this.hero.show(this.hero.at + 1);
    }, 7000);
  }
  setBackdrop(it) {
    clearTimeout(this.bgTimer);
    this.bgTimer = setTimeout(() => {
      const hero = this.stack.zone === this.hero;
      this.hero.el.classList.toggle('dim', !hero); // the page backdrop takes over below the hero
      this.bg.set(hero ? null : it && it.poster);
    }, 250);
  }
  fill(r) {
    const el = r.row.el, old = el.querySelector('.skeleton');
    if (old) el.removeChild(old);
    el.style.display = r.items.length || r.loading ? '' : 'none';
    if (!r.items.length && r.loading) el.appendChild(h('div', 'skeleton', [1, 2, 3, 4, 5, 6].map(() => h('i'))));
    const same = r.row.items.length === r.items.length && r.items.every((it, i) => r.row.items[i].id === it.url);
    if (!same) r.row.set(r.items.map((it) => cardItem(this.nav, it)));
  }
  library() {
    const cw = store.continueWatching();
    this.cont.el.style.display = cw.length ? '' : 'none';
    this.cont.set(cw.map((p) => {
      const names = [p.seriesTitle, p.title].filter((s, i, a) => s && a.indexOf(s) === i).join(' · ');
      const it = { title: names, url: p.url, poster: p.poster, isVideo: true };
      const go = async () => this.nav.play(await catalog.siblingsPlan(p.url, p.seriesTitle, p.poster));
      const c = cardItem(this.nav, it, { progress: store.fraction(p), ok: go });
      c.play = go;
      return c;
    }));
    const ml = store.getMyList();
    this.mylist.el.style.display = ml.length ? '' : 'none';
    this.mylist.set(ml.map((it) => cardItem(this.nav, it)));
  }
  /** The person's own channels, then those with live sport. */
  channels() {
    allChannels().then((l) => {
      const mine = l.channels.filter(isFavourite), list = mine.concat(l.channels.filter((c) => c.sport && mine.indexOf(c) < 0));
      this.live.el.style.display = list.length ? '' : 'none';
      this.live.set(list.map((c) => { const go = () => this.nav.watch(c, mine.indexOf(c) >= 0 && mine.length > 1 ? 'My channels' : c.group); return { el: channelCard(c).el, id: c.id, ok: go, play: go }; }));
      if (this.active) this.stack.sync();
    }, () => { if (!this.live.enabled) this.later(); });
  }
  /** Natural BD didn't answer (its helper may still be starting): a few more tries. */
  later() {
    if (this.again || (this.tries = (this.tries || 0) + 1) > 4) return;
    this.again = setTimeout(() => { this.again = 0; this.channels(); this.natural(); }, 12000 * this.tries);
  }
  natural() {
    this.nbd.forEach((n) => natural.browse(n.kind, { sort: 'updated_desc' }, 0, 20).then((r) => {
      if (!r.items.length) return;
      n.row.el.style.display = '';
      n.row.set(r.items.map((it) => cardItem(this.nav, it)));
      if (this.failed) { this.el.removeChild(this.failed.el); this.failed = null; if (this.active) this.stack.focus(); }
      if (this.active) this.stack.sync();
    }, () => { if (!n.row.enabled) this.later(); }));
  }
  refresh() {
    this.natural();
    if (this.failed) { this.el.removeChild(this.failed.el); this.failed = null; }
    const turn = limiter(9); // DHAKA-FLIX first, then CircleFTP as those finish
    this.rows.forEach((r) => { r.loading = true; r.failed = false; this.fill(r); });
    this.rows.forEach((r) => turn(async () => {
      const items = await catalog.categoryRow(r.cat).catch(() => []);
      r.loading = false;
      r.failed = !items.length;
      if (items.length) r.items = items;
      this.fill(r);
      this.buildHero();
      if (!this.failed && !this.nbd.some((n) => n.row.enabled) && this.rows.every((x) => x.failed && !x.items.length) && !this.cont.enabled) {
        this.failed = errorState("Couldn't reach the SAM Online servers.", () => { this.refresh(); this.stack.focus(); });
        this.el.appendChild(this.failed.el);
        if (this.active) this.failed.row.focus();
      }
      if (this.active) this.stack.sync();
    }));
  }
  /** Newest titles of each category, fixed once built so the slides don't jump. */
  buildHero() {
    if (this.hero.enabled) return;
    const ready = this.rows.filter((r) => r.items.length);
    if (ready.length < 3 && this.rows.some((r) => r.loading && !r.items.length)) return;
    const seen = {}, picks = [];
    ready.forEach((r) => {
      const p = r.items.filter((i) => i.poster).slice(0, 2);
      (p.length ? p : r.items.slice(0, 1)).forEach((i) => { const k = displayTitle(i.title).toLowerCase(); if (!seen[k]) { seen[k] = true; picks.push(i); } });
    });
    if (!picks.length) return;
    this.hero.set(picks.slice(0, 8));
    if (this.active && (this.stack.y === 0) && !this.touched) this.stack.focus(0);
  }
  show(first) { this.hidden = false; if (!first) { this.library(); this.channels(); this.stack.reveal(); } }
  hide() { this.hidden = true; }
  focus() { this.active = true; if (this.failed) this.failed.row.focus(); else if (this.stack.canFocus) this.stack.focus(this.stack.zi); }
  blur() { this.active = false; this.stack.blur(); if (this.failed) this.failed.row.blur(); }
  handle(k) { this.touched = true; return this.failed ? this.failed.row.handle(k) : this.stack.canFocus ? this.stack.handle(k) : false; }
  /** From deep in the rows, Back first returns to the top. */
  back() {
    if (this.failed || this.stack.zi === this.stack.first()) return false;
    this.stack.focus(this.stack.first());
    return true;
  }
}

// ==================================================================== Search
const KEYS = [
  [['space', 'space', 2], ['backspace', 'backspace', 2], ['close', 'clear', 1], ['keyboard', 'ime', 1]],
  ...['abcdef', 'ghijkl', 'mnopqr', 'stuvwx', 'yz1234', '567890'].map((r) => r.split('').map((c) => [null, c, 1])),
];

export class SearchScreen {
  constructor(nav) {
    this.nav = nav; this.name = 'search'; this.query = ''; this.filter = 0; this.results = []; this.r = 1; this.c = 0; this.side = 'keys';
    this.box = h('span', 'q');
    this.ime = h('input', 'hiddenime');
    this.ime.setAttribute('autocomplete', 'off');
    this.ime.addEventListener('input', () => this.setQuery(this.ime.value));
    this.keys = KEYS.map((row) => row.map(([ic, id, span]) => ({ id, span, el: h('div', 'key s' + span + (ic ? ' fn' : ''), ic ? icon(ic) : id.toUpperCase()) })));
    this.status = h('div', 'status');
    const left = h('div', 'keys', [h('div', 'qbox', [icon('search'), this.box]), ...this.keys.map((r) => h('div', 'keyrow', r.map((k) => k.el))), this.status, this.ime]);
    this.hint = h('div', 'hint');
    this.stack = new Stack('results', 0.06);
    this.sugg = this.stack.add(new Row({ key: 's', cls: 'chips sugg', pad: 32 }));
    this.filters = this.stack.add(new Row({ key: 'f', cls: 'chips', pad: 32 }));
    this.tv = this.stack.add(new Row({ key: 't', cls: 'chanrow', pad: 32 }));
    this.tv.el.style.display = 'none';
    this.none = h('div', 'none');
    this.stack.content.appendChild(this.none);
    this.grid = this.stack.add(new Grid({
      key: 'g', cols: 4, w: 210, h: 400, gapX: 28, gapY: 24, left: 32, tail: 60,
      render: (it) => posterCard(it, { caption: (year(it.title) ? year(it.title) + ' · ' : '') + ((it.both ? 2 : 1) + (it.natural ? 1 : 0) > 1 ? (it.both ? 2 : 1) + (it.natural ? 1 : 0) + ' servers' : it.subtitle) }),
      ok: (it) => nav.open(it), play: (it) => nav.quickPlay(it),
    }));
    this.el = h('div', 'screen search', [left, this.hint, this.stack.el]);
    this.setQuery('');
  }
  show() {
    search.onState(() => this.onIndex());
    if (!search.state.ready) search.warmUp(0);
    this.onIndex();
  }
  hide() { search.onState(() => {}); this.ime.blur(); }
  onIndex() {
    const s = search.state;
    this.status.textContent = s.building && !s.ready ? 'Indexing library… ' + s.count + ' titles so far' : s.building ? s.count + ' titles · refreshing index…' : s.ready ? s.count + ' titles indexed' : 'Loading saved index…';
    // While the first index grows, results refresh every 500 titles.
    const step = Math.floor(s.count / 500) + '|' + s.ready;
    if (step !== this.step) { this.step = step; if (this.query) this.run(); }
  }
  setQuery(q) {
    this.query = q.slice(0, 60);
    this.box.textContent = this.query || 'Search movies & series';
    this.box.classList.toggle('empty', !this.query);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), 220);
  }
  run() {
    this.results = this.local = search.search(this.query);
    this.further();
    const sug = search.suggestions(this.query, this.results);
    this.sugg.set(sug.map((t) => {
      const at = t.toLowerCase().indexOf(this.query.toLowerCase().trim()), end = at < 0 ? t.length : at + this.query.trim().length;
      return { id: t, ok: () => this.setQuery(t.toLowerCase()), el: h('div', 'chip', [icon('search', 32), h('span', '', [t.slice(0, end), h('b', '', t.slice(end))])]) };
    }), 0);
    this.sugg.el.style.display = sug.length ? '' : 'none';
    this.paintFilters(true);
    this.paintState();
  }
  paintState() {
    const blank = !this.query.trim(), some = this.results.length > 0 || this.tv.enabled;
    this.hint.textContent = blank ? 'Type with the keyboard to search' : some ? '' : search.state.building && !search.state.ready ? 'Still indexing… results will appear as titles are found' : 'No results for “' + this.query + '”';
    this.hint.style.display = this.hint.textContent ? '' : 'none';
    this.stack.el.style.visibility = some ? '' : 'hidden';
    if (!some && this.side === 'results' && this.active) { this.stack.blur(); this.side = 'keys'; this.paintKey(); }
    if (this.side === 'results') this.stack.sync(); else { this.stack.zi = this.stack.first(); this.stack.y = 0; this.stack.content.style.transform = ''; this.stack.reveal(); }
  }
  /** Natural BD is asked over the network: its titles and channels join what is already shown. */
  further() {
    const q = this.query, words = q.trim();
    clearTimeout(this.farT);
    if (this.farQ === q && this.far) { this.results = mergeHits(this.local, this.far, words, { titleKey, displayTitle, normalize }); return; }
    this.farQ = q; this.far = null;
    if (words.length < 2) { this.tv.set([]); this.tv.el.style.display = 'none'; return; }
    this.farT = setTimeout(() => {
      const key = normalize(words).replace(/ /g, '');
      allChannels().then((l) => {
        if (this.query !== q) return;
        const hits = l.channels.filter((c) => normalize(c.title).replace(/ /g, '').indexOf(key) >= 0).slice(0, 10);
        this.tv.el.style.display = hits.length ? '' : 'none';
        this.tv.set(hits.map((c) => { const go = () => this.nav.watch(c, c.group); return { el: channelCard(c).el, id: c.id, ok: go, play: go }; }));
        this.paintState();
      }, () => {});
      natural.search(words).then((l) => {
        if (this.query !== q) return;
        this.far = l;
        const at = this.grid.cur;
        this.results = mergeHits(this.local, l, words, { titleKey, displayTitle, normalize });
        this.paintFilters(!(this.side === 'results' && at > 0));
        this.paintState();
      }, () => {});
    }, 350);
  }
  paintFilters(reset) {
    const names = ['All', 'Movies', 'TV Shows'], lists = [this.results, this.results.filter((i) => !i.isSeries), this.results.filter((i) => i.isSeries)];
    this.filters.set(this.results.length ? names.map((n, i) => Object.assign(chip(n + ' (' + lists[i].length + ')', () => { this.filter = i; this.paintFilters(true); }, i === this.filter), { id: n })) : []);
    this.none.textContent = this.results.length && !lists[this.filter].length ? 'No ' + names[this.filter].toLowerCase() + ' match “' + this.query + '”' : '';
    this.grid.set(lists[this.filter], reset ? 0 : null);
    this.stack.reveal();
  }
  press(id) {
    if (id === 'space') this.setQuery(this.query + ' ');
    else if (id === 'backspace') this.setQuery(this.query.slice(0, -1));
    else if (id === 'clear') this.setQuery('');
    else if (id === 'ime') { this.ime.value = this.query; this.ime.focus(); } else this.setQuery(this.query + id);
  }
  paintKey() { this.keys.forEach((r, i) => r.forEach((k, j) => k.el.classList.toggle('focus', !!this.active && this.side === 'keys' && i === this.r && j === this.c))); }
  focus() { this.active = true; if (this.side === 'results' && this.stack.canFocus) this.stack.focus(this.stack.zi); else { this.side = 'keys'; this.paintKey(); } }
  blur() { this.active = false; this.stack.blur(); this.paintKey(); }
  handle(k) {
    if (/^[0-9a-z ]$/.test(k)) { this.setQuery(this.query + k); return true; }
    if (k === 'erase') { this.press('backspace'); return true; }
    if (this.side === 'results') {
      if (this.stack.handle(k)) return true;
      if (k === 'left') { this.stack.blur(); this.side = 'keys'; this.paintKey(); return true; }
      return k === 'up';
    }
    const start = (r, c) => this.keys[r].slice(0, c).reduce((n, x) => n + x.span, 0);
    if (k === 'up' || k === 'down') {
      const r = this.r + (k === 'up' ? -1 : 1);
      if (r < 0 || r >= this.keys.length) return true;
      const col = start(this.r, this.c);
      this.r = r;
      this.c = this.keys[r].length - 1;
      while (start(r, this.c) > col) this.c--;
    } else if (k === 'left') {
      if (this.c === 0) return false;
      this.c--;
    } else if (k === 'right') {
      if (this.c < this.keys[this.r].length - 1) this.c++;
      else if (this.results.length || this.tv.enabled) {
        this.side = 'results';
        this.paintKey();
        // Straight to the posters; suggestions and filters are one press up.
        this.stack.focus(this.grid.enabled && this.stack.zi === this.stack.first() ? this.stack.zones.indexOf(this.grid) : this.stack.zi);
        return true;
      }
    } else if (k === 'ok') this.press(this.keys[this.r][this.c].id);
    else return false;
    this.paintKey();
    return true;
  }
  back() { return false; }
}

// ==================================================================== grids: categories, my list, folders
export class CategoriesScreen {
  constructor(nav) {
    this.name = 'categories';
    const rows = catalog.savedRows();
    this.stack = new Stack('under', 0.1);
    this.grid = this.stack.add(new Grid({
      key: 'c', cols: 3, w: 496, h: 300, gapX: 48, gapY: 52, tail: 60,
      render: (c) => {
        const boxes = (rows[c.id] || []).filter((i) => i.poster).slice(0, 3).map((i) => { const b = posterBox('', ''); b.set(i.poster); return b.el; });
        return { el: h('div', 'tile', [h('div', 'strip3', boxes), h('div', 'tshade'), h('div', 'ttext', [h('div', 'tname', c.name), h('div', 'tkind', c.isSeries ? 'Series' : 'Movies')])]) };
      },
      ok: (c) => nav.open({ title: c.name, url: c.url }),
    }));
    this.el = h('div', 'screen', [h('div', 'pagetitle', h('span', '', 'Categories')), this.stack.el]);
  }
  show(first) { if (first) this.grid.set(categories); this.stack.reveal(); }
  hide() {}
  focus() { this.stack.focus(0); }
  blur() { this.stack.blur(); }
  handle(k) { return this.stack.handle(k); }
  back() { return false; }
}

function posterGrid(nav, width) {
  const w = 300, cols = 5, gap = Math.floor((width - 192 - cols * w) / (cols - 1));
  return new Grid({
    key: 'g', cols, w, h: 510, gapX: gap, gapY: 32, tail: 70,
    render: (it) => posterCard(it), ok: (it) => nav.open(it), play: (it) => nav.quickPlay(it),
  });
}

export class MyListScreen {
  constructor(nav) {
    this.name = 'mylist';
    this.stack = new Stack('under', 0.05);
    this.grid = this.stack.add(posterGrid(nav, VIEW));
    this.count = h('small');
    this.title = h('div', 'pagetitle', [h('span', '', 'My List'), this.count]);
    this.empty = h('div', 'center', [h('h2', '', 'Your list is empty'), h('p', '', 'Open any movie or series and choose “My List” to save it here.')]);
    this.el = h('div', 'screen', [this.title, this.stack.el, this.empty]);
  }
  show() {
    const l = store.getMyList();
    this.count.textContent = l.length + ' titles';
    this.empty.style.display = l.length ? 'none' : '';
    this.title.style.display = l.length ? '' : 'none';
    this.grid.set(l);
    this.stack.reveal();
  }
  hide() {}
  focus() { this.stack.focus(0); }
  blur() { this.stack.blur(); }
  handle(k) { return this.stack.handle(k); }
  back() { return false; }
}

/** A folder: poster grid, or a movie / series page. Saved listing first, then the server's. */
export class FolderScreen {
  constructor(nav, item) {
    this.nav = nav; this.name = 'folder'; this.item = item; this.url = folderUrl(item.url);
    this.el = h('div', 'screen full');
    this.wait();
    this.load();
  }
  wait() {
    this.el.textContent = '';
    const bg = backdrop();
    if (this.item.poster) bg.set(this.item.poster);
    [bg.el, loading('Opening ' + displayTitle(this.item.title) + '…')].forEach((e) => this.el.appendChild(e));
  }
  async load() {
    // Started on another copy last time: open that one.
    if (!this.chosen) {
      this.chosen = true;
      const all = catalog.versionsOf(this.url, this.item.title), last = all.length > 1 && store.lastWatchedUnder(all.map((v) => v.url));
      const v = last && all.filter((x) => last.url.indexOf(x.url) === 0)[0];
      if (v && v.url !== this.url) { this.item = { title: v.title, url: v.url, poster: this.item.poster }; this.url = v.url; }
    }
    const it = this.item;
    const saved = await catalog.loadFolder(it.url, it.title, it.poster, true).catch(() => null);
    if (this.dead || it !== this.item) return;
    if (saved) this.apply(saved);
    try {
      const fresh = await catalog.loadFolder(it.url, it.title, it.poster);
      if (!this.dead && it === this.item && JSON.stringify(fresh) !== JSON.stringify(saved)) this.apply(fresh);
    } catch (e) {
      if (saved || this.dead || it !== this.item) return;
      // The other server may have it too.
      for (const v of catalog.versionsOf(this.url, it.title).filter((x) => x.url !== this.url)) {
        const c = await catalog.loadFolder(v.url, v.title, it.poster).catch(() => null);
        if (this.dead || it !== this.item) return;
        if (!c || c.kind !== 'title') continue;
        toast(serverName(it.url) + " isn't answering. Opened from " + v.server + '.', 4000);
        this.item = { title: v.title, url: v.url, poster: c.item.poster || it.poster };
        this.url = v.url;
        this.apply(c);
        return;
      }
      this.el.textContent = '';
      this.kind = null;
      if (e.plain) { const er = errorState(e.message, () => { this.err = null; this.wait(); this.load(); }); this.err = er.row; this.el.appendChild(er.el); if (this.active) this.err.focus(); return; }
      const who = mergedAt(folderUrl(it.url)) ? 'The servers' : serverName(it.url);
      const err = errorState(e.status === 404 ? 'This folder is no longer on ' + who + '.' : e.status || !(e instanceof HttpError) ? who + ': ' + (e.message || "couldn't open this folder") : who + (who === 'The servers' ? " aren't answering right now." : " isn't answering right now."), () => { this.err = null; this.wait(); this.load(); });
      this.err = err.row;
      this.el.appendChild(err.el);
      if (this.active) this.err.focus();
    }
  }
  apply(c) {
    if (this.kind === c.kind) { if (c.kind === 'grid') this.setGrid(c); else this.setTitle(c); return; }
    this.kind = c.kind;
    this.el.textContent = '';
    if (c.kind === 'grid') this.buildGrid(c); else this.buildTitle(c);
    if (this.active) this.stack.focus(0);
  }

  // ---------------------------------------------------------------- grid
  buildGrid(c) {
    this.stack = new Stack('under', 0.05);
    this.grid = this.stack.add(posterGrid(this.nav, 1920));
    this.count = h('small');
    [h('div', 'pagetitle', [h('span', '', decode(this.item.title)), this.count]), this.stack.el].forEach((e) => this.el.appendChild(e));
    this.setGrid(c);
  }
  setGrid(c) {
    this.count.textContent = c.items.length + ' titles';
    this.grid.set(c.items);
    if (!c.items.length && !this.el.querySelector('.error')) this.el.appendChild(errorState('This folder is empty.').el);
    this.stack.sync();
  }

  // ---------------------------------------------------------------- movie / series
  buildTitle(c) {
    const bg = backdrop('mid');
    this.bg = bg;
    this.stack = new Stack('', 0.1);
    this.info = h('div', 'dinfo');
    this.buttons = new Row({ key: 'b', cls: 'buttons', pad: 0 });
    this.poster = posterBox('dposter', displayTitle(c.item.title));
    const head = h('div', 'dhead', [h('div', 'dleft', [this.info, this.buttons.el]), this.poster.el]);
    // The header scrolls as one block; focus lives in its button row.
    const buttons = this.buttons;
    this.head = { el: head, key: 'h', get enabled() { return buttons.enabled; }, focus: () => { this.head.focused = true; buttons.focus(); }, blur: () => { this.head.focused = false; buttons.blur(); }, handle: (k) => buttons.handle(k), rect: () => ({ y: 0, h: head.offsetHeight }) };
    this.stack.add(this.head);
    this.copies = this.stack.add(new Row({ key: 'v', cls: 'chips copies' }));
    this.seasons = this.stack.add(new Row({ key: 's', cls: 'chips' }));
    this.epTitle = h('div', 'rowtitle eptitle');
    this.stack.content.appendChild(this.epTitle);
    this.eps = this.stack.add(new Grid({
      key: 'e', cols: 1, w: 1728, h: 132, gapX: 0, gapY: 20, cls: 'episodes', tail: 30,
      render: (e) => this.episodeRow(e), ok: (e, i) => this.nav.play(catalog.planFor(catalog.toQueue(this.episodes, this.content.item), i)),
    }));
    this.related = this.stack.add(new Row({ key: 'r', cls: 'posters related', title: 'More Like This' }));
    this.related.el.style.display = 'none';
    [bg.el, this.stack.el].forEach((e) => this.el.appendChild(e));
    this.season = -1;
    this.setTitle(c);
    this.lookFurther();
    catalog.related(this.url).then((l) => {
      if (this.dead || !l.length) return;
      this.related.el.style.display = '';
      this.related.set(l.map((i) => cardItem(this.nav, i)));
      this.stack.reveal();
    });
  }
  setTitle(c) {
    const sameSeasons = this.content && JSON.stringify(this.content.seasons) === JSON.stringify(c.seasons);
    this.content = c;
    if (c.item.poster) { this.poster.set(c.item.poster); this.bg.set(c.item.poster); }
    if (!c.seasons.length) this.setEpisodes(c.files);
    else if (!sameSeasons || this.season < 0) {
      const last = store.lastWatchedUnder(this.urls());
      const same = this.wantSeason == null ? -1 : c.seasons.map((s) => { const m = /(\d{1,2})/.exec(displayTitle(s.name)); return !!m && +m[1] === this.wantSeason; }).indexOf(true);
      const at = same >= 0 ? same : last ? c.seasons.map((s) => last.url.indexOf(folderUrl(s.url)) === 0).indexOf(true) : 0;
      this.pickSeason(Math.max(0, at));
    }
    this.paintHead();
  }
  paintHead() {
    const c = this.content, last = store.lastWatchedUnder(this.urls()), resume = store.inProgress(last), f = c.files[0];
    const y = year(c.item.title), meta = y ? [y] : [];
    if (c.isSeries) meta.push(c.seasons.length ? c.seasons.length + (c.seasons.length === 1 ? ' Season' : ' Seasons') : c.files.length + ' Episodes');
    else {
      meta.push('Movie');
      if (f && f.size) meta.push(f.size);
      const q = f && /(2160p|1080p|720p|480p)/i.exec(decode(lastSegment(f.url)));
      if (q) meta.push(q[0]);
    }
    this.info.textContent = '';
    [h('div', 'kicker', c.item.subtitle), h('div', 'big', displayTitle(c.item.title)), h('div', 'meta', meta.join('  •  '))].forEach((e) => this.info.appendChild(e));
    if (resume) {
      this.info.appendChild(h('div', 'leftover', (c.isSeries ? last.title + ' · ' : '') + formatDuration(last.dur - last.pos) + ' left'));
      this.info.appendChild(progressStrip(store.fraction(last)));
    }
    const mine = this.urls().filter(store.isSaved), saved = mine.length > 0;
    this.paintCopies();
    const a = button(resume ? 'Resume' : 'Play', resume ? 'replay' : 'play', () => this.play(), true), b = button('My List', saved ? 'check' : 'add', () => {
      if (mine.length > 1) mine.slice(1).forEach((u) => store.toggleSaved({ url: u }));
      const on = store.toggleSaved({ url: mine[0] || this.url, title: c.item.title, poster: c.item.poster, subtitle: c.item.subtitle });
      toast(on ? 'Added to My List' : 'Removed from My List');
      this.paintHead();
    });
    a.id = 'play'; b.id = 'list';
    this.buttons.set([a, b]);
  }
  /** On Natural BD as well? Then it is one more copy to choose. */
  lookFurther() {
    const s = sourceFor(this.url), here = this.url;
    natural.find(this.item.title, !!(s && s.isSeries)).then((there) => { if (there && !this.dead && this.url === here && this.kind === 'title') { this.paintCopies(); if (this.active) this.stack.sync(); } });
  }
  /** Addresses of all copies of this title (both servers, all qualities). */
  urls() { return catalog.versionsOf(this.url, this.item.title).map((v) => v.url); }
  paintCopies() {
    const v = catalog.versionsOf(this.url, this.item.title);
    this.copies.el.style.display = v.length > 1 ? '' : 'none';
    this.copies.set(v.length > 1 ? v.map((x) => Object.assign(chip(x.label, () => this.pickCopy(x), x.url === this.url), { id: x.url })) : [], this.copies.focused ? null : Math.max(0, v.map((x) => x.url).indexOf(this.url)));
  }
  /** Shows another server's copy in place, on the same season. */
  async pickCopy(v) {
    if (v.url === this.url) return;
    const s = this.content.seasons[this.season], n = s && /(\d{1,2})/.exec(displayTitle(s.name));
    this.wantSeason = n ? +n[1] : null;
    this.item = { title: v.title, url: v.url, poster: this.content.item.poster };
    this.url = folderUrl(v.url);
    this.season = -1; this.content = null; this.chosen = true;
    this.epTitle.textContent = 'Opening ' + v.label + '…';
    this.eps.set([]);
    this.load();
  }
  async play() {
    const last = store.lastWatchedUnder(this.urls());
    if (last && last.url.indexOf(this.url) !== 0) {
      // Watched on the other server: same place, but from the copy chosen here.
      const r = await catalog.sameOn({ url: this.url, title: this.item.title, server: '' }, last, 0).catch(() => null);
      if (r) { this.nav.play({ queue: r.queue, index: r.index, start: store.inProgress(last) ? last.pos : 0 }); return; }
    }
    try { this.nav.play(await catalog.resolvePlay(this.content.item)); } catch (e) { toast(e.message || 'Nothing to play'); }
  }
  pickSeason(i) {
    const s = this.content.seasons, season = s[i];
    this.season = i;
    const names = s.map((x) => displayTitle(x.name) || x.name);
    // "Season 1 720p" and "Season 1 1080p" side by side keep their quality.
    const label = (x, n) => { const q = /(2160p|1080p|720p|480p)/i.exec(x.name); return q && names.filter((m) => m === names[n]).length > 1 ? names[n] + ' · ' + q[0] : names[n]; };
    this.seasons.set(s.map((x, n) => Object.assign(chip(label(x, n), () => this.pickSeason(n), n === i), { id: x.url })), this.seasons.items.length ? null : i);
    this.epTitle.textContent = 'Loading episodes…';
    this.setEpisodes([], true);
    const live = () => !this.dead && this.season === i;
    (async () => {
      const saved = await catalog.episodes(season, true).catch(() => null);
      if (saved && live()) this.setEpisodes(saved);
      const fresh = await catalog.episodes(season).catch(() => null);
      if (live() && (fresh || !saved) && JSON.stringify(fresh) !== JSON.stringify(saved)) this.setEpisodes(fresh || []);
    })();
  }
  setEpisodes(list, waiting) {
    this.episodes = list;
    const show = this.content.isSeries || list.length > 1;
    if (!waiting) this.epTitle.textContent = !show ? '' : !list.length ? 'No episodes found' : this.content.isSeries ? 'Episodes' : 'Files';
    this.last = store.lastWatchedUnder(this.urls());
    this.eps.set(show ? list : [], null);
    if (this.active) this.stack.sync(); else this.stack.reveal();
  }
  episodeRow(e) {
    const p = store.progressFor(e.url), f = store.fraction(p);
    const mid = h('div', 'emid', [h('div', 'etitle', e.title), h('div', 'efile', decode(lastSegment(e.url)))]);
    if (f > 0.01) mid.appendChild(progressStrip(f));
    return { el: h('div', 'erow' + (this.last && this.last.url === e.url ? ' last' : ''), [icon('play', 56), mid, h('div', 'esize', e.size)]) };
  }

  show(first) {
    if (first || this.kind !== 'title') return;
    // Back from the player: progress and the resume button changed.
    this.last = store.lastWatchedUnder(this.urls());
    this.paintHead();
    this.eps.refresh();
    this.stack.reveal();
  }
  hide() {}
  destroy() { this.dead = true; }
  focus() { this.active = true; if (this.err) this.err.focus(); else if (this.kind) this.stack.focus(this.stack.zi); }
  blur() { this.active = false; if (this.kind) this.stack.blur(); }
  handle(k) { return this.err ? this.err.handle(k) : this.kind ? this.stack.handle(k) : false; }
  back() { return false; }
}

// ==================================================================== Settings
const nameOf = (list, v) => (list.filter((x) => x[0] === v)[0] || [v, language(v) || v])[1];
const nextOf = (list, v) => list[(list.map((x) => x[0]).indexOf(v) + 1) % list.length][0];

export class SettingsScreen {
  constructor() {
    this.name = 'settings'; this.update = null;
    this.stack = new Stack('under', 0.1);
    this.grid = this.stack.add(new Grid({
      key: 's', cols: 1, w: VIEW - 192, h: 132, gapX: 0, gapY: 20, tail: 60,
      render: (o) => ({ el: h('div', 'setting', [h('div', 'smid', [h('div', 'stitle', o.title), h('div', 'ssub', o.sub)]), o.on == null ? null : h('div', 'switch' + (o.on ? ' on' : ''), h('i'))]) }),
      ok: (o) => { o.go(); this.paint(); },
    }));
    this.el = h('div', 'screen', [h('div', 'pagetitle', h('span', '', 'Settings')), this.stack.el]);
  }
  paint() {
    const s = store.settings, set = store.setSetting, ix = search.state, u = this.update;
    const toggle = (key, title, sub) => ({ title, sub, on: s[key], go: () => set(key, !s[key]) });
    const built = ix.builtAt ? new Date(ix.builtAt).toLocaleString() : 'never';
    this.grid.set([
      toggle('autoplayNext', 'Autoplay next episode', 'Starts the next episode when one ends'),
      { title: 'Audio language: ' + nameOf(store.LANG_AUDIO, s.audioLanguage), sub: 'Plays this language when a video has it (press OK to change)', go: () => set('audioLanguage', nextOf(store.LANG_AUDIO, s.audioLanguage)) },
      { title: 'Subtitle language: ' + nameOf(store.LANG_SUBS, s.subtitleLanguage), sub: 'Turns on subtitles in this language when available (press OK to change)', go: () => set('subtitleLanguage', nextOf(store.LANG_SUBS, s.subtitleLanguage)) },
      toggle('heroAutoRotate', 'Rotate the home hero', 'Auto-advance the featured titles'),
      { title: 'Subtitles account (OpenSubtitles)', sub: !online.isConfigured() ? 'Online subtitles are not available in this build' : s.osUser ? 'Logged in as ' + s.osUser : 'Not logged in: 5 online subtitle downloads a day. Log in for 20.', go: () => { if (online.isConfigured()) this.account(); } },
      { title: 'Subtitle explanation (Gemini)', sub: s.geminiKey ? 'Key saved. While a video plays: Subtitles, then Explain in Bangla or English' : 'Shows what difficult lines mean as a second subtitle. Press OK to add your Gemini API key', go: () => keyDialog(null, () => this.paint()) },
      { title: 'Natural BD account', sub: this.who || 'Asking the site', go: () => this.naturalAccount() },
      { title: 'Rebuild search index', sub: ix.building ? 'Indexing… ' + ix.count + ' titles' : ix.count + ' titles · last built ' + built, go: () => { search.rebuild(); toast('Rebuilding the search index in the background'); } },
      { title: 'Refresh library & posters', sub: 'Clears saved listings and posters (' + store.posterCount() + ' posters saved)', go: () => { scraper.clearListings(); store.clearPosters(); clearPosterMemory(); toast('Caches cleared'); } },
      { title: u && u.newer ? 'Version ' + u.newer + ' is available' : 'App update', sub: u && u.newer ? 'Version ' + version + ' installed · install the new one from your computer or phone, the same way as before' : 'Version ' + version + ' · ' + (!u ? 'press OK to check for a new version' : u.checking ? 'checking…' : u.error ? "couldn't check, is the internet working?" : 'up to date'), go: () => this.check() },
      { title: 'About this TV', sub: deviceInfo() + (lastError.text ? ' · last player error: ' + lastError.text : ''), go: () => messageDialog('About this TV', deviceInfo() + '\n' + (lastError.text ? 'Last player error: ' + lastError.text : 'No player errors since the app opened.') + (crashed ? '\nThe app was closed last time while ' + crashed : '') + (problem.text ? '\n' + problem.text : '') + (lastError.subs ? '\nSubtitles: ' + lastError.subs : '') + (lastError.seek ? '\nForwarding: ' + lastError.seek : ''), [{ label: 'Close', icon: 'close' }]) },
    ]);
  }
  async check() {
    this.update = { checking: true };
    this.paint();
    try { this.update = { newer: await checkUpdate() }; } catch (e) { this.update = { error: true }; }
    this.paint();
  }
  async askNatural() {
    try { const a = this.nbd = await natural.account(); this.who = a ? 'Signed in as ' + a.name + '. Press OK to sign out' : 'Its videos and channels need an account of the site. Press OK to sign in with your phone'; } catch (e) { this.nbd = undefined; this.who = e.message + (problem.text ? ' (' + problem.text + ')' : ''); }
    this.paint();
  }
  naturalAccount() {
    const again = () => { this.who = 'Asking the site'; this.askNatural(); };
    if (this.nbd === undefined) { again(); return; }
    if (!this.nbd) { signIn(again); return; }
    messageDialog('Sign out of Natural BD?', 'Its videos and channels will ask for a new sign-in on this TV.', [{ label: 'Stay signed in', icon: 'check', primary: true }, { label: 'Sign out', icon: 'close', ok: () => natural.signOut().then(again, (e) => toast(e.message, 5000)) }]);
  }
  account() {
    const user = store.settings.osUser;
    let busy = false;
    formDialog('OpenSubtitles account', 'Free account at opensubtitles.com. Logged in you get 20 subtitle downloads a day (5 without).', [{ label: 'Username', value: user }, { label: 'Password', password: true }], (f) => {
      const list = [{ label: 'Log in', icon: 'login', primary: true, ok: async () => {
        const [name, pass] = [f.values()[0].trim(), f.values()[1]];
        if (busy || !name || !pass) return;
        busy = true;
        f.status('Checking…');
        try {
          const n = await online.login(name, pass);
          store.setSetting('osUser', name); store.setSetting('osPass', pass);
          f.close();
          toast('Logged in: ' + n + ' downloads a day', 4000);
          this.paint();
        } catch (e) { f.status(e.message); }
        busy = false;
      } }];
      if (user) list.push({ label: 'Log out', icon: 'close', ok: () => { store.setSetting('osUser', ''); store.setSetting('osPass', ''); online.logout(); f.close(); this.paint(); } });
      return list;
    });
  }
  show() { this.askNatural(); search.onState(() => { clearTimeout(this.t); this.t = setTimeout(() => this.paint(), 400); }); this.paint(); this.stack.reveal(); }
  hide() { clearTimeout(this.t); search.onState(() => {}); }
  focus() { this.stack.focus(0); }
  blur() { this.stack.blur(); }
  handle(k) { return this.stack.handle(k); }
  back() { return false; }
}

