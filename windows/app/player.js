/** The built-in player: timeline, tracks, picture and sound settings, playlist, shortcuts. */
/* global sam */
import * as online from '../../tizen/src/opensubtitles.js';
import * as store from '../../tizen/src/store.js';
import { cachedPhone as cachedOwn, savePhone as saveOwn } from '../../tizen/src/phone.js';
import { ExplainSession, hasKey, sourceFile, sourceMkv, sourceText } from '../../tizen/src/explain.js';
import { keyDialog } from './geminikey.js';
import { bestTrack, openMkv } from '../../tizen/src/mkv.js';
import { sameOn, siblingsPlan, versionsOf } from '../../tizen/src/catalog.js';
import { decodeText, findSubtitles, parseSubtitle } from '../../tizen/src/subtitles.js';
import { decode, displayTitle, lastSegment, normalize } from '../../tizen/src/names.js';
import { disambiguate, language, trackLabel } from '../../tizen/src/tracks.js';
import { request } from '../../tizen/src/http.js';
import { Engine, get, quiet, set } from './engine.js';
import { watched } from './library.js';
import * as natural from '../../tizen/src/natural.js';
import { serverName, sourceFor } from '../../tizen/src/servers.js';
import { allowed } from './natural.js';
import { button, clock, closeMenu, dialog, h, icon, iconButton, menu, menuOpen, notice, reason } from './ui.js';
import { app } from './app.js';

const pref = Object.assign({ volume: 100, mute: false, subSize: 44, subPos: 96, level: false, remaining: false }, store.load('player', {}));
const savePref = () => store.save('player', pref);
const serverIsSeries = (url) => { const s = sourceFor(url); return !!(s && s.isSeries); };
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], x = (v) => String(+v.toFixed(2)) + '×';
const sec = (ms) => (ms > 0 ? '+' : ms < 0 ? '−' : '') + (Math.abs(ms) / 1000).toFixed(1) + ' s';

export function explain(code) {
  if (/^NATURAL /.test(code)) return code.slice(8);
  if (/CONNECTION/.test(code)) return "The server stopped answering or doesn't have this file any more.";
  if (/SLOW/.test(code)) return 'The server took too long to send this video.';
  if (/FORMAT/.test(code)) return 'The file is damaged or not a video.';
  return "The player couldn't start (" + reason(code.replace(/^ENGINE /, '')) + ').';
}

export class Player {
  constructor(plan, exit) {
    Object.assign(this, { queue: plan.queue, index: plan.index, exit, shownAt: Date.now(), offset: 0, picture: { 'video-aspect-override': '-1', panscan: 0, brightness: 0, contrast: 0, saturation: 0 } });
    this.build();
    this.lines = new ExplainSession({
      position: () => (this.readyGen === this.gen ? this.engine.time : this.start), sources: (busy) => this.explainSources(busy), notice: (t) => notice(t, 6000), file: (name, text) => sam.savesub(name, text),
      fetched: (saved) => { this.online = saved; delete this.added.online; this.pick('online', true); }, changed: () => this.paintLines(),
    });
    this.engine = new Engine({ ready: () => this.ready(), waiting: (b) => this.wait(b), ended: () => this.ended(), failed: (c) => this.failed(c), change: (n) => this.changed(n) });
    Object.entries({ volume: pref.volume, mute: pref.mute, 'sub-font-size': pref.subSize, 'sub-pos': pref.subPos, af: pref.level ? 'lavfi=[dynaudnorm=f=250:g=15]' : '', speed: 1, ...this.picture }).forEach(([k, v]) => set(k, v));
    this.timer = setInterval(() => this.tick(), 200);
    this.load(this.index, plan.start);
    if (this.queue.length === 1 && !this.live) this.expand();
  }
  get item() { return this.queue[this.index]; }
  /** A TV channel: no timeline, no place to resume, no subtitles; the queue is the list of channels. */
  get live() { return !!this.item.live; }

  // ---------------------------------------------------------------- layout
  build() {
    const b = (ic, title, go) => iconButton(ic, title, go);
    this.name = h('div.pname'); this.line2 = h('div.psub');
    this.top = h('header.ptop', [b('left', 'Back to the library (Esc)', () => this.exit()), h('div', [this.name, this.line2]), h('span.grow'), this.pinB = b('pin', 'Keep on top of other windows (T)', () => this.pin())]);
    this.fill = h('i.fill'); this.buf = h('i.buf'); this.knob = h('i.knob'); this.marks = h('div.marks'); this.tip = h('div.tip');
    this.bar = h('div.seek', { role: 'slider', 'aria-label': 'Position' }, [h('div.rail', [this.buf, this.fill, this.marks]), this.knob, this.tip]);
    this.playB = b('play', 'Play (Space)', () => this.toggle()); this.prevB = b('prev', 'Previous episode (P)', () => this.go(-1)); this.nextB = b('next', 'Next episode (N)', () => this.go(1));
    this.volB = b('volume', 'Mute (M)', () => this.mute()); this.vol = h('input.range.vol', { type: 'range', min: '0', max: '130', step: '1', 'aria-label': 'Volume', oninput: () => this.volume(+this.vol.value, true) });
    this.time = h('button.ptime', { title: 'Switch between total and remaining time', onclick: () => { pref.remaining = !pref.remaining; savePref(); this.paintTime(); } });
    const t = (text, title, go) => h('button.tb', { title, onclick: go }, text);
    this.speedB = t('1×', 'Speed ([ and ])', () => this.speedMenu(this.speedB)); this.serverB = b('server', 'Other versions of this video', () => this.versionMenu(this.serverB));
    this.ccB = b('cc', 'Subtitles (C)', () => this.panel('subs')); this.audioB = b('audio', 'Audio (A)', () => this.panel('audio')); this.adjB = b('adjust', 'Picture', () => this.panel('picture')); this.listB = b('queue', 'Playlist (L)', () => this.panel('list'));
    this.potB = b('external', 'Continue in PotPlayer', () => this.hand()); this.fullB = b('full', 'Full screen (Enter)', () => sam.window('fullscreen'));
    this.bottom = h('footer.pbottom', [this.bar, h('div.pctl', [this.playB, this.prevB, this.nextB, this.volB, this.vol, this.time, h('span.grow'), this.speedB, this.serverB, this.ccB, this.audioB, this.adjB, this.listB, this.potB, this.fullB])]);
    this.side = h('aside.side', { hidden: true }); this.osd = h('div.osd'); this.spin = h('div.pwait', h('i.spin')); this.err = h('div.perr', { hidden: true }); this.upnext = h('div.upnext', { hidden: true }); this.stat = h('pre.stats', { hidden: true });
    this.stage = h('div.stage'); this.ex = h('div.explain');
    this.el = h('div.player', [this.stage, this.ex, this.stat, this.osd, this.spin, this.top, this.bottom, this.side, this.upnext, this.err]);
    this.vol.value = pref.volume;
    this.pointer();
  }

  pointer() {
    const at = (e) => { const r = this.bar.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    const tip = (e) => {
      const f = at(e), ms = f * this.engine.duration, ch = (this.engine.p['chapter-list'] || []).filter((c) => c.time * 1000 <= ms).pop();
      this.tip.textContent = clock(ms) + (ch && ch.title ? '  ' + ch.title : '');
      const w = this.bar.clientWidth, half = this.tip.offsetWidth / 2;
      this.tip.style.left = Math.max(half, Math.min(w - half, f * w)) + 'px';
    };
    this.bar.addEventListener('pointermove', (e) => { tip(e); if (this.drag != null) { this.drag = at(e) * this.engine.duration; this.paintTime(); } });
    this.bar.addEventListener('pointerdown', (e) => { if (e.button || !this.engine.started) return; this.bar.setPointerCapture(e.pointerId); this.drag = at(e) * this.engine.duration; this.paintTime(); });
    this.bar.addEventListener('pointerup', () => { if (this.drag == null) return; const to = this.drag; this.drag = null; this.seek(to); });
    let last = [0, 0], single = 0;
    this.el.addEventListener('pointermove', (e) => { if (Math.abs(e.clientX - last[0]) + Math.abs(e.clientY - last[1]) > 2) { last = [e.clientX, e.clientY]; this.shownAt = Date.now(); if (app.full) this.near(e.clientY < 72 ? 'top' : e.clientY > innerHeight - 110 ? 'bottom' : null); else this.wake(); } });
    document.documentElement.addEventListener('pointerleave', this.pl = () => { if (app.full) this.near(null); });
    // With the keyboard (Tab) the bar comes too. A clicked button lets go, or it would keep a ring around it.
    this.el.addEventListener('focusin', (e) => { const b = e.target.closest('.ptop,.pbottom'); if (b && e.target.matches(':focus-visible')) { this.shownAt = Date.now(); if (app.full) this.near(b === this.top ? 'top' : 'bottom'); else this.wake(); } });
    this.el.addEventListener('click', (e) => { const b = e.target.closest('.ptop button,.pbottom button'); if (b && e.detail) b.blur(); });
    this.stage.addEventListener('click', (e) => { if (menuOpen() || this.skipClick) return; if (!this.side.hidden) { this.panel(null); return; } clearTimeout(single); if (e.detail < 2) single = setTimeout(() => this.toggle(), 220); });
    document.addEventListener('pointerdown', this.pd = () => { this.skipClick = menuOpen(); }, true);
    this.stage.addEventListener('dblclick', () => { clearTimeout(single); sam.window('fullscreen'); });
    this.stage.addEventListener('contextmenu', (e) => { e.preventDefault(); this.menu({ x: e.clientX, y: e.clientY }); });
    this.el.addEventListener('dragover', (e) => e.preventDefault());
    this.el.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) this.openFile(f); });
    this.el.addEventListener('wheel', (e) => { if (e.target.closest('.side')) return; this.volume(pref.volume + (e.deltaY < 0 ? 5 : -5)); }, { passive: true });
  }

  /** In a window both bars come with any movement, pause or jump, and leave when the pointer rests. */
  wake() { this.shownAt = Date.now(); if (!app.full) this.near('both'); }
  /** Entering or leaving full screen. */
  screen() { this.drag = null; if (app.full) { this.edge = this.edge || 'both'; this.near(null, true); } else this.wake(); this.paint(); }
  /** In full screen each bar is there only while the pointer is at its edge; the rest just shows a line of text. */
  near(edge, now) {
    if (this.drag != null || (!edge && this.held && !now)) return;
    if (edge === this.edge) return;
    this.edge = edge;
    this.el.classList.toggle('top', edge === 'top' || edge === 'both'); this.el.classList.toggle('bottom', edge === 'bottom' || edge === 'both');
    this.raise();
    if (edge) this.paint();
  }
  /** A menu or panel is open: what it was opened from stays. */
  get held() { return !this.side.hidden || menuOpen() || !!document.querySelector('dialog'); }
  raise() { const up = (this.edge === 'bottom' || this.edge === 'both') && pref.subPos > 82; if (up !== this.up) { this.up = up; set('sub-pos', up ? 82 : pref.subPos); } }
  say(text, ms) { this.osd.textContent = text; this.osd.classList.add('on'); clearTimeout(this.osdT); this.osdT = setTimeout(() => this.osd.classList.remove('on'), ms || 1500); }
  /** "13:45 / 2:29:48" */
  where() { const d = this.engine.duration; return clock(this.engine.time) + (d ? ' / ' + clock(d) : ''); }
  wait(b) { this.waiting = b; this.spin.classList.toggle('on', b); }

  // ---------------------------------------------------------------- opening
  async expand() {
    const it = this.item, p = await siblingsPlan(it.url, it.seriesTitle || it.title, it.poster).catch(() => null);
    if (!p || p.queue.length < 2 || this.dead || this.item.url !== it.url) return;
    this.queue = p.queue; this.index = p.index;
    this.paint();
  }
  async load(i, start) {
    if (this.queue[i].live) { this.save(); this.tune(i); return; }
    this.save();
    const gen = this.gen = (this.gen || 0) + 1;
    Object.assign(this, { index: i, picked: false, offset: 0, folder: [], added: {}, online: null, own: null, drag: null, openedAt: Date.now(), start: start || 0, over: false, error: null });
    this.err.hidden = this.upnext.hidden = true; clearInterval(this.count);
    this.lines.clear(); this.drawLine(null);
    this.wait(true); this.wake();
    const it = this.item, dir = it.parentUrl || it.url.replace(/[^/]*$/, '');
    try { this.versions = versionsOf(dir, decode(lastSegment(dir))); } catch (e) { this.versions = []; }
    this.marks.replaceChildren();
    this.paint();
    sam.window('title', it.seriesTitle && normalize(it.seriesTitle) !== normalize(it.title) ? it.seriesTitle + ' ' + it.title : it.title);
    this.copies = []; this.copy = 0; this.tried = 0;
    natural.find(decode(lastSegment(dir)), serverIsSeries(dir)).then((there) => { if (there && gen === this.gen && !this.dead) { this.versions = versionsOf(dir, decode(lastSegment(dir))); this.paint(); } });
    this.say(this.name.textContent + (start > 10000 ? '\nResumed at ' + clock(start) : ''), 3500);
    if (natural.isNatural(it.url)) {
      try { this.copies = await natural.streams(it.url); } catch (e) { if (gen === this.gen && !this.dead) this.failed('NATURAL ' + reason(e)); return; }
      if (gen !== this.gen || this.dead) return;
      this.copy = Math.max(0, this.copies.findIndex((c) => c.source === this.source));
      this.openedAt = Date.now();
      this.paint();
    }
    this.engine.open(this.address, start || 0, { speed: this.engine.p.speed || 1 });
    const [web, folder, own] = await Promise.all([online.cachedOnline(it.url), this.copies.length ? this.siteSubs() : findSubtitles(it.url), cachedOwn(it.url)]);
    if (gen !== this.gen || this.dead) return;
    this.online = web || null; if (!this.own) this.own = own || null; this.folder = folder; this.known = gen;
    this.autoSub();
    this.lines.open(this.item);
  }
  /** Switches to a channel, or picks the same one up again (its link ran out, the line dropped, or it was paused for long). */
  async tune(i, again) {
    const gen = this.gen = (this.gen || 0) + 1;
    if (!again) this.lost = 0;
    Object.assign(this, { index: i, picked: true, offset: 0, folder: [], added: {}, online: null, own: null, drag: null, versions: [], openedAt: Date.now(), start: 0, over: false, error: null, stuck: 0, pausedAt: 0 });
    this.el.classList.add('live');
    this.err.hidden = this.upnext.hidden = true; this.lines.clear(); this.drawLine(null); this.marks.replaceChildren();
    this.wait(true); if (!again) this.wake();
    const it = this.item;
    store.save('channel', it.url);
    this.paint(); this.guide();
    if (!again) { sam.window('title', it.title); this.say(it.title + (this.line2.textContent ? '\n' + this.line2.textContent : ''), 3500); }
    try { this.copies = await natural.streams(it.url); } catch (e) { if (gen === this.gen && !this.dead) { if (again && e.code === 'DOWN') this.failed('CONNECTION'); else this.failed('NATURAL ' + reason(e)); } return; }
    if (gen !== this.gen || this.dead) return;
    this.copy = 0;
    // The link is replaced a minute before it runs out: a blink instead of a frozen picture.
    const left = this.copies[0].until - Date.now();
    this.renewAt = left > 62000 ? Date.now() + left - 60000 : 0;
    this.engine.open(this.address, 0, { speed: 1 });
  }
  /** What is on, from the site's guide. */
  async guide() {
    const l = await natural.channels().catch(() => null);
    if (!l || this.dead || !this.live) return;
    const by = new Map(l.channels.map((c) => [c.url, c]));
    this.queue.forEach((q) => { const c = by.get(q.url); if (c) Object.assign(q, { now: c.now, next: c.next }); });
    this.paint();
    if (this.open === 'list') this.paintPanel();
  }
  /** Tries again by itself a few times, a little later each time. */
  retune() {
    if (this.lost >= 4) return false;
    const gen = this.gen;
    this.wait(true); this.openedAt = 0; this.stuck = 0;
    setTimeout(() => { if (gen === this.gen && !this.dead) this.tune(this.index, true); }, [300, 1500, 4000, 8000][this.lost++]);
    return true;
  }
  /** Where the video really comes from. */
  get address() { return this.copies && this.copies.length ? this.copies[this.copy].url : this.item.url; }
  /** The subtitle files Natural BD has for this copy, fetched right away so they can be used like those in a folder. */
  async siteSubs() {
    const l = await Promise.all(this.copies[this.copy].subs.slice(0, 8).map(async (s) => {
      try {
        const r = s.url.startsWith(natural.site.base) ? await sam.natural({ path: s.url.slice(natural.site.base.length) }) : await request(s.url, { timeout: 12000 });
        return r.status === 200 && /-->|Dialogue:/.test(r.data) ? { url: URL.createObjectURL(new Blob([r.data])), web: s.url, lang: String(s.lang).slice(0, 2).toLowerCase() || 'und', label: s.label } : null;
      } catch (e) { return null; }
    }));
    return l.filter(Boolean);
  }
  /** Another of Natural BD's servers, at the same place in the video. */
  openCopy(i, why) {
    const at = this.readyGen === this.gen ? this.engine.time : this.start, c = this.copies[i];
    this.save();
    if (!why) { this.source = c.source; this.tried = 0; }
    Object.assign(this, { copy: i, start: at, picked: false, added: {}, readyGen: 0, over: false, error: null, openedAt: Date.now() });
    const gen = this.gen = this.gen + 1;
    this.known = 0; this.err.hidden = true; this.wait(true); this.paint();
    this.say((why || 'Opening') + ' ' + c.label, 3500);
    this.engine.open(c.url, at, { speed: this.engine.p.speed || 1 });
    const url = this.item.url;
    Promise.all([this.siteSubs(), online.cachedOnline(url), cachedOwn(url)]).then(([l, web, own]) => {
      if (gen !== this.gen || this.dead) return;
      Object.assign(this, { folder: l, online: web || null, own: this.own || own || null, known: gen });
      this.autoSub();
      this.lines.open(this.item);
    });
  }
  ready() {
    this.openedAt = 0; this.readyGen = this.gen; this.playedAt = Date.now();
    const want = store.settings.audioLanguage, t = this.engine.tracks('audio'), m = want && t.find((a) => language(a.lang) === language(want));
    if (m && !m.selected) set('aid', m.index);
    this.chapters();
    this.autoSub();
    this.paint();
  }
  chapters() { const d = this.engine.duration, l = this.engine.p['chapter-list'] || []; this.marks.replaceChildren(...(d ? l.filter((c) => c.time > 1).map((c) => h('i', { style: 'left:' + c.time * 1e5 / d + '%' })) : [])); }
  ended() {
    if (this.live) { if (!this.retune()) this.failed('CONNECTION'); return; }
    this.over = true;
    this.save(true);
    if (this.index >= this.queue.length - 1) { this.exit(); return; }
    this.wake();
    if (!store.settings.autoplayNext) { this.paint(); this.say('Finished. Press Space to watch it again, N for the next episode', 8000); return; }
    let s = 8;
    const c = h('span', 'Next episode in 8');
    this.upnext.replaceChildren(c, h('b', this.queue[this.index + 1].title), h('div.dbtns', [button('Cancel', null, () => { clearInterval(this.count); this.upnext.hidden = true; }), button('Play now', 'play', () => this.go(1), 'primary')]));
    this.upnext.hidden = false;
    this.upnext.querySelector('.primary').focus();
    this.count = setInterval(() => { if (--s <= 0) this.go(1); else c.textContent = 'Next episode in ' + s; }, 1000);
    this.paint();
  }
  failed(code) {
    const at = this.readyGen === this.gen ? this.engine.time : this.start;
    if (this.live && !/^(ENGINE|NATURAL)/.test(code) && this.retune()) return;
    // One of Natural BD's servers is down: the next one may have it.
    if (!/^(ENGINE|NATURAL)/.test(code) && this.copies.length > 1 && ++this.tried < this.copies.length) { this.openCopy((this.copy + 1) % this.copies.length, 'That server failed. Trying'); return; }
    app.lastError = code + ', ' + decode(lastSegment(this.item.url));
    this.save();
    this.error = code; this.openedAt = 0; this.wait(false); this.panel(null); this.wake();
    const others = this.versions.filter((v) => !this.item.url.startsWith(v.url)).concat(this.copies.slice(1));
    this.err.replaceChildren(h('h2', "This video didn't play"), h('p', explain(code)), h('div.dbtns', [button('Back', null, () => this.exit()), app.pot.path && button('Open in PotPlayer', 'external', () => this.hand()), others.length && button('Other version', 'server', (e) => this.versionMenu(e.currentTarget)), button('Try again', 'refresh', () => this.load(this.index, at), 'primary')].filter(Boolean)));
    this.err.hidden = false;
    this.paint();
  }

  // ---------------------------------------------------------------- progress
  save(finished) {
    if (this.live) return;
    if (!this.engine || this.readyGen !== this.gen) return;
    const it = this.item, dur = this.engine.duration, pos = finished ? dur : this.engine.time;
    if (dur <= 0 || (pos < 5000 && !finished) || (this.over && !finished)) return;
    store.saveProgress({ url: it.url, title: it.title, seriesTitle: it.seriesTitle, parentUrl: it.parentUrl, poster: it.poster, pos: Math.round(pos), dur: Math.round(dur), at: Date.now() });
  }
  tick() {
    const e = this.engine, n = this.n = (this.n || 0) + 1;
    if (this.openedAt && Date.now() - this.openedAt > 40000) { this.failed('SLOW'); return; }
    if (e.playing && n % 25 === 0) this.save();
    if (this.live && n % 5 === 0) {
      // The picture stands still although it should move: ask for a new link.
      const going = this.readyGen === this.gen && !this.error;
      if (going && !e.p.pause && e.pos === this.lastPos) { if (++this.stuck > 7) { this.stuck = 0; if (!this.retune()) this.failed('CONNECTION'); } } else this.stuck = 0;
      this.lastPos = e.pos;
      if (going && e.playing && this.renewAt && Date.now() > this.renewAt) { this.tune(this.index, true); return; }
      if (going && this.lost && Date.now() - this.playedAt > 60000) this.lost = 0;
      if (n % 300 === 0) this.guide();
    }
    this.drawLine(this.readyGen === this.gen && !this.over && !this.error ? this.lines.at(e.time) : null);
    if (this.edge) this.paintTime();
    if (!this.stat.hidden && n % 5 === 0) this.paintStats();
    // A pointer left lying still goes away, and on a playing video so does the bar under it.
    const rest = Date.now() - this.shownAt, quietly = e.playing && this.drag == null && !this.held;
    if (this.edge && quietly && rest > (app.full ? 5000 : 2600) && (app.full || (!this.bottom.matches(':hover') && !this.top.matches(':hover')))) this.near(null);
    this.el.classList.toggle('idle', quietly && !this.edge && rest > 2600);
  }
  changed(name) {
    if (name === 'pause') { this.save(); if (this.engine.p.pause) this.wake(); }
    if (name === 'duration' || name === 'chapter-list') this.chapters();
    if (name === 'track-list' && !this.side.hidden && (this.open === 'subs' || this.open === 'audio')) this.paintPanel();
    if (name !== 'demuxer-cache-time' && name !== 'cache-buffering-state') this.paint();
  }

  // ---------------------------------------------------------------- actions
  toggle() {
    if (this.live) {
      if (this.readyGen !== this.gen || this.error) return;
      const stop = this.engine.playing;
      // After a longer pause the old part is gone from the server: go on with what is on now.
      if (!stop && Date.now() - this.pausedAt > 45000) { this.tune(this.index); return; }
      if (stop) this.pausedAt = Date.now();
      this.engine.pause(stop); this.say(stop ? 'Pause' : 'Play');
      return;
    }
    if (this.over) { this.load(this.index, 0); return; } if (this.readyGen !== this.gen || this.error) return; this.engine.pause(this.engine.playing); this.say((this.engine.playing ? 'Play   ' : 'Pause   ') + this.where());
  }
  seek(ms) { if (this.live) return; const d = this.engine.duration; if (this.readyGen !== this.gen || this.over || this.error) return; this.engine.seek(Math.max(0, d ? Math.min(ms, d - 1000) : ms)); this.wake(); this.say(this.where()); this.paintTime(); }
  jump(s) { if (this.live) return; if (this.readyGen !== this.gen) return; this.seek(this.engine.time + s * 1000); this.say((s > 0 ? '+' : '−') + Math.abs(s) + ' s   ' + this.where()); }
  go(d) { const i = this.live ? (this.index + d + this.queue.length) % this.queue.length : this.index + d; if (i < 0 || i >= this.queue.length) return; const p = store.progressFor(this.queue[i].url); this.load(i, store.inProgress(p) ? p.pos : 0); if (this.open === 'list') this.paintPanel(); }
  volume(v, quietly) { pref.volume = Math.max(0, Math.min(130, Math.round(v))); pref.mute = false; savePref(); set('volume', pref.volume); set('mute', false); this.paint(); if (!quietly) this.say('Volume ' + pref.volume + '%'); }
  mute() { pref.mute = !pref.mute; savePref(); set('mute', pref.mute); this.paint(); this.say(pref.mute ? 'Muted' : 'Volume ' + pref.volume + '%'); }
  speed(v) { if (this.live) return; v = Math.max(0.25, Math.min(4, Math.round(v * 100) / 100)); this.engine.p.speed = v; set('speed', v); this.say('Speed ' + x(v)); this.paint(); }
  pin() { this.pinned = !this.pinned; sam.window('ontop', this.pinned); this.paint(); this.say(this.pinned ? 'Always on top' : 'Not on top'); }
  step(d) { if (this.engine.playing) this.engine.pause(true); quiet(sam.mpv(d > 0 ? 'frame-step' : 'frame-back-step')); }
  async loop() { await quiet(sam.mpv('ab-loop')); const [a, b] = [await get('ab-loop-a'), await get('ab-loop-b')]; this.say(a === 'no' || a == null ? 'Loop off' : b === 'no' || b == null ? 'Loop starts at ' + clock(a * 1000) + '. Press R at the end' : 'Looping ' + clock(a * 1000) + ' to ' + clock(b * 1000)); }
  async shot() { try { const f = await sam.screenshot((this.item.seriesTitle || '') + ' ' + this.item.title + ' ' + clock(this.engine.time).replace(/:/g, '.')); notice('Picture saved in Pictures', 5000, { label: 'Show', go: () => sam.window('showfile', f) }); } catch (e) { notice("Couldn't save the picture: " + reason(e), 5000); } }
  hand() {
    const f = this.folder.find((s) => s === this.sub) || this.folder[0], plan = { queue: this.queue, index: this.index, start: this.readyGen === this.gen && !this.over ? this.engine.time : this.start, sub: f && (f.web || f.url) };
    this.save();
    app.potPlay(plan).then((ok) => { if (ok && !this.dead) this.exit(); });
  }
  async switchTo(v) {
    const gen = this.gen, pos = this.readyGen === this.gen ? this.engine.time : this.start;
    this.say('Opening the ' + v.server + ' copy');
    try {
      const r = await sameOn(v, this.item, this.index);
      if (gen !== this.gen || this.dead) return;
      await allowed(r.queue[r.index].url, () => { if (gen !== this.gen || this.dead) return; this.save(); this.queue = r.queue; this.readyGen = 0; this.load(r.index, pos); });
    } catch (e) { if (!this.dead) notice(e.message || "Couldn't open that copy", 5000); }
  }

  // ---------------------------------------------------------------- painting
  paint() {
    const it = this.item, e = this.engine, two = it.seriesTitle && normalize(it.seriesTitle) !== normalize(it.title), swap = (b, ic, title) => { if (b.dataset.ic === ic) return; b.dataset.ic = ic; b.replaceChildren(icon(ic)); if (title) b.title = title; };
    this.name.textContent = two ? displayTitle(it.seriesTitle) + ', ' + it.title : it.title;
    const on = this.live && natural.onNow(it), hm = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    this.line2.textContent = !this.live ? decode(lastSegment(it.url)) : on ? on.title + (on.to ? ', until ' + hm(on.to) : '') : '';
    this.listB.title = this.live ? 'Channels (L)' : 'Playlist (L)';
    this.ccB.hidden = this.speedB.hidden = this.live;
    const playing = !!e && e.playing;
    swap(this.playB, playing ? 'pause' : this.over ? 'refresh' : 'play', playing ? 'Pause (Space)' : 'Play (Space)');
    const many = this.queue.length > 1;
    this.prevB.hidden = this.nextB.hidden = this.listB.hidden = !many;
    this.prevB.disabled = !this.live && this.index === 0; this.nextB.disabled = !this.live && this.index >= this.queue.length - 1;
    if (this.live) { this.prevB.title = 'Previous channel (P or Page Up)'; this.nextB.title = 'Next channel (N or Page Down)'; }
    swap(this.volB, pref.mute || !pref.volume ? 'mute' : 'volume');
    this.vol.value = pref.mute ? 0 : pref.volume; this.vol.style.setProperty('--f', (pref.mute ? 0 : pref.volume) / 1.3 + '%'); this.vol.title = pref.volume + '%';
    const sp = (e && e.p.speed) || 1;
    this.speedB.textContent = x(sp); this.speedB.classList.toggle('on', sp !== 1);
    this.serverB.hidden = !this.versions || (this.versions.length < 2 && (this.copies || []).length < 2);
    this.potB.hidden = !app.pot.path;
    this.pinB.classList.toggle('on', !!this.pinned);
    this.ccB.classList.toggle('on', !!e && e.tracks('sub').some((t) => t.selected));
    swap(this.fullB, app.full ? 'unfull' : 'full');
    [['subs', this.ccB], ['audio', this.audioB], ['picture', this.adjB], ['list', this.listB]].forEach(([n, b]) => b.classList.toggle('open', this.open === n));
    this.paintTime();
  }
  paintTime() {
    const e = this.engine;
    if (!e) return;
    if (this.live) { this.time.replaceChildren(h('i.dot'), h('b', 'Live')); return; }
    const d = e.duration, pos = this.drag != null ? this.drag : this.over ? d : e.time, f = d ? Math.min(100, pos / d * 100) : 0;
    this.time.replaceChildren(h('b', clock(pos)), ' / ' + (pref.remaining ? '−' + clock(d - pos) : clock(d)));
    this.fill.style.width = f + '%'; this.knob.style.left = f + '%';
    this.buf.style.width = d ? Math.min(100, Math.max(e.buffered, pos) / d * 100) + '%' : 0;
    this.bar.setAttribute('aria-valuetext', clock(pos));
  }
  async paintStats() {
    const [v, w, hh, fps, hw, vb, ac, ab, ch, drop, cache, speed, size] = await Promise.all(['video-codec', 'width', 'height', 'container-fps', 'hwdec-current', 'video-bitrate', 'audio-codec-name', 'audio-bitrate', 'audio-params/channel-count', 'frame-drop-count', 'demuxer-cache-duration', 'cache-speed', 'file-size'].map(get));
    const mb = (b) => (b / 1e6).toFixed(1) + ' Mbit/s';
    this.stat.textContent = [['File', this.live ? this.item.title : decode(lastSegment(this.item.url))], ['Server', serverName(this.item.url) + ', ' + new URL(this.address).host], ['Size', size && (size / 1073741824).toFixed(2) + ' GB'], ['Video', v && v + ', ' + w + '×' + hh + (fps ? ', ' + fps.toFixed(3) + ' fps' : '')], ['Decoding', hw && hw !== 'no' ? 'graphics card (' + hw + ')' : 'processor'], ['Video rate', vb && mb(vb)], ['Audio', ac && ac + (ch ? ', ' + ch + ' channels' : '') + (ab ? ', ' + Math.round(ab / 1000) + ' kbit/s' : '')], ['Loaded ahead', cache != null && cache.toFixed(0) + ' s'], ['Download', speed != null && (speed / 1048576).toFixed(1) + ' MB/s'], ['Dropped frames', drop != null && String(drop)]].filter((r) => r[1]).map((r) => r[0].padEnd(16) + r[1]).join('\n');
  }
  stats() { this.stat.hidden = !this.stat.hidden; if (!this.stat.hidden) this.paintStats(); }

  // ---------------------------------------------------------------- menus and panels
  speedMenu(at) { menu(at, SPEEDS.map((v) => ({ label: v === 1 ? 'Normal' : x(v), checked: (this.engine.p.speed || 1) === v, go: () => this.speed(v) }))); }
  versionMenu(at) {
    const own = this.copies.map((c, i) => ({ label: ['Natural BD', c.label, c.quality].filter(Boolean).join(', '), checked: i === this.copy, go: () => { if (i !== this.copy || this.error) this.openCopy(i); } }));
    menu(at, this.versions.filter((v) => !own.length || !this.item.url.startsWith(v.url)).map((v) => ({ label: v.label.replace(/ · /g, ', '), checked: this.item.url.startsWith(v.url), go: () => { if (!this.item.url.startsWith(v.url)) this.switchTo(v); } })).concat(own));
  }
  menu(at) {
    menu(at, [{ label: this.engine.playing ? 'Pause' : 'Play', note: 'Space', go: () => this.toggle() }, this.queue.length > 1 && { label: this.live ? 'Next channel' : 'Next episode', note: 'N', disabled: !this.live && this.index >= this.queue.length - 1, go: () => this.go(1) }, '-', !this.live && { label: 'Subtitles', note: 'C', go: () => this.panel('subs') }, { label: 'Audio', note: 'A', go: () => this.panel('audio') }, { label: 'Picture', go: () => this.panel('picture') }, this.queue.length > 1 && { label: this.live ? 'Channels' : 'Playlist', note: 'L', go: () => this.panel('list') }, '-',
      { label: 'Save a picture of this frame', note: 'S', go: () => this.shot() }, !this.live && { label: 'Repeat a section', note: 'R', go: () => this.loop() }, { label: 'Playback information', note: 'I', go: () => this.stats() }, { label: this.pinned ? 'Stop keeping on top' : 'Keep on top', note: 'T', go: () => this.pin() }, '-', app.pot.path && { label: 'Continue in PotPlayer', go: () => this.hand() }, { label: 'Copy link', go: () => app.copy(this.address) }, { label: 'Keyboard shortcuts', note: 'F1', go: () => app.shortcuts() }, { label: 'Full screen', note: 'Enter', go: () => sam.window('fullscreen') }]);
  }
  panel(name) { if (this.live && name === 'subs') return; this.open = name && this.open !== name ? name : null; this.side.hidden = !this.open; if (this.open) { this.paintPanel(); this.wake(); } this.paint(); }
  paintPanel() {
    const top = this.side.scrollTop, head = (t) => h('header', [h('h2', t), iconButton('close', 'Close', () => this.panel(null), 'small')]);
    const choice = (label, on, go, note) => h('button.opt' + (on ? '.on' : ''), { onclick: go, title: label }, [h('span.radio'), h('span', label), note && h('small', note)]);
    const slide = (label, min, max, value, show, go, reset) => { const o = h('output', show(value)), r = h('input.range', { type: 'range', min: String(min), max: String(max), 'aria-label': label, oninput: () => { o.textContent = show(+r.value); go(+r.value); } }); r.value = value; r.addEventListener('dblclick', () => { r.value = reset; r.dispatchEvent(new Event('input')); }); return h('label.slide', [h('span', label), o, r]); };
    const stepper = (label, value, go) => h('div.stepper', [h('span', label), h('button', { title: 'Earlier', onclick: () => go(-100) }, '−'), h('output', sec(value)), h('button', { title: 'Later', onclick: () => go(100) }, '+'), h('button.link', { onclick: () => go(null) }, 'Reset')]);
    let kids = [];
    if (this.open === 'subs') {
      const l = this.subList(), on = this.engine.tracks('sub').some((t) => t.selected);
      kids = [head('Subtitles'), choice('Off', !on, () => this.pick(null, true)), ...l.map((s) => choice(s.label, s.on, () => this.pick(s.src, true)))];
      if (online.isConfigured()) kids.push(button('Search OpenSubtitles', 'search', () => this.searchOnline(), 'wide'));
      kids.push(button('Open a subtitle file', 'folder', () => this.chooseFile(), 'wide'));
      if (this.sub === 'online' || this.sub === 'own') kids.push(h('button.link.drop', { onclick: () => this.dropSub(this.sub) }, 'Wrong subtitle? Remove it'));
      const x = this.paintedLang = this.lines.language;
      kids.push(h('hr'), h('h3', 'Explain with Gemini'), h('div.seg', [['', 'Off'], ['Bangla', 'Bangla'], ['English', 'English']].map(([v, l]) => h('button' + (x === v ? '.on' : ''), { onclick: () => { this.explainIn(v); this.paintPanel(); } }, l))), h('p.exstate', x ? this.lines.status : 'Shows what difficult lines mean as a second subtitle.'));
      if (on) kids.push(h('hr'), stepper('Timing', this.offset, (d) => this.delay(d)), slide('Size', 20, 90, pref.subSize, (v) => Math.round(v / 0.44) + '%', (v) => { pref.subSize = v; savePref(); set('sub-font-size', v); }, 44), slide('Height', 50, 100, pref.subPos, (v) => 100 - v + '%', (v) => { pref.subPos = v; savePref(); this.up = null; this.raise(); if (!this.up) set('sub-pos', v); }, 96));
    }
    if (this.open === 'audio') {
      const t = this.engine.tracks('audio'), names = disambiguate(t.map((a) => trackLabel(a).replace(/ · /g, ', ')));
      kids = [head('Audio'), ...t.map((a, i) => choice(names[i], a.selected, () => { set('aid', a.index); })), h('hr'), stepper('Timing', (this.engine.p['audio-delay'] || 0) * 1000, (d) => { const v = d == null ? 0 : (this.engine.p['audio-delay'] || 0) + d / 1000; this.engine.p['audio-delay'] = v; set('audio-delay', v); this.paintPanel(); }), h('label.check', [h('input.sw', { type: 'checkbox', checked: pref.level, onchange: (e) => { pref.level = e.target.checked; savePref(); set('af', pref.level ? 'lavfi=[dynaudnorm=f=250:g=15]' : ''); } }), h('span', ['Even out loudness', h('small', 'Quiet speech louder, explosions softer')])])];
    }
    if (this.open === 'picture') {
      const p = this.picture, put = (k, v) => { p[k] = v; set(k, v); }, seg = (list, k) => h('div.seg', list.map(([v, l]) => h('button' + (String(p[k]) === String(v) ? '.on' : ''), { onclick: () => { put(k, v); this.paintPanel(); } }, l))), pct = (v) => (v > 0 ? '+' : '') + v;
      kids = [head('Picture'), h('h3', 'Shape'), seg([['-1', 'Original'], ['16:9', '16:9'], ['4:3', '4:3'], ['2.35:1', '2.35']], 'video-aspect-override'), h('h3', 'Fit'), seg([[0, 'Whole picture'], [1, 'Fill the window']], 'panscan'), h('hr'), ...[['Brightness', 'brightness'], ['Contrast', 'contrast'], ['Colour', 'saturation']].map(([l, k]) => slide(l, -50, 50, p[k], pct, (v) => put(k, v), 0)), button('Reset', null, () => { Object.assign(p, { 'video-aspect-override': '-1', panscan: 0, brightness: 0, contrast: 0, saturation: 0 }); Object.keys(p).forEach((k) => set(k, p[k])); this.paintPanel(); }, 'wide')];
    }
    if (this.open === 'list' && this.live) kids = [head('Channels'), ...this.queue.map((q, i) => { const on = natural.onNow(q); return h('button.opt.chan' + (i === this.index ? '.on' : ''), { title: q.title, onclick: () => { if (i !== this.index) this.go(i - this.index); } }, [h('img', { src: q.poster, alt: '', loading: 'lazy' }), h('span', [h('b', q.title), on && h('small', on.title)])]); })];
    else if (this.open === 'list') kids = [head('Playlist'), ...this.queue.map((q, i) => h('button.opt' + (i === this.index ? '.on' : ''), { title: decode(lastSegment(q.url)), onclick: () => { if (i !== this.index) this.go(i - this.index); } }, [h('span.lead', i === this.index ? icon('play', 12) : watched(q.url) ? icon('check', 13) : ''), h('span', q.title), store.inProgress(store.progressFor(q.url)) && h('small', Math.round(store.fraction(store.progressFor(q.url)) * 100) + '%')]))];
    this.side.replaceChildren(...kids);
    this.side.scrollTop = top;
    if (this.open === 'list' && !top) { const o = this.side.querySelector('.on'); if (o) o.scrollIntoView({ block: 'center' }); }
  }

  // ---------------------------------------------------------------- subtitles
  subList() {
    const t = this.engine.tracks('sub'), out = [];
    if (this.own) out.push({ label: this.own.name, src: 'own', on: t.some((s) => s.selected && s.index === this.added.own) });
    if (this.online) out.push({ label: 'English (OpenSubtitles)', src: 'online', on: t.some((s) => s.selected && s.index === this.added.online) });
    this.folder.forEach((f) => out.push({ label: f.label.replace(/ · /g, ', '), src: f, on: t.some((s) => s.selected && s.index === this.added[f.url]) }));
    t.filter((s) => !s.added).forEach((s) => out.push({ label: trackLabel(s).replace(/ · /g, ', '), src: s, on: s.selected }));
    const l = disambiguate(out.map((o) => o.label));
    out.forEach((o, i) => { o.label = l[i]; });
    return out;
  }
  /** A file the person opened > downloaded online > a file next to the video in the wanted language > a track inside it > none. */
  autoSub() {
    const want = store.settings.subtitleLanguage;
    if (this.picked || this.known !== this.gen || this.readyGen !== this.gen) return;
    this.picked = true;
    if (this.own) { this.pick('own'); return; }
    if (this.online) { this.pick('online'); return; }
    if (!want) return;
    const f = this.folder.find((s) => s.lang === want) || (want === 'en' && this.folder.find((s) => s.lang === 'und')), t = this.engine.tracks('sub').filter((s) => !s.added);
    const inside = bestTrack(t, (l) => language(l) === language(want)) || (want === 'en' ? bestTrack(t, (l) => !language(l)) : null);
    if (f || inside) this.pick(f || inside);
  }
  async pick(src, byUser) {
    const gen = this.gen;
    this.sub = src; this.offset = 0;
    set('sub-delay', 0);
    if (!src) set('sid', 'no');
    else if (typeof src !== 'string' && !src.url) set('sid', src.index);
    else {
      const key = typeof src === 'string' ? src : src.url, kept = { online: this.online, own: this.own }[key];
      try {
        if (this.added[key] == null) {
          let text, ext = 'srt';
          if (kept) { text = kept.text; if (src === 'own') ext = /^\s*Dialogue:/m.test(text) ? 'ass' : /^\uFEFF?\s*WEBVTT/.test(text) ? 'vtt' : 'srt'; }
          else { const r = await request(src.url, { binary: true, timeout: 15000 }); if (r.status !== 200) throw new Error('HTTP ' + r.status); text = decodeText(r.data); ext = src.web ? (/^\uFEFF?\s*WEBVTT/.test(text) ? 'vtt' : /^\s*Dialogue:/m.test(text) ? 'ass' : 'srt') : src.url.replace(/^.*\./, '').toLowerCase(); }
          if (gen !== this.gen || this.dead) return;
          this.added[key] = await sam.subtitle(text, src === 'online' ? 'OpenSubtitles' : kept ? kept.name : src.label, src === 'online' ? 'en' : kept ? '' : src.lang, ext);
        }
        if (gen !== this.gen || this.dead || this.sub !== src) return;
        set('sid', this.added[key]);
        if (kept && kept.offset) { this.offset = kept.offset; set('sub-delay', this.offset / 1000); }
      } catch (e) { if (byUser) notice("Couldn't load these subtitles: " + reason(e), 5000); }
    }
    if (byUser) this.say(src ? 'Subtitles on' : 'Subtitles off');
  }
  delay(d) {
    this.offset = d == null ? 0 : this.offset + d;
    set('sub-delay', this.offset / 1000);
    if (this.sub === 'online') { this.online.offset = this.offset; online.saveOnline(this.item.url, this.online); }
    if (this.sub === 'own') { this.own.offset = this.offset; saveOwn(this.item.url, this.own); }
    this.say('Subtitles ' + sec(this.offset));
    clearTimeout(this.saveT); this.saveT = setTimeout(() => { if (!this.dead) this.lines.export(); }, 2000);
    if (this.open === 'subs') this.paintPanel();
  }
  async searchOnline() {
    const it = this.item, gen = this.gen, q = online.queryFrom(it.url, it.seriesTitle), body = h('div.results'), field = h('input.field', { type: 'text', spellcheck: 'false', 'aria-label': 'Title' });
    field.value = q.title + (q.year ? ' ' + q.year : '');
    const d = dialog('OpenSubtitles', [h('div.find', [field, button('Search', 'search', () => look(field.value.trim()))]), body], [button('Close', null, () => d.close())]);
    field.addEventListener('keydown', (e) => { if (e.key === 'Enter') look(field.value.trim()); });
    const fail = (e) => body.replaceChildren(h('p', e.message + (e.quota && !store.settings.osUser ? '. Sign in under Settings for 20 downloads a day.' : '')));
    const take = async (s) => {
      body.replaceChildren(h('div.busy', [h('i.spin'), 'Downloading']));
      try { const r = await online.downloadOnline(s, it.url); d.close(); if (gen !== this.gen || this.dead) return; this.online = r.saved; delete this.added.online; await this.pick('online', true); this.lines.restart(); if (r.remaining >= 0) notice('Subtitles added. ' + r.remaining + ' downloads left today.', 4000); } catch (e) { fail(e); }
    };
    let last = 0;
    const look = async (typed) => {
      const mine = ++last;
      body.replaceChildren(h('div.busy', [h('i.spin'), 'Looking for English subtitles']));
      try {
        const l = await online.searchOnline(it.url, it.seriesTitle, typed);
        if (mine !== last) return;
        if (!l.length) { fail(new Error('No English subtitles were found.')); return; }
        const n = (s) => [s.other, s.exact && 'made for this file', s.sdh && 'with sound descriptions', s.downloads.toLocaleString('en-US') + ' downloads'].filter(Boolean).join(', ');
        body.replaceChildren(...[l[0].other && h('p.warn', 'Nothing for this title. These belong to films with a similar name:'), ...l.map((s) => h('button.opt', { title: s.release, onclick: () => take(s) }, [h('span', s.release), h('small', n(s))]))].filter(Boolean));
      } catch (e) { if (mine === last) fail(e); }
    };
    look();
  }
  chooseFile() {
    const f = h('input', { type: 'file', accept: '.srt,.vtt,.ass,.ssa' });
    f.addEventListener('change', () => { if (f.files[0]) this.openFile(f.files[0]); });
    f.click();
  }
  async openFile(f) {
    const gen = this.gen;
    try {
      if (f.size > 5e6) throw new Error('it is too big');
      const text = decodeText(await f.arrayBuffer());
      if (!parseSubtitle(text).length) throw new Error('it has no subtitle lines');
      if (gen !== this.gen || this.dead) return;
      this.own = { name: f.name.slice(0, 120), text, offset: 0 }; delete this.added.own;
      saveOwn(this.item.url, this.own);
      await this.pick('own', true);
      this.lines.restart();
      if (this.open === 'subs') this.paintPanel();
    } catch (e) { notice("Couldn't use " + f.name + ': ' + reason(e), 5000); }
  }
  /** It was the wrong one: forget it, and go back to what the video itself has. */
  dropSub(which) {
    if (which === 'own') { this.own = null; saveOwn(this.item.url, undefined); } else { this.online = null; online.removeOnline(this.item.url); }
    delete this.added[which];
    this.pick(null); this.picked = false; this.autoSub();
    this.lines.restart();
    this.paintPanel();
  }

  // ---------------------------------------------------------------- the explanation (a second subtitle)
  explainSources(busy) {
    const it = this.item, on = this.online, cur = this.sub, files = [...this.folder.filter((f) => f.lang === 'en'), ...this.folder.filter((f) => f.lang === 'und')], moved = (same) => () => (same(this.sub) ? this.offset : 0);
    const file = (f) => sourceFile(f.url, moved((s) => s === f)), web = on && sourceText(on.text, () => on.offset || 0), own = this.own, mine = own && sourceText(own.text, () => own.offset || 0);
    // What is on screen comes first.
    return [cur === 'online' && web, cur && cur.url && files.includes(cur) && file(cur), mine, web, ...files.map(file), (this.copies.length ? this.copies[this.copy].mkv : !/\.(mp4|m4v|avi|mov|ts|wmv|flv)$/i.test(it.url)) && sourceMkv(() => openMkv(this.address), moved((s) => !!s && typeof s !== 'string' && !s.url), busy)].filter(Boolean);
  }
  explainIn(language) {
    const gen = this.gen, go = () => { if (gen === this.gen && !this.dead) this.lines.choose(this.item, language); };
    if (!language || hasKey()) go(); else keyDialog(go);
  }
  /** At the top, so it never covers the first subtitle. */
  drawLine(x) {
    const alone = !!x && !this.engine.tracks('sub').some((t) => t.selected);
    if (x === this.shownLine && alone === this.alone) return;
    this.shownLine = x; this.alone = alone;
    this.ex.replaceChildren(...(x ? [alone && h('p.eo', x.original), h('p.es', '💡 ' + x.simplified), x.note && h('p.en', '📝 ' + x.note)].filter(Boolean) : []));
    this.el.style.setProperty('--ex', x ? this.ex.offsetHeight + 12 + 'px' : '0px');
  }
  paintLines() {
    if (!this.engine) return;
    if (this.open !== 'subs') return;
    const s = this.side.querySelector('.exstate');
    if (s && this.lines.language === this.paintedLang) s.textContent = this.lines.status; else this.paintPanel();
  }

  // ---------------------------------------------------------------- keyboard
  key(e) {
    if (e.ctrlKey || e.metaKey) return false;
    const skip = store.settings.skip || 10, inList = e.target.closest && e.target.closest('.side,.upnext,.perr'), range = e.target.matches && e.target.matches('input[type=range]');
    if (inList && /^(Enter| |Tab|ArrowUp|ArrowDown)$/.test(e.key)) return false;
    if (e.key === 'Enter' && e.target.closest && e.target.closest('button')) return false; // a button chosen with Tab
    if (range && /^Arrow/.test(e.key) && e.target !== this.vol) return false;
    const go = {
      ' ': () => this.toggle(), k: () => this.toggle(), MediaPlayPause: () => this.toggle(), ArrowLeft: () => this.jump(e.shiftKey ? -60 : -skip), ArrowRight: () => this.jump(e.shiftKey ? 60 : skip), ArrowUp: () => this.volume(pref.volume + 5), ArrowDown: () => this.volume(pref.volume - 5),
      m: () => this.mute(), f: () => sam.window('fullscreen'), Enter: () => sam.window('fullscreen'), n: () => this.go(1), p: () => this.go(-1), MediaTrackNext: () => this.go(1), MediaTrackPrevious: () => this.go(-1), ...(this.live ? { PageDown: () => this.go(1), PageUp: () => this.go(-1) } : {}), c: () => this.panel('subs'), a: () => this.panel('audio'), l: () => this.panel('list'), v: () => this.pick(this.engine.tracks('sub').some((t) => t.selected) ? null : this.sub || (this.subList()[0] || {}).src || null, true),
      '[': () => this.speed((this.engine.p.speed || 1) - 0.1), ']': () => this.speed((this.engine.p.speed || 1) + 0.1), '\\': () => this.speed(1), z: () => this.delay(-100), x: () => this.delay(100), ',': () => this.step(-1), '.': () => this.step(1), s: () => this.shot(), r: () => this.live || this.loop(), i: () => this.stats(), t: () => this.pin(),
      Home: () => this.seek(0), End: () => this.seek(this.engine.duration - 10000), Backspace: () => this.exit(),
      Escape: () => { if (this.open) this.panel(null); else if (app.full) sam.window('fullscreen', false); else this.exit(); },
    }[e.key.length === 1 ? e.key.toLowerCase() : e.key] || (/^[0-9]$/.test(e.key) ? () => this.seek(this.engine.duration * e.key / 10) : null);
    if (!go || (e.repeat && !/^Arrow|^[,.\[\]zx]$/.test(e.key))) return !!go;
    go();
    return true;
  }
  get playing() { return this.engine.playing; }
  close() {
    this.save();
    this.lines.clear();
    this.dead = true;
    closeMenu(); clearInterval(this.timer); clearInterval(this.count);
    document.removeEventListener('pointerdown', this.pd, true);
    document.documentElement.removeEventListener('pointerleave', this.pl);
    this.engine.close();
    if (this.pinned) sam.window('ontop', false);
    sam.window('title', '');
  }
}
