/** CircleFTP: sections spread over servers, a dead server, newest titles, posters from the website. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setSources as setCategories, categories } from '../src/servers.js';
import { circleCategories, matchPost, pathIn, posterQuery, setCircleApi } from '../src/circle.js';
import * as catalog from '../src/catalog.js';
import * as scraper from '../src/scraper.js';
import * as search from '../src/search.js';
import * as store from '../src/store.js';

const row = (n, d, s) => `<tr><td class="fb-n"><a href="${encodeURIComponent(n.replace(/\/$/, '')) + (/\/$/.test(n) ? '/' : '')}">${n.replace('&', '&amp;')}</a></td><td class="fb-d">${d || ''}</td><td class="fb-s">${s || ''}</td></tr>`;
const T = {
  '/a/': [row('2016/'), row('2025/'), row('2026/')],
  '/a/2026/': [row('Old One (2026) 1080p WEB-DL x264/', '2026-01-02 10:00'), row('New One (2026) 1080p WEB-DL x264/', '2026-12-20 10:00')],
  '/a/2025/': [row('Middle (2025) 1080p BluRay x264/', '2025-12-30 10:00')],
  '/a/2016/': [row('2036 Nexus Dawn (2017) 1080p BluRay x264/', '2017-01-01 10:00')],
  '/a/2026/New One (2026) 1080p WEB-DL x264/': [row('New One (2026) 1080p WEB-DL x264.mkv', '2026-12-20 10:00', '1768831 KB')],
  '/b/': [row('(1995) & Before/'), row('2005/')],
  '/b/2005/': [row('Syriana (2005) 1080p BrRip x264/', '2020-01-01 10:00')],
  '/b/(1995) & Before/': [row('1941 (1979) 1080p BluRay x264/', '2020-01-01 10:00')],
  '/t1/': [row('1923 (TV Series 2022-2023)/', '2026-05-01 10:00')],
  '/t2/': [row('24 (TV Series 2001–2010)/', '2020-05-01 10:00')],
  '/t1/1923 (TV Series 2022-2023)/': [row('Season 1 720p/'), row('Season 1 1080p/'), row('Season 2 1080p/')],
};
const posts = [
  { title: 'New One (2020) 1080p', name: 'New One', year: '2020', imageSm: 'wrong.jpeg' },
  { title: 'New One (2026) 1080p WEB-DL x264', name: 'New One', year: '2026', imageSm: 'new.jpeg' },
  { title: '1923 (TV Series 2022-2025)', name: '1923', year: '2022', imageSm: 's1923.jpeg' },
];
let server, B, asked = [];
before(async () => {
  server = http.createServer((q, r) => {
    const p = decodeURIComponent(q.url);
    if (p.startsWith('/api/posts')) { asked.push(p); const k = /searchTerm=(.*)$/.exec(p)[1].toLowerCase(); r.end(JSON.stringify({ posts: posts.filter((x) => x.title.toLowerCase().includes(k)) })); return; }
    if (!T[p]) { r.writeHead(404).end(); return; }
    r.end('<table>' + T[p].join('') + '</table>');
  }).listen(0);
  await new Promise((ok) => server.on('listening', ok));
  B = 'http://127.0.0.1:' + server.address().port;
  setCategories([
    { id: 'c-m', name: 'Movies · Circle', roots: [B + '/a/', B + '/b/', 'http://127.0.0.1:9/dead/'], years: true, circle: true, url: 'http://circle.merged/c-m/' },
    { id: 'c-t', name: 'TV · Circle', roots: [B + '/t1/', B + '/t2/'], isSeries: true, circle: true, url: 'http://circle.merged/c-t/' },
  ]);
  setCircleApi(B);
});
after(() => server.close());

test('one category over several servers, one of them down', async () => {
  const g = await catalog.loadFolder(categories[0].url, 'Movies · Circle');
  assert.equal(g.kind, 'grid');
  assert.deepEqual(g.items.map((i) => i.title), ['2026', '2025', '2016', '2005', '(1995) & Before']);
  const t0 = Date.now();
  scraper.forgetMemory();
  await scraper.list(categories[0].url);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal((await catalog.loadFolder(categories[0].url, 'x', null, true)).items.length, 5, 'saved copy');
});

test('newest titles come first on Home', async () => {
  assert.deepEqual((await catalog.categoryRow(categories[0])).map((i) => i.title.slice(0, 7)), ['New One', 'Old One', 'Middle ', '2036 Ne']);
  assert.deepEqual((await catalog.categoryRow(categories[1])).map((i) => i.title.slice(0, 4)), ['1923', '24 (']);
});

test('titles that start with a year are titles, not year folders', async () => {
  const s = await catalog.loadFolder(B + '/t1/' + encodeURIComponent('1923 (TV Series 2022-2023)') + '/', '1923 (TV Series 2022-2023)');
  assert.equal(s.kind, 'title');
  assert.equal(s.seasons.length, 3);
  await search.rebuild();
  const has = (q) => search.search(q).map((i) => i.title);
  assert.ok(has('1923').length && has('1941').length && has('nexus dawn').length);
  assert.ok(!search.search('2016').some((i) => i.title === '2016'));
  assert.equal(search.search('1923')[0].isSeries, true);
});

test('posters: right year, series from a season, years show their newest title', async () => {
  const f = B + '/a/2026/' + encodeURIComponent('New One (2026) 1080p WEB-DL x264') + '/';
  assert.equal(await catalog.posterFor(f), B + '/uploads/new.jpeg');
  assert.equal(await catalog.posterFor(f + 'New%20One.mkv'), B + '/uploads/new.jpeg');
  assert.equal(await catalog.posterFor(B + '/a/2026/'), B + '/uploads/new.jpeg');
  assert.equal(await catalog.posterFor(B + '/t1/' + encodeURIComponent('1923 (TV Series 2022-2023)') + '/Season%201%20720p/'), B + '/uploads/s1923.jpeg');
  assert.equal(await catalog.posterFor(B + '/a/2025/' + encodeURIComponent('Middle (2025) 1080p BluRay x264') + '/'), null);
  const n = asked.length;
  await catalog.posterFor(B + '/a/2025/' + encodeURIComponent('Middle (2025) 1080p BluRay x264') + '/');
  assert.equal(asked.length, n, 'a miss is remembered');
});

test('names as they appear on the servers', () => {
  assert.equal(posterQuery('Liar TV Series (2017– )'), 'Liar');
  assert.equal(posterQuery('Kaiju No. 8 (TV Series 2024-) Anime'), 'Kaiju No. 8');
  assert.equal(posterQuery('Battle.Ground.625.2005.1080p.BluRay.x264-[YTS.AM]'), 'Battle Ground 625');
  const w = [{ title: 'WWE Monday Night Raw 2020-02-24 HDTV', name: 'WWE Monday Night Raw', imageSm: 'x' }];
  assert.ok(matchPost(w, 'WWE Monday Night Raw 2026 08 10 1080p HDTV x264', true));
  assert.equal(matchPost(w, 'WWE Monday Night Raw 2026 08 10 1080p HDTV x264', false), null);
  assert.equal(circleCategories.length, 16);
  assert.equal(new Set(circleCategories.map((c) => c.id)).size, 16);
  assert.deepEqual(pathIn(circleCategories[0], 'http://index.circleftp.net/FILE/English%20Movies/2005/X/'), ['2005', 'X']);
});
