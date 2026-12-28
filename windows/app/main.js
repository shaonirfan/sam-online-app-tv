/** Window frame around the pages: sidebar, toolbar, status bar, history, shortcuts. */
/* global sam */
import { configure } from '../../tizen/src/opensubtitles.js';
import { setGemini } from '../../tizen/src/explain.js';
import * as catalog from '../../tizen/src/catalog.js';
import * as store from '../../tizen/src/store.js';
import { circleCategories, setCircleApi } from '../../tizen/src/circle.js';
import { findSubtitles } from '../../tizen/src/subtitles.js';
import { displayTitle } from '../../tizen/src/names.js';
import { onState, state as index, warmUp } from '../../tizen/src/search.js';
import { pruneListings } from '../../tizen/src/store.js';
import { request } from '../../tizen/src/http.js';
import { setSources, sources } from '../../tizen/src/servers.js';
import * as natural from '../../tizen/src/natural.js';
import { allowed, setup as setupNatural } from './natural.js';
import { app } from './app.js';
import { Player } from './player.js';
import { FolderPage, HistoryPage, HomePage, LibraryPage, LivePage, MyListPage, NaturalPage, SearchPage, SettingsPage } from './pages.js';
import { categories, setWatched, watched } from './library.js';
import { closeMenu, dialog, button, h, icon, iconButton, menu, menuOpen, notice, number, reason } from './ui.js';

if (window.SAM_PREVIEW) { const p = JSON.parse(JSON.stringify(window.SAM_PREVIEW)); setSources(p.categories); if (p.circleApi) setCircleApi(p.circleApi); if (p.gemini) setGemini(p.gemini); if (p.os) configure(p.os); }
const root = document.documentElement, KINDS = { home: HomePage, library: LibraryPage, natural: NaturalPage, live: LivePage, folder: FolderPage, search: SearchPage, mylist: MyListPage, history: HistoryPage, settings: SettingsPage };
let trail = [], at = -1, player = null;
if (store.settings.skip == null) store.settings.skip = 10;
if (store.settings.player == null) store.settings.player = 'app';

// ------------------------------------------------------------------ frame
const main = h('main'), search = h('input', { type: 'text', placeholder: 'Search movies and series', spellcheck: 'false', 'aria-label': 'Search' }), clear = iconButton('close', 'Clear', () => { search.value = ''; typed(); search.focus(); }, 'small');
const back = iconButton('left', 'Back (Alt+Left)', () => app.back()), fwd = iconButton('right', 'Forward (Alt+Right)', () => app.forward()), again = iconButton('refresh', 'Refresh (F5)', () => { const p = app.page(); if (p.reload) p.reload(); });
const nav = h('nav'), bar = { servers: h('span.servers'), index: h('span'), pot: h('span'), update: h('span') };
const link = (label, ic, name, arg) => h('button.nav', { 'data-id': arg ? name + ':' + arg.id : name, onclick: () => app.go(name, arg) }, [icon(ic), h('span', label)]);
document.getElementById('app').append(
  h('aside.sidebar', [h('div.brand', [h('b', 'SAM'), ' Online TV']), nav, link('Settings', 'settings', 'settings')]),
  h('div.right', [h('header.toolbar', [back, fwd, again, h('label.search', [icon('search', 16), search, clear])]), main]),
  h('footer.status', [bar.servers, bar.index, h('span.grow'), bar.pot, bar.update]));
const movies = categories.filter((c) => !c.isSeries), series = categories.filter((c) => c.isSeries);
nav.append(link('Home', 'home', 'home'), link('My list', 'list', 'mylist'), link('History', 'history', 'history'), h('h3', 'Movies'), ...movies.map((c) => link(c.name, 'film', 'library', c)), ...(series.length ? [h('h3', 'Series'), ...series.map((c) => link(c.name, 'tv', 'library', c))] : []),
  h('h3', 'Natural BD'), link('Live TV', 'live', 'live'), link('Movies', 'film', 'natural', { id: 'movie' }), link('Series', 'tv', 'natural', { id: 'series' }));

function paintFrame() {
  const p = app.page(), id = p && (p.name === 'library' || p.name === 'natural' ? p.name + ':' + p.id : p.name);
  document.querySelectorAll('.nav').forEach((n) => { const on = n.dataset.id === id; n.classList.toggle('on', on); if (on) n.scrollIntoView({ block: 'nearest' }); });
  back.disabled = at < 1; fwd.disabled = at >= trail.length - 1; again.disabled = !(p && p.reload);
  clear.hidden = !search.value;
}
function show(p, before) {
  if (before && before !== p) { before.top = before.el.scrollTop; before.el.remove(); }
  if (!p.el.isConnected) main.append(p.el);
  p.el.scrollTop = p.top || 0;
  if (p.shown) p.shown();
  p.el.scrollTop = p.top || 0;
  if (p.name !== 'search' && document.activeElement !== search) search.value = '';
  paintFrame();
}
Object.assign(app, {
  page: () => trail[at],
  go(name, arg) {
    closeMenu();
    const now = app.page();
    if (now && now.name === name && name !== 'folder' && ((name !== 'library' && name !== 'natural') || now.id === arg.id)) { now.el.scrollTop = 0; return; }
    const p = new KINDS[name](arg);
    trail.splice(at + 1).forEach((x) => x.destroy && x.destroy());
    trail.push(p);
    if (trail.length > 30) { const x = trail.shift(); if (x.destroy) x.destroy(); }
    at = trail.length - 1;
    show(p, now);
  },
  back() { if (at > 0) { const now = app.page(); at--; show(app.page(), now); } },
  forward() { if (at < trail.length - 1) { const now = app.page(); at++; show(app.page(), now); } },
  searchText(q) { if (document.activeElement !== search) search.value = q; clear.hidden = !search.value; },
  async copy(text) { try { sam.window('copy', await natural.realUrl(text)); notice('Copied'); } catch (e) { notice(reason(e), 5000); } },

  // ---------------------------------------------------------------- opening and playing
  open(item) { if (item.isVideo) app.playItem(item); else app.go('folder', item); },
  async playItem(item, how) {
    try { await app.play(await catalog.resolvePlay(item), how); } catch (e) { if (/Nothing playable/.test(e.message)) app.go('folder', item); else notice("Couldn't play " + displayTitle(item.title) + ': ' + reason(e), 5000); }
  },
  /** A TV channel, with the others behind the next / previous buttons. */
  watch(channels, c, how) { app.play({ queue: channels.map((x) => ({ ...x })), index: Math.max(0, channels.findIndex((x) => x.url === c.url)), start: 0 }, how); },
  async resume(p) { app.play(await catalog.siblingsPlan(p.url, p.seriesTitle, p.poster)); },
  /** how: 'pot' or 'app'; otherwise the player chosen in Settings. */
  async play(plan, how) {
    const first = plan.queue[plan.index].url;
    if (natural.isNatural(first) && !plan.allowed) { try { await allowed(first, () => app.play({ ...plan, allowed: true }, how)); } catch (e) { notice(reason(e), 6000); } return; }
    if ((how || store.settings.player) === 'pot' && app.pot.path) { if (await app.potPlay(plan)) return; if (how) return; }
    if (player) return;
    player = new Player(plan, () => { if (!player) return; player.close(); document.getElementById('player').replaceChildren(); player = null; root.classList.remove('playing'); if (app.full && !app.wasFull) sam.window('fullscreen', false); show(app.page()); });
    app.wasFull = app.full;
    document.getElementById('player').append(player.el);
    root.classList.add('playing');
    if (document.activeElement) document.activeElement.blur();
  },
  toggleList(item) { const on = store.toggleSaved({ url: item.url, title: item.title, poster: item.poster, subtitle: item.subtitle }); notice(on ? 'Added to my list' : 'Removed from my list'); },
  /** opt.progress: a history entry; opt.short: opened from the title's own page */
  itemMenu(e, item, opt) {
    const p = opt.progress, saved = store.isSaved(item.url), refresh = () => { const x = app.page(); if (x.shown) x.shown(); };
    menu(e instanceof Element ? e : { x: e.clientX, y: e.clientY }, [
      !opt.short && { label: p ? 'Resume' : 'Play', go: () => (p ? app.resume(p) : app.playItem(item)) }, !opt.short && app.pot.path && { label: 'Open in PotPlayer', go: async () => (p ? app.play(await catalog.siblingsPlan(p.url, p.seriesTitle, p.poster), 'pot') : app.playItem(item, 'pot')) }, !opt.short && !item.isVideo && { label: 'Details', go: () => app.go('folder', item) }, !opt.short && '-',
      { label: saved ? 'Remove from my list' : 'Add to my list', go: () => { app.toggleList(item); refresh(); } },
      p && { label: watched(p.url) ? 'Mark as unwatched' : 'Mark as watched', go: () => { if (watched(p.url)) store.removeProgress(p.url); else store.saveProgress({ ...p, pos: p.dur }); refresh(); } }, p && { label: 'Remove from history', go: () => { store.removeProgress(p.url); refresh(); } }, '-',
      !/\.merged\/|natural\.sam\//.test(item.url) && { label: 'Open folder in browser', go: () => sam.window('browse', item.isVideo ? item.url.replace(/[^/]*$/, '') : item.url) }, !natural.isNatural(item.url) && { label: 'Copy link', go: () => app.copy(item.url) },
    ].filter(Boolean));
  },

  // ---------------------------------------------------------------- PotPlayer
  async potPlay(plan) {
    let items = plan.queue[plan.index].live ? [plan.queue[plan.index]] : plan.queue.slice(plan.index);
    const it = items[0], ours = {};
    if (potOff) { notice('PotPlayer is already playing a video from here. Close it first.', 5000); return false; }
    const last = {}, save = () => Object.keys(last).forEach((url) => { const q = items.find((i) => i.url === url), l = last[url]; if (q && !q.live && l.pos >= 3000) store.saveProgress({ url, title: q.title, seriesTitle: q.seriesTitle, parentUrl: q.parentUrl, poster: q.poster, pos: l.pos, dur: l.dur, at: l.at }); });
    potOff = sam.onPot((e) => {
      if (e.closed) { potOff(); potOff = null; save(); bar.pot.replaceChildren(); if (!player && app.page().shown) app.page().shown(); return; }
      e = { ...e, url: ours[e.url] || e.url };
      // PotPlayer went on to another episode: one that was nearly over counts as finished.
      Object.keys(last).forEach((url) => { const l = last[url]; if (url !== e.url && l.pos < l.dur && l.dur - l.pos < 8000) l.pos = l.dur; });
      last[e.url] = { pos: e.pos, dur: e.dur, at: Date.now() };
      save();
    });
    bar.pot.replaceChildren(icon('external', 13), ' Playing in PotPlayer: ' + displayTitle(it.seriesTitle || it.title));
    try {
      const want = store.settings.subtitleLanguage, sub = plan.sub || (want && ((await findSubtitles(it.url)).find((s) => s.lang === want || s.lang === 'und') || {}).url);
      // Natural BD's episodes: the real link of each; one that can't be had now is left out.
      const real = await natural.realUrls(items.map((i) => i.url));
      items = items.filter((i, k) => real[k]);
      real.filter(Boolean).forEach((u, k) => { ours[u] = items[k].url; });
      await sam.pot('play', { items: items.map((i) => ({ url: Object.keys(ours).find((u) => ours[u] === i.url), title: (i.seriesTitle && i.seriesTitle !== i.title ? i.seriesTitle + ' ' : '') + i.title })), start: plan.start || 0, sub });
      return true;
    } catch (e) { if (potOff) potOff(); potOff = null; bar.pot.replaceChildren(); app.lastError = 'PotPlayer: ' + reason(e); notice("Couldn't open PotPlayer: " + reason(e), 6000); return false; }
  },

  // ---------------------------------------------------------------- updates
  async checkUpdate(asked) {
    if (/checking|loading|installing/.test(app.update.state)) return;
    setUpdate({ state: 'checking' });
    try { const v = await sam.update('check'); setUpdate(v ? { state: 'found', version: v } : { state: 'latest' }); } catch (e) { setUpdate(asked ? { state: 'failed', error: reason(e) } : {}); }
  },
  async install() {
    const version = app.update.version;
    setUpdate({ state: 'loading', version, part: 0 });
    const off = sam.onDownload((part) => { if (part - app.update.part >= 0.01) setUpdate({ state: 'loading', version, part }); });
    try { const r = await sam.update('install'); setUpdate(r === 'page' ? { state: 'found', version } : { state: 'installing', version }); } catch (e) { setUpdate({ state: 'failed', version, error: reason(e) }); notice("Couldn't update: " + reason(e), 6000); }
    off();
  },
  shortcuts() {
    const t = (rows) => h('dl', rows.flatMap(([k, d]) => [h('dt', k.split(' ').map((x) => h('kbd', x))), h('dd', d)]));
    const d = dialog('Keyboard shortcuts', h('div.keys', [h('div', [h('h3', 'Player'), t([['Space', 'Play or pause'], ['← →', 'Jump back or forward'], ['Shift+← Shift+→', 'Jump one minute'], ['↑ ↓', 'Volume'], ['0 9', 'Go to 0% … 90%'], ['Enter F', 'Full screen'], ['M', 'Mute'], ['N P', 'Next, previous episode'], ['L', 'Playlist'], ['[ ]', 'Slower, faster'], ['\\', 'Normal speed']])]), h('div', [h('h3', 'More in the player'), t([['C', 'Subtitle settings'], ['V', 'Subtitles on or off'], ['Z X', 'Subtitles earlier, later'], ['A', 'Audio settings'], [', .', 'One frame back, forward'], ['S', 'Save a picture'], ['R', 'Repeat a section'], ['I', 'Playback information'], ['T', 'Keep on top']]), h('h3', 'Library'), t([['Ctrl+F', 'Search'], ['Alt+← Alt+→', 'Back, forward'], ['F5', 'Refresh'], ['F11', 'Full screen']])])]), [button('Close', null, () => d.close(), 'primary')]);
  },
});
let potOff = null;
app.pot.find = () => sam.pot('find').then((p) => { app.pot.path = p; }, () => {});
app.pot.locate = async () => { await app.pot.find(); if (app.pot.path) return; try { app.pot.path = await sam.pot('choose'); } catch (e) { notice(reason(e), 4000); } };
function setUpdate(u) {
  app.update = u;
  bar.update.replaceChildren(...(u.state === 'found' ? [h('button.link', { onclick: () => app.install() }, 'Update to version ' + u.version)] : u.state === 'loading' ? ['Downloading update, ' + Math.round(u.part * 100) + '%'] : u.state === 'installing' ? ['Installing update'] : []));
  const p = app.page();
  if (p && p.name === 'settings') p.paint();
}

// ------------------------------------------------------------------ search box
let typing = 0;
function typed() {
  clear.hidden = !search.value;
  clearTimeout(typing);
  typing = setTimeout(() => {
    const q = search.value.trim(), p = app.page();
    if (p.name === 'search') { if (q) { p.set(q); p.el.scrollTop = 0; } else app.back(); } else if (q) app.go('search', q);
  }, 140);
}
search.addEventListener('input', typed);
search.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.stopPropagation(); if (search.value) { search.value = ''; typed(); } else search.blur(); }
  if (e.key === 'ArrowDown' || e.key === 'Enter') { const c = main.querySelector('[data-i="0"]'); if (c) { e.preventDefault(); c.focus(); } }
});

// ------------------------------------------------------------------ keyboard + mouse
addEventListener('keydown', (e) => {
  if (e.key === 'F11' || (e.altKey && e.key === 'Enter')) { e.preventDefault(); sam.window('fullscreen'); return; }
  if (e.key === 'F1') { e.preventDefault(); if (!document.querySelector('dialog')) app.shortcuts(); return; }
  if (document.querySelector('dialog') || menuOpen()) return;
  if (player) { if (e.altKey ? e.key === 'ArrowLeft' && (player.exit(), true) : player.key(e)) { e.preventDefault(); e.stopPropagation(); } return; }
  const inField = e.target.matches('input[type=text],input[type=password]');
  if ((e.ctrlKey && /^[fk]$/i.test(e.key)) || (e.key === '/' && !inField)) { e.preventDefault(); search.focus(); search.select(); return; }
  if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); app.back(); return; }
  if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); app.forward(); return; }
  if (e.key === 'F5') { e.preventDefault(); if (!again.disabled) again.click(); return; }
  if (inField) return;
  if (e.key === 'Backspace') app.back();
  if (e.key === 'Escape') { if (app.full) sam.window('fullscreen', false); else app.back(); }
}, true);
addEventListener('mouseup', (e) => { if (e.button === 3) { if (player) player.exit(); else app.back(); } if (e.button === 4 && !player) app.forward(); });
addEventListener('contextmenu', (e) => { if (!e.target.matches('input')) e.preventDefault(); });
addEventListener('dragstart', (e) => e.preventDefault());

// ------------------------------------------------------------------ status bar
const groups = [['DHAKA-FLIX', (s) => !s.circle], ['CircleFTP', (s) => s.circle]].map(([name, f]) => ({ name, url: (sources.filter(f)[0] || {}).url && (sources.filter(f)[0].roots || [sources.filter(f)[0].url])[0], dot: h('i.dot') })).filter((g) => g.url);
groups.forEach((g) => { g.el = h('span', [g.dot, g.name]); bar.servers.append(g.el); });
function ping() {
  groups.forEach(async (g) => { const t = Date.now(); const ok = await request(g.url, { timeout: 9000 }).then((r) => r.status < 500, () => false); g.dot.className = 'dot ' + (ok ? 'ok' : 'bad'); g.el.title = ok ? g.name + ' answered in ' + (Date.now() - t) + ' ms' : g.name + " isn't answering"; });
}
const nbd = { dot: h('i.dot') };
bar.servers.append(nbd.el = h('span', [nbd.dot, 'Natural BD']));
async function pingNatural() {
  const r = await natural.facets('movie').then(() => natural.account()).then((a) => ['ok', a ? 'Signed in as ' + a.name : 'Answers. Sign in to play its videos'], (e) => ['bad', reason(e)]);
  nbd.dot.className = 'dot ' + r[0]; nbd.el.title = r[1];
}
let shownAt = 0;
onState((s) => {
  if (s.building && Date.now() - shownAt < 700) return;
  shownAt = Date.now();
  bar.index.textContent = s.building ? (s.ready ? number(s.count) + ' titles, updating' : 'Reading titles, ' + number(s.count) + ' so far') : s.count ? number(s.count) + ' titles' : '';
  const p = app.page();
  if (p && p.indexed) p.indexed();
});

// ------------------------------------------------------------------ start
sam.onFullscreen((on) => { app.full = on; root.classList.toggle('full', on); if (player) player.screen(); });
sam.onTheme((dark) => root.classList.toggle('light', !dark));
sam.onClosing(() => { if (player) player.save(); });
let awake = false;
setInterval(() => { const on = !!player && player.playing; if (on !== awake) { awake = on; sam.window('awake', on); } }, 500);
(async () => {
  app.info = await sam.info();
  setupNatural(app.info.natural);
  app.full = await sam.window('isFullscreen');
  root.classList.toggle('light', !app.info.dark);
  if (app.info.accent) root.style.setProperty('--win', app.info.accent);
  app.pot.find();
  await Promise.all([store.loadPosters(), catalog.loadSavedRows()]);
  app.go('home');
  warmUp(4000);
  ping(); pingNatural(); setInterval(() => { ping(); pingNatural(); }, 120000);
  setTimeout(() => { app.checkUpdate(false); pruneListings(4000); }, 6000);
  setInterval(() => app.checkUpdate(false), 6 * 36e5);
})();
