/**
 * Full-screen player. OK = play/pause, ◀ / ▶ = seek 10 s (hold to scrub faster), ▲ / ▼ = controls,
 * plus the remote's media keys. Port of PlayerScreen.kt + PlayerController.kt.
 */
import { AvplayBackend, Html5Backend, hasAvplay } from '../src/backends.js';
import { findSubtitles, fetchSubtitle, parseSubtitle, clean, cueAt } from '../src/subtitles.js';
import { MkvSubtitles, bestTrack, openMkv } from '../src/mkv.js';
import * as online from '../src/opensubtitles.js';
import * as phone from '../src/phone.js';
import { ExplainSession, hasKey, sourceFile, sourceMkv, sourceText } from '../src/explain.js';
import * as natural from '../src/natural.js';
import { sourceFor } from '../src/servers.js';
import { allowed } from './natural.js';
import { keyDialog } from './geminikey.js';
import { qrCanvas } from './qr.js';
import { sameOn, siblingsPlan, versionsOf } from '../src/catalog.js';
import { MseBackend, playable } from '../src/mse.js';
import { decode, lastSegment } from '../src/names.js';
import { normalize } from '../src/names.js';
import * as store from '../src/store.js';
import { decodePgs } from '../src/pgs.js';
import { trackLabel, disambiguate, language } from '../src/tracks.js';
import { Row, button, closeModal, formatDuration, h, icon, listDialog, loading, messageDialog, openModal, panelDialog, toast, topModal } from './ui.js';

/* global webapis */
const quiet = (fn) => { try { return fn(); } catch (e) { return undefined; } };
export const lastError = { text: '', subs: '', seek: '' }; // shown under Settings > About this TV

/** What the player is doing. Still there at the next start: the app was closed in the middle of it. */
const mark = (text) => store.save('doing', text);
export const crashed = store.load('doing', '');
mark('');

export function explainError(code) {
  if (/^NATURAL /.test(code)) return code.slice(8);
  if (/CONNECTION|NETWORK|TIMEOUT/i.test(code)) return "Can't reach the server. Check your SAM Online connection.";
  if (/NO_SUCH_FILE|INVALID_URI|NOT_FOUND/i.test(code)) return 'This file is no longer available on the server.';
  if (/DID_NOT_START/.test(code)) return "This video didn't start.";
  if (/SEEK/i.test(code)) return "This TV can't jump to that point in this file.";
  if (/NOT_SUPPORTED|UNSUPPORTED|CODEC|FORMAT/i.test(code)) return "This TV can't play this video's format.";
  return 'Playback error (' + code + ')';
}

export class PlayerScreen {
  constructor(plan, exit) {
    this.player = true;
    this.queue = plan.queue; this.index = plan.index; this.startAt = plan.start; this.exit = exit;
    this.controls = true; this.scrub = null; this.repeat = 0; this.focusBar = false;
    this.sub = { kind: 'off' }; this.cues = null; this.offset = 0; this.folderSubs = []; this.lastTouch = Date.now();
    this.build();
    this.explain = new ExplainSession({
      position: () => (this.ready ? this.position() : this.wantStart || 0), sources: (busy) => this.explainSources(busy), notice: (t) => toast(t, 6000), file: async () => '',
      fetched: (saved) => { this.setOnline(saved); this.pick({ kind: 'online' }, true); }, changed: () => { if (this.controls && this.row) this.paint(); },
    });
    this.listenPhone();
  }

  get item() { return this.queue[this.index]; }
  /** Where the video really comes from: for Natural BD the link of the server in use. */
  get address() { const s = this.srcs && this.srcs[this.src]; return s ? (this.viaHls ? s.hls : s.url) : this.item.url; }

  build() {
    this.top = h('div', 'ptop');
    this.time = h('span'); this.left = h('span', 'left');
    this.fill = h('b'); this.thumb = h('i');
    this.bar = h('div', 'pbar', [h('div', 'line', this.fill), this.thumb]);
    this.row = new Row({ key: 'c', cls: 'pbuttons', pad: 0 });
    this.overlay = h('div', 'overlay', [this.top, h('div', 'pbottom', [h('div', 'times', [this.time, this.left]), this.bar, this.row.el])]);
    this.subs = h('div', 'subs');
    this.ex = h('div', 'explain');
    this.pics = h('canvas', 'pics');
    this.spinner = loading('');
    this.note = h('div', 'resumed');
    this.osd = h('div', 'osd');
    this.upnext = h('div', 'upnext');
    this.fail = h('div', 'pfail');
    this.el = h('div', 'screen player', [this.pics, this.subs, this.ex, this.spinner, this.overlay, this.osd, this.note, this.upnext, this.fail]);
  }

  show() {
    document.documentElement.classList.add('playing');
    this.applySizes([this.subs, this.ex]);
    if (this.backend) return;
    this.cb = {
      ready: () => this.onReady(),
      buffering: (b) => this.setBuffering(b),
      ended: () => this.onEnded(),
      error: (e) => this.onError(e),
      subtitle: (text, ms) => this.onEmbedded(text, ms),
    };
    this.useOwn(null);
    this.ticker = setInterval(() => this.tick(), 250);
    this.vis = () => {
      if (document.hidden) { this.save(); this.backend.suspend(); } else { this.backend.restore(); this.showControls(); }
    };
    document.addEventListener('visibilitychange', this.vis);
    quiet(() => webapis.appcommon.setScreenSaver(webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_OFF));
    this.load(this.index, this.startAt);
    if (this.queue.length === 1) this.expandQueue();
  }

  destroy() {
    mark('');
    this.save();
    this.explain.stop();
    this.dead = true;
    if (this.inbox) this.inbox.close();
    this.closeStream();
    clearInterval(this.ticker); clearInterval(this.countdown); clearTimeout(this.seekTimer);
    document.removeEventListener('visibilitychange', this.vis);
    this.backend.close();
    document.documentElement.classList.remove('playing');
    quiet(() => webapis.appcommon.setScreenSaver(webapis.appcommon.AppCommonScreenSaverState.SCREEN_SAVER_ON));
  }

  /** The TV's player, or (with a file) the app's own reader for MKVs the TV can't jump in. */
  useOwn(file, audio) {
    if (!file && this.backend && !(this.backend instanceof MseBackend)) return;
    if (this.backend) this.backend.close();
    this.backend = file ? new MseBackend(this.cb, file, audio) : hasAvplay() ? new AvplayBackend(this.cb) : new Html5Backend(this.cb);
  }
  /** Goes on at a new place with the app's own reader. False when this TV can't play the format that way. */
  ownReaderAt(ms) {
    if (!this.mkv || this.backend instanceof MseBackend || !playable(this.mkv)) return false;
    const b = this.backend, list = b.tracks().filter((t) => t.type === 'AUDIO'), cur = b.currentAudio();
    if (this.sub.kind === 'emb') this.pick({ kind: 'off' });
    this.useOwn(this.mkv, Math.max(0, list.map((t) => t.index).indexOf(cur)));
    this.setBuffering(true);
    this.backend.open(this.address, ms);
    lastError.seek = 'own reader';
    return true;
  }

  /** A single file started from search: find its siblings for "Next Episode". */
  async expandQueue() {
    const it = this.item;
    const plan = await siblingsPlan(it.url, it.seriesTitle || it.title, it.poster).catch(() => null);
    if (!plan || plan.queue.length < 2 || this.dead || this.item.url !== it.url) return;
    this.queue = plan.queue; this.index = plan.index;
    this.paint();
  }

  // ---------------------------------------------------------------- loading
  /** again: the same video from Natural BD's server number [again]. */
  async load(index, start, again, viaHls) {
    this.save();
    this.viaHls = !!viaHls;
    mark('getting the link of ' + this.queue[index].title);
    const gen = (this.gen = (this.gen || 0) + 1);
    this.index = index; this.ready = false; this.ended = false; this.error = null;
    this.sub = { kind: 'off' }; this.cues = null; this.offset = 0; this.folderSubs = []; this.onlineSub = null; this.phoneSub = null; this.mkv = null; this.closeStream(); this.pending = null; this.scrub = null;
    this.explain.clear(); this.drawExplain(null);
    this.subs.textContent = ''; this.fail.className = 'pfail'; this.hideUpNext();
    this.setBuffering(true);
    this.focusBar = false; this.row.items = []; this.row.cur = this.index > 0 ? 2 : 1; // play / pause
    this.showControls();
    this.note.classList.remove('show');
    if (start > 10000) {
      this.note.textContent = 'Resumed from ' + formatDuration(start);
      this.note.classList.add('show');
      clearTimeout(this.noteTimer);
      this.noteTimer = setTimeout(() => this.note.classList.remove('show'), 4000);
    }
    const key = this.item.url;
    this.watch = null;
    this.useOwn(null);
    this.copies = this.findCopies();
    this.lookFurther(gen);
    this.wantStart = start || 0;
    if (again == null) { this.srcs = []; this.src = 0; this.tried = 0; }
    if (natural.isNatural(key) && again == null) {
      this.openedAt = 0;
      let l;
      try { l = await natural.streams(key); } catch (e) { if (gen === this.gen && !this.dead) this.giveUp('NATURAL ' + e.message); return; }
      if (gen !== this.gen || this.dead) return;
      this.srcs = l;
      this.src = Math.max(0, l.map((s) => s.source).indexOf(this.source));
      this.paint();
    } else if (again != null) this.src = again;
    const own = this.srcs[this.src], url = own ? own.url : key; // the file itself, also when it is played as a stream
    // Before starting in the middle, make sure the TV can jump in this file at all.
    this.header = (own ? !own.mkv : /\.(mp4|m4v|avi|mov|ts|wmv|flv)$/i.test(url)) ? Promise.resolve(null) : openMkv(url);
    this.header.catch(() => {});
    if (start > 0) {
      const f = await Promise.race([this.header.catch(() => null), new Promise((r) => setTimeout(r, 5000, null))]);
      if (gen !== this.gen || this.dead) return;
      if (f && !f.indexed && playable(f)) this.useOwn(f, 0);
    }
    this.wantStart = start || 0;
    this.openedAt = Date.now();
    mark('opening ' + (own ? own.source + (viaHls ? ' stream' : '') + ' ' + own.quality + ', ' : '') + this.item.title);
    this.backend.open(this.address, start || 0);
    // Subtitles load alongside the video: a slow folder never delays the start.
    this.inside = undefined;
    this.readInside(url, gen);
    const [saved, folder, sent] = await Promise.all([online.cachedOnline(key), own ? this.siteSubs(own) : findSubtitles(key), phone.cachedPhone(key)]);
    if (gen !== this.gen || this.dead) return;
    this.folderSubs = folder;
    if (saved) this.setOnline(saved);
    if (sent && !this.phoneSub) this.phoneSub = sent; // one may have arrived meanwhile
    this.subsKnown = gen;
    this.autoSubtitle();
    this.explain.open(this.item);
  }

  /** Is the title on Natural BD too? Then it joins the server menu. */
  lookFurther(gen) {
    const folder = this.item.parentUrl || this.item.url.replace(/[^/]*$/, ''), s = sourceFor(folder);
    natural.find(decode(lastSegment(folder)), !!(s && s.isSeries)).then((there) => { if (there && gen === this.gen && !this.dead) { this.copies = this.findCopies(); this.paint(); } });
  }
  /** The subtitle files Natural BD has for this video. */
  siteSubs(own) {
    // Only named here; the one that is chosen is fetched then. Reading them all at once was too much for a TV.
    return own.subs.slice(0, 12).map((s) => {
      let text = null;
      return { url: s.url, lang: String(s.lang).slice(0, 2).toLowerCase(), label: s.label, get: () => text || (text = natural.siteText(s.url).then((t) => { if (!/-->|Dialogue:/.test(t)) throw new Error('No subtitle lines'); return t; })) };
    });
  }
  /** Subtitle tracks inside the file. MKVs are read by the app itself; other files rely on AVPlay's list. */
  async readInside(url, gen) {
    let f = null;
    lastError.subs = '';
    try { f = await this.header; } catch (e) { lastError.subs = 'MKV: ' + e.message; }
    if (gen !== this.gen || this.dead) return;
    this.mkv = f;
    this.inside = gen; // known now, whatever the result
    if (f) lastError.subs = f.tracks.length + ' subtitle tracks in file' + f.tracks.slice(0, 4).map((t) => ' · ' + t.lang + ' ' + t.codec.replace(/^S_/, '') + ' ' + (f.lines[t.num] || []).length).join('') + (f.note ? ' · ' + f.note : '');
    this.subInfo = lastError.subs;
    this.autoSubtitle();
  }
  closeStream() { if (this.stream) this.stream.close(); this.stream = null; }

  onReady() {
    this.ready = true;
    mark('playing ' + this.item.title + (this.srcs.length ? ', ' + this.srcs[this.src].source + ' ' + this.srcs[this.src].quality + (this.viaHls ? ' stream' : '') : ''));
    this.setBuffering(false);
    this.readyGen = this.gen;
    this.paint();
    const want = store.settings.audioLanguage;
    if (want) {
      const t = this.backend.tracks().filter((x) => x.type === 'AUDIO');
      const m = t.filter((x) => language(x.lang) === language(want))[0];
      if (m && m.index !== this.backend.currentAudio()) this.selectTrack(m);
    }
    this.autoSubtitle();
  }

  /** The TV only switches tracks while playing: retry briefly. */
  selectTrack(t, tries) {
    const gen = this.gen;
    if (this.backend.select(t.type, t.index) || (tries || 0) > 12) return;
    setTimeout(() => { if (gen === this.gen && !this.dead) this.selectTrack(t, (tries || 0) + 1); }, 400);
  }

  onEnded() {
    this.ended = true;
    this.save(true);
    const hasNext = this.index < this.queue.length - 1;
    if (!hasNext) { setTimeout(() => { if (this.ended && !this.dead) this.exit(); }, 1500); return; }
    if (!store.settings.autoplayNext) { this.showControls(); return; }
    let s = 10;
    const count = h('div', 'count', 'Next episode in 10');
    this.upRow = new Row({ key: 'u', cls: 'buttons', pad: 0 });
    this.upRow.set([button('Play now', 'play', () => this.next(), true), button('Cancel', 'close', () => { this.hideUpNext(); this.showControls(); })]);
    this.upnext.textContent = '';
    [count, h('div', 'uptitle', this.queue[this.index + 1].title), this.upRow.el].forEach((e) => this.upnext.appendChild(e));
    this.upnext.classList.add('show');
    this.controls = false; this.paint();
    this.upRow.focus();
    this.countdown = setInterval(() => { if (--s <= 0) this.next(); else count.textContent = 'Next episode in ' + s; }, 1000);
  }
  hideUpNext() { clearInterval(this.countdown); this.upRow = null; this.upnext.classList.remove('show'); }

  onError(code) {
    // The TV can't take this file as it is: the same one as a stream, as Natural BD's own pages play it.
    const s = this.srcs && this.srcs[this.src];
    if (s && s.hls && !this.viaHls && !(this.fallback === this.gen)) {
      const at = this.ready ? this.lastPos || 0 : this.wantStart || 0;
      lastError.text = code + ' (then tried as a stream) · ' + this.item.url.replace(/^.*\//, '');
      this.ready = false;
      this.load(this.index, at, this.src, true);
      return;
    }
    // One of Natural BD's servers is down: the next one may have it.
    if (this.srcs && this.srcs.length > 1 && ++this.tried < this.srcs.length) {
      const n = (this.src + 1) % this.srcs.length;
      toast('That server failed. Trying ' + this.srcs[n].label, 3500);
      this.openSource(n);
      return;
    }
    // Before giving up on an MKV the TV's player refuses, try the app's own reader once.
    if (this.fallback !== this.gen && !(this.backend instanceof MseBackend)) {
      const gen = this.fallback = this.gen, at = this.ready ? this.lastPos || 0 : this.wantStart || 0;
      this.setBuffering(true);
      this.header.catch(() => null).then((f) => {
        if (gen !== this.gen || this.dead) return;
        this.mkv = this.mkv || f;
        if (f && this.ownReaderAt(at)) { lastError.text = code + ' (played by the own reader) · ' + this.item.url.replace(/^.*\//, ''); this.openedAt = Date.now(); } else this.onError(code);
      });
      return;
    }
    this.giveUp(code);
  }
  openSource(n) {
    const at = this.ready ? this.position() : this.wantStart || 0;
    this.save();
    this.ready = false;
    this.load(this.index, at, n);
  }
  giveUp(code) {
    lastError.text = code + ' · ' + this.item.url.replace(/^.*\//, '');
    this.error = code;
    this.setBuffering(false);
    this.save();
    this.cues = null; this.drawSub(''); this.closeStream(); this.drawPicture(null);
    this.failRow = new Row({ key: 'f', cls: 'buttons', pad: 0 });
    const at = this.ready ? this.lastPos || 0 : this.wantStart || 0;
    this.failRow.set([button('Try again', 'refresh', () => this.load(this.index, at), true), this.servers().length > 1 ? button('Other server', 'server', () => this.serverMenu()) : null, button('Back', 'prev', () => this.exit())].filter(Boolean));
    this.fail.textContent = '';
    [h('h2', '', 'Playback problem'), h('p', '', explainError(code)), this.failRow.el].forEach((e) => this.fail.appendChild(e));
    this.fail.className = 'pfail show';
    this.controls = false; this.paint();
    this.failRow.focus();
  }

  // ---------------------------------------------------------------- progress
  save(finished) {
    if (!this.backend || !this.ready) return;
    const it = this.item, dur = this.backend.duration() || this.dur || 0, pos = finished ? dur : this.position();
    if (dur <= 0 || (pos < 5000 && !finished)) return;
    store.saveProgress({ url: it.url, title: it.title, seriesTitle: it.seriesTitle, parentUrl: it.parentUrl, poster: it.poster, pos: Math.round(pos), dur: Math.round(dur), at: Date.now() });
  }

  position() {
    const t = this.backend.time();
    // Until a seek lands, the player still reports the old position.
    if (this.pending && (Math.abs(t - this.pending.to) < 3000 || Date.now() - this.pending.at > 8000)) this.pending = null;
    return this.pending ? this.pending.to : t;
  }

  tick() {
    if (this.dead) return;
    if (this.ready) { this.lastPos = this.position(); this.dur = this.backend.duration() || this.dur; }
    if (this.stream && this.ready) {
      this.stream.at(this.position() - this.offset);
      const s = this.stream;
      this.subState = (s.indexed ? 'by index' : 'by reading ahead') + ', ' + (s.cues.length || s.pictures.length) + ' lines loaded' + (s.misread ? ', ' + s.misread + ' misread' : '') + (s.error ? ', error: ' + s.error.message : '');
      lastError.subs = this.subInfo + ' · track ' + s.t.num + ' ' + this.subState;
    }
    this.drawPicture(this.stream && this.stream.t.picture ? this.stream.pictureAt(this.backend.time() - this.offset) : null);
    if (this.cues) this.drawSub(cueAt(this.cues, this.backend.time() - this.offset));
    this.drawExplain(this.ready && !this.ended && !this.error ? this.explain.at(this.backend.time()) : null);
    this.checkSeek();
    const playing = this.isPlaying();
    if (playing !== this.wasPlaying) { this.wasPlaying = playing; if (!playing) this.save(); this.paint(); }
    this.n = (this.n || 0) + 1;
    if (playing && this.n % 20 === 0) this.save();
    if (this.controls || this.scrub != null) this.paintTime();
    if (this.controls && playing && this.scrub == null && !topModal() && Date.now() - this.lastTouch > 5000) { this.controls = false; this.paint(); }
  }

  /** A jump that never gets going again must not leave a frozen picture. */
  checkSeek() {
    if (!this.ready && !this.error && this.openedAt && Date.now() - this.openedAt > 25000) { this.openedAt = 0; this.onError('PLAYER_ERROR_DID_NOT_START'); return; }
    const w = this.watch;
    if (!w || !this.ready || this.ended || this.error) return;
    const t = this.backend.time();
    if (w.seen != null && t > w.seen + 400 && Math.abs(t - w.to) < 60000) { this.watch = null; return; }
    if (w.seen == null || Math.abs(t - w.to) < 60000) w.seen = w.seen == null || t < w.seen ? t : w.seen;
    if (!this.backend.playing() && !this.buffering) { w.at = Date.now(); return; } // paused by the person
    if (Date.now() - w.at < 15000) return;
    this.watch = null;
    if (w.tries < 1 && this.ownReaderAt(w.to)) return;
    if (w.tries < 1) { this.load(this.index, w.to); this.watch = { to: w.to, at: Date.now() + 10000, tries: 1 }; return; }
    this.onError('PLAYER_ERROR_SEEK_FAILED');
  }

  isPlaying() { return this.ready && !this.ended && !this.error && this.backend.playing(); }
  setBuffering(b) { this.buffering = b; this.spinner.style.display = b && !this.error ? '' : 'none'; }

  // ---------------------------------------------------------------- actions
  toggle() {
    if (!this.ready) return;
    if (this.ended) { this.load(this.index, 0); return; }
    if (this.backend.playing()) this.backend.pause(); else this.backend.play();
  }
  /** Remote's play and pause: only a line of text, the bars don't come up for it (they stay if they are open). */
  playPause(play) {
    if (!this.ready) return;
    const was = this.isPlaying();
    if (play == null || play !== was) this.toggle();
    if (this.controls) { this.showControls(); return; }
    const at = formatDuration(this.position()) + (this.dur ? ' / ' + formatDuration(this.dur) : '');
    this.osd.textContent = ((play == null ? !was : play) ? 'Play' : 'Pause') + '   ' + at;
    this.osd.style.top = (this.ex.firstChild ? this.ex.offsetTop + this.ex.offsetHeight + 16 : 54) + 'px'; // below the explanation
    this.osd.classList.add('show');
    clearTimeout(this.osdTimer);
    this.osdTimer = setTimeout(() => this.osd.classList.remove('show'), 2000);
  }
  seek(ms) {
    if (!this.ready || this.ended) return;
    const d = this.dur || 0, to = Math.max(0, d > 0 ? Math.min(ms, d - 1000) : ms);
    if (this.mkv && !this.mkv.indexed && !(this.backend instanceof MseBackend)) {
      if (!this.ownReaderAt(to)) {
        toast("This copy can't be fast-forwarded: the file has no index." + (this.servers().length > 1 ? ' Try the other server.' : ''), 5000);
        if (this.servers().length > 1) this.serverMenu();
        return;
      }
      this.pending = { to, at: Date.now() };
      this.paintTime();
      return;
    }
    this.pending = { to, at: Date.now() };
    this.watch = { to, at: Date.now(), tries: this.watch && this.watch.tries || 0 };
    this.backend.seek(to);
    if (this.sub.kind === 'emb') this.drawSub('');
    this.paintTime();
  }
  next() {
    if (this.index >= this.queue.length - 1) return;
    const p = store.progressFor(this.queue[this.index + 1].url);
    this.load(this.index + 1, store.inProgress(p) ? p.pos : 0);
  }
  prev() { if (this.index > 0) this.load(this.index - 1, 0); }
  showControls() { this.lastTouch = Date.now(); if (!this.error) this.controls = true; this.paint(); }

  // ---------------------------------------------------------------- painting
  paint() {
    const it = this.item, b = (name, label, ok, big) => ({ el: h('div', 'cbtn' + (big ? ' big' : ''), [icon(name, big ? 60 : 48), label ? h('span', '', label) : null]), ok, id: name });
    this.top.textContent = '';
    if (it.seriesTitle && normalize(it.seriesTitle) !== normalize(it.title)) this.top.appendChild(h('div', 'pseries', it.seriesTitle));
    this.top.appendChild(h('div', 'ptitle', it.title));
    if (this.explain && this.explain.status) this.top.appendChild(h('div', 'pexplain', this.explain.status));
    const list = [];
    if (this.index > 0) list.push(b('prev', '', () => this.prev()));
    list.push(b('replay', '10', () => this.seek(this.position() - 10000)));
    const playing = this.isPlaying(), main = b(playing ? 'pause' : 'play', '', () => this.toggle(), true);
    main.id = 'main';
    list.push(main, b('forward', '10', () => this.seek(this.position() + 10000)));
    if (this.index < this.queue.length - 1) list.push(b('next', 'Next Episode', () => this.next()));
    const s = b('cc', 'Subtitles', () => this.subtitleMenu()), sv = this.servers().length > 1 ? b('server', 'Server', () => this.serverMenu()) : null;
    (sv || s).el.classList.add('push');
    if (sv) list.push(sv);
    list.push(s, b('audio', 'Audio', () => this.audioMenu()));
    this.row.set(list);
    const shown = this.controls || this.scrub != null;
    this.overlay.classList.toggle('show', shown);
    this.subs.classList.toggle('up', shown); this.ex.classList.toggle('down', shown);
    this.bar.classList.toggle('focus', shown && this.focusBar);
    if (this.controls && !this.focusBar) this.row.focus(); else this.row.blur();
    this.paintTime();
  }
  paintTime() {
    const d = this.dur || 0, pos = this.scrub != null ? this.scrub : this.ready ? this.position() : 0, f = d > 0 ? Math.max(0, Math.min(1, pos / d)) : 0;
    this.time.textContent = formatDuration(pos);
    this.time.className = this.scrub != null ? 'scrub' : '';
    this.left.textContent = '-' + formatDuration(Math.max(0, d - pos));
    this.fill.style.width = f * 100 + '%';
    this.thumb.style.left = f * 100 + '%';
  }
  /** Blu-ray subtitles are full-frame pictures; the canvas is stretched over the screen. */
  drawPicture(p) {
    if (p === this.shownPic) return;
    this.shownPic = p;
    const c = this.pics;
    let d = null;
    try { d = p && decodePgs(p.data); } catch (e) { /* damaged picture: show nothing */ }
    if (!d || !d.parts.length) { c.style.display = 'none'; return; }
    c.width = d.width || 1920; c.height = d.height || 1080; // also clears it
    const g = c.getContext('2d'), k = Math.min(1920 / c.width, 1080 / c.height);
    d.parts.forEach((o) => { const im = g.createImageData(o.w, o.h); im.data.set(o.rgba); g.putImageData(im, o.x, o.y); });
    c.style.width = c.width * k + 'px'; c.style.height = c.height * k + 'px';
    c.style.left = (1920 - c.width * k) / 2 + 'px'; c.style.top = (1080 - c.height * k) / 2 + 'px';
    c.style.display = '';
  }
  drawSub(text) {
    if (text === this.subText) return;
    this.subText = text;
    this.subs.textContent = '';
    if (text) text.split('\n').forEach((l) => this.subs.appendChild(h('div', '', l)));
  }

  /** The second subtitle, at the top so it never covers the first: the simple line, then the note. */
  drawExplain(x) {
    const off = this.sub.kind === 'off';
    if (x === this.shownEx && off === this.exOff) return;
    this.shownEx = x; this.exOff = off;
    this.ex.textContent = '';
    if (!x) return;
    if (off) this.ex.appendChild(h('p', 'eo', x.original));
    this.ex.appendChild(h('p', 'es', '💡 ' + x.simplified));
    if (x.note) this.ex.appendChild(h('p', 'en', '📝 ' + x.note));
  }
  explainSources(busy) {
    const shown = this.sub, moved = (same) => () => (same(this.sub) ? this.offset : 0), files = this.folderSubs.filter((f) => f.lang === 'en').concat(this.folderSubs.filter((f) => f.lang === 'und')), list = [];
    const file = (f) => f.get ? async () => sourceText(await f.get(), moved((s) => s.src === f))() : sourceFile(f.url, moved((s) => s.src === f)), ph = this.phoneSub, on = this.onlineSub, header = this.header;
    const phoned = ph && sourceText(ph.text, () => ph.offset || 0), online1 = on && sourceText(on.text, () => on.offset || 0);
    // What is on screen comes first.
    if (shown.kind === 'online' && online1) list.push(online1);
    if (shown.kind === 'file' && files.indexOf(shown.src) >= 0) list.push(file(shown.src));
    if (phoned) list.push(phoned);
    if (online1) list.push(online1);
    return list.concat(files.map(file), sourceMkv(() => header, moved((s) => s.kind === 'mkv'), busy));
  }
  explainIn(language) {
    if (!language || hasKey()) { this.explain.choose(this.item, language); return; }
    const gen = this.gen;
    keyDialog(() => { if (gen === this.gen && !this.dead) this.explain.choose(this.item, language); });
  }

  // ---------------------------------------------------------------- the same title on another server
  findCopies() {
    const it = this.item, folder = it.parentUrl || it.url.replace(/[^/]*$/, '');
    try { return versionsOf(folder, decode(lastSegment(folder))); } catch (e) { return []; }
  }
  /** Everything the server button offers: other copies of the title, and Natural BD's own servers. */
  servers() {
    const own = this.srcs || [], here = (x) => this.item.url.indexOf(x.url) === 0;
    return (this.copies || []).filter((x) => !own.length || !here(x)).map((x) => ({ label: x.label, selected: here(x), go: () => this.switchTo(x) }))
      .concat(own.map((s, i) => ({ label: ['Natural BD', s.label, s.quality].filter(Boolean).join(' · '), selected: i === this.src, go: () => { this.source = s.source; this.tried = 0; this.openSource(i); } })));
  }
  serverMenu() {
    const l = this.servers();
    listDialog('Server', l, (i) => { if (!l[i].selected || this.error) l[i].go(); });
  }
  async switchTo(v) {
    const gen = this.gen, pos = this.ready ? this.position() : this.lastPos || 0;
    toast('Opening from ' + v.server + '…');
    try {
      const r = await sameOn(v, this.item, this.index);
      if (gen !== this.gen || this.dead) return;
      await allowed(r.queue[r.index].url, () => {
        if (gen !== this.gen || this.dead) return;
        this.save();
        this.ready = false; // the old copy's position is saved; the new one starts there
        this.queue = r.queue;
        this.load(r.index, pos);
      });
    } catch (e) { if (!this.dead) toast(e.message || "Couldn't open it from " + v.server, 4000); }
  }

  // ---------------------------------------------------------------- subtitles + audio
  setOnline(saved) { this.onlineSub = saved; }

  /** Default choice: sent from the phone > downloaded online > folder file in the preferred language > embedded track > none. */
  autoSubtitle() {
    const want = store.settings.subtitleLanguage;
    if (this.subPicked === this.gen || this.subsKnown !== this.gen) return;
    if (this.phoneSub) { this.pick({ kind: 'phone' }); return; }
    if (this.onlineSub) { this.pick({ kind: 'online' }); return; }
    if (!want) return;
    const f = this.folderSubs.filter((s) => s.lang === want)[0] || (want === 'en' && this.folderSubs.filter((s) => s.lang === 'und')[0]);
    if (f) { if (this.sub.src !== f) this.pick({ kind: 'file', src: f }); return; }
    if (this.readyGen !== this.gen || this.inside !== this.gen || this.sub.kind !== 'off') return;
    const same = (l) => language(l) === language(want), all = this.textTracks();
    const t = this.mkv ? bestTrack(all, same) || (want === 'en' ? bestTrack(all, (l) => !language(l)) : null) : all.filter((x) => same(x.lang))[0];
    if (t) this.pickInside(t);
  }
  pickInside(t, byUser) {
    if (this.mkv && !t.text && !t.picture) { toast('This kind of subtitle (' + trackLabel(t) + ") can't be shown. Try Search online.", 5000); return; }
    this.pick({ kind: this.mkv ? 'mkv' : 'emb', index: t.index, track: t }, byUser);
    const s = this.stream;
    if (byUser && s) setTimeout(() => { if (s === this.stream && !this.dead && s.error) toast("Couldn't read these subtitles (" + s.error.message + '). Try Search online.', 5000); }, 9000);
  }
  textTracks() { return this.mkv ? this.mkv.tracks : this.ready ? this.backend.tracks().filter((t) => t.type === 'TEXT') : []; }

  async pick(choice, byUser) {
    if (byUser) this.subPicked = this.gen;
    this.sub = choice; this.cues = null; this.offset = 0;
    this.drawSub('');
    this.closeStream();
    if (choice.kind === 'mkv') { this.stream = new MkvSubtitles(this.mkv, choice.track); this.cues = this.stream.cues; }
    if (choice.kind === 'emb') this.selectTrack(choice.track);
    if (choice.kind === 'phone') { this.cues = parseSubtitle(this.phoneSub.text); this.offset = this.phoneSub.offset || 0; }
    if (choice.kind === 'online') { this.cues = parseSubtitle(this.onlineSub.text); this.offset = this.onlineSub.offset || 0; }
    if (choice.kind === 'file') {
      try {
        const f = choice.src, cues = f.cues || (f.cues = f.get ? parseSubtitle(await f.get()) : await fetchSubtitle(f.url));
        if (this.sub === choice) this.cues = cues;
      } catch (e) {
        if (byUser) { toast("Couldn't load this subtitle file"); return; }
        if (this.sub !== choice) return;
        const next = this.folderSubs.filter((f) => f.lang === choice.src.lang)[this.folderSubs.filter((f) => f.lang === choice.src.lang).indexOf(choice.src) + 1];
        if (next && next.get) this.pick({ kind: 'file', src: next });
      }
    }
  }

  onEmbedded(text, ms) {
    if (this.sub.kind !== 'emb') return;
    this.drawSub(clean(text));
    clearTimeout(this.embTimer);
    this.embTimer = setTimeout(() => { if (this.sub.kind === 'emb') this.drawSub(''); }, Math.min(ms, 12000));
  }

  subtitleMenu() {
    const s = this.sub, opts = [{ label: 'Off', selected: s.kind === 'off', go: () => this.pick({ kind: 'off' }, true) }];
    const tracks = [];
    if (this.phoneSub) tracks.push({ label: 'From phone · ' + this.phoneSub.name.slice(0, 60), selected: s.kind === 'phone', go: () => this.pick({ kind: 'phone' }, true) });
    if (this.onlineSub) tracks.push({ label: 'English (OpenSubtitles)', selected: s.kind === 'online', go: () => this.pick({ kind: 'online' }, true) });
    this.folderSubs.forEach((f) => tracks.push({ label: f.label, selected: s.src === f, go: () => this.pick({ kind: 'file', src: f }, true) }));
    this.textTracks().forEach((t) => tracks.push({ label: trackLabel(t), selected: (s.kind === 'emb' || s.kind === 'mkv') && s.index === t.index, go: () => this.pickInside(t, true) }));
    const labels = disambiguate(tracks.map((t) => t.label));
    tracks.forEach((t, i) => { t.label = labels[i]; opts.push(t); });
    if (online.isConfigured()) opts.push({ label: 'Search online (English)…', go: () => this.searchOnline() });
    if (this.onlineSub) opts.push({ label: 'Remove the online subtitle', go: () => this.dropOnline() });
    opts.push({ label: 'From phone…', go: () => this.phoneMenu() });
    opts.push({ label: 'Text size…', go: () => this.sizeMenu() });
    if (this.cues) opts.push({ label: 'Subtitle sync…', go: () => this.syncMenu() });
    const x = this.explain.language;
    opts.push({ label: 'Explain in Bangla (Gemini)', selected: x === 'Bangla', go: () => this.explainIn('Bangla') }, { label: 'Explain in English (Gemini)', selected: x === 'English', go: () => this.explainIn('English') });
    if (x) opts.push({ label: 'Explanation off', go: () => this.explainIn('') });
    listDialog('Subtitles', opts, (i) => { if (opts[i].go() !== 'quiet') this.showControls(); });
  }
  applySizes(els) { els[0].style.fontSize = 60 * store.settings.subSize / 100 + 'px'; els[1].style.fontSize = 44 * store.settings.exSize / 100 + 'px'; }
  /** Two sliders over the film, with a sample of each text in its place. */
  sizeMenu() {
    const rows = [['subSize', 'Subtitle'], ['exSize', 'Explanation']].map(([key, name]) => { const v = h('b'); return { key, v, el: h('div', 'size', [h('span', '', name), h('i', '', '◀'), v, h('i', '', '▶')]) }; });
    const s1 = h('div', 'subs', 'This is how subtitles look'), s2 = h('div', 'explain', [h('p', 'es', '💡 ব্যাখ্যার লেখা এমন দেখাবে'), h('p', 'en', '📝 This is the note under it')]);
    let at = 0;
    const paint = () => { rows.forEach((r, i) => { r.v.textContent = store.settings[r.key] + '%'; r.el.classList.toggle('focus', i === at); }); this.applySizes([this.subs, this.ex]); this.applySizes([s1, s2]); };
    const end = () => { this.el.classList.remove('sizing'); this.el.removeChild(s1); this.el.removeChild(s2); };
    this.controls = false; this.paint();
    this.el.classList.add('sizing');
    this.el.appendChild(s1); this.el.appendChild(s2);
    const m = openModal([h('h2', '', 'Text size')].concat(rows.map((r) => r.el), h('p', '', 'Left and right change the size. OK when done.')), 'sizes', (k) => {
      if (k === 'up') at = 0; else if (k === 'down') at = 1;
      else if (k === 'left' || k === 'right') store.setSetting(rows[at].key, Math.max(50, Math.min(200, store.settings[rows[at].key] + (k === 'right' ? 10 : -10))));
      else if (k === 'ok') { closeModal(m); end(); return true; }
      paint();
      return true;
    }, end);
    m.el.classList.add('clear'); // the samples in their real colors
    paint();
    return 'quiet';
  }

  audioMenu() {
    const t = this.ready ? this.backend.tracks().filter((x) => x.type === 'AUDIO') : [], cur = this.backend.currentAudio();
    const labels = disambiguate(t.map(trackLabel));
    listDialog('Audio', t.map((x, i) => ({ label: labels[i], selected: x.index === cur })), (i) => { this.selectTrack(t[i]); this.showControls(); });
  }

  syncMenu() {
    const steps = [-2000, -1000, -500, 500, 1000, 2000], sec = (ms) => (Math.abs(ms) / 1000).toFixed(1) + ' s';
    listDialog('Subtitle sync', steps.map((ms) => ({ label: 'Show subtitles ' + sec(ms) + (ms < 0 ? ' earlier' : ' later') })), (i) => {
      this.offset += steps[i];
      if (this.sub.kind === 'online') { this.onlineSub.offset = this.offset; online.saveOnline(this.item.url, this.onlineSub); }
      if (this.sub.kind === 'phone') { this.phoneSub.offset = this.offset; phone.savePhone(this.item.url, this.phoneSub); }
      toast('Subtitles moved ' + sec(steps[i]) + (steps[i] < 0 ? ' earlier' : ' later'));
    });
  }

  /** Shows the code to scan. Once seen, the player listens during every video. */
  phoneMenu() {
    const code = phone.pairedCode() || phone.newCode(), state = h('p', 'pstate', '');
    this.listenPhone();
    this.phoneState = () => { state.textContent = this.linked ? 'Ready. Choose a file on your phone.' : 'Connecting to ntfy.sh. The TV needs internet for this.'; };
    this.phoneState();
    const done = () => { this.phoneState = null; this.phoneBox = null; };
    this.phoneBox = panelDialog('Subtitles from your phone', h('div', 'pair', [qrCanvas(phone.pageUrl(code), 380), h('div', '', [h('p', '', '1. Scan this with your phone. The page that opens can be bookmarked, so you scan only once.\n2. Choose an .srt file there and send it.'), h('p', 'pcode', 'Code: ' + phone.showCode(code)), state])]), [
      { label: 'Done', icon: 'check', primary: true, ok: done },
      { label: 'New code', icon: 'replay', ok: () => { done(); phone.newCode(); if (this.inbox) this.inbox.close(); this.inbox = null; this.phoneMenu(); } }], done);
  }
  listenPhone() {
    const code = phone.pairedCode();
    if (this.inbox || !code) return;
    this.linked = false;
    this.inbox = phone.listen(code, {
      state: (ok) => { this.linked = ok; if (this.phoneState) this.phoneState(); },
      failed: (e, name) => { toast("Couldn't use " + (name || 'the file from your phone') + ': ' + e.message, 5000); phone.answer(code, { ok: false, text: e.message }); },
      file: (s) => {
        const it = this.item;
        this.phoneSub = s;
        phone.savePhone(it.url, s);
        if (this.phoneBox) this.phoneBox.back();
        this.pick({ kind: 'phone' }, true);
        this.explain.restart();
        toast('Subtitle from your phone: ' + s.name, 4000);
        phone.answer(code, { ok: true, text: (it.seriesTitle && normalize(it.seriesTitle) !== normalize(it.title) ? it.seriesTitle + ' ' : '') + it.title });
      },
    });
  }

  async searchOnline() {
    const gen = this.gen, it = this.item;
    let open = true;
    const wait = messageDialog('Searching OpenSubtitles…', 'Matching this exact file first, then by title.', [], () => { open = false; });
    const alive = () => open && gen === this.gen && !this.dead;
    const failed = (e) => { if (!alive()) return; closeModal(wait); this.onlineFailed(e); };
    let subs;
    try { subs = await online.searchOnline(it.url, it.seriesTitle); } catch (e) { failed(e); return; }
    if (!alive()) return;
    closeModal(wait);
    if (!subs.length) { this.onlineFailed(new Error('No English subtitles found online for this video.')); return; }
    const n = (x) => (x >= 1e6 ? (x / 1e6).toFixed(1) + 'M' : x >= 1000 ? (x / 1000).toFixed(1) + 'k' : x);
    listDialog(subs[0].other ? 'None for this film. Similar names:' : 'English subtitles online', subs.map((s) => ({ label: (s.exact ? '✓ Exact match · ' : '') + (s.other ? s.other + ' · ' : '') + s.release.slice(0, s.other ? 40 : 70) + (s.sdh ? ' · SDH' : '') + ' · ' + n(s.downloads) + ' downloads' })), async (i) => {
      let on = true;
      const w = messageDialog('Downloading subtitle…', subs[i].release, [], () => { on = false; });
      try {
        const r = await online.downloadOnline(subs[i], it.url);
        closeModal(w);
        if (gen !== this.gen || this.dead) return;
        this.setOnline(r.saved);
        this.pick({ kind: 'online' }, true);
        this.explain.restart();
        toast('Subtitle added' + (r.remaining >= 0 ? ' · ' + r.remaining + ' downloads left today' : ''), 4000);
      } catch (e) { closeModal(w); if (on && !this.dead) this.onlineFailed(e); }
    });
  }
  /** It was the wrong one: forget it, and go back to what the video itself has. */
  dropOnline() {
    online.removeOnline(this.item.url);
    this.onlineSub = null; this.subPicked = 0;
    this.pick({ kind: 'off' });
    this.autoSubtitle();
    this.explain.restart();
    toast('Online subtitle removed');
  }
  onlineFailed(e) {
    messageDialog('Online subtitles', e.message + (e.quota ? ' Log in under Settings → Subtitles account for 20 downloads a day.' : ''), [{ label: 'Close', icon: 'close' }]);
  }

  // ---------------------------------------------------------------- keys
  scrubBy(dir) {
    if (!this.ready || this.ended) return;
    const step = this.repeat < 6 ? 10000 : this.repeat < 20 ? 30000 : 60000, d = this.dur || 0;
    this.repeat++;
    const base = this.scrub != null ? this.scrub : this.position();
    this.scrub = Math.max(0, d > 0 ? Math.min(d - 1000, base + dir * step) : base + dir * step);
    this.lastTouch = Date.now();
    this.overlay.classList.add('show');
    this.subs.classList.add('up');
    this.paintTime();
    this.commitIn(900); // also covers remotes that never send a key-up
  }
  /** Several quick taps become one seek. */
  commitIn(ms) {
    clearTimeout(this.seekTimer);
    this.seekTimer = setTimeout(() => {
      const to = this.scrub;
      this.scrub = null; this.repeat = 0;
      if (to != null && !this.dead) { this.seek(to); this.controls = true; this.focusBar = true; this.lastTouch = Date.now(); this.paint(); }
    }, ms);
  }
  keyup(k) { if (this.scrub != null && (k === 'left' || k === 'right' || k === 'ff' || k === 'rw')) { this.repeat = 0; this.commitIn(300); } }

  handle(k) {
    if (this.error) return this.failRow.handle(k);
    if (this.upRow) return this.upRow.handle(k);
    this.lastTouch = Date.now();
    if (k === 'playpause') { this.playPause(); return true; }
    if (k === 'play') { this.playPause(true); return true; }
    if (k === 'pause') { this.playPause(false); return true; }
    if (k === 'stop') { this.exit(); return true; }
    if (k === 'next') { this.next(); return true; }
    if (k === 'prev') { this.prev(); return true; }
    if (k === 'ff' || k === 'rw') { this.scrubBy(k === 'ff' ? 1 : -1); return true; }
    if (k === 'caption') { this.subtitleMenu(); return true; }
    if (!this.controls || this.focusBar) {
      if (k === 'left' || k === 'right') { this.focusBar = true; this.scrubBy(k === 'right' ? 1 : -1); return true; }
      if (k === 'ok') { clearTimeout(this.seekTimer); if (this.scrub != null) this.commitIn(0); else this.playPause(); return true; }
      if (!this.controls) { this.focusBar = true; this.showControls(); return true; }
      if (k === 'down') { this.focusBar = false; this.showControls(); }
      return true;
    }
    if (k === 'up') { this.focusBar = true; this.paint(); return true; }
    return this.row.handle(k);
  }

  back() {
    if (this.upRow) { this.hideUpNext(); this.showControls(); return true; }
    if (this.scrub != null) { clearTimeout(this.seekTimer); this.scrub = null; this.repeat = 0; this.paint(); return true; }
    if (this.controls && this.isPlaying()) { this.controls = false; this.paint(); return true; }
    return false; // leaves the player
  }
}
