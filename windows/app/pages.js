/** Everything except the player: home, library, folders, title, search, lists and settings. */
/* global sam, __VERSION__ */
import { keyDialog } from './geminikey.js';
import * as catalog from '../../tizen/src/catalog.js';
import * as online from '../../tizen/src/opensubtitles.js';
import * as natural from '../../tizen/src/natural.js';
import { signIn } from './natural.js';
import * as store from '../../tizen/src/store.js';
import { mergedAt, serverName, shownName, sourceFor, sources } from '../../tizen/src/servers.js';
import { clearListings, forgetMemory } from '../../tizen/src/scraper.js';
import { decode, displayTitle, folderUrl, lastSegment, normalize, parentUrl, titleKey, year } from '../../tizen/src/names.js';
import { rebuild, search, state as index } from '../../tizen/src/search.js';
import { SORTS, categories, quality, setWatched, sorted, titlesOf, watched } from './library.js';
import { VGrid, button, clock, dialog, h, icon, iconButton, menu, notice, number, picker, poster, reason } from './ui.js';
import { app } from './app.js';

const view = Object.assign({ mode: 'grid', size: 168, sort: 'new' }, store.load('view', {}));
const saveView = () => store.save('view', view);
const plural = (n, w) => number(n) + ' ' + w + (n === 1 ? '' : 's');
const join = (list) => list.filter(Boolean).join(', ');

// ------------------------------------------------------------------ one title in a grid or table
/** opt: {sub, progress, go} */
export function card(item, opt) {
  opt = opt || {};
  const c = h('button.card', { title: decode(item.title), onclick: () => (opt.go || (() => app.open(item)))(), oncontextmenu: (e) => { e.preventDefault(); app.itemMenu(e, item, opt); } }, [
    h('div.frame', [poster(item), opt.progress != null && h('div.prog', h('i', { style: 'width:' + Math.round(opt.progress * 100) + '%' })), h('span.quick', { title: 'Play', onclick: (e) => { e.stopPropagation(); (opt.go || (() => app.playItem(item)))(); } }, icon('play', 16))]),
    h('div.name', opt.name || displayTitle(item.title)), h('div.sub', opt.sub != null ? opt.sub : join([item.y || year(item.title), item.subtitle])),
  ]);
  return c;
}
const COLS = 'minmax(0,1fr) 70px 130px 190px 110px';
function row(item) {
  return h('button.tr', { style: 'grid-template-columns:' + COLS, title: decode(item.title), onclick: () => app.open(item), oncontextmenu: (e) => { e.preventDefault(); app.itemMenu(e, item, {}); } }, [
    h('span.tname', [poster(item, 'mini'), h('span', displayTitle(item.title))]), h('span', String(item.y || year(item.title) || '')), h('span', (item.q || [quality(decode(item.title))]).join(', ')), h('span', (item.servers || [serverName(item.url)]).join(', ')), h('span', item.d ? new Date(item.d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''),
  ]);
}

/** Grid or table of titles with the switch between them. */
class Listing {
  constructor(scroller) {
    this.head = h('div.th', { style: 'grid-template-columns:' + COLS }, ['Title', 'Year', 'Quality', 'Server', 'Added'].map((t) => h('span', t)));
    this.grid = new VGrid(scroller, { size: () => (view.mode === 'grid' ? { min: view.size, ratio: 1.5, height: 48, gap: 20 } : { cols: 1, height: 44, gap: 0 }), render: (i) => (view.mode === 'grid' ? card(i, { sub: join([i.y || year(i.title), i.q && i.q[0]]) }) : row(i)) });
    this.el = h('div.listing', [this.head, this.grid.el]);
    this.tools = h('div.tools', [this.sizer = h('input.range', { type: 'range', min: '120', max: '260', step: '4', title: 'Poster size', 'aria-label': 'Poster size', oninput: (e) => { view.size = +e.target.value; saveView(); this.grid.layout(); } }), this.g = iconButton('grid', 'Posters', () => this.mode('grid')), this.r = iconButton('rows', 'List', () => this.mode('list'))]);
    this.sizer.value = view.size;
    this.mode(view.mode);
  }
  mode(m) {
    view.mode = m; saveView();
    this.head.hidden = this.sizer.disabled = false;
    this.head.hidden = m === 'grid'; this.sizer.style.visibility = m === 'grid' ? '' : 'hidden';
    this.g.classList.toggle('on', m === 'grid'); this.r.classList.toggle('on', m !== 'grid');
    this.grid.sig = null; this.grid.clear(); this.grid.layout();
  }
  set(items) { this.grid.set(items); }
  destroy() { this.grid.destroy(); }
}

function problem(title, text, buttons) { return h('div.problem', [h('h2', title), h('p', text), buttons && h('div.dbtns', buttons)]); }
const busy = (text) => h('div.busy', [h('i.spin'), text]);

// ------------------------------------------------------------------ home
export class HomePage {
  constructor() {
    this.name = 'home'; this.title = 'Home';
    this.el = h('div.page.home');
    this.top = h('section.shelf'); this.mine = h('section.shelf'); this.tv = h('section.shelf', { hidden: true });
    this.el.append(this.top, this.mine, this.tv);
    const saved = catalog.savedRows();
    this.rows = categories.map((cat) => {
      const r = { cat, items: saved[cat.id] || [], el: h('section.shelf') };
      this.el.append(r.el);
      this.fill(r);
      return r;
    });
    // Natural BD's newest, right after the first category.
    this.nbd = [['movie', 'New movies on Natural BD'], ['series', 'New series on Natural BD']].map(([kind, title]) => ({ kind, title, el: h('section.shelf', { hidden: true }) }));
    if (this.rows[0]) this.rows[0].el.after(...this.nbd.map((r) => r.el)); else this.el.append(...this.nbd.map((r) => r.el));
    this.wait = busy('Reading the servers');
    this.el.append(this.wait);
    this.library();
    this.refresh();
  }
  shelf(el, title, cards, more, cls) {
    el.hidden = !cards.length;
    if (!cards.length) return;
    const strip = h('div.strip' + (cls ? '.' + cls : ''), cards), by = (d) => strip.scrollBy({ left: d * strip.clientWidth * 0.85, behavior: 'smooth' });
    const l = iconButton('left', 'Back', () => by(-1), 'small'), r = iconButton('right', 'More', () => by(1), 'small');
    const paint = () => { l.hidden = r.hidden = strip.scrollWidth <= strip.clientWidth + 1; l.disabled = strip.scrollLeft < 4; r.disabled = strip.scrollLeft + strip.clientWidth > strip.scrollWidth - 4; };
    strip.addEventListener('scroll', paint, { passive: true });
    new ResizeObserver(paint).observe(strip);
    el.replaceChildren(h('header', [h('h2', title), more && h('button.link', { onclick: more }, 'Show all'), h('span.grow'), l, r]), strip);
  }
  fill(r) {
    const key = r.items.map((i) => i.url).join();
    if (r.key === key) return;
    r.key = key;
    if (r.items.length && this.wait) this.wait.hidden = true;
    this.shelf(r.el, r.cat.name, r.items.map((i) => card(i, { sub: String(year(i.title) || '') })), () => app.go('library', r.cat));
  }
  library() {
    this.shelf(this.top, 'Continue watching', store.continueWatching().map((p) => {
      const it = { title: p.seriesTitle || p.title, url: p.parentUrl || p.url, poster: p.poster };
      return h('button.cont', { onclick: () => app.resume(p), oncontextmenu: (e) => { e.preventDefault(); app.itemMenu(e, it, { progress: p }); } }, [poster(it, 'small'), h('div', [h('div.name', displayTitle(it.title)), h('div.sub', p.seriesTitle && p.title !== p.seriesTitle ? p.title : ''), h('div.prog', h('i', { style: 'width:' + Math.round(store.fraction(p) * 100) + '%' })), h('div.sub', clock(p.dur - p.pos) + ' left')])]);
    }), () => app.go('history'), 'wide');
    this.shelf(this.mine, 'My list', store.getMyList().slice(0, 30).map((i) => card(i)), () => app.go('mylist'));
  }
  natural() {
    this.nbd.forEach((r) => natural.browse(r.kind, { sort: 'updated_desc' }, 0, 24).then(({ items }) => {
      const key = items.map((i) => i.url).join();
      if (r.key === key) return;
      r.key = key;
      this.shelf(r.el, r.title, items.map((i) => card(i, { sub: String(i.y || '') })), () => app.go('natural', { id: r.kind }));
      if (this.err) this.err.remove();
      this.wait.hidden = true;
    }, () => {}));
  }
  refresh() {
    let failed = 0;
    this.natural();
    if (this.err) { this.err.remove(); this.err = null; }
    this.wait.hidden = this.rows.some((r) => r.items.length);
    this.rows.forEach((r) => catalog.categoryRow(r.cat).catch(() => []).then((items) => {
      if (items.length) { r.items = items; this.fill(r); } else failed++;
      if (failed === this.rows.length && this.rows.every((x) => !x.items.length)) {
        this.wait.hidden = true;
        if (this.nbd.some((r) => r.key)) return;
        this.err = problem("Can't reach the servers", 'DHAKA-FLIX and CircleFTP are only available on the SAM Online network. Check that this computer is connected to it.', [button('Try again', 'refresh', () => this.refresh(), 'primary')]);
        this.el.append(this.err);
      }
    }));
  }
  /** The person's channels, then those with live sport. */
  async channels() {
    const l = await natural.channels().catch(() => null);
    if (!l) return;
    const mine = l.channels.filter(isFavourite), list = mine.concat(l.channels.filter((c) => c.sport && !mine.includes(c)));
    this.shelf(this.tv, 'Live TV', list.map((c) => channelCard(c, mine.length > 1 && mine.includes(c) ? mine : l.channels, () => this.channels())), () => app.go('live'));
  }
  shown() { this.library(); this.channels(); }
  reload() { forgetMemory(); this.refresh(); notice('Refreshing'); }
}

// ------------------------------------------------------------------ a whole category
export class LibraryPage {
  constructor(cat) {
    this.name = 'library'; this.id = cat.id; this.title = cat.name; this.cat = cat;
    this.f = { text: '', year: 0, q: '', server: '' };
    this.el = h('div.page');
    this.count = h('span.count');
    this.list = new Listing(this.el);
    const refresh = () => this.paint();
    this.years = picker('Year', [[0, 'All']], 0, (v) => { this.f.year = v; refresh(); });
    this.qs = picker('Quality', [['', 'All']], '', (v) => { this.f.q = v; refresh(); });
    this.sv = picker('Server', [['', 'All']], '', (v) => { this.f.server = v; refresh(); });
    this.sort = picker('Sort', SORTS, view.sort, (v) => { view.sort = v; saveView(); refresh(); });
    this.find = h('input.filter', { type: 'text', placeholder: 'Filter this list', spellcheck: 'false', oninput: () => { this.f.text = this.find.value.trim().toLowerCase(); refresh(); } });
    this.body = h('div');
    this.el.append(h('header.bar', [h('h1', this.title), this.count, h('span.grow'), h('button.link', { onclick: () => app.go('folder', { title: cat.name, url: cat.url }) }, 'Browse folders')]), h('div.bar.sticky', [this.find, this.years, this.qs, this.sv, this.sort, h('span.grow'), this.list.tools]), this.body, this.list.el);
    this.load();
  }
  load() {
    this.stamp = index.count + '|' + index.builtAt;
    this.all = titlesOf(this.cat);
    const uniq = (f) => [...new Set(this.all.flatMap(f))].filter(Boolean), tally = (f, v) => number(this.all.filter((t) => f(t).includes(v)).length);
    const ys = (t) => [t.y], qs = (t) => t.q, ss = (t) => t.servers;
    this.years.setOptions([[0, 'All']].concat(uniq(ys).sort((a, b) => b - a).map((y) => [y, String(y), tally(ys, y)])), this.f.year);
    this.qs.setOptions([['', 'All']].concat(uniq(qs).sort((a, b) => parseInt(b, 10) - parseInt(a, 10)).map((q) => [q, q, tally(qs, q)])), this.f.q);
    this.sv.setOptions([['', 'All']].concat(uniq(ss).map((s) => [s, s, tally(ss, s)])), this.f.server);
    this.sv.hidden = uniq(ss).length < 2;
    this.paint();
  }
  paint() {
    const f = this.f, words = f.text.split(/[^\p{L}\p{N}]+/u).filter(Boolean); // each typed word starts a word of the title: "1" finds 1 and 10, not 21
    const items = sorted(this.all.filter((t) => (!f.year || t.y === f.year) && (!f.q || t.q.includes(f.q)) && (!f.server || t.servers.includes(f.server)) && words.every((w) => (' ' + t.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')).includes(' ' + w))), view.sort);
    this.count.textContent = items.length === this.all.length ? plural(items.length, 'title') : number(items.length) + ' of ' + plural(this.all.length, 'title');
    this.body.replaceChildren(...(items.length ? [] : [this.all.length ? problem('Nothing matches', 'Change or clear the filters to see more titles.') : index.building ? busy('Reading the servers for the first time. Titles appear here as they are found.') : problem('No titles yet', "The list of titles hasn't been read from the servers.", [button('Read it now', 'refresh', () => { rebuild(); this.paint(); }, 'primary')])]));
    this.list.el.hidden = !items.length;
    this.list.set(items);
  }
  /** Index news: keep the scroll position, only redraw when something changed. */
  indexed() { if (this.stamp !== index.count + '|' + index.builtAt || (!index.building && !this.all.length)) this.load(); }
  shown() { this.list.grid.layout(); this.indexed(); }
  destroy() { this.list.destroy(); }
}

// ------------------------------------------------------------------ Natural BD's movies or series
const NATURAL_SORTS = [['latest', 'Newest release'], ['updated_desc', 'Newly added'], ['popular', 'Popular'], ['rating_desc', 'Best rated']];
/** Tens of thousands of titles, fetched a page at a time while scrolling. */
export class NaturalPage {
  constructor({ id }) {
    this.name = 'natural'; this.id = id; this.title = id === 'series' ? 'Series on Natural BD' : 'Movies on Natural BD';
    this.f = { sort: 'latest' };
    this.el = h('div.page');
    this.count = h('span.count'); this.body = h('div'); this.end = h('div.end', { hidden: true }, 'Loading more');
    this.list = new Listing(this.el);
    const pick = (label, key, all) => picker(label, [['', all]], '', (v) => { this.f[key] = v; this.load(); });
    this.years = pick('Year', 'year', 'All'); this.genres = pick('Genre', 'genre', 'All'); this.langs = pick('Language', 'language', 'All');
    let typing = 0;
    this.find = h('input.filter', { type: 'text', placeholder: 'Search this list', spellcheck: 'false', oninput: () => { clearTimeout(typing); typing = setTimeout(() => { this.f.q = this.find.value.trim(); this.load(); }, 350); } });
    this.el.append(h('header.bar', [h('h1', this.title), this.count]), h('div.bar.sticky', [this.find, this.years, this.genres, this.langs, picker('Sort', NATURAL_SORTS, 'latest', (v) => { this.f.sort = v; this.load(); }), h('span.grow'), this.list.tools]), this.body, this.list.el, this.end);
    this.el.addEventListener('scroll', () => this.near(), { passive: true });
    this.load();
    this.filters();
  }
  async filters() {
    const f = await natural.facets(this.id).catch(() => null), opts = (l) => [['', 'All']].concat((l || []).map((v) => [v, String(v)]));
    if (!f || this.dead) return;
    this.ready = true;
    this.years.setOptions(opts(f.years), this.f.year || ''); this.genres.setOptions(opts(f.genres), this.f.genre || '');
    this.langs.setOptions(opts((f.languages || []).filter((l) => l.length > 2)), this.f.language || '');
  }
  async load() {
    const run = this.run = {};
    this.items = []; this.next = 0; this.more = false; this.end.hidden = true;
    this.body.replaceChildren(busy('Reading the list')); this.list.el.hidden = true;
    try {
      const r = await natural.browse(this.id, this.f, 0);
      if (this.run !== run || this.dead) return;
      Object.assign(this, { items: r.items, next: r.next, more: r.more });
      this.count.textContent = plural(r.count, 'title');
      this.body.replaceChildren(...(r.items.length ? [] : [problem('Nothing matches', 'Change or clear the filters to see more titles.')]));
      this.list.el.hidden = !r.items.length;
      this.el.scrollTop = 0;
      this.list.set(r.items);
      if (!this.ready) this.filters();
      this.near();
    } catch (e) {
      if (this.run !== run || this.dead) return;
      this.count.textContent = '';
      this.body.replaceChildren(problem("Can't open Natural BD", reason(e), [button('Try again', 'refresh', () => this.load(), 'primary')]));
    }
  }
  /** Close to the end: the next page. */
  async near() {
    if (!this.more || this.busy || !this.el.isConnected || this.el.scrollTop + this.el.clientHeight * 2 < this.el.scrollHeight) return;
    const run = this.run;
    this.busy = true; this.end.hidden = false;
    let r = null;
    try { r = await natural.browse(this.id, this.f, this.next); } catch (e) { /* asked again on the next scroll */ }
    this.busy = false; this.end.hidden = true;
    if (this.dead) return;
    if (r && this.run === run) {
      const have = new Set(this.items.map((i) => i.url));
      this.items = this.items.concat(r.items.filter((i) => !have.has(i.url))); this.next = r.next; this.more = r.more;
      this.list.grid.more(this.items);
    }
    if (r) this.near();
  }
  shown() { this.list.grid.layout(); this.near(); }
  reload() { this.load(); }
  destroy() { this.dead = true; this.list.destroy(); }
}

// ------------------------------------------------------------------ live TV
const favourites = () => store.load('channels', []);
const isFavourite = (c) => favourites().includes(c.id);
function toggleFavourite(c) { const l = favourites(), on = !l.includes(c.id); store.save('channels', on ? l.concat(c.id) : l.filter((x) => x !== c.id)); notice(on ? c.title + ' added to your channels' : c.title + ' removed from your channels'); }
const hour = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** One channel: logo, name, what is on. all: the list to zap through. */
function channelCard(c, all, changed) {
  const on = natural.onNow(c), after = c.next && c.next !== on && c.next.from > Date.now() ? c.next : null, part = on && on.to > on.from ? (Date.now() - on.from) / (on.to - on.from) : 0;
  const star = h('span.star' + (isFavourite(c) ? '.on' : ''), { title: isFavourite(c) ? 'Remove from your channels' : 'Add to your channels', onclick: (e) => { e.stopPropagation(); toggleFavourite(c); changed(); } }, icon('star', 16));
  return h('button.channel', { 'data-c': c.id, title: [c.title, on && 'Now: ' + on.title, after && hour(after.from) + ': ' + after.title].filter(Boolean).join('\n'), onclick: () => app.watch(all, c), oncontextmenu: (e) => {
    e.preventDefault();
    menu({ x: e.clientX, y: e.clientY }, [{ label: 'Watch', go: () => app.watch(all, c, 'app') }, app.pot.path && { label: 'Open in PotPlayer', go: () => app.watch(all, c, 'pot') }, { label: isFavourite(c) ? 'Remove from your channels' : 'Add to your channels', go: () => { toggleFavourite(c); changed(); } }]);
  } }, [h('img', { src: c.poster, alt: '', loading: 'lazy', draggable: 'false', onerror: (e) => { e.target.style.visibility = 'hidden'; } }), h('div', [h('div.name', c.title), h('div.sub', on ? on.title : c.sport ? 'Live sport' : ''), on && part > 0 && part < 1 && h('div.prog', h('i', { style: 'width:' + Math.round(part * 100) + '%' }))]), star]);
}
export class LivePage {
  constructor() {
    this.name = 'live'; this.title = 'Live TV'; this.group = '';
    this.el = h('div.page.live');
    this.count = h('span.count'); this.tabs = h('div.seg'); this.body = h('div');
    this.find = h('input.filter', { type: 'text', placeholder: 'Find a channel or programme', spellcheck: 'false', oninput: () => this.paint() });
    this.el.append(h('header.bar', [h('h1', 'Live TV'), this.count]), h('div.bar.sticky', [this.find, this.tabs]), this.body);
    this.body.append(busy('Reading the channels'));
    this.load();
    this.timer = setInterval(() => { if (this.el.isConnected && !document.documentElement.classList.contains('playing')) this.load(); }, 60000);
  }
  async load(fresh) {
    try { this.data = await natural.channels(fresh); } catch (e) {
      if (!this.dead && !this.data) this.body.replaceChildren(problem("Can't open live TV", reason(e), [button('Try again', 'refresh', () => { this.body.replaceChildren(busy('Reading the channels')); this.load(true); }, 'primary')]));
      return;
    }
    if (!this.dead) this.paint();
  }
  paint() {
    if (!this.data) return;
    const all = this.data.channels, q = normalize(this.find.value), mine = all.filter(isFavourite), again = () => this.paint();
    const hit = (c) => !q || normalize([c.title, (natural.onNow(c) || {}).title].join(' ')).includes(q), group = this.data.groups.includes(this.group) ? this.group : '';
    const list = all.filter((c) => (!group || c.group === group) && hit(c)), sport = !group && !q ? all.filter((c) => c.sport) : [];
    this.count.textContent = plural(list.length, 'channel');
    this.tabs.replaceChildren(...[''].concat(this.data.groups).map((g) => h('button' + (g === group ? '.on' : ''), { onclick: () => { this.group = g; this.el.scrollTop = 0; this.paint(); } }, g || 'All')));
    const zap = this.data.channels, part = (title, l, own) => l.length > 0 && h('section', [title && h('h2', title), h('div.channels', l.map((c) => channelCard(c, own && l.length > 1 ? l : zap, again)))]);
    const focus = document.activeElement && document.activeElement.dataset.c;
    this.body.replaceChildren(...(list.length ? [!group && !q && part('Your channels', mine, true), part('Live sport now', sport), ...(group || q ? [part('', list)] : this.data.groups.map((g) => part(g, list.filter((c) => c.group === g))))].filter(Boolean) : [problem('No channel matches', 'Try fewer letters, or choose All.')]));
    if (focus) { const e = this.body.querySelector('[data-c="' + CSS.escape(focus) + '"]'); if (e) e.focus({ preventScroll: true }); }
  }
  shown() { this.load(); }
  reload() { this.load(true); }
  destroy() { this.dead = true; clearInterval(this.timer); }
}

// ------------------------------------------------------------------ search, my list, history
export class SearchPage {
  constructor(q) {
    this.name = 'search'; this.title = 'Search'; this.kind = 'all';
    this.el = h('div.page');
    this.h1 = h('h1'); this.count = h('span.count'); this.tabs = h('div.seg'); this.body = h('div');
    this.list = new Listing(this.el);
    this.el.append(h('header.bar', [this.h1, this.count]), h('div.bar.sticky', [this.tabs, h('span.grow'), this.list.tools]), this.tv = h('section', { hidden: true }), this.body, this.list.el);
    this.set(q || '');
  }
  set(q) {
    this.q = q; this.h1.textContent = q ? 'Results for “' + q + '”' : 'Search';
    this.local = search(q, 400).map((r) => Object.assign(r, { y: +(year(r.title) || 0), q: [quality(decode(r.title))].filter(Boolean), servers: r.both ? ['DHAKA-FLIX', 'CircleFTP'] : [serverName(r.url)] }));
    if (this.askedFor !== q) { this.askedFor = q; this.far = []; clearTimeout(this.wait); if (q.length > 1) this.wait = setTimeout(() => natural.search(q).then((l) => { if (this.q === q) { this.far = l; this.join(); this.paint(); } }, () => {}), 300); }
    this.join();
    this.paint();
    natural.channels().then((l) => {
      if (this.q !== q) return;
      const n = normalize(q).replace(/ /g, ''), hits = n.length > 1 ? l.channels.filter((c) => normalize(c.title).replace(/ /g, '').includes(n)).slice(0, 12) : [];
      this.tv.hidden = !hits.length;
      this.tv.replaceChildren(...(hits.length ? [h('h2', 'Live TV'), h('div.channels', hits.map((c) => channelCard(c, l.channels, () => this.set(this.q))))] : []));
      if (!this.hits.length && hits.length) this.body.replaceChildren();
    }, () => {});
  }
  /** Natural BD's matches between the others: a title that is on both is shown once. */
  join() {
    const q = normalize(this.q), by = new Map(), key = (r) => (r.isSeries ? 's|' : 'm|') + titleKey(r.title);
    this.local.forEach((r) => { r.servers = r.servers.filter((s) => s !== 'Natural BD'); if (!r.isVideo && !by.has(key(r))) by.set(key(r), r); });
    const rest = this.far.filter((r) => { const same = titleKey(r.title) && by.get(key(r)); if (same) same.servers.push('Natural BD'); return !same; });
    const rank = (r) => { const t = normalize(displayTitle(r.title)).replace(/ (19|20)\d\d$/, ''); return t === q ? 0 : t.startsWith(q + ' ') ? 1 : (' ' + t + ' ').includes(' ' + q + ' ') ? 2 : 3; };
    this.hits = rest.length ? this.local.concat(rest).map((r, i) => [rank(r), i, r]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]) : this.local;
  }
  paint() {
    const k = { all: this.hits, movies: this.hits.filter((r) => !r.isSeries), series: this.hits.filter((r) => r.isSeries) };
    this.tabs.replaceChildren(...[['all', 'All'], ['movies', 'Movies'], ['series', 'Series']].map(([id, l]) => h('button' + (this.kind === id ? '.on' : ''), { onclick: () => { this.kind = id; this.paint(); } }, l + ' ' + number(k[id].length))));
    const items = k[this.kind];
    this.body.replaceChildren(...(items.length || !this.q || !this.tv.hidden ? [] : [problem('No titles found', index.building ? 'The servers are still being read, so the list is not complete yet.' : 'Check the spelling, or try fewer words.')]));
    this.list.el.hidden = !items.length;
    this.list.set(items);
  }
  indexed() { if (index.building && this.at && Date.now() - this.at < 2500) return; this.at = Date.now(); if (this.stamp !== index.count) { this.stamp = index.count; const y = this.el.scrollTop; this.set(this.q); this.el.scrollTop = y; } }
  shown() { this.list.grid.layout(); app.searchText(this.q); }
  destroy() { this.list.destroy(); }
}
export class MyListPage {
  constructor() {
    this.name = 'mylist'; this.title = 'My list';
    this.el = h('div.page');
    this.count = h('span.count'); this.body = h('div'); this.list = new Listing(this.el);
    this.el.append(h('header.bar', [h('h1', 'My list'), this.count, h('span.grow'), this.list.tools]), this.body, this.list.el);
  }
  shown() {
    const items = store.getMyList();
    this.count.textContent = plural(items.length, 'title');
    this.body.replaceChildren(...(items.length ? [] : [problem('Your list is empty', 'Right-click any title and choose “Add to my list” to keep it here.')]));
    this.list.el.hidden = !items.length;
    this.list.set(items);
  }
  destroy() { this.list.destroy(); }
}
export class HistoryPage {
  constructor() { this.name = 'history'; this.title = 'History'; this.el = h('div.page'); }
  shown() {
    const all = Object.values(store.load('progress', {})).filter((p) => p.dur > 1).sort((a, b) => b.at - a.at), days = new Map();
    all.forEach((p) => { const d = new Date(p.at).toDateString(); if (!days.has(d)) days.set(d, []); days.get(d).push(p); });
    const name = (d) => (d === new Date().toDateString() ? 'Today' : d === new Date(Date.now() - 864e5).toDateString() ? 'Yesterday' : new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }));
    this.el.replaceChildren(h('header.bar', [h('h1', 'History'), h('span.count', plural(all.length, 'video')), h('span.grow'), all.length ? button('Clear history', null, () => { const d = dialog('Clear history?', h('p', 'This also forgets where you stopped in every video.'), [button('Cancel', null, () => d.close()), button('Clear history', null, () => { all.forEach((p) => store.removeProgress(p.url)); d.close(); this.shown(); }, 'primary')]); }) : null]),
      ...(all.length ? [...days].map(([d, list]) => h('section.hist', [h('h2', name(d)), ...list.map((p) => {
        const it = { title: p.seriesTitle || p.title, url: p.parentUrl || p.url, poster: p.poster };
        return h('button.tr', { style: 'grid-template-columns:minmax(0,1fr) 220px 110px 70px', onclick: () => app.resume(p), oncontextmenu: (e) => { e.preventDefault(); app.itemMenu(e, it, { progress: p }); } }, [h('span.tname', [poster(it, 'mini'), h('span', displayTitle(it.title) + (p.seriesTitle && p.title !== p.seriesTitle ? ', ' + p.title : ''))]), h('div.prog', h('i', { style: 'width:' + Math.round(store.fraction(p) * 100) + '%' })), h('span', store.fraction(p) > 0.95 ? 'Finished' : clock(p.dur - p.pos) + ' left'), h('span', new Date(p.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))]);
      })])) : [problem('Nothing watched yet', 'Videos you play are listed here, with the place where you stopped.')]));
  }
}

// ------------------------------------------------------------------ a folder or a title
export class FolderPage {
  constructor(item) {
    this.name = 'folder'; this.item = item; this.url = folderUrl(item.url); this.title = displayTitle(item.title);
    this.el = h('div.page');
    this.load();
  }
  async load(keep) {
    if (!keep) this.el.replaceChildren(busy('Opening ' + displayTitle(this.item.title)));
    // Started on another copy last time: open that one.
    if (!this.chosen) {
      this.chosen = true;
      const all = catalog.versionsOf(this.url, this.item.title), last = all.length > 1 && store.lastWatchedUnder(all.map((v) => v.url)), v = last && all.find((x) => last.url.startsWith(x.url));
      if (v) this.at(v);
    }
    const it = this.item, alive = () => !this.dead && it === this.item;
    const saved = await catalog.loadFolder(it.url, it.title, it.poster, true).catch(() => null);
    if (!alive()) return;
    if (saved) this.apply(saved);
    try {
      const fresh = await catalog.loadFolder(it.url, it.title, it.poster);
      if (alive() && JSON.stringify(fresh) !== JSON.stringify(saved)) this.apply(fresh);
    } catch (e) {
      if (saved || !alive()) return;
      if (e.plain) { this.el.replaceChildren(problem("Couldn't open " + displayTitle(it.title), e.message, [button('Try again', 'refresh', () => this.load(), 'primary'), button('Go back', null, () => app.back())])); return; }
      for (const v of catalog.versionsOf(this.url, it.title).filter((x) => x.url !== this.url)) {
        const c = await catalog.loadFolder(v.url, v.title, it.poster).catch(() => null);
        if (!alive()) return;
        if (!c || c.kind !== 'title') continue;
        notice(serverName(it.url) + " isn't answering. Opened the copy on " + v.server + '.', 5000);
        this.at(v);
        this.apply(c);
        return;
      }
      const who = mergedAt(folderUrl(it.url)) ? 'The servers' : serverName(it.url);
      this.el.replaceChildren(problem("Couldn't open " + displayTitle(it.title), e.status === 404 ? 'It is no longer on ' + who + '.' : who + (who === 'The servers' ? " aren't" : " isn't") + ' answering. (' + e.message + ')', [button('Try again', 'refresh', () => this.load(), 'primary'), button('Go back', null, () => app.back())]));
    }
  }
  at(v) { this.item = { title: v.title, url: v.url, poster: this.item.poster }; this.url = folderUrl(v.url); }
  apply(c) {
    this.c = c;
    if (c.kind === 'grid') this.grid(c); else this.titlePage(c);
  }
  grid(c) {
    if (!this.list) this.list = new Listing(this.el);
    this.el.replaceChildren(h('header.bar', [h('h1', decode(this.item.title)), h('span.count', plural(c.items.length, 'item')), h('span.grow'), this.list.tools]), c.items.length ? this.list.el : problem('This folder is empty', 'There are no videos or folders in it.'));
    this.list.set(c.items.map((i) => Object.assign({ q: [quality(decode(i.title))].filter(Boolean), servers: mergedAt(i.url) ? [] : [serverName(i.url)] }, i)));
  }

  titlePage(c) {
    const t = c.item, versions = catalog.versionsOf(this.url, this.item.title);
    this.versions = versions;
    this.urls = versions.map((v) => v.url);
    this.actions = h('div.actions'); this.facts = h('p.facts'); this.state = h('div.state'); this.files = h('section.files');
    const kids = [h('div.title', [poster(t, 'large'), h('div.about', [h('h1', displayTitle(t.title)), this.facts, this.state, this.actions])])];
    kids.push(this.copies = h('section'), this.files, this.more = h('section.shelf', { hidden: true }));
    this.el.replaceChildren(...kids);
    this.paintVersions();
    const src = sourceFor(this.url), here = this.url;
    natural.find(this.item.title, !!(src && src.isSeries)).then((there) => { if (there && !this.dead && this.url === here) { this.versions = catalog.versionsOf(here, this.item.title); this.urls = this.versions.map((v) => v.url); this.paintVersions(); } });
    if (c.seasons.length) {
      const last = store.lastWatchedUnder(this.urls), want = (n) => c.seasons.findIndex((s) => { const m = /(\d{1,2})/.exec(displayTitle(s.name)); return m && +m[1] === n; });
      let i = this.season != null ? want(this.season) : last ? c.seasons.findIndex((s) => last.url.startsWith(folderUrl(s.url))) : 0;
      if (i < 0) i = 0;
      this.pickSeason(i);
    } else { this.eps = c.files; this.paintFiles(); }
    this.paintTop();
    if (this.related) HomePage.prototype.shelf(this.more, 'In the same folder', this.related.map((i) => card(i, { sub: String(year(i.title) || '') })));
    else catalog.related(this.url).then((l) => { this.related = l; if (!this.dead && this.more) HomePage.prototype.shelf(this.more, 'In the same folder', l.map((i) => card(i, { sub: String(year(i.title) || '') }))); });
  }
  paintVersions() {
    this.copies.hidden = this.versions.length < 2;
    if (this.versions.length > 1) this.copies.replaceChildren(h('h2', 'Versions'), h('div.table', this.versions.map((v) => {
      const p = v.label.split(' · ');
      return h('button.tr' + (v.url === this.url ? '.on' : ''), { style: 'grid-template-columns:24px 130px 200px minmax(0,1fr)', title: decode(v.title), onclick: () => this.pick(v) }, [h('span.radio'), h('span', p[0]), h('span', p[1] || ''), h('span.dim', p.slice(2).join(', ') || decode(v.title))]);
    })));
  }
  async pickSeason(i) {
    const s = this.c.seasons[i], m = /(\d{1,2})/.exec(displayTitle(s.name));
    this.si = i; this.season = m ? +m[1] : null; this.eps = null;
    this.paintFiles();
    const old = await catalog.episodes(s, true).catch(() => null);
    if (this.dead || this.si !== i || this.c.seasons[i] !== s) return;
    if (old) { this.eps = old; this.paintFiles(); }
    const now = await catalog.episodes(s).catch(() => null);
    if (this.dead || this.si !== i || this.c.seasons[i] !== s) return;
    this.eps = now || old || []; this.lost = !now && !old;
    this.paintFiles(); this.paintTop();
  }
  paintTop() {
    const c = this.c, t = c.item, f = c.files[0], last = store.lastWatchedUnder(this.urls), on = store.inProgress(last), mine = this.urls.filter(store.isSaved);
    const fact = (x) => x && h('span', x);
    this.facts.replaceChildren(...[fact(year(t.title)), fact(shownName(this.url)), fact(c.seasons.length ? plural(c.seasons.length, 'season') : c.isSeries ? plural(c.files.length, 'episode') : null), fact(quality(decode(this.item.title)) || (f && quality(decode(f.url)))), !c.isSeries && fact(f && f.size), fact(serverName(this.url))].filter(Boolean));
    this.state.replaceChildren(...(on ? [h('div.prog', h('i', { style: 'width:' + Math.round(store.fraction(last) * 100) + '%' })), h('span', (c.isSeries ? last.title + ', ' : '') + clock(last.dur - last.pos) + ' left')] : []));
    const start = () => app.playItem({ title: t.title, url: this.url, poster: t.poster });
    this.actions.replaceChildren(button(on ? 'Resume' : 'Play', 'play', start, 'primary'), ...[on && !c.isSeries && button('Play from start', null, () => app.play(Object.assign(catalog.planFor(catalog.toQueue(c.files, t), 0), { start: 0 }))),
      app.pot.path && button('Open in PotPlayer', 'external', () => app.playItem({ title: t.title, url: this.url, poster: t.poster }, 'pot')),
      button(mine.length ? 'In my list' : 'Add to my list', mine.length ? 'check' : 'plus', () => { app.toggleList({ url: mine[0] || this.url, title: t.title, poster: t.poster, subtitle: t.subtitle }); this.paintTop(); }),
      iconButton('more', 'More', (e) => app.itemMenu(e.currentTarget, { title: t.title, url: this.url, poster: t.poster }, { short: true }))].filter(Boolean));
  }
  paintFiles() {
    const c = this.c, eps = this.eps, t = c.item;
    const head = [h('h2', c.isSeries ? 'Episodes' : 'Files')];
    if (c.seasons.length > 1) head.push(picker('', c.seasons.map((s, i) => [i, displayTitle(s.name)]), this.si, (i) => this.pickSeason(i))); else if (c.seasons.length) head.push(h('span.count', displayTitle(c.seasons[0].name)));
    if (eps) head.push(h('span.count', plural(eps.length, c.isSeries ? 'episode' : 'file')), h('span.grow'), c.isSeries && eps.length ? h('button.link', { onclick: () => { setWatched(eps, !eps.every((e) => watched(e.url)), t); this.paintFiles(); this.paintTop(); } }, eps.every((e) => watched(e.url)) ? 'Mark season as unwatched' : 'Mark season as watched') : null);
    const cols = 'grid-template-columns:36px ' + (c.isSeries ? '100px ' : '') + 'minmax(0,1fr) 130px 90px 36px', play = (i, how) => app.play(catalog.planFor(catalog.toQueue(eps, t), i), how);
    this.files.replaceChildren(h('header.bar', head.filter(Boolean)), !eps ? busy('Reading the folder') : !eps.length ? problem(this.lost ? "This season can't be read right now" : 'No video files here', this.lost ? serverName(this.url) + " isn't answering." : 'The folder has no videos in it.', this.lost && [button('Try again', 'refresh', () => this.pickSeason(this.si), 'primary')]) : h('div.table', eps.map((e, i) => {
      const p = store.progressFor(e.url), f = store.fraction(p), done = watched(e.url);
      const more = (at) => menu(at, [{ label: 'Play', go: () => play(i) }, app.pot.path && { label: 'Open in PotPlayer', go: () => play(i, 'pot') }, { label: done ? 'Mark as unwatched' : 'Mark as watched', go: () => { setWatched([e], !done, t); this.paintFiles(); this.paintTop(); } }, '-', { label: 'Copy link', go: () => app.copy(e.url) }]);
      return h('div.tr.file' + (done ? '.done' : ''), { style: cols, tabIndex: 0, title: decode(lastSegment(e.url)), onclick: () => play(i), onkeydown: (k) => { if (k.key === 'Enter') play(i); }, oncontextmenu: (k) => { k.preventDefault(); more({ x: k.clientX, y: k.clientY }); } }, [
        h('span.no', [done ? icon('check', 14) : h('b', String(i + 1)), icon('play', 14)]), c.isSeries && h('span', e.title), h('span.dim', decode(lastSegment(e.url))), f > 0.02 && !done ? h('div.prog', { title: clock(p.dur - p.pos) + ' left' }, h('i', { style: 'width:' + Math.round(f * 100) + '%' })) : h('span'), h('span.num', e.size || ''), h('span', { onclick: (k) => k.stopPropagation() }, iconButton('more', 'More', (k) => more(k.currentTarget), 'small'))]);
    })));
  }
  pick(v) { if (v.url === this.url) return; this.at(v); this.load(true); }
  shown() { if (this.list) this.list.grid.layout(); if (this.c && this.c.kind === 'title') { this.paintTop(); if (this.eps) this.paintFiles(); } }
  reload() { forgetMemory(); this.load(true); }
  destroy() { this.dead = true; if (this.list) this.list.destroy(); }
}

// ------------------------------------------------------------------ settings
export class SettingsPage {
  constructor() { this.name = 'settings'; this.title = 'Settings'; this.el = h('div.page.settings'); }
  shown() { this.paint(); this.natural(); }
  async natural() {
    const line = (text, control) => this.site.replaceChildren(h('h2', 'Natural BD'), h('div.line', [h('div', [h('b', 'Account'), h('p', text)]), h('div.ctl', control || [])]));
    line('Asking the site');
    try {
      const a = await natural.account();
      if (a) line('Signed in as ' + a.name + '.', [button('Sign out', null, async () => { try { await natural.signOut(); } catch (e) { notice(reason(e), 5000); } this.natural(); })]);
      else line('Its videos need an account of the site. You sign in there with a code, not here.', [button('Sign in', null, () => signIn(() => this.natural()))]);
    } catch (e) { line(reason(e), [button('Try again', null, () => this.natural())]); }
  }
  paint() {
    const s = store.settings, u = app.update, opt = (key, list, after) => picker('', list, s[key], (v) => { store.setSetting(key, v); if (after) after(v); });
    const line = (title, text, control) => h('div.line', [h('div', [h('b', title), text && h('p', text)]), h('div.ctl', control)]);
    const toggle = (key) => h('input.sw', { type: 'checkbox', checked: !!s[key], 'aria-label': key, onchange: (e) => store.setSetting(key, e.target.checked) });
    const words = { checking: 'Checking for updates', latest: 'You have the newest version.', found: 'Version ' + u.version + ' is ready to install.', loading: 'Downloading version ' + u.version + ', ' + Math.round((u.part || 0) * 100) + '%', installing: 'Installing. The app restarts by itself.', failed: "Couldn't update: " + u.error + '.' }[u.state] || '';
    const top = this.el.scrollTop;
    this.el.replaceChildren(...[h('header.bar', h('h1', 'Settings')),
      h('section', [h('h2', 'Playback'),
        line('Video player', app.pot.path ? 'PotPlayer opens in its own window. Where you stop is saved in both.' : "PotPlayer wasn't found on this computer. Install it or point to it to use it here.", app.pot.path ? opt('player', [['app', 'Built-in player'], ['pot', 'PotPlayer']]) : button('Locate PotPlayer', null, () => app.pot.locate().then(() => this.paint()))),
        line('Play the next episode automatically', null, toggle('autoplayNext')),
        line('Preferred audio', 'Used when a video has several languages.', opt('audioLanguage', store.LANG_AUDIO)),
        line('Preferred subtitles', null, opt('subtitleLanguage', store.LANG_SUBS)),
        line('Arrow keys jump', null, opt('skip', [[5, '5 seconds'], [10, '10 seconds'], [15, '15 seconds'], [30, '30 seconds']]))]),
      h('section', [h('h2', 'Appearance'), line('Theme', null, picker('', [['dark', 'Dark'], ['light', 'Light'], ['system', 'Same as Windows']], app.info.theme, (v) => { app.info.theme = v; sam.window('theme', v); })), line('Text and picture size', 'Ctrl and + or − changes it, Ctrl+0 resets it.', null)]),
      online.isConfigured() && h('section', [h('h2', 'Online subtitles'), line('OpenSubtitles account', s.osUser ? 'Signed in as ' + s.osUser + '. 20 downloads a day.' : 'Works without an account for 5 downloads a day, or 20 with a free one.', s.osUser ? button('Sign out', null, () => { store.setSetting('osUser', ''); store.setSetting('osPass', ''); online.logout(); this.paint(); }) : button('Sign in', null, () => this.signIn()))]),
      h('section', [h('h2', 'Subtitle explanation'), line('Gemini API key', s.geminiKey ? 'Saved. While a video plays, open Subtitles and choose Bangla or English under Explain with Gemini.' : 'Shows what difficult English lines mean as a second subtitle. Needs your own key from Google.', s.geminiKey ? button('Remove', null, () => { store.setSetting('geminiKey', ''); this.paint(); }) : button('Add key', null, () => keyDialog(() => this.paint())))]),
      this.site = this.site || h('section'),
      h('section', [h('h2', 'Library'), line('Title list', index.building ? 'Reading the servers, ' + number(index.count) + ' titles so far.' : number(index.count) + ' titles' + (index.builtAt ? ', updated ' + new Date(index.builtAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '') + '. It refreshes once a day.', button('Update now', 'refresh', () => { rebuild(); this.paint(); })), line('Saved folders and pictures', 'Clear these if a folder or poster looks out of date.', button('Clear', null, () => { clearListings(); store.clearPosters(); notice('Cleared'); }))]),
      h('section', [h('h2', 'About'), line('SAM Online TV ' + __VERSION__, words, [u.state === 'found' ? button('Install', 'download', () => app.install(), 'primary') : button('Check for updates', 'refresh', () => app.checkUpdate(true)), (u.state === 'failed' || app.info.portable) && button('Open download page', 'external', () => sam.update('page'))].filter(Boolean)),
        line('System', join([app.info.os, 'mpv 0.42', app.pot.path && 'PotPlayer found', app.info.portable && 'portable copy', app.lastError && 'last playback error: ' + app.lastError]), button('Copy details', null, () => app.copy('SAM Online TV ' + __VERSION__ + '\n' + app.info.os + '\nPotPlayer: ' + (app.pot.path || 'not found') + '\nLast error: ' + (app.lastError || 'none') + '\nUpdate: ' + (u.error || u.state || '-')))), line('Keyboard shortcuts', null, button('Show', null, () => app.shortcuts()))])].filter(Boolean));
    this.el.scrollTop = top;
  }
  signIn() {
    const user = h('input.field', { type: 'text', autocomplete: 'off' }), pass = h('input.field', { type: 'password' }), msg = h('p.msg');
    const go = async () => {
      if (!user.value.trim() || !pass.value) return;
      msg.textContent = 'Signing in';
      try { const n = await online.login(user.value.trim(), pass.value); store.setSetting('osUser', user.value.trim()); store.setSetting('osPass', pass.value); d.close(); notice('Signed in. ' + n + ' downloads a day.'); this.paint(); } catch (e) { msg.textContent = e.message; }
    };
    pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    const d = dialog('Sign in to OpenSubtitles', [h('label', ['Username', user]), h('label', ['Password', pass]), msg], [button('Cancel', null, () => d.close()), button('Sign in', null, go, 'primary')]);
  }
  indexed() { if (!this.t) this.t = setTimeout(() => { this.t = 0; if (app.page() === this) this.paint(); }, 1200); }
}
