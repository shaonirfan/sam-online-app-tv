/** Embedded subtitles from real MKVs written by ffmpeg and mkvmerge, over a byte-range server. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MkvSubtitles, bestTrack, openMkv } from '../src/mkv.js';
import { cueAt } from '../src/subtitles.js';
import { trackLabel } from '../src/tracks.js';

const dir = mkdtempSync(path.join(tmpdir(), 'mkv')), f = (n) => path.join(dir, n), stat = {};
let server, base;
const run = (c, a) => execFileSync(c, a, { stdio: 'pipe' });
const pad = (n) => String(n).padStart(2, '0'), ts = (s) => `00:${pad(Math.floor(s / 60))}:${pad(s % 60)}`;

before(async () => {
  const lines = [...Array(150).keys()]; // one line every 4 s for 10 minutes
  writeFileSync(f('a.srt'), lines.map((i) => `${i + 1}\n${ts(i * 4)},000 --> ${ts(i * 4 + 2)},500\n<i>Line ${i}</i>\nসাবটাইটেল ${i}${i === 5 ? ' ' + 'long '.repeat(1500) : ''}\n`).join('\n'));
  writeFileSync(f('b.ass'), '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,20\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
    + lines.map((i) => `Dialogue: 0,0:${pad(Math.floor(i / 15))}:${pad((i * 4) % 60)}.00,0:${pad(Math.floor(i / 15))}:${pad((i * 4) % 60 + 2)}.00,Default,,0,0,0,,{\\an8}Styled, line ${i}\\Nrow`).join('\n'));
  run('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=640x360:r=10:d=600', '-f', 'lavfi', '-i', 'sine=d=600', '-i', f('a.srt'), '-i', f('b.ass'), '-map', '0', '-map', '1', '-map', '2', '-map', '3',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '50', '-c:a', 'aac', '-c:s:0', 'srt', '-c:s:1', 'ass', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=MoviesMod.org', '-metadata:s:s:1', 'language=jpn', f('ff.mkv')]);
  const merge = (out, opt) => run('mkvmerge', ['-q', '-o', f(out), '-S', f('ff.mkv'), ...opt]);
  merge('mm.mkv', ['--language', '0:eng', '--track-name', '0:Signs', '--forced-display-flag', '0:yes', f('a.srt'), '--language', '0:en-US', '--track-name', '0:Full', f('a.srt'), '--language', '0:ben', '--compression', '0:zlib', f('b.ass')]);
  merge('nocue.mkv', ['--language', '0:eng', '--cues', '0:none', f('a.srt')]);
  // Damaged and unusual files. Edits keep every byte position.
  const raw = readFileSync(f('ff.mkv')), at = (b, hex, from) => b.indexOf(Buffer.from(hex, 'hex'), from);
  const edit = (n, fn) => { const b = Buffer.from(raw); fn(b); writeFileSync(f(n), b); };
  // Index listed at the wrong place.
  edit('badpos.mkv', (b) => { const p = at(b, '53ab841c53bb6b'); b[p + 11] ^= 5; });
  // The header doesn't mention the index at all (what "Mutiny" showed on the TV).
  edit('nolist.mkv', (b) => { b[at(b, '53ab841c53bb6b') + 3] = 0x1d; });
  // Index entries point a little off.
  edit('badrel.mkv', (b) => { for (let p = b.lastIndexOf(Buffer.from('1c53bb6b', 'hex')); p < b.length - 3; p++) if (b[p] === 0xf0 && (b[p + 1] === 0x82 || b[p + 1] === 0x83)) b[p + 2] ^= 1; });
  // Written to a pipe: no index, no sizes, no duration.
  writeFileSync(f('pipe.mkv'), execFileSync('ffmpeg', ['-loglevel', 'error', '-i', f('ff.mkv'), '-map', '0', '-c', 'copy', '-f', 'matroska', '-'], { maxBuffer: 1e9 }));
  server = http.createServer((q, r) => {
    const d = readFileSync(f(path.basename(q.url)));
    if (q.method === 'HEAD') { r.writeHead(200, { 'Content-Length': d.length }).end(); return; }
    const m = /bytes=(\d+)-(\d+)/.exec(q.headers.range), a = +m[1], z = Math.min(+m[2] + 1, d.length);
    if (a >= d.length) { r.writeHead(416).end(); return; }
    stat.bytes += z - a; stat.n++; stat.size = d.length;
    r.writeHead(206, { 'Content-Length': z - a }).end(d.subarray(a, z));
  }).listen(0);
  base = await new Promise((ok) => server.on('listening', () => ok(`http://127.0.0.1:${server.address().port}/`)));
});
after(() => server.close());
const open = (n) => { stat.bytes = 0; stat.n = 0; return openMkv(base + n); };
async function show(file, track, sec) { const s = new MkvSubtitles(file, track); await s.at(sec * 1000); if (s.error) throw s.error; return [cueAt(s.cues, sec * 1000), s]; }

test('ffmpeg file: SRT and ASS, any position, little data', async () => {
  const m = await open('ff.mkv');
  assert.deepEqual(m.tracks.map((t) => [t.lang, t.codec, t.text]), [['eng', 'S_TEXT/UTF8', true], ['jpn', 'S_TEXT/ASS', true]]);
  assert.equal(trackLabel(m.tracks[0]), 'English · SRT');
  const [text, s] = await show(m, m.tracks[0], 401);
  assert.equal(text, 'Line 100\nসাবটাইটেল 100');
  assert.ok(s.indexed);
  assert.equal(cueAt(s.cues, 403000), '', 'hidden after its own duration');
  await s.at(1000);
  assert.equal(cueAt(s.cues, 1000), 'Line 0\nসাবটাইটেল 0', 'also after seeking back');
  assert.ok(cueAt(s.cues, 21000).length > 7000, 'very long line');
  assert.equal((await show(m, m.tracks[1], 241))[0], 'Styled, line 60\nrow');
  assert.ok(stat.bytes < stat.size / 2, `${stat.bytes} of ${stat.size} bytes`);
});

test('mkvmerge file: forced track skipped by default, zlib track readable', async () => {
  const m = await open('mm.mkv');
  assert.equal(m.tracks.length, 3);
  assert.equal(bestTrack(m.tracks, (l) => /^en/.test(l)).name, 'Full');
  assert.equal(trackLabel(m.tracks[0]), 'English · Signs · Forced · SRT');
  assert.equal(m.tracks[2].algo, 0);
  assert.equal((await show(m, m.tracks[1], 201))[0], 'Line 50\nসাবটাইটেল 50');
  assert.equal((await show(m, m.tracks[2], 201))[0], 'Styled, line 50\nrow');
});

test('file whose index has no subtitle entries', async () => {
  const m = await open('nocue.mkv'), [text, s] = await show(m, m.tracks[0], 301);
  assert.equal(s.indexed, false);
  assert.equal(text, 'Line 75\nসাবটাইটেল 75');
});

for (const n of ['badpos.mkv', 'nolist.mkv', 'badrel.mkv', 'pipe.mkv']) test('lines found without a good index: ' + n, async () => {
  const m = await open(n);
  assert.equal(m.tracks.length, 2);
  const s = new MkvSubtitles(m, m.tracks[0]);
  for (const sec of [1, 45, 401, 441, 205, 593]) { // playing on, jumping ahead and back
    for (let i = 0; i < 4; i++) { await s.at(sec * 1000); if (s.error) throw s.error; }
    const k = Math.floor(sec / 4);
    assert.equal(cueAt(s.cues, sec * 1000).split('\n')[0], sec % 4 < 2.5 ? 'Line ' + k : '', `${n} at ${sec}s`);
  }
  assert.equal(s.indexed, false);
});

test('not an MKV', async () => { writeFileSync(f('x.mkv'), Buffer.alloc(5000, 7)); assert.equal(await open('x.mkv'), null); });

test('all lines of a track at once, without reading the film', async () => {
  for (const [n, k] of [['ff.mkv', 0], ['ff.mkv', 1], ['mm.mkv', 1], ['mm.mkv', 2]]) {
    const m = await openMkv(base + n), t = new MkvSubtitles(m, m.tracks[k]), c = await t.everything();
    assert.equal(c.length, 150, n + ' ' + k); assert.equal(c[149].s, 596000); assert.match(c[7].t, /ine 7/);
  }
  const m = await openMkv(base + 'badrel.mkv'); assert.equal(await new MkvSubtitles(m, m.tracks[0]).everything(), null);
  const p = await openMkv(base + 'nocue.mkv'); assert.equal(await new MkvSubtitles(p, p.tracks[0]).everything(), null);
});
