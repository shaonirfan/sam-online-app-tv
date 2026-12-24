/**
 * Subtitles stored inside MKV files, read straight from the server with small range requests.
 * Samsung's AVPlay doesn't reliably deliver them. The file's own index (Cues) says where every
 * subtitle line is, so only a few KB around the current position are fetched, never the film.
 */
import { unzlibSync } from 'fflate';
import { limiter, request } from './http.js';
import { clean } from './subtitles.js';

const ID = {
  EBML: 0x1A45DFA3, SEGMENT: 0x18538067, SEEKHEAD: 0x114D9B74, SEEK: 0x4DBB, SEEKID: 0x53AB, SEEKPOS: 0x53AC, INFO: 0x1549A966, SCALE: 0x2AD7B1,
  TRACKS: 0x1654AE6B, ENTRY: 0xAE, NUM: 0xD7, TYPE: 0x83, CODEC: 0x86, LANG: 0x22B59C, LANG2: 0x22B59D, NAME: 0x536E, DEFAULT: 0x88, FORCED: 0x55AA,
  ENCODINGS: 0x6D80, ENCODING: 0x6240, COMP: 0x5034, ALGO: 0x4254, SETTINGS: 0x4255,
  CUES: 0x1C53BB6B, POINT: 0xBB, CUETIME: 0xB3, POSITIONS: 0xB7, CUETRACK: 0xF7, CLUSTERPOS: 0xF1, RELPOS: 0xF0, CUEDUR: 0xB2,
  CLUSTER: 0x1F43B675, CLUSTERTIME: 0xE7, SIMPLE: 0xA3, GROUP: 0xA0, BLOCK: 0xA1, BLOCKDUR: 0x9B,
};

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
const utf8 = (b) => new TextDecoder('utf-8').decode(b);
const str = (b, a, z) => utf8(b.subarray(a, z)).replace(/\0+$/, '');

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
  if (!top || top.id !== ID.EBML) return null;
  const seg = header(b, top.data + top.size);
  if (!seg || seg.id !== ID.SEGMENT) return null;
  const base = seg.data, at = {}, f = { url, base, ms: 1, tracks: [], lines: {}, clusters: [] };
  /** Whole element at an absolute position, wherever it is in the file. */
  const element = async (pos) => {
    if (pos + 16 <= b.length) { const e = header(b, pos); if (e.data + e.size <= b.length) return { b, e }; }
    const head = await range(url, pos, pos + 16), e = header(head, 0);
    if (!e || e.size > 4e7) throw new Error('Unreadable index');
    return { b: await range(url, pos, pos + e.data + e.size), e };
  };
  for (let p = base; p < b.length;) {
    const e = header(b, p);
    if (!e || e.id === ID.CLUSTER) break;
    at[e.id] = p;
    if (e.id === ID.SEEKHEAD) each(b, e.data, e.data + e.size, (_, x, y) => {
      let id = 0, pos = 0;
      each(b, x, y, (i, m, n) => { if (i === ID.SEEKID) id = uint(b, m, n); if (i === ID.SEEKPOS) pos = uint(b, m, n); });
      if (!at[id]) at[id] = base + pos;
    });
    p = e.data + e.size;
  }
  if (at[ID.INFO]) { const i = await element(at[ID.INFO]); each(i.b, i.e.data, i.e.data + i.e.size, (id, x, y) => { if (id === ID.SCALE) f.ms = uint(i.b, x, y) / 1e6; }); }
  if (!at[ID.TRACKS]) throw new Error('No track list');
  const t = await element(at[ID.TRACKS]);
  f.tracks = parseTracks(t.b, t.e.data, t.e.data + t.e.size).filter((x) => x.kind === 17).map((x) => Object.assign(x, { type: 'TEXT', index: x.num, text: TEXT.test(x.codec) }));
  if (f.tracks.some((x) => x.text) && at[ID.CUES]) {
    const c = await element(at[ID.CUES]);
    Object.assign(f, parseCues(c.b, c.e.data, c.e.data + c.e.size, f.ms));
  }
  return f;
}

/** Best embedded track for a language: a normal full one before forced / signs / SDH ones. */
export function bestTrack(tracks, same) {
  const cost = (t) => (t.forced || /forced|sign|song/i.test(t.name) ? 4 : 0) + (/sdh|\bcc\b|hearing|commentary/i.test(t.name) ? 2 : 0) + (t.isDefault ? 0 : 1);
  return tracks.filter((t) => t.text && same(t.lang)).map((t, i) => [t, i]).sort((a, b) => cost(a[0]) - cost(b[0]) || a[1] - b[1]).map((x) => x[0])[0] || null;
}

// ---------------------------------------------------------------- reading lines
const BEHIND = 20000, AHEAD = 90000, SCAN_AHEAD = 40000, TAIL = 4096;

export class MkvSubtitles {
  constructor(file, track) {
    this.f = file; this.t = track; this.cues = []; this.error = null;
    this.lines = (file.lines[track.num] || []).slice().sort((a, b) => a.time - b.time);
    this.indexed = this.lines.length > 0;
    this.usable = this.indexed || file.clusters.length > 0;
    this.seen = {}; this.done = {}; this.busy = false; this.run = limiter(3);
  }

  /** Call often with the play time (ms): loads what's needed around it. */
  async at(ms) {
    if (this.closed) return;
    this.now = ms;
    if (this.busy || Date.now() < (this.waitUntil || 0)) return;
    this.busy = true;
    try { await (this.indexed ? this.loadLines(ms) : this.scanClusters(ms)); this.error = null; } catch (e) { this.error = e; this.waitUntil = Date.now() + 3000; }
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
      for (const x of g) { await this.readLine(b, x.p - from, x); x.l.ok = true; }
    })));
  }

  /** The index counts from the cluster's content, whose header is 5-12 bytes: find the block that fits. */
  async readLine(b, p, x) {
    for (let n = 5; n <= 12; n++) {
      const e = header(b, p + n);
      if (!e || !(e.size < 1e7) || (e.id !== ID.GROUP && e.id !== ID.SIMPLE)) continue;
      const inner = e.id === ID.GROUP ? header(b, e.data) : e;
      if (!inner || (e.id === ID.GROUP && inner.id !== ID.BLOCK)) continue;
      const num = vint(b, inner.data);
      if (!num || num.v !== this.t.num) continue;
      if (e.data + e.size > b.length) { // longer than the usual few hundred bytes
        const big = await range(this.f.url, x.p + n, x.p + n + (e.data - (p + n)) + e.size);
        this.block(big, header(big, 0), x.l.time, x.l.dur);
      } else this.block(b, e, x.l.time, x.l.dur);
      return;
    }
  }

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

  /** Files whose index skips subtitles: read the clusters just ahead of the picture. */
  async scanClusters(ms) {
    const c = this.f.clusters;
    let i = 0;
    while (i + 1 < c.length && c[i + 1].time <= ms - 5000) i++;
    for (; i < c.length && c[i].time <= ms + SCAN_AHEAD; i++) {
      if (this.done[i]) continue;
      await this.scan(this.f.base + c[i].pos, i + 1 < c.length ? this.f.base + c[i + 1].pos : Infinity);
      this.done[i] = true;
      if (this.closed || Math.abs(this.now - ms) > 15000) return; // jumped elsewhere meanwhile
    }
  }
  async scan(from, to) {
    const CHUNK = 1048576;
    let b = new Uint8Array(0), start = from, p = from, cluster = 0, read = 0;
    const need = async (n) => {
      if (p + n <= start + b.length) return true;
      b = await range(this.f.url, p, Math.min(to, p + Math.max(n, CHUNK)));
      start = p; read += b.length;
      return b.length >= n;
    };
    while (p < to && read < 6e7 && !this.closed) {
      if (!(await need(12)) && !b.length) return;
      const e = header(b, p - start);
      if (!e) return;
      const head = e.data - (p - start);
      if (e.id === ID.CLUSTER) { p += head; continue; }
      if (e.size === Infinity) return;
      if (e.id === ID.CLUSTERTIME) { await need(head + e.size); const h2 = header(b, p - start); cluster = uint(b, h2.data, h2.data + h2.size); }
      else if (e.id === ID.GROUP || (e.id === ID.SIMPLE && e.size < 65536)) {
        if (e.size < 262144 && (await need(head + e.size))) this.block(b, header(b, p - start), null, 0, cluster);
      }
      p += head + e.size;
    }
  }
}
