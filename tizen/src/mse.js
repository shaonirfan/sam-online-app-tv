/**
 * Plays MKV files that have no index. Samsung's player can't jump inside those, so the app reads
 * the file itself, repacks the untouched video and audio as fragmented MP4 and feeds a <video>.
 */
import { clusterBlocks } from './mkv.js';

// ---------------------------------------------------------------- MP4 boxes
const bytes = (...parts) => {
  const a = parts.map((p) => (typeof p === 'number' ? [p] : typeof p === 'string' ? p.split('').map((c) => c.charCodeAt(0)) : p));
  const o = new Uint8Array(a.reduce((n, p) => n + p.length, 0));
  a.reduce((n, p) => { o.set(p, n); return n + p.length; }, 0);
  return o;
};
const u16 = (v) => [(v >> 8) & 255, v & 255];
const u32 = (v) => [Math.floor(v / 16777216) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const u64 = (v) => u32(Math.floor(v / 4294967296)).concat(u32(v % 4294967296));
const zeros = (n) => new Uint8Array(n);
const box = (type, ...body) => { const b = bytes(...body); return bytes(u32(b.length + 8), type, b); };
const full = (type, v, flags, ...body) => box(type, [v], [(flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...body);
const MATRIX = [].concat(u32(65536), u32(0), u32(0), u32(0), u32(65536), u32(0), u32(0), u32(0), u32(0x40000000));

// ---------------------------------------------------------------- codecs
const hex2 = (v) => ('0' + v.toString(16)).slice(-2);
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];

function hevcString(p) {
  const space = ['', 'A', 'B', 'C'][p[1] >> 6], tier = p[1] & 32 ? 'H' : 'L';
  let flags = 0;
  for (let i = 0; i < 32; i++) if ((p[2 + (i >> 3)] >> (7 - (i & 7))) & 1) flags += Math.pow(2, i);
  const cons = [].slice.call(p, 6, 12);
  while (cons.length && !cons[cons.length - 1]) cons.pop();
  return 'hvc1.' + space + (p[1] & 31) + '.' + flags.toString(16) + '.' + tier + p[12] + cons.map((c) => '.' + c.toString(16)).join('');
}

/** {mime, entry(first frame) -> sample entry box, rate, perFrame(frame) samples} or null when the format can't be repacked. */
export function describe(t) {
  const p = t.priv || zeros(0);
  if (t.kind === 1) {
    const visual = (type, conf) => box(type, zeros(6), u16(1), zeros(16), u16(t.width), u16(t.height), u32(0x480000), u32(0x480000), u32(0), u16(1), zeros(32), u16(24), [255, 255], conf);
    if (t.codec === 'V_MPEG4/ISO/AVC' && p.length > 6) return { mime: 'video/mp4; codecs="avc1.' + hex2(p[1]) + hex2(p[2]) + hex2(p[3]) + '"', entry: () => visual('avc1', box('avcC', p)) };
    if (t.codec === 'V_MPEGH/ISO/HEVC' && p.length > 22) return { mime: 'video/mp4; codecs="' + hevcString(p) + '"', entry: () => visual('hvc1', box('hvcC', p)) };
    return null;
  }
  const sound = (type, conf) => box(type, zeros(6), u16(1), zeros(8), u16(t.channels || 2), u16(16), u32(0), u16(t.rate < 65536 ? t.rate : 0), u16(0), conf);
  if (/^A_AAC/.test(t.codec)) {
    const ix = Math.max(0, RATES.indexOf(Math.round(t.rate))), conf = p.length >= 2 ? p : new Uint8Array([(2 << 3) | (ix >> 1), ((ix & 1) << 7) | ((t.channels || 2) << 3)]);
    const rate = RATES[((conf[0] & 7) << 1) | (conf[1] >> 7)] || t.rate, desc = (tag, b) => bytes(tag, b.length, b);
    const es = desc(3, bytes(u16(1), 0, desc(4, bytes(0x40, 0x15, zeros(3), u32(0), u32(0), desc(5, conf))), desc(6, [2])));
    return { mime: 'audio/mp4; codecs="mp4a.40.' + (conf[0] >> 3 || 2) + '"', rate, perFrame: () => 1024, entry: () => sound('mp4a', full('esds', 0, 0, es)) };
  }
  if (t.codec === 'A_AC3') {
    return { mime: 'audio/mp4; codecs="ac-3"', rate: t.rate, perFrame: () => 1536, entry: (f) => {
      const bsid = f[5] >> 3, acmod = f[6] >> 5;
      const skip = (acmod & 1 && acmod !== 1 ? 2 : 0) + (acmod & 4 ? 2 : 0) + (acmod === 2 ? 2 : 0), lfe = (((f[6] << 8) | f[7]) >> (12 - skip)) & 1;
      const v = ((f[4] >> 6) << 22) | (bsid << 17) | ((f[5] & 7) << 14) | (acmod << 11) | (lfe << 10) | ((f[4] & 63) >> 1 << 5);
      return sound('ac-3', box('dac3', [(v >> 16) & 255, (v >> 8) & 255, v & 255]));
    } };
  }
  if (t.codec === 'A_EAC3') {
    const blocks = (f) => (f[4] >> 6 === 3 ? 6 : [1, 2, 3, 6][(f[4] >> 4) & 3]);
    // Frames may hold several sub-streams of the same moment; the first one tells the duration.
    return { mime: 'audio/mp4; codecs="ec-3"', rate: t.rate, perFrame: (f) => {
      let n = 0;
      for (let p2 = 0; p2 + 6 < f.length && f[p2] === 0x0b && f[p2 + 1] === 0x77;) { if (f[p2 + 2] >> 6 !== 1) n += blocks(f.subarray(p2)) * 256; p2 += ((((f[p2 + 2] & 7) << 8) | f[p2 + 3]) + 1) * 2; }
      return n || 1536;
    }, entry: (f) => {
      const size = (((f[2] & 7) << 8) | f[3]) + 1, acmod = (f[4] >> 1) & 7, rate = Math.round(size * 2 * 8 * t.rate / (blocks(f) * 256) / 1000);
      return sound('ec-3', box('dec3', u16(rate << 3), [((f[4] >> 6) << 6) | ((f[5] >> 3) << 1), (acmod << 1) | (f[4] & 1), 0]));
    } };
  }
  return null;
}

function initSegment(t, d, scale, first) {
  const video = t.kind === 1;
  const stbl = box('stbl', full('stsd', 0, 0, u32(1), d.entry(first)), full('stts', 0, 0, u32(0)), full('stsc', 0, 0, u32(0)), full('stsz', 0, 0, u32(0), u32(0)), full('stco', 0, 0, u32(0)));
  const mdia = box('mdia', full('mdhd', 0, 0, u32(0), u32(0), u32(scale), u32(0), u16(0x55c4), u16(0)), full('hdlr', 0, 0, u32(0), video ? 'vide' : 'soun', zeros(12), 'x', 0),
    box('minf', video ? full('vmhd', 0, 1, zeros(8)) : full('smhd', 0, 0, zeros(4)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), stbl));
  const tkhd = full('tkhd', 0, 3, u32(0), u32(0), u32(1), u32(0), u32(0), zeros(8), u16(0), u16(0), u16(video ? 0 : 256), u16(0), MATRIX, u32((t.width || 0) * 65536), u32((t.height || 0) * 65536));
  return bytes(box('ftyp', 'iso5', u32(1), 'iso5', 'mp41'),
    box('moov', full('mvhd', 0, 0, u32(0), u32(0), u32(1000), u32(0), u32(65536), u16(256), zeros(10), MATRIX, zeros(24), u32(2)),
      box('trak', tkhd, mdia), box('mvex', full('trex', 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0)))));
}

/** samples: [{dts, cts, dur, key, data}] in the track's time scale. */
function fragment(seq, samples) {
  const rows = samples.map((s) => bytes(u32(s.dur), u32(s.data.length), u32(s.key ? 0x02000000 : 0x01010000), u32(s.cts < 0 ? s.cts + 4294967296 : s.cts)));
  const make = (offset) => box('moof', full('mfhd', 0, 0, u32(seq)), box('traf', full('tfhd', 0, 0x20000, u32(1)), full('tfdt', 1, 0, u64(samples[0].dts)), full('trun', 1, 0xf01, u32(samples.length), u32(offset), ...rows)));
  const size = make(0).length, data = samples.reduce((n, s) => n + s.data.length, 0);
  return bytes(make(size + 8), u32(data + 8), 'mdat', ...samples.map((s) => s.data));
}

/** Turns blocks of one track into MP4 pieces. */
export class Repacker {
  constructor(t, tick) {
    this.t = t; this.d = describe(t); this.video = t.kind === 1;
    this.scale = this.video ? 90000 : Math.round(this.d.rate); this.tick = tick; // ms per block time unit
    this.seq = 1; this.reset();
  }
  reset() { this.wait = []; this.pool = []; this.first = null; this.next = null; this.started = false; }
  /** time in ms */
  push(time, key, frames) {
    if (!this.started) {
      if (this.video && !key) return;
      this.started = true; this.from = time;
    }
    if (this.video) {
      if (time < this.from) return; // pictures that need the part before the jump
      const pts = Math.round(time * 90);
      this.wait.push({ pts, key, data: frames[0] });
      let i = this.pool.length;
      while (i > 0 && this.pool[i - 1] > pts) i--;
      this.pool.splice(i, 0, pts);
    } else {
      // Block times are rounded to ms: count samples instead, and follow the file when it really jumps.
      const at = Math.round(time * this.scale / 1000);
      if (this.next == null || Math.abs(at - this.next) > this.scale / 20) this.next = this.next == null ? at : Math.max(at, this.next);
      frames.forEach((f) => { const dur = this.d.perFrame(f); this.wait.push({ dts: this.next, cts: 0, dur, key: true, data: f }); this.next += dur; });
    }
  }
  /** MP4 bytes for what is ready ({init, media}), or null. Video keeps 17 pictures back to know their decode order. */
  take(end) {
    const keep = this.video && !end ? 17 : 0, n = this.wait.length - keep;
    if (n <= 0) return null;
    const out = this.wait.splice(0, n);
    if (this.video) {
      // Decode times: the presentation times in rising order.
      const dts = this.pool.splice(0, n);
      out.forEach((s, i) => {
        s.dts = dts[i];
        s.dur = Math.max(1, (i + 1 < n ? dts[i + 1] : this.pool.length ? this.pool[0] : dts[i] + 3750) - dts[i]);
        s.cts = s.pts - s.dts;
      });
    }
    const init = this.hasInit ? null : initSegment(this.t, this.d, this.scale, out[0].data);
    this.hasInit = true;
    return { init, media: fragment(this.seq++, out) };
  }
}

// ---------------------------------------------------------------- playback
const can = (mime) => typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(mime);

/** Tracks this TV can play from a repacked file: {video, audio: [...]}, or null. */
export function playable(f) {
  const ok = (t) => { const d = describe(t); return d && can(d.mime); };
  const video = f.all.filter((t) => t.kind === 1 && ok(t))[0], sound = f.all.filter((t) => t.kind === 2), audio = sound.filter(ok);
  return video && (audio.length || !sound.length) ? { video, audio } : null;
}

const AHEAD = 30, BEHIND = 15; // seconds kept in the player

export class MseBackend {
  /** audio: position of the wanted audio track among all audio tracks of the file */
  constructor(cb, file, audio) {
    this.cb = cb; this.f = file; this.gen = 0;
    const p = playable(file), all = file.all.filter((t) => t.kind === 2);
    this.video = p.video; this.audios = p.audio; this.audio = p.audio.indexOf(all[audio]) >= 0 ? all[audio] : p.audio[0] || null;
    const v = this.v = document.createElement('video');
    v.className = 'own-video';
    document.body.insertBefore(v, document.body.firstChild);
    v.onwaiting = () => cb.buffering(true);
    v.onplaying = () => cb.buffering(false);
    v.onended = () => cb.ended();
    v.onerror = () => { if (!this.closed && v.getAttribute('src')) cb.error('PLAYER_ERROR_NOT_SUPPORTED_FORMAT'); };
    v.ontimeupdate = () => this.pump();
  }

  open(url, startMs) {
    const ms = new MediaSource();
    this.ms = ms; this.wantPlay = true;
    this.src = URL.createObjectURL(ms);
    ms.addEventListener('sourceopen', () => {
      if (this.bufs || this.closed) return;
      ms.duration = this.f.duration / 1000 || 36000;
      this.bufs = [this.video, this.audio].filter(Boolean).map((t) => { const sb = ms.addSourceBuffer(describe(t).mime); return { t, sb, pack: new Repacker(t) }; });
      this.go(startMs);
    });
    this.v.src = this.src;
  }

  /** Starts reading for a play time. */
  async go(startMs, back) {
    const gen = ++this.gen, live = () => gen === this.gen && !this.closed;
    this.eof = false; this.target = startMs; this.isReady = false; this.cb.buffering(true);
    try {
      for (const b of this.bufs) { await this.idle(b.sb); if (!live()) return; try { b.sb.abort(); } catch (e) { /* nothing pending */ } await this.remove(b.sb, 0, Infinity); if (!live()) return; b.pack.reset(); }
      this.v.currentTime = startMs / 1000;
      const at = await this.f.locate(Math.max(0, startMs - 4000 - (back || 0)));
      if (!live()) return;
      this.reader = clusterBlocks(this.f, at.pos);
      this.back = back || 0;
      this.pump();
    } catch (e) { if (live()) this.cb.error('PLAYER_ERROR_CONNECTION_FAILED'); }
  }

  idle(sb) { return sb.updating ? new Promise((r) => { const f = () => { sb.removeEventListener('updateend', f); r(); }; sb.addEventListener('updateend', f); }) : Promise.resolve(); }
  async remove(sb, a, z) {
    if (!sb.buffered.length || this.ms.readyState === 'closed') return;
    try { sb.remove(a, z); } catch (e) { return; }
    await this.idle(sb);
  }
  async append(sb, data) {
    for (let i = 0; i < 4; i++) {
      await this.idle(sb);
      try { sb.appendBuffer(data); await this.idle(sb); return; } catch (e) {
        if (e.name !== 'QuotaExceededError') throw e;
        // Full: drop what was watched, then wait for some more to be watched.
        await this.remove(sb, 0, Math.max(0.1, this.v.currentTime - 3));
        if (i) await new Promise((r) => setTimeout(r, 2000));
      }
    }
    throw new Error('Buffer full');
  }
  ahead() {
    const t = Math.max(this.v.currentTime, this.isReady ? 0 : this.target / 1000), r = this.bufs[0].sb.buffered;
    for (let i = 0; i < r.length; i++) if (r.start(i) <= t + 0.5 && r.end(i) > t) return r.end(i) - t;
    return 0;
  }

  async pump() {
    if (this.busy || this.closed || !this.reader || this.eof) return;
    this.busy = true;
    const gen = this.gen, live = () => gen === this.gen && !this.closed;
    try {
      while (live() && !this.eof && this.ahead() < AHEAD) {
        const c = await this.reader.next(); // one cluster, or null at the end
        if (!live()) break;
        if (c) c.forEach((k) => this.bufs.forEach((b) => { if (b.t.num === k.track) b.pack.push(k.time, k.key, k.frames); }));
        const v = this.bufs[0].pack;
        if (v.started && v.from > this.target + 500 && !this.isReady && this.back < 60000 && this.target > 1000) { this.busy = false; this.go(this.target, this.back + 12000); return; } // no full picture before the target yet
        for (const b of this.bufs) {
          const p = b.pack.take(!c);
          if (!p) continue;
          if (p.init) await this.append(b.sb, p.init);
          if (!live()) break;
          await this.append(b.sb, p.media);
          if (!live()) break;
        }
        if (!live()) break;
        if (!c) { this.eof = true; for (const b of this.bufs) await this.idle(b.sb); if (this.ms.readyState === 'open') this.ms.endOfStream(); }
        if (!this.isReady && this.ahead() > (this.eof ? 0 : 1)) this.start();
        const old = this.v.currentTime - BEHIND;
        if (old > 5) for (const b of this.bufs) if (b.sb.buffered.length && b.sb.buffered.start(0) < old - 10) await this.remove(b.sb, 0, old);
      }
    } catch (e) { if (live()) { this.fails = (this.fails || 0) + 1; if (this.fails > 3) this.cb.error('PLAYER_ERROR_CONNECTION_FAILED'); else setTimeout(() => { if (live()) this.go(this.time()); }, 1500); } }
    this.busy = false;
    if (!live() && !this.closed) this.pump();
  }
  start() {
    this.isReady = true;
    // Never sit in front of the first picture.
    const r = this.bufs[0].sb.buffered, t = this.v.currentTime;
    if (r.length && t < r.start(0)) this.v.currentTime = r.start(0) + 0.01;
    if (this.wantPlay) this.play();
    this.cb.buffering(false);
    if (!this.told) { this.told = true; this.cb.ready(); }
  }

  playing() { return this.isReady && !this.v.paused && !this.v.ended; }
  play() { this.wantPlay = true; const p = this.v.play(); if (p) p.catch(() => {}); }
  pause() { this.wantPlay = false; this.v.pause(); }
  time() { return this.isReady ? this.v.currentTime * 1000 : this.target || 0; }
  duration() { return this.f.duration; }
  seek(ms) {
    const t = ms / 1000, r = this.bufs ? this.bufs[0].sb.buffered : [];
    for (let i = 0; this.isReady && i < r.length; i++) if (t >= r.start(i) && t < r.end(i) - 1) { this.v.currentTime = t; this.pump(); return; }
    if (this.bufs) this.go(ms);
  }
  tracks() { return this.audios.map((t) => ({ type: 'AUDIO', index: t.num, lang: t.lang, channels: t.channels, codec: t.codec.replace(/^A_/, ''), name: t.name })); }
  currentAudio() { return this.audio ? this.audio.num : -1; }
  select(type, index) {
    const t = this.audios.filter((a) => a.num === index)[0];
    if (type !== 'AUDIO' || !t || !this.bufs) return false;
    if (t === this.audio) return true;
    // Another format needs another buffer: start over at the same spot.
    const at = this.time();
    this.audio = t; this.gen++; this.bufs = null; this.reader = null; this.told = true;
    URL.revokeObjectURL(this.src);
    this.open(this.f.url, at);
    return true;
  }
  suspend() { this.v.pause(); }
  restore() { if (this.wantPlay) this.play(); }
  close() { this.closed = true; this.gen++; this.v.removeAttribute('src'); this.v.load(); URL.revokeObjectURL(this.src); if (this.v.parentNode) this.v.parentNode.removeChild(this.v); }
}
