/**
 * Subtitles stored inside MKV files, read straight from the server with small range requests.
 * Samsung's AVPlay doesn't reliably deliver them. The file's own index (Cues) says where every
 * subtitle line is, so only a few KB around the current position are fetched, never the film.
 */
import { unzlibSync } from 'fflate';
import { limiter, request } from './http.js';
import { clean } from './subtitles.js';
import { pgsCount } from './pgs.js';

const ID = {
  EBML: 0x1A45DFA3, SEGMENT: 0x18538067, SEEKHEAD: 0x114D9B74, SEEK: 0x4DBB, SEEKID: 0x53AB, SEEKPOS: 0x53AC, INFO: 0x1549A966, SCALE: 0x2AD7B1, DURATION: 0x4489,
  TRACKS: 0x1654AE6B, ENTRY: 0xAE, NUM: 0xD7, TYPE: 0x83, CODEC: 0x86, LANG: 0x22B59C, LANG2: 0x22B59D, NAME: 0x536E, DEFAULT: 0x88, FORCED: 0x55AA,
  PRIVATE: 0x63A2, VIDEO: 0xE0, WIDTH: 0xB0, HEIGHT: 0xBA, AUDIO: 0xE1, RATE: 0xB5, CHANNELS: 0x9F, REFERENCE: 0xFB,
  ENCODINGS: 0x6D80, ENCODING: 0x6240, COMP: 0x5034, ALGO: 0x4254, SETTINGS: 0x4255,
  CUES: 0x1C53BB6B, POINT: 0xBB, CUETIME: 0xB3, POSITIONS: 0xB7, CUETRACK: 0xF7, CLUSTERPOS: 0xF1, RELPOS: 0xF0, CUEDUR: 0xB2,
  CLUSTER: 0x1F43B675, CRC: 0xBF, PREVSIZE: 0xAB, POSITION: 0xA7, VOID: 0xEC, TAGS: 0x1254C367, CHAPTERS: 0x1043A770, ATTACH: 0x1941A469, CLUSTERTIME: 0xE7, SIMPLE: 0xA3, GROUP: 0xA0, BLOCK: 0xA1, BLOCKDUR: 0x9B,
};

/** What may follow each other when walking through clusters. */
const KNOWN = {};
['CLUSTER', 'CLUSTERTIME', 'SIMPLE', 'GROUP', 'CRC', 'PREVSIZE', 'POSITION', 'VOID', 'TAGS', 'CHAPTERS', 'ATTACH', 'CUES', 'SEEKHEAD', 'INFO', 'TRACKS'].forEach((k) => { KNOWN[ID[k]] = true; });

// ---------------------------------------------------------------- EBML
/** Variable-length number at p: {v, n (bytes), unknown}; null if it runs past the buffer. */
function vint(b, p, keepMarker) {
  const first = b[p];
  if (!first) return null;
  let n = 1, mask = 0x80;
  while (!(first & mask)) { mask >>= 1; n++; }
  if (p + n > b.length) return null;
  let v = keepMarker ? first : first & (mask - 1), ones = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < n; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 255) ones = false; }
  return { v, n, unknown: ones };
}
/** Element header at p: {id, size, data (offset of its content)}. */
function header(b, p) {
  const id = vint(b, p, true);
  if (!id) return null;
  const s = vint(b, p + id.n);
  return s && { id: id.v, size: s.unknown ? Infinity : s.v, data: p + id.n + s.n };
}
function each(b, from, to, fn) {
  let p = from;
  while (p < to) {
    const e = header(b, p);
    if (!e || e.data + e.size > to) return;
    fn(e.id, e.data, e.data + e.size);
    p = e.data + e.size;
  }
}
const uint = (b, a, z) => { let v = 0; for (let i = a; i < z; i++) v = v * 256 + b[i]; return v; };
const float = (b, a, z) => { const v = new DataView(b.buffer, b.byteOffset + a, z - a); return z - a === 4 ? v.getFloat32(0) : z - a === 8 ? v.getFloat64(0) : 0; };
const utf8 = (b) => new TextDecoder('utf-8').decode(b);
const str = (b, a, z) => utf8(b.subarray(a, z)).replace(/\0+$/, '');

/** A genuine cluster start at p (its first children are checked): {time (raw)}, else null. */
function clusterAt(b, p) {
  if (b[p] !== 0x1F || b[p + 1] !== 0x43 || b[p + 2] !== 0xB6 || b[p + 3] !== 0x75) return null;
  const e = header(b, p);
  if (!e) return null;
  for (let q = e.data, i = 0; i < 4; i++) {
    const c = header(b, q);
    if (!c || !(c.size < 64) || c.data + c.size > b.length) return null;
    if (c.id === ID.CLUSTERTIME) return { time: uint(b, c.data, c.data + c.size) };
    if (c.id !== ID.CRC && c.id !== ID.PREVSIZE && c.id !== ID.POSITION && c.id !== ID.VOID) return null;
    q = c.data + c.size;
  }
  return null;
}

async function range(url, from, to) {
  const r = await request(url, { binary: true, timeout: 20000, headers: { Range: 'bytes=' + from + '-' + (to - 1) } });
  if (r.status === 416) return new Uint8Array(0);
  if (r.status !== 206) throw new Error('No range support (HTTP ' + r.status + ')');
  return new Uint8Array(r.data);
}

// ---------------------------------------------------------------- file header + index
function parseTracks(b, a, z) {
  const out = [];
  each(b, a, z, (id, p, q) => {
    if (id !== ID.ENTRY) return;
    const t = { lang: 'eng', isDefault: true, forced: false, name: '', codec: '' };
    let lang2 = null;
    each(b, p, q, (i, x, y) => {
      if (i === ID.NUM) t.num = uint(b, x, y);
      else if (i === ID.TYPE) t.kind = uint(b, x, y);
      else if (i === ID.CODEC) t.codec = str(b, x, y);
      else if (i === ID.LANG) t.lang = str(b, x, y);
      else if (i === ID.LANG2) lang2 = str(b, x, y);
      else if (i === ID.PRIVATE) t.priv = b.slice(x, y);
      else if (i === ID.VIDEO) each(b, x, y, (k, m, n) => { if (k === ID.WIDTH) t.width = uint(b, m, n); if (k === ID.HEIGHT) t.height = uint(b, m, n); });
      else if (i === ID.AUDIO) each(b, x, y, (k, m, n) => { if (k === ID.RATE) t.rate = float(b, m, n); if (k === ID.CHANNELS) t.channels = uint(b, m, n); });
      else if (i === ID.NAME) t.name = str(b, x, y);
      else if (i === ID.DEFAULT) t.isDefault = !!uint(b, x, y);
      else if (i === ID.FORCED) t.forced = !!uint(b, x, y);
      else if (i === ID.ENCODINGS) each(b, x, y, (_, x1, y1) => each(b, x1, y1, (c, x2, y2) => {
        if (c !== ID.COMP) return;
        t.algo = 0; // zlib unless stated
        each(b, x2, y2, (k, x3, y3) => { if (k === ID.ALGO) t.algo = uint(b, x3, y3); if (k === ID.SETTINGS) t.prefix = b.slice(x3, y3); });
      }));
    });
    if (lang2) t.lang = lang2;
    out.push(t);
  });
  return out;
}

function parseCues(b, a, z, ms) {
  const lines = {}, clusters = {};
  each(b, a, z, (id, p, q) => {
    if (id !== ID.POINT) return;
    let time = 0;
    const pos = [];
    each(b, p, q, (i, x, y) => {
      if (i === ID.CUETIME) time = uint(b, x, y) * ms;
      else if (i === ID.POSITIONS) {
        const c = { rel: -1, dur: 0 };
        each(b, x, y, (k, m, n) => { const v = uint(b, m, n); if (k === ID.CUETRACK) c.track = v; else if (k === ID.CLUSTERPOS) c.cluster = v; else if (k === ID.RELPOS) c.rel = v; else if (k === ID.CUEDUR) c.dur = v * ms; });
        pos.push(c);
      }
    });
    pos.forEach((c) => {
      c.time = time;
      if (c.rel >= 0) (lines[c.track] = lines[c.track] || []).push(c);
      if (clusters[c.cluster] == null || time < clusters[c.cluster]) clusters[c.cluster] = time;
    });
  });
  return { lines, clusters: Object.keys(clusters).map((k) => ({ pos: +k, time: clusters[k] })).sort((x, y) => x.pos - y.pos) };
}

const TEXT = /^S_TEXT\/(UTF8|ASCII|ASS|SSA|WEBVTT)|^S_(ASS|SSA)$/;

/** Opens an MKV: {url, tracks: [{type:'TEXT', index, lang, name, codec, text, ...}], ...}; null if it isn't one. */
export async function openMkv(url) {
  let b = await range(url, 0, 131072);
  const top = header(b, 0);
  let first = 0;
  if (!top || top.id !== ID.EBML) return null;
  const seg = header(b, top.data + top.size);
  if (!seg || seg.id !== ID.SEGMENT) return null;
  const base = seg.data, at = {}, f = { url, base, ms: 1, tracks: [], lines: {}, clusters: [], duration: 0, note: '', indexed: false };
  /** Whole element at an absolute position, wherever it is in the file. */
  const element = async (pos) => {
    if (pos + 16 <= b.length) { const e = header(b, pos); if (e.data + e.size <= b.length) return { b, e }; }
    const head = await range(url, pos, pos + 16), e = header(head, 0);
    if (!e || e.size > 4e7) throw new Error('Unreadable index');
    return { b: await range(url, pos, pos + e.data + e.size), e };
  };
  for (let p = base; p < b.length;) {
    const e = header(b, p);
    if (!e || e.id === ID.CLUSTER) { if (e) first = p; break; }
    at[e.id] = p;
    if (e.id === ID.SEEKHEAD) each(b, e.data, e.data + e.size, (_, x, y) => {
      let id = 0, pos = 0;
      each(b, x, y, (i, m, n) => { if (i === ID.SEEKID) id = uint(b, m, n); if (i === ID.SEEKPOS) pos = uint(b, m, n); });
      if (!at[id]) at[id] = base + pos;
    });
    p = e.data + e.size;
  }
  if (at[ID.INFO]) { const i = await element(at[ID.INFO]); let d = 0;
    each(i.b, i.e.data, i.e.data + i.e.size, (id, x, y) => {
      if (id === ID.SCALE) f.ms = uint(i.b, x, y) / 1e6;
      if (id === ID.DURATION) { const v = new DataView(i.b.buffer, i.b.byteOffset + x, y - x); d = y - x === 4 ? v.getFloat32(0) : y - x === 8 ? v.getFloat64(0) : 0; }
    });
    f.duration = d * f.ms;
  }
  if (!at[ID.TRACKS]) throw new Error('No track list');
  const t = await element(at[ID.TRACKS]);
  f.all = parseTracks(t.b, t.e.data, t.e.data + t.e.size);
  f.all.forEach((x) => { if (x.kind === 2) { x.rate = x.rate || 8000; x.channels = x.channels || 1; } });
  f.tracks = f.all.filter((x) => x.kind === 17).map((x) => Object.assign(x, { type: 'TEXT', index: x.num, text: TEXT.test(x.codec), picture: x.codec === 'S_HDMV/PGS' }));
  if (f.tracks.some((x) => x.text || x.picture) && at[ID.CUES]) {
    // A missing or damaged index isn't fatal: the lines are then found without it.
    try {
      const c = await element(at[ID.CUES]);
      if (c.e.id === ID.CUES) Object.assign(f, parseCues(c.b, c.e.data, c.e.data + c.e.size, f.ms)); else f.note = 'index misplaced';
    } catch (e) { f.note = 'index: ' + e.message; }
  } else f.note = 'no index';

  // Whether the TV's own player can jump in this file.
  if (at[ID.CUES]) { try { const c = header(await range(url, at[ID.CUES], at[ID.CUES] + 16), 0); f.indexed = !!c && c.id === ID.CUES && c.size > 8 && c.size < 4e7; } catch (e) { f.indexed = true; } }

  /** First cluster at or after a byte position: {pos, time (ms)}. */
  f.nextCluster = async (from, limit) => {
    for (let p = from; p < from + limit;) {
      const w = await range(url, p, p + 1048576);
      for (let i = w.indexOf(0x1F); i >= 0; i = w.indexOf(0x1F, i + 1)) {
        const c = clusterAt(w, i);
        if (c) return { pos: p + i, time: c.time * f.ms };
      }
      if (w.length < 1048576) return null;
      p += w.length - 64; // a header may straddle two reads
    }
    return null;
  };

  /** Where to start reading for a play time: {pos, time, from}, via the index or by homing in on it. */
  f.locate = async (ms) => {
    let hint = null;
    f.clusters.forEach((c) => { if (c.time <= ms && (!hint || c.time > hint.time)) hint = c; });
    if (hint && ms - hint.time < 60000) {
      const w = await range(url, base + hint.pos, base + hint.pos + 64), c = clusterAt(w, 0);
      if (c) return { pos: base + hint.pos, time: c.time * f.ms, from: c.time * f.ms };
    }
    if (!f.start) f.start = await f.nextCluster(first || base, 1e8);
    if (!f.start) throw new Error('No film data found');
    if (!f.end) {
      f.end = seg.size < Infinity ? base + seg.size : 0;
      if (!f.end) f.end = +(await request(url, { method: 'HEAD', timeout: 8000 })).header('Content-Length') || 0;
    }
    let lo = f.start, hi = { pos: f.end, time: f.duration };
    for (let i = 0; i < 14 && ms - lo.time > 10000 && hi.pos - lo.pos > 2e6 && hi.time > lo.time; i++) {
      // Aim a little early; after a few tries just halve the gap.
      const share = i < 6 ? Math.max(0.02, (ms - 4000 - lo.time) / (hi.time - lo.time)) : 0.5;
      const at0 = Math.floor(lo.pos + 1 + (hi.pos - lo.pos) * Math.min(0.98, share)), c = await f.nextCluster(at0, hi.pos - at0);
      if (!c || c.time > ms) hi = { pos: at0, time: Math.min(hi.time, c ? c.time : hi.time) }; else lo = c;
    }
    return { pos: lo.pos, time: lo.time, from: lo.time };
  };
  return f;
}

/** Best embedded track for a language: a normal full one before forced / signs / SDH ones. */
export function bestTrack(tracks, same) {
  const cost = (t) => (t.forced || /forced|sign|song/i.test(t.name) ? 4 : 0) + (/sdh|\bcc\b|hearing|commentary/i.test(t.name) ? 2 : 0) + (t.isDefault ? 0 : 1);
  return tracks.filter((t) => (t.text || t.picture) && same(t.lang)).map((t, i) => [t, i]).sort((a, b) => !!b[0].text - !!a[0].text || cost(a[0]) - cost(b[0]) || a[1] - b[1]).map((x) => x[0])[0] || null;
}

// ---------------------------------------------------------------- sound and picture blocks
/** The frames inside a block's payload (several small sound frames can share one block). */
function unlace(b, p, z, lacing) {
  if (!lacing) return [b.slice(p, z)];
  const n = b[p++] + 1, sizes = [];
  if (lacing === 1) for (let i = 0; i < n - 1; i++) { let s = 0, c; do { c = b[p++]; s += c; } while (c === 255); sizes.push(s); } // Xiph
  else if (lacing === 3) { // EBML: the first size, then differences
    let v = vint(b, p), s = v.v;
    p += v.n; sizes.push(s);
    for (let i = 1; i < n - 1; i++) { v = vint(b, p); s += v.v - (Math.pow(2, 7 * v.n - 1) - 1); p += v.n; sizes.push(s); }
  } else for (let i = 0; i < n - 1; i++) sizes.push((z - p) / n);
  const out = sizes.map((s) => { const f = b.slice(p, p + s); p += s; return f; });
  return out.concat([b.slice(p, z)]);
}
const strip = (t, frames) => (t && t.algo === 3 && t.prefix ? frames.map((d) => { const o = new Uint8Array(t.prefix.length + d.length); o.set(t.prefix); o.set(d, t.prefix.length); return o; })
  : t && t.algo === 0 ? frames.map((d) => unzlibSync(d)) : frames);

/** Reads on from a cluster: next() -> [{track, time (ms), key, frames}] for one cluster, null at the end. */
export function clusterBlocks(f, from) {
  const CHUNK = 2097152, wanted = {};
  f.all.forEach((t) => { if (t.kind < 3) wanted[t.num] = t; });
  let b = new Uint8Array(0), start = from, p = from, cluster = 0, open = false, over = false;
  let coming = null; // the following chunk is fetched while this one is used
  const fetchAt = (at) => { if (!coming || coming.at !== at) coming = { at, data: range(f.url, at, at + CHUNK) }; coming.data.catch(() => {}); return coming.data; };
  const need = async (n) => {
    while (p + n > start + b.length) {
      const end = start + b.length;
      if (p > end + CHUNK) { b = new Uint8Array(0); start = p; } // skipping something big
      const at = start + b.length, more = await fetchAt(at);
      if (!more.length) return false;
      const keep = b.subarray(Math.min(b.length, Math.max(0, p - start))), o = new Uint8Array(keep.length + more.length);
      o.set(keep); o.set(more, keep.length);
      start = at - keep.length; b = o; coming = null;
      if (more.length === CHUNK) fetchAt(start + b.length);
    }
    return true;
  };
  return {
    async next() {
      if (over) return null;
      const out = [];
      for (;;) {
        await need(16);
        const e = header(b, p - start);
        if (!e) { over = true; return out.length ? out : null; }
        const head = e.data - (p - start);
        if (e.id === ID.CLUSTER) {
          if (open && out.length) { open = false; return out; }
          open = true; p += head;
          continue;
        }
        if (e.size === Infinity || !KNOWN[e.id]) {
          const c = await f.nextCluster(p + 1, 3e7);
          if (!c) { over = true; return out.length ? out : null; }
          p = c.pos;
          continue;
        }
        if (e.id === ID.CLUSTERTIME) { await need(head + e.size); const t = header(b, p - start); cluster = uint(b, t.data, t.data + t.size); } else if (e.id === ID.SIMPLE || e.id === ID.GROUP) {
          if (!(await need(head + e.size))) { over = true; return out.length ? out : null; }
          const x = header(b, p - start);
          let a = x.data, z = x.data + x.size, key = null;
          if (x.id === ID.GROUP) { let q = 0, y = 0; key = true; each(b, x.data, z, (id, m, n) => { if (id === ID.BLOCK) { q = m; y = n; } if (id === ID.REFERENCE) key = false; }); a = q; z = y; }
          const num = a ? vint(b, a) : null, t = num && wanted[num.v];
          if (t) {
            a += num.n;
            const r = b[a] * 256 + b[a + 1], flags = b[a + 2];
            out.push({ track: num.v, time: (cluster + (r > 32767 ? r - 65536 : r)) * f.ms, key: key == null ? !!(flags & 128) : key, frames: strip(t, unlace(b, a + 3, z, (flags >> 1) & 3)) });
          }
        } else if (open && out.length && e.id !== ID.VOID && e.id !== ID.CRC && e.id !== ID.PREVSIZE && e.id !== ID.POSITION) { p += head + e.size; open = false; return out; }
        p += head + e.size;
      }
    },
  };
}

// ---------------------------------------------------------------- reading lines
const BEHIND = 20000, AHEAD = 90000, SCAN_AHEAD = 40000, TAIL = 4096;

export class MkvSubtitles {
  constructor(file, track) {
    this.f = file; this.t = track; this.cues = []; this.pictures = []; this.error = null;
    this.lines = (file.lines[track.num] || []).slice().sort((a, b) => a.time - b.time);
    this.indexed = this.lines.length > 0;
    // A full-length track with a handful of index entries: the index is incomplete.
    if (!track.forced && this.lines.length < 20 && file.duration > 900000) this.indexed = false;
    this.misread = 0; this.got = 0; this.front = null;
    this.seen = {}; this.busy = false; this.run = limiter(3);
  }

  /** Call often with the play time (ms): loads what's needed around it. */
  async at(ms) {
    if (this.closed) return;
    this.now = ms;
    if (this.busy || Date.now() < (this.waitUntil || 0)) return;
    this.busy = true;
    try { await (this.indexed ? this.loadLines(ms) : this.readAhead(ms)); this.error = null; } catch (e) { this.error = e; this.waitUntil = Date.now() + 3000; }
    this.busy = false;
  }
  close() { this.closed = true; }

  async loadLines(ms) {
    const want = this.lines.filter((l) => !l.ok && l.time + Math.max(l.dur, 10000) >= ms - BEHIND && l.time <= ms + AHEAD);
    // Lines stored close together are fetched in one request.
    const groups = [];
    want.map((l) => ({ l, p: this.f.base + l.cluster + l.rel })).sort((a, b) => a.p - b.p).forEach((x) => {
      const g = groups[groups.length - 1];
      if (g && x.p - g[0].p < 65536) g.push(x); else groups.push([x]);
    });
    // Nearest first, so a seek shows its line quickly.
    groups.sort((a, b) => Math.abs(a[0].l.time - ms) - Math.abs(b[0].l.time - ms));
    await Promise.all(groups.slice(0, 24).map((g) => this.run(async () => {
      const from = g[0].p, b = await range(this.f.url, from, g[g.length - 1].p + 12 + TAIL);
      for (const x of g) { if (await this.readLine(b, x.p - from, x)) this.got++; else this.misread++; x.l.ok = true; }
    })));
    if (this.misread > 2 && this.misread > this.got) this.indexed = false; // the index points to the wrong places
  }

  /** Every line of the track, for a track whose index names them all; null otherwise. The film itself isn't read. */
  async everything() {
    if (!this.indexed || !this.t.text) return null;
    const groups = [];
    this.lines.map((l) => ({ l, p: this.f.base + l.cluster + l.rel })).sort((a, b) => a.p - b.p).forEach((x) => {
      const g = groups[groups.length - 1];
      if (g && x.p - g[0].p < 65536) g.push(x); else groups.push([x]);
    });
    await Promise.all(groups.map((g) => this.run(async () => {
      if (this.closed) return;
      const b = await range(this.f.url, g[0].p, g[g.length - 1].p + 12 + TAIL);
      for (const x of g) { if (await this.readLine(b, x.p - g[0].p, x)) this.got++; else this.misread++; }
    })));
    return this.closed || this.misread > this.lines.length * 0.05 ? null : this.cues;
  }

  /** The index counts from the cluster's content, whose header is 5-12 bytes: find the block that fits. */
  async readLine(b, p, x) {
    for (let n = 5; n <= 12; n++) {
      const e = header(b, p + n);
      if (!e || !(e.size < 1e7) || (e.id !== ID.GROUP && e.id !== ID.SIMPLE)) continue;
      const child = e.id === ID.GROUP ? header(b, e.data) : null;
      if (e.id === ID.GROUP && (!child || [ID.BLOCK, ID.BLOCKDUR, ID.CRC, ID.VOID, 0xFB].indexOf(child.id) < 0)) continue;
      if (!this.mine(b, p + n)) continue;
      if (e.data + e.size > b.length) { // longer than the usual few hundred bytes
        const big = await range(this.f.url, x.p + n, x.p + n + (e.data - (p + n)) + e.size);
        return this.blockSafe(big, header(big, 0), x.l.time, x.l.dur);
      }
      return this.blockSafe(b, e, x.l.time, x.l.dur);
    }
    return false;
  }

  /** One damaged line must not stop the others. */
  blockSafe(...a) { try { this.block(...a); return true; } catch (e) { return false; } }

  /** Reads one SimpleBlock / BlockGroup. time: its start in ms, or null to use clusterTime. */
  block(b, e, time, dur, clusterTime) {
    let a = e.data, z = e.data + e.size;
    if (e.id === ID.GROUP) {
      each(b, e.data, z, (id, x, y) => { if (id === ID.BLOCK) { a = x; e.end = y; } if (id === ID.BLOCKDUR) dur = uint(b, x, y) * this.f.ms; });
      z = e.end;
    }
    const num = vint(b, a);
    if (!num || num.v !== this.t.num) return;
    a += num.n;
    if (time == null) { const r = b[a] * 256 + b[a + 1]; time = (clusterTime + (r > 32767 ? r - 65536 : r)) * this.f.ms; }
    this.add(time, dur, this.unpack(b.subarray(a + 3, z)));
  }

  unpack(d) {
    if (this.t.algo === 0) return unzlibSync(d);
    if (this.t.algo === 3 && this.t.prefix) { const o = new Uint8Array(this.t.prefix.length + d.length); o.set(this.t.prefix); o.set(d, this.t.prefix.length); return o; }
    return d;
  }

  add(s, dur, data) {
    if (this.t.picture) {
      if (this.seen[s]) return;
      this.seen[s] = true;
      const list = this.pictures;
      let i = list.length;
      while (i > 0 && list[i - 1].s > s) i--;
      list.splice(i, 0, { s, data: pgsCount(data) ? data.slice() : null });
      if (list.length > 400) list.splice(s > this.now ? 0 : list.length - 1, 1); // keep memory small
      return;
    }
    let t = utf8(data);
    if (/ASS|SSA/.test(this.t.codec)) {
      t = t.split(',').slice(8).join(',');
      if (/\\p[1-9]/.test(t)) return; // a drawing, not text
    }
    t = clean(t);
    const key = Math.round(s) + '|' + t;
    if (!t || this.seen[key]) return;
    this.seen[key] = true;
    let i = this.cues.length;
    while (i > 0 && this.cues[i - 1].s > s) i--;
    this.cues.splice(i, 0, { s, e: s + (dur || 4000), t });
  }

  /**
   * No usable index entries for this track: read the film's data just ahead of the picture and keep
   * the subtitle blocks. Goes on from where it stopped, or finds the right place after a jump.
   */
  async readAhead(ms) {
    const f = this.front;
    if (!f || ms < f.from - 1000 || ms > f.time + 20000) this.front = await this.f.locate(Math.max(0, ms - 6000));
    if (this.front.time > ms + SCAN_AHEAD || this.front.end) return;
    await this.walk(ms);
  }
  async walk(ms) {
    const CHUNK = 1048576, fr = this.front, url = this.f.url;
    let b = new Uint8Array(0), start = fr.pos, p = fr.pos, cluster = 0;
    const need = async (n) => {
      if (p >= start && p + n <= start + b.length) return true;
      b = await range(url, p, p + Math.max(n, CHUNK));
      start = p;
      return b.length >= n;
    };
    while (!this.closed && Math.abs(this.now - ms) < 15000) {
      await need(16);
      const e = header(b, p - start);
      if (!e) { fr.end = true; return; }
      const head = e.data - (p - start);
      if (e.id === ID.CLUSTER) {
        fr.pos = p; // a safe place to go on from
        await need(head + 64);
        const c = clusterAt(b, p - start);
        if (c) { cluster = c.time; fr.time = cluster * this.f.ms; if (fr.time > ms + SCAN_AHEAD) return; }
        p += head;
        continue;
      }
      if (e.size === Infinity || !KNOWN[e.id]) { // damaged or unexpected data: find the next cluster
        const c = await this.f.nextCluster(p + 1, 3e7);
        if (!c) { fr.end = true; return; }
        p = c.pos;
        continue;
      }
      if (e.id === ID.CLUSTERTIME) { await need(head + e.size); const t = header(b, p - start); cluster = uint(b, t.data, t.data + t.size); fr.time = cluster * this.f.ms; }
      else if ((e.id === ID.GROUP || e.id === ID.SIMPLE) && e.size < 262144) {
        await need(Math.min(head + e.size, head + 24));
        if (this.mine(b, p - start) && (await need(head + e.size))) this.blockSafe(b, header(b, p - start), null, 0, cluster);
      }
      p += head + e.size;
    }
  }
  /** The picture block to show at a time: it stays until the next one, which is often an empty "clear". */
  pictureAt(ms) {
    const l = this.pictures;
    let i = l.length - 1;
    while (i >= 0 && l[i].s > ms) i--;
    return i >= 0 && l[i].data && ms - l[i].s < 12000 ? l[i] : null;
  }

  /** Whether the block at p belongs to this track (without needing all of it). */
  mine(b, p) {
    const e = header(b, p);
    if (!e) return false;
    if (e.id === ID.SIMPLE) { const n = vint(b, e.data); return !!n && n.v === this.t.num; }
    for (let q = e.data, k = 0; k < 4; k++) {
      const c = header(b, q);
      if (!c) return true; // can't tell yet: read it whole
      if (c.id === ID.BLOCK) { const n = vint(b, c.data); return !n || n.v === this.t.num; }
      q = c.data + c.size;
    }
    return true;
  }
}
