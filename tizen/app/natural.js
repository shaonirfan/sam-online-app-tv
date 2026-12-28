/** Natural BD on the TV: the helper that carries its cookies, signing in with a phone, and its page of titles. */
import * as natural from '../src/natural.js';
import * as store from '../src/store.js';
import { request, sleep } from '../src/http.js';
import { setRealUrl } from '../src/opensubtitles.js';
import { qrCanvas } from './qr.js';
import { Grid, Row, Stack, button, chip, closeModal, h, icon, listDialog, loading, panelDialog, posterCard, toast } from './ui.js';

/* global tizen */
const SITE = 'https://naturalbd.com';
let helper = 'http://127.0.0.1:37171', starting = null, up = false;
export const problem = { text: '' }; // shown under Settings > About this TV

const hello = () => request(helper + '/hello', { timeout: 1500 }).then((r) => r.status === 200 && JSON.parse(r.data), () => false);
/** The helper runs beside the app; the TV may have stopped it meanwhile. */
function start() {
  if (!starting) {
    starting = (async () => {
      if (await hello()) return true;
      if (typeof tizen !== 'undefined') await new Promise((yes, no) => {
        const id = tizen.application.getCurrentApplication().appInfo.packageId + '.Service';
        tizen.application.launchAppControl(new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service'), id, yes, (e) => no(new Error(e.name + ' ' + e.message)));
      });
      for (let i = 0; i < 25; i++) { if (await hello()) return true; await sleep(400); }
      throw new Error('no answer');
    })();
    starting.then(() => { up = true; problem.text = ''; starting = null; }, (e) => { problem.text = 'Natural BD helper: ' + e.message; starting = null; });
  }
  return starting;
}
async function transport(o) {
  const body = () => JSON.stringify(Object.assign({ jar: store.load('nbd', {}) }, o)), send = () => request(helper + '/ask', { method: 'POST', body: body(), headers: { 'Content-Type': 'text/plain' }, timeout: 45000 });
  if (!up) await start();
  let r;
  try { r = await send(); } catch (e) { up = false; await start(); r = await send(); }
  const d = JSON.parse(r.data);
  if (r.status !== 200) { problem.text = 'Natural BD: ' + d.error; throw new Error(d.error); }
  const names = Object.keys(d.set || {}).filter((n) => n !== 'net_pass');
  if (names.length) {
    const jar = store.load('nbd', {});
    names.forEach((n) => { if (d.set[n] == null) delete jar[n]; else jar[n] = d.set[n]; });
    store.save('nbd', jar);
  }
  return { status: d.status, data: d.data };
}
export function setup(preview) {
  if (preview) helper = preview.helper; else if (typeof tizen === 'undefined') return;
  natural.setTransport(transport, preview ? preview.site : SITE);
  setRealUrl(natural.realUrl);
}

/** A code to scan (or to type at naturalbd.com/link); done() once the site has let this TV in. */
export function signIn(done, closed) {
  const holder = h('div', 'qrbox'), code = h('p', 'ncode', '······'), state = h('p', 'pstate', 'Asking for a code');
  let over = false, timer = 0, now = null;
  const end = () => { over = true; clearTimeout(timer); };
  const begin = async () => {
    try {
      now = await natural.startSignIn('SAM Online TV on Samsung');
      if (over) return;
      holder.textContent = '';
      holder.appendChild(qrCanvas(now.link + '?code=' + now.code, 420));
      code.textContent = now.code;
      state.textContent = 'Waiting for your phone';
      const look = async () => {
        const s = Date.now() > now.until ? 'expired' : await now.poll();
        if (over) return;
        if (s === 'done') { end(); closeModal(box); toast('Signed in to Natural BD', 4000); done(); return; }
        if (s === 'expired') { state.textContent = 'That code ran out. Here is a new one.'; begin(); return; }
        timer = setTimeout(() => look().catch(fail), now.every);
      };
      timer = setTimeout(() => look().catch(fail), now.every);
    } catch (e) { fail(e); }
  };
  const fail = (e) => { if (!over) state.textContent = e.message; };
  const box = panelDialog('Sign in to Natural BD', h('div', 'pair', [holder, h('div', '', [h('p', '', '1. Scan this with your phone.\n2. Sign in there with your Natural BD account, then confirm the code.\nYour password never comes to the TV.'), code, h('p', '', 'Without scanning: ' + natural.site.base.replace(/^https?:\/\//, '') + '/link'), state])]),
    [{ label: 'Cancel', icon: 'close', ok: () => { end(); if (closed) closed(); } }], () => { end(); if (closed) closed(); });
  begin();
}
/** Goes on when the video or channel can be opened; asks to sign in when that is what's missing. */
export async function allowed(url, go, again) {
  if (!natural.isNatural(url)) { go(); return; }
  try { await natural.streams(url); } catch (e) {
    if (e.code !== 'SIGNIN') throw e;
    if (again) throw new Error('Natural BD still gives no link, though this TV is signed in.');
    signIn(() => allowed(url, go, true).catch((x) => toast(x.message, 6000)));
    return;
  }
  go();
}

/** The site's matches put between the others; a title on both is one result. */
export function mergeHits(local, far, query, tools) {
  const { titleKey, displayTitle, normalize } = tools, q = normalize(query), by = {}, key = (r) => (r.isSeries ? 's|' : 'm|') + titleKey(r.title);
  local.forEach((r) => { r.natural = false; if (!r.isVideo && titleKey(r.title) && !by[key(r)]) by[key(r)] = r; });
  const rest = far.filter((r) => { const same = titleKey(r.title) && by[key(r)]; if (same) same.natural = true; return !same; });
  const rank = (r) => { const t = normalize(displayTitle(r.title)).replace(/ (19|20)\d\d$/, ''); return t === q ? 0 : t.indexOf(q + ' ') === 0 ? 1 : (' ' + t + ' ').indexOf(' ' + q + ' ') >= 0 ? 2 : 3; };
  return rest.length ? local.concat(rest).map((r, i) => [rank(r), i, r]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]) : local;
}

const SORTS = [['latest', 'Newest release'], ['updated_desc', 'Newly added'], ['popular', 'Popular'], ['rating_desc', 'Best rated']];
/** Its movies or series: filters in one line, posters below, more of them while going down. */
export class NaturalScreen {
  constructor(nav) {
    this.nav = nav; this.name = 'natural'; this.kind = 'movie'; this.f = { sort: 'latest' };
    this.stack = new Stack('under', 0.05);
    this.bar = this.stack.add(new Row({ key: 'f', cls: 'chips' }));
    const w = 300, cols = 5, gap = Math.floor((1776 - 192 - cols * w) / (cols - 1));
    this.grid = this.stack.add(new Grid({ key: 'g', cols, w, h: 546, gapX: gap, gapY: 24, tail: 70, render: (it) => posterCard(it, { caption: it.y || '' }), ok: (it) => nav.open(it), play: (it) => nav.quickPlay(it), onFocus: () => this.near() }));
    this.count = h('small');
    this.title = h('span', '', 'Natural BD');
    this.note = h('div', 'center');
    this.el = h('div', 'screen', [h('div', 'pagetitle', [this.title, this.count]), this.stack.el, this.note]);
  }
  paintBar() {
    const all = this.facets || {}, f = this.f, pick = (label, key, list) => ({ label: label + ': ' + (f[key] || 'All'), id: key, go: () => {
      const o = [''].concat(list || []);
      listDialog(label, o.map((v) => ({ label: v === '' ? 'All' : String(v), selected: (f[key] || '') === v })), (i) => { f[key] = o[i]; this.load(); });
    } });
    const items = [['movie', 'Movies'], ['series', 'Series']].map(([k, label]) => ({ label, id: k, on: this.kind === k, go: () => { if (this.kind !== k) { this.kind = k; this.f = { sort: f.sort }; this.facets = null; this.load(); } } })).concat([
      pick('Genre', 'genre', all.genres), pick('Year', 'year', all.years), pick('Language', 'language', (all.languages || []).filter((l) => l.length > 2)),
      { label: SORTS.filter((s) => s[0] === f.sort)[0][1], id: 'sort', go: () => listDialog('Order', SORTS.map((s) => ({ label: s[1], selected: s[0] === f.sort })), (i) => { f.sort = SORTS[i][0]; this.load(); }) }]);
    this.bar.set(items.map((c) => Object.assign(chip(c.label, c.go, c.on), { id: c.id })));
  }
  say(el) { this.note.textContent = ''; this.note.style.display = el ? '' : 'none'; if (el) this.note.appendChild(el); }
  async load() {
    const run = this.run = {};
    this.more = false; this.busy = false;
    this.title.textContent = this.kind === 'series' ? 'Series on Natural BD' : 'Movies on Natural BD';
    this.count.textContent = '';
    this.retry = null;
    this.paintBar();
    this.grid.set([], 0);
    this.say(loading('Reading the list'));
    this.stack.sync();
    if (!this.facets) natural.facets(this.kind).then((x) => { if (this.run === run) { this.facets = x; this.paintBar(); if (this.active) this.stack.sync(); } }, () => {});
    try {
      const r = await natural.browse(this.kind, this.f, 0);
      if (this.run !== run) return;
      this.next = r.next; this.more = r.more;
      this.count.textContent = r.count.toLocaleString('en-US') + ' titles';
      this.say(r.items.length ? null : h('p', '', 'Nothing matches. Choose All in one of the filters.'));
      this.grid.set(r.items, 0);
      this.stack.sync();
    } catch (e) {
      if (this.run !== run) return;
      this.retry = new Row({ key: 'r', cls: 'buttons', pad: 0 });
      this.retry.set([button('Try again', 'refresh', () => { this.load(); }, true)]);
      this.say(h('div', '', [icon('error', 96), h('p', '', e.message), h('div', 'mid', this.retry.el)]));
      if (this.active) { this.stack.blur(); this.retry.focus(); }
    }
  }
  /** Three rows before the end the next page is fetched. */
  async near() {
    if (!this.more || this.busy || this.grid.cur < this.grid.items.length - 15) return;
    const run = this.run;
    this.busy = true;
    const r = await natural.browse(this.kind, this.f, this.next).catch(() => null);
    if (this.run !== run) return;
    this.busy = false;
    if (!r) return;
    const have = {};
    this.grid.items.forEach((i) => { have[i.url] = true; });
    this.next = r.next; this.more = r.more;
    this.grid.append(r.items.filter((i) => !have[i.url]));
    this.stack.reveal();
    this.near();
  }
  show(first) { if (first || (!this.grid.enabled && !this.busy)) this.load(); else this.stack.reveal(); }
  hide() {}
  focus() { this.active = true; if (this.retry) this.retry.focus(); else this.stack.focus(this.stack.zi); }
  blur() { this.active = false; this.stack.blur(); if (this.retry) this.retry.blur(); }
  handle(k) { return this.retry ? this.retry.handle(k) : this.stack.handle(k); }
  /** From the posters Back first returns to the filters. */
  back() { if (this.retry || this.stack.zi === 0) return false; this.grid.go(0); this.stack.focus(0); return true; }
}
