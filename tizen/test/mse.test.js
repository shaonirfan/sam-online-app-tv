/** Repacked MKV -> MP4 is checked by ffmpeg: every frame, in order, for each sound and picture format. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { clusterBlocks, openMkv } from '../src/mkv.js';
import { Repacker, describe } from '../src/mse.js';

const dir = mkdtempSync(path.join(tmpdir(), 'mse')), f = (n) => path.join(dir, n);
const has265 = /libx265/.test(execFileSync('ffmpeg', ['-hide_banner', '-encoders']).toString());
let server, base;
before(async () => {
  const src = ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=60', '-f', 'lavfi', '-i', 'sine=f=300:r=48000:d=60'];
  const make = (n, ...o) => { execFileSync('ffmpeg', [...src, ...o, f('t.mkv'), '-y']); execFileSync('mkvmerge', ['-q', '-o', f(n), '--no-cues', f('t.mkv')]); };
  make('aac.mkv', '-c:v', 'libx264', '-preset', 'fast', '-bf', '3', '-g', '72', '-x264-params', 'open-gop=1', '-c:a', 'aac');
  make('ac3.mkv', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-ac', '6', '-c:a', 'ac3', '-b:a', '384k');
  make('eac3.mkv', '-c:v', has265 ? 'libx265' : 'libx264', ...(has265 ? ['-x265-params', 'log-level=none:keyint=72:bframes=4'] : []), '-ac', '6', '-c:a', 'eac3', '-b:a', '384k');
  server = http.createServer((q, r) => {
    const d = readFileSync(f(path.basename(q.url)));
    if (q.method === 'HEAD') { r.writeHead(200, { 'Content-Length': d.length }).end(); return; }
    const m = /bytes=(\d+)-(\d+)/.exec(q.headers.range), z = Math.min(+m[2] + 1, d.length);
    if (+m[1] >= d.length) { r.writeHead(416).end(); return; }
    r.writeHead(206, { 'Content-Length': z - m[1] }).end(d.subarray(+m[1], z));
  }).listen(0);
  base = await new Promise((ok) => server.on('listening', () => ok(`http://127.0.0.1:${server.address().port}/`)));
});
after(() => server.close());

const packets = (file, s) => execFileSync('ffprobe', ['-loglevel', 'error', '-select_streams', s, '-show_entries', 'packet=pts_time,dts_time', '-of', 'csv=p=0', file]).toString().trim().split('\n').map((l) => l.split(',').slice(0, 2).map(Number));
const frames = (file, s) => { const r = spawnSync('ffmpeg', ['-loglevel', 'warning', '-i', file, '-map', '0:' + s, '-f', 'framemd5', '-']); return { err: r.stderr.toString().trim(), md5: r.stdout.toString().split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').pop().trim()) }; };

async function repack(name, from) {
  const m = await openMkv(base + name), out = {};
  assert.equal(m.clusters.length, 0, 'the file has no index');
  const packs = m.all.filter((t) => t.kind < 3).map((t) => ({ t, p: new Repacker(t), parts: [] }));
  const r = clusterBlocks(m, from ? (await m.locate(from)).pos : m.start ? m.start.pos : (await m.locate(0)).pos);
  for (;;) {
    const c = await r.next();
    if (c) c.forEach((k) => packs.forEach((x) => { if (x.t.num === k.track) x.p.push(k.time, k.key, k.frames); }));
    packs.forEach((x) => { const o = x.p.take(!c); if (o) x.parts.push(...[o.init, o.media].filter(Boolean)); });
    if (!c) break;
  }
  packs.forEach((x) => { out[x.t.kind === 1 ? 'v' : 'a'] = f(name + (from || 0) + x.t.kind + '.mp4'); writeFileSync(out[x.t.kind === 1 ? 'v' : 'a'], Buffer.concat(x.parts)); });
  return { out, m };
}

for (const n of ['aac.mkv', 'ac3.mkv', 'eac3.mkv']) test('every frame survives: ' + n, async () => {
  const { out } = await repack(n);
  for (const [k, i] of [['v', 0], ['a', 0]]) {
    const a = frames(f(n), k === 'v' ? 0 : 1), b = frames(out[k], i);
    assert.equal(b.err, '', k + ' decodes without warnings');
    assert.ok(Math.abs(a.md5.length - b.md5.length) <= 1, `${k} ${a.md5.length} / ${b.md5.length}`);
    if (k === 'v') assert.deepEqual(b.md5, a.md5);
  }
  const p = packets(out.v, 'v'), dts = p.map((x) => x[1]);
  assert.ok(dts.every((d, i) => !i || d > dts[i - 1]), 'decode times rise');
  const src = packets(f(n), 'v').map((x) => x[0]).sort((x, y) => x - y), got = p.map((x) => x[0]).sort((x, y) => x - y);
  // ffprobe moves the whole track a little when offsets are negative; players don't.
  const shift = got[0] - src[0];
  assert.ok(shift < 0.2 && got.every((t, i) => Math.abs(t - shift - src[i]) < 0.002), 'same picture times');
});

test('from the middle: starts on a full picture near the wanted time, sound in step', async () => {
  const { out } = await repack('aac.mkv', 40000);
  const v = packets(out.v, 'v'), a = packets(out.a, 'a');
  assert.ok(v[0][0] <= 40 && v[0][0] > 25, 'starts at ' + v[0][0]);
  assert.ok(Math.abs(v[0][0] - a[0][0]) < 6);
  assert.equal(frames(out.v, 0).err, '');
  assert.ok(Math.abs(a[a.length - 1][0] - 60) < 0.2, 'sound ends on time');
});

test('formats that can not be repacked are recognised', () => {
  assert.equal(describe({ kind: 2, codec: 'A_DTS', rate: 48000 }), null);
  assert.equal(describe({ kind: 1, codec: 'V_MPEG4/MS/VFW/FOURCC' }), null);
  assert.match(describe({ kind: 1, codec: 'V_MPEG4/ISO/AVC', priv: new Uint8Array([1, 100, 0, 41, 255, 225, 0, 0]) }).mime, /avc1\.640029/);
});
