/**
 * Data layer against the fake DHAKA-FLIX tree and the mock OpenSubtitles API (both started here).
 * Run: npm test
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setSources as setCategories, categories } from '../src/servers.js';
import { circleCategories } from '../src/circle.js';
import * as scraper from '../src/scraper.js';
import * as catalog from '../src/catalog.js';
import * as search from '../src/search.js';
import * as subs from '../src/subtitles.js';
import * as os from '../src/opensubtitles.js';
import * as store from '../src/store.js';
import { displayTitle, year, episodeLabel, naturalCompare } from '../src/names.js';
import { trackLabel, disambiguate, language } from '../src/tracks.js';

const tools = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../tools');
const B = 'http://127.0.0.1:8775', M = 'http://127.0.0.1:8776', procs = [];
const EN = B + '/DHAKA-FLIX-7/English%20Movies/', TV = B + '/DHAKA-FLIX-12/TV-WEB-Series/', AN = B + '/DHAKA-FLIX-10/Anime%20%26%20Cartoon%20TV%20Series/';
const GROUP = TV + 'TV%20Series%20%E2%98%85%20A%20%E2%80%94%20L/';

before(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'flix'));
  execFileSync('python3', [path.join(tools, 'make_fakeflix.py'), dir]);
  procs.push(spawn('python3', ['-m', 'http.server', '8775', '--bind', '127.0.0.1'], { cwd: dir, stdio: 'ignore' }));
  procs.push(spawn('python3', [path.join(tools, 'mock_opensubtitles.py'), '8776'], { stdio: 'ignore' }));
  for (const u of [B, M]) for (let i = 0; i < 50; i++) { try { await fetch(u); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  setCategories([
    { id: 'english', name: 'English Movies', url: EN },
    { id: 'series', name: 'TV & Web Series', url: TV, isSeries: true },
    { id: 'anime', name: 'Anime & Cartoon', url: AN, isSeries: true },
  ]);
});
after(() => procs.forEach((p) => p.kill()));

test('titles, years and episode labels', () => {
  assert.equal(displayTitle('Dune.Part.Two.2024.1080p.WEB-DL.x265.mkv'), 'Dune Part Two');
  assert.equal(displayTitle('Breaking Bad (TV Series 2008–2013) 720p'), 'Breaking Bad');
  assert.equal(displayTitle('089. Oppenheimer (2023) 1080p'), 'Oppenheimer');
  assert.equal(displayTitle('(2024) 1080p'), '(2024)');
  assert.equal(displayTitle('1923 (TV Series 2022– ) 1080p'), '1923');
  assert.equal(year('Dune Part Two (2024) 1080p'), '2024');
  assert.equal(year('2012 (2009)'), '2009');
  assert.equal(episodeLabel('Show.S02E05.mkv', 1), 'S02 · E05');
  assert.ok(naturalCompare('Episode 2', 'Episode 10') < 0);
});

test('h5ai page: no parent, asset or sort links; dates read', async () => {
  const e = await scraper.list(EN);
  assert.deepEqual(e.map((x) => x.name), ['(2023) 1080p', '(2024) 1080p']);
  assert.equal(new Date(e[1].date).getFullYear(), 2024);
});

test('autoindex sizes and shortened names', () => {
  const e = scraper.parseListing('<pre><a href="../">../</a>\n<a href="A%20Very%20Long%20Movie%202020.mkv">A Very Long Mov..&gt;</a> 12-Mar-2021 10:22  1.4G\n<a href="b.srt">b.srt</a> 2021-03-12 10:22 454750K</pre>', 'http://h/x/');
  assert.equal(e[0].name, 'A Very Long Movie 2020.mkv');
  assert.equal(e[0].size, '1.40 GB');
  assert.equal(new Date(e[0].date).getMonth(), 2);
  assert.equal(e[1].size, '444 MB');
});

test('folders are told apart: grid, movie, series', async () => {
  const grid = await catalog.loadFolder(EN + '%282024%29%201080p/', '(2024) 1080p');
  assert.equal(grid.kind, 'grid'); // despite "Kill Part 1" inside
  assert.equal(grid.items.length, 3);
  const movie = await catalog.loadFolder(EN + '%282024%29%201080p/Dune%20Part%20Two%20%282024%29%201080p/', 'Dune Part Two (2024) 1080p');
  assert.equal(movie.isSeries, false);
  assert.match(movie.item.poster, /poster\.jpg$/);
  const letters = await catalog.loadFolder(GROUP, 'TV Series ★ A — L');
  assert.equal(letters.kind, 'grid');
  const bb = letters.items.filter((i) => /^Breaking/.test(i.title))[0];
  const series = await catalog.loadFolder(bb.url, bb.title);
  assert.deepEqual(series.seasons.map((s) => s.name), ['Season 1', 'Season 2']);
  assert.equal((await catalog.episodes(series.seasons[0])).pop().title, 'S01 · E10');
  const flat = await catalog.loadFolder(AN + 'Frieren%20%282023%29/', 'Frieren (2023)');
  assert.deepEqual(flat.files.map((f) => f.title), ['Episode 1', 'Episode 2', 'Episode 3', 'Episode 10', 'Episode 11']);
});

test('home rows reach titles at every nesting level', async () => {
  const names = async (c) => (await catalog.categoryRow(c)).map((i) => displayTitle(i.title));
  const movies = await names(categories[0]);
  ['Dune Part Two', 'Inside Out 2', 'Kill Part 1', 'Oppenheimer'].forEach((n) => assert.ok(movies.includes(n), n));
  assert.deepEqual((await names(categories[1])).sort(), ['Breaking Bad', 'Dark', 'Friends']);
});

test('search ranks Friends first and suggests while typing', async () => {
  await search.rebuild();
  assert.ok(search.state.ready);
  const r = search.search('friends');
  assert.deepEqual(r.slice(0, 3).map((i) => displayTitle(i.title)), ['Friends', 'Friends with Benefits', 'Friendsgiving']);
  assert.ok(r[0].isSeries);
  const s = search.suggestions('fri', search.search('fri'));
  ['Friends', 'Frieren'].forEach((n) => assert.ok(s.includes(n), n));
});

test('saved listings work with the server gone', async () => {
  const dead = 'http://127.0.0.1:9/x/';
  await assert.rejects(scraper.list(dead));
  await store.idbSet('listings', dead, { at: 1, entries: [{ name: 'Saved', url: dead + 'Saved/', type: 'folder', order: 0 }] });
  assert.equal((await scraper.list(dead))[0].name, 'Saved');
  scraper.forgetMemory();
  assert.equal((await catalog.loadFolder(GROUP, 'TV Series ★ A — L', null, true)).kind, 'grid');
});

test('resume: next play continues the unfinished episode', async () => {
  const bb = (await catalog.loadFolder(GROUP, 'TV Series ★ A — L')).items.filter((i) => /^Breaking/.test(i.title))[0];
  const first = await catalog.resolvePlay(bb);
  assert.equal(first.queue.length, 10);
  assert.equal(first.start, 0);
  const q = first.queue[3];
  store.saveProgress({ url: q.url, title: q.title, seriesTitle: q.seriesTitle, parentUrl: q.parentUrl, pos: 600000, dur: 2400000, at: Date.now() });
  const again = await catalog.resolvePlay(bb);
  assert.equal(again.index, 3);
  assert.equal(again.start, 600000);
  assert.equal(again.queue[3].parentUrl, q.parentUrl);
  assert.equal(store.continueWatching().length, 1);
});

test('subtitles: found, decoded, parsed', async () => {
  const dune = await subs.findSubtitles(EN + '%282024%29%201080p/Dune%20Part%20Two%20%282024%29%201080p/Dune.Part.Two.2024.1080p.WEB-DL.x265.mkv');
  assert.equal(dune.length, 1);
  const dark = GROUP + 'Dark%20%282017%29/Dark%20S01%201080p/';
  assert.equal((await subs.findSubtitles(dark + 'Dark.S01E01.mkv'))[0].lang, 'en');
  assert.equal((await subs.findSubtitles(dark + 'Dark.S01E02.mkv')).length, 0);
  const srt = subs.parseSubtitle('\uFEFF1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Hi</i> &amp; bye\r\nline 2\r\n\r\n2\r\n01:00:00,250 --> 01:00:02,000\r\nEnd');
  assert.equal(srt.length, 2);
  assert.equal(subs.cueAt(srt, 2000), 'Hi & bye\nline 2');
  assert.equal(subs.cueAt(srt, 3600), '');
  assert.equal(subs.cueAt(srt, 3601000), 'End');
  const vtt = subs.parseSubtitle('WEBVTT\n\n00:01.500 --> 00:02.000 align:start\nShort');
  assert.equal(vtt[0].s, 1500);
  const ass = subs.parseSubtitle('[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\an8}One, two\\Nthree\nDialogue: 0,0:00:01.50,0:00:03.00,D,,0,0,0,,{\\p1}m 0 0 l 1 1');
  assert.deepEqual(ass, [{ s: 1500, e: 3000, t: 'One, two\nthree' }]);
});

test('fingerprint matches a 64-bit reference', () => {
  const b = new Uint8Array(300000).map((_, i) => (i * 7 + 3) % 256);
  const head = b.slice(0, 65536).buffer, tail = b.slice(300000 - 65536).buffer;
  let ref = 300000n;
  [head, tail].forEach((x) => new BigUint64Array(x).forEach((v) => { ref = (ref + v) & 0xffffffffffffffffn; }));
  assert.equal(os.hashOf(300000, head, tail), ref.toString(16).padStart(16, '0'));
});

test('OpenSubtitles: search, login, download, limits', async () => {
  assert.deepEqual(os.queryFrom('http://x/Breaking.Bad.S01E05.720p.mkv', 'Breaking Bad'), { title: 'Breaking Bad', year: null, season: 1, episode: 5 });
  assert.deepEqual(os.queryFrom('http://x/Oppenheimer.2023.1080p.mkv', ''), { title: 'Oppenheimer', year: 2023, season: null, episode: null });
  await assert.rejects(os.searchOnline(M + '/video.mkv', 'The Movie'), /set up/);
  os.configure({ key: 'testkey123', base: M + '/api/v1' });
  const r = await os.searchOnline(M + '/video.mkv', 'The Movie');
  assert.ok(r[0].exact, 'exact file match first');
  assert.ok(r.every((s) => s.lang === 'en'));
  await assert.rejects(os.downloadOnline(r[0], 'v'), /Log in/);
  await assert.rejects(os.login('user', 'wrong'), /Wrong/);
  store.setSetting('osUser', 'user'); store.setSetting('osPass', 'pass');
  const d = await os.downloadOnline(r[0], 'v');
  assert.equal(d.remaining, 19);
  assert.match(d.saved.text, /Café is open/);
  assert.equal((await os.cachedOnline('v')).offset, 0);
  await assert.rejects(os.downloadOnline({ id: 999 }, 'v'), (e) => e.quota);
});

// The mock answers as the real API did: 50 subtitles of "Project Hail Mary", none of the film asked for.
test('OpenSubtitles: a famous namesake does not win', async () => {
  const H = 'x/Hail%20Mary%20(2026)%201080p%20WEB-DL%20[Dual%20Audio]%20[Hindi+Malayalam]%20x264.mkv', names = (l) => l.map((s) => s.release);
  os.configure({ key: 'testkey123', base: M + '/api/v1' });
  assert.deepEqual(names(await os.searchOnline(H, 'Hail Mary (2026)')), ['Hail Mary 2026 AAC WEB-DL h264 Esub Runtime 2:29:48']);
  assert.deepEqual(names(await os.searchOnline('x/Something.Else.mkv', '', 'Hail Mary 2026')), ['Hail Mary 2026 AAC WEB-DL h264 Esub Runtime 2:29:48']);
  const none = await os.searchOnline('x/Nail.Mary.2026.1080p.mkv', '');
  assert.ok(none.length && none.every((s) => s.other === 'Project Hail Mary (2026)'));
  assert.deepEqual(names(await os.searchOnline('x/Breaking.Bad.S01E05.720p.mkv', 'Breaking Bad')), ['Breaking.Bad.S01E05', 'Breaking.Bad.S01E05.forced']);
  const q = { title: 'Hail Mary', year: 2026 };
  assert.deepEqual([[['hail mary'], [], 2025], [['Hail Mary'], [], 2017], [['The Hail Mary'], [], 2026], [['Je vous salue'], ['Hail Mary'], 2026]].map((a) => os.titleScore(q, ...a)), [2, 0, 1, 1]);
  assert.equal(os.plainTitle('WALL·E'), os.plainTitle('Wall-E')); assert.equal(os.plainTitle('Amélie'), 'amelie');
});

test('track names like a desktop player', () => {
  assert.equal(trackLabel({ type: 'TEXT', lang: 'eng', name: 'MoviesMod.org', codec: 'ASS' }), 'English · ASS');
  assert.equal(trackLabel({ type: 'TEXT', lang: 'eng', name: 'Full Subtitles', codec: 'SRT' }), 'English · Full Subtitles · SRT');
  assert.equal(trackLabel({ type: 'AUDIO', lang: 'jpn', channels: 6, codec: 'EAC3' }), 'Japanese · 5.1 · Dolby Digital+');
  assert.equal(trackLabel({ type: 'AUDIO', lang: 'notSet', channels: 2, codec: 'AACL' }), 'Stereo · AAC');
  assert.equal(trackLabel({ type: 'TEXT', lang: 'eng', name: 'HDHub4u.Ag', codec: 'S_TEXT/UTF8' }), 'English · SRT');
  assert.equal(language('und'), null);
  assert.deepEqual(disambiguate(['a', 'a', 'b', 'a']), ['a', 'a (2)', 'b', 'a (3)']);
});

test('sections are identical to the Android app', () => {
  const kt = (f) => readFileSync(path.join(tools, '../app/src/main/java/com/shaonirfan/samonline/tv/data/remote', f), 'utf8');
  const js = readFileSync(path.join(tools, '../tizen/src/servers.js'), 'utf8'), urls = (s) => s.match(/http:\/\/172[^"']+/g);
  assert.equal(urls(js).length, 9);
  assert.deepEqual(urls(js), urls(kt('Servers.kt')));
  // CircleFTP: same ids, names, servers and folders in the same order.
  const consts = { TV: '', DUB: '', ANIME: '', SOUTH: '', EN: '' }, circle = kt('CircleFtp.kt');
  Object.keys(consts).forEach((k) => { consts[k] = new RegExp('const val ' + k + ' = "([^"]+)"').exec(circle)[1]; });
  const val = (x) => x.replace(/^"|"$/g, '').replace(/^([A-Z]+)$/, (m) => consts[m]).replace(/\$([A-Z]+)/g, (m, k) => consts[k]);
  const theirs = circle.split('\n').filter((l) => /^\s+cat\("c-/.test(l)).map((l) => ({
    id: /cat\("([^"]+)", "([^"]+)"/.exec(l)[1], name: /cat\("([^"]+)", "([^"]+)"/.exec(l)[2],
    roots: [...l.matchAll(/f\("(\w+)", ("[^"]+"|[A-Z]+)\)/g)].map((m) => `http://${m[1]}.circleftp.net/FILE/${val(m[2])}/`),
    years: /years = true/.test(l), series: /series = true/.test(l), anyYear: /anyYear = true/.test(l),
  }));
  assert.deepEqual(circleCategories.map((c) => ({ id: c.id, name: c.name, roots: c.roots, years: !!c.years, series: !!c.isSeries, anyYear: !!c.anyYear })), theirs);
});
