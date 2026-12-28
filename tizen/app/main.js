/** Entry point: navigation rail, screen stack and remote-key routing. */
import * as store from '../src/store.js';
import * as catalog from '../src/catalog.js';
import * as search from '../src/search.js';
import { setPhoneServer } from '../src/phone.js';
import { setSources } from '../src/servers.js';
import { configure } from '../src/opensubtitles.js';
import { setGemini } from '../src/explain.js';
import { CategoriesScreen, FolderScreen, HomeScreen, MyListScreen, SearchScreen, SettingsScreen } from './screens.js';
import { PlayerScreen } from './player.js';
import { NaturalScreen, allowed, setup as setupNatural } from './natural.js';
import { LivePlayer, LiveScreen, allChannels } from './live.js';
import { KEYS, exitApp, registerKeys } from './platform.js';
import { h, icon, messageDialog, toast, topModal } from './ui.js';

const root = document.getElementById('app');
const MENU = [['search', 'Search', 'search'], ['home', 'Home', 'home'], ['live', 'Live TV', 'tv'], ['natural', 'Natural BD', 'movie'], ['categories', 'Categories', 'grid'], ['mylist', 'My List', 'list'], ['settings', 'Settings', 'settings']];
const TOP = { home: HomeScreen, search: SearchScreen, live: LiveScreen, natural: NaturalScreen, categories: CategoriesScreen, mylist: MyListScreen, settings: SettingsScreen };
const tops = {};       // top-level screens stay alive, so each keeps its focus and scroll position
const stack = [];      // [top-level, folder, folder, player]
let lastKey = Date.now(), resolving = false;
const current = () => stack[stack.length - 1];

// ------------------------------------------------------------------ rail
const rail = {
  open: false, at: 1,
  el: h('div', 'rail', [h('div', 'brand', [h('b', '', 'S'), h('span', '', 'AM Online')])]),
  items: [],
  paint() {
    const top = stack.length === 1 ? stack[0].name : null;
    rail.el.classList.toggle('open', rail.open);
    rail.el.style.display = top ? '' : 'none';
    rail.items.forEach((e, i) => { e.className = 'ritem' + (MENU[i][0] === top ? ' selected' : '') + (rail.open && i === rail.at ? ' focus' : ''); });
  },
  show() { current().blur(); rail.open = true; rail.at = MENU.map((m) => m[0]).indexOf(stack[0].name); rail.paint(); },
  hide() { rail.open = false; rail.paint(); current().focus(); },
  handle(k) {
    if (k === 'up') rail.at = Math.max(0, rail.at - 1);
    else if (k === 'down') rail.at = Math.min(MENU.length - 1, rail.at + 1);
    else if (k === 'right') return rail.hide();
    else if (k === 'ok') { rail.open = false; if (MENU[rail.at][0] === stack[0].name) return rail.hide(); return nav.top(MENU[rail.at][0]); }
    return rail.paint();
  },
};
MENU.forEach((m) => { const e = h('div', 'ritem', [icon(m[2], 48), h('span', '', m[1])]); rail.items.push(e); rail.el.appendChild(e); });

// ------------------------------------------------------------------ navigation
function enter(s, first) {
  s.el.style.display = '';
  if (first) root.appendChild(s.el);
  rail.paint();
  s.show(first);
  if (s.focus) s.focus();
}
function leave(s) { if (s.blur) s.blur(); if (s.hide) s.hide(); s.el.style.display = 'none'; }
function push(s) { leave(current()); stack.push(s); enter(s, true); }
function pop() {
  const s = stack.pop();
  if (s.blur) s.blur();
  if (s.destroy) s.destroy();
  root.removeChild(s.el);
  enter(current(), false);
}

const nav = {
  lastKey: () => lastKey,
  open(item) {
    if (!item.isVideo) { push(new FolderScreen(nav, item)); return; }
    const p = store.progressFor(item.url);
    nav.play({ queue: [{ url: item.url, title: item.title, seriesTitle: '', parentUrl: item.url.replace(/[^/]*$/, ''), poster: item.poster }], index: 0, start: store.inProgress(p) ? p.pos : 0 });
  },
  play(plan, sure) {
    if (current().player) return;
    if (!sure) {
      const from = current();
      allowed(plan.queue[plan.index].url, () => { if (current() === from) nav.play(plan, true); }).catch((e) => toast(e.message, 6000));
      return;
    }
    const s = new PlayerScreen(plan, () => { if (current() === s) pop(); });
    push(s);
  },
  /** A TV channel; ▲ ▼ then go through [group]. */
  async watch(channel, group) {
    const from = current();
    if (from.player || resolving) return;
    resolving = true;
    try {
      const list = await allChannels();
      await allowed(channel.url, () => {
        if (current() !== from) return;
        const s = new LivePlayer(list, list.channels.filter((c) => c.id === channel.id)[0] || channel, group, () => { if (current() === s) pop(); });
        push(s);
      });
    } catch (e) { toast(e.message, 6000); }
    resolving = false;
  },
  /** ▶ on a poster: resume point / first episode; opens the title page if nothing plays directly. */
  async quickPlay(item) {
    if (resolving) return;
    resolving = true;
    const from = current();
    toast('Opening…', 1200);
    try { const plan = await catalog.resolvePlay(item); if (current() === from) nav.play(plan); } catch (e) { if (current() === from) nav.open(item); }
    resolving = false;
  },
  top(name) {
    while (stack.length) { const s = stack.pop(); leave(s); if (s.destroy && !TOP[s.name]) { s.destroy(); root.removeChild(s.el); } }
    const first = !tops[name];
    if (first) tops[name] = new TOP[name](nav);
    stack.push(tops[name]);
    enter(tops[name], first);
  },
};

function back() {
  const m = topModal();
  if (m) { m.back(); return; }
  if (!rail.open && current().back()) return;
  if (stack.length > 1) { pop(); return; }
  if (rail.open) { rail.hide(); if (stack[0].name !== 'home') nav.top('home'); return; }
  if (stack[0].name !== 'home') { nav.top('home'); return; }
  messageDialog('Exit SAM Online TV?', 'Your place in every video is saved.', [{ label: 'Stay', icon: 'home', primary: true }, { label: 'Exit', icon: 'close', ok: exitApp }]);
}

// ------------------------------------------------------------------ keys
document.addEventListener('keydown', (e) => {
  lastKey = Date.now();
  const typing = document.activeElement && document.activeElement.tagName === 'INPUT', m = topModal();
  if (e.keyCode === 65376 || e.keyCode === 65385) { // Samsung keyboard: Done / Cancel
    if (m && m.ime) m.ime(e.keyCode === 65376); else if (typing) document.activeElement.blur();
    return;
  }
  const k = KEYS[e.keyCode];
  if (typing) {
    if (k === 'back') { document.activeElement.blur(); e.preventDefault(); return; }
    if (!/^(up|down|ok)$/.test(k)) return; // everything else belongs to the text field
    if (!m) { document.activeElement.blur(); return; }
  }
  if (!k) return;
  e.preventDefault();
  if (k === 'back') { back(); return; }
  if (m) { m.handle(k); return; }
  if (rail.open) { rail.handle(k); return; }
  if (!current().handle(k) && k === 'left' && stack.length === 1) rail.show();
});
document.addEventListener('keyup', (e) => { const s = current(); if (s && s.keyup && !topModal()) s.keyup(KEYS[e.keyCode]); });

// ------------------------------------------------------------------ start
(async () => {
  /* The browser preview (tools/preview.py) swaps in a fake server; a TV build never sets this. */
  if (window.SAM_PREVIEW) { setSources(window.SAM_PREVIEW.categories); if (window.SAM_PREVIEW.os) configure(window.SAM_PREVIEW.os); if (window.SAM_PREVIEW.phone) setPhoneServer(window.SAM_PREVIEW.phone); if (window.SAM_PREVIEW.gemini) setGemini(window.SAM_PREVIEW.gemini); }
  setupNatural(window.SAM_PREVIEW && window.SAM_PREVIEW.natural);
  registerKeys();
  root.appendChild(rail.el);
  await Promise.all([store.loadPosters(), catalog.loadSavedRows()]);
  nav.top('home');
  document.getElementById('splash').className = 'gone';
  search.warmUp(60000); // the saved index loads now; a refresh crawl waits so browsing comes first
  setTimeout(() => store.pruneListings(12000), 30000);
})();
