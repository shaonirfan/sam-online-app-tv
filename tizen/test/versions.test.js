/** DHAKA-FLIX and CircleFTP as one library: merged shelves, one entry per title, switching copies. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { categories, setSources } from '../src/servers.js';
import * as catalog from '../src/catalog.js';
import * as search from '../src/search.js';
import * as store from '../src/store.js';
import { shelfOf, versionLabel, versionsOf } from '../src/versions.js';
import { titleKey } from '../src/names.js';

const row = (n, d) => `<tr><td><a href="${encodeURIComponent(n.replace(/\/$/, '')) + (/\/$/.test(n) ? '/' : '')}">${n.replace('&', '&amp;')}</a></td><td>${d || ''}</td><td></td></tr>`;
const dirs = {
  '/d/': ['(2024) 1080p/', '(1995) & Before/'], '/d/(2024) 1080p/': ['Dune Part Two (2024) 1080p/', 'Only Dhaka (2024) 720p/'], '/d/(1995) & Before/': [],
  '/d/(2024) 1080p/Dune Part Two (2024) 1080p/': ['poster.jpg', 'Dune.Part.Two.2024.mkv'],
  '/c/': ['2024/', '2023/'], '/c/2024/': ['Dune.Part.Two.2024.2160p.WEB-DL.x265/', 'Only Circle (2024) 1080p WEB-DL x264/'], '/c/2023/': ['Older (2023) 1080p BluRay x264/'],
  '/c/2024/Dune.Part.Two.2024.2160p.WEB-DL.x265/': ['Dune.Part.Two.2024.2160p.mkv'],
  '/ds/': ['TV Series ★ A — L/', 'TV Series ★ M — Z/'], '/ds/TV Series ★ M — Z/': [],
  '/ds/TV Series ★ A — L/': ['Breaking Bad (TV Series 2008–2013) 720p/', 'Dark (2017)/'],
  '/ds/TV Series ★ A — L/Breaking Bad (TV Series 2008–2013) 720p/': ['Season 1/', 'Season 2/'],
  '/ds/TV Series ★ A — L/Breaking Bad (TV Series 2008–2013) 720p/Season 1/': ['Breaking.Bad.S01E01.mkv', 'Breaking.Bad.S01E02.mkv'],
  '/ds/TV Series ★ A — L/Breaking Bad (TV Series 2008–2013) 720p/Season 2/': ['Breaking.Bad.S02E01.mkv', 'Breaking.Bad.S02E02.mkv'],
  '/cs/': ['Breaking Bad TV Series (2008-2014)/', 'Kaiju (TV Series 2024-)/'],
  '/cs/Breaking Bad TV Series (2008-2014)/': ['Season 1 1080p/', 'Season 2 1080p/'],
  '/cs/Breaking Bad TV Series (2008-2014)/Season 2 1080p/': ['bb.s02e02.1080p.mkv'],
  '/cs/Breaking Bad TV Series (2008-2014)/Season 1 1080p/': ['bb.s01e01.1080p.mkv'],
};
let server, B;
before(async () => {
  server = http.createServer((q, r) => { const p = decodeURIComponent(q.url); if (dirs[p]) r.end('<table>' + dirs[p].map((n) => row(n, '2026-05-01 10:00')).join('') + '</table>'); else r.writeHead(404).end(); }).listen(0);
  await new Promise((ok) => server.on('listening', ok));
  B = 'http://127.0.0.1:' + server.address().port;
  const c = (id, name, p, o) => Object.assign({ id, name, url: B + p, roots: [B + p], circle: true }, o);
  setSources([{ id: 'english', name: 'English Movies', url: B + '/d/' }, { id: 'series', name: 'TV & Web Series', url: B + '/ds/', isSeries: true },
    c('c-english', 'English Movies · Circle', '/c/', { years: true }), c('c-series', 'TV Series · Circle', '/cs/', { isSeries: true }), c('c-docu', 'Documentary · Circle', '/dead/')]);
});
after(() => server.close());

test('the same kind of section is one category; the rest stand alone', () => {
  assert.deepEqual(categories.map((c) => [c.id, c.name, c.members.length]), [['english', 'English Movies', 2], ['series', 'TV & Web Series', 2], ['c-docu', 'Documentary', 1]]);
});

test('title keys agree across naming styles', () => {
  assert.equal(titleKey('Dune.Part.Two.2024.1080p.WEB-DL.x265'), titleKey('Dune Part Two (2024) 720p [Dual Audio]'));
  assert.equal(titleKey('1923 (TV Series 2022-2023)'), titleKey('1923 (TV Series 2022–2025) [Dual Audio] [Hin+Eng]'));
  assert.equal(titleKey('Liar TV Series (2017– )'), titleKey('Liar (TV Series 2017-)'));
  assert.equal(titleKey('2012 (2009) 1080p'), titleKey('2012 (2009) BluRay 720p'));
  assert.notEqual(titleKey('Luca (2019) Malayalam'), titleKey('Luca (2021) 1080p'));
  assert.equal(titleKey('WALL·E (2008) 1080p BluRay [Dual Audio]'), titleKey('Wall-E (2008) 720p (Dual Audio)'));
  assert.equal(titleKey('No Year Here'), null);
  assert.deepEqual(['(2024) 1080p', '2024', '(1995) & Before', '1994& Before', '2012 (2009) 1080p', '1917 One Year (2017)', 'Arabic'].map(shelfOf), ['2024', '2024', '1995 & Before', '1994 & Before', null, null, null]);
});

test('movies: years merged, a common film appears once', async () => {
  const top = await catalog.loadFolder(categories[0].url, 'English Movies');
  assert.deepEqual(top.items.map((i) => i.title), ['2024', '2023', '1995 & Before']);
  const y = await catalog.loadFolder(top.items[0].url, '2024');
  assert.deepEqual(y.items.map((i) => i.title.slice(0, 11)), ['Dune Part T', 'Only Circle', 'Only Dhaka ']);
  assert.match(y.items[0].url, /\/d\//, 'the DHAKA-FLIX copy leads');
  const v = versionsOf(y.items[0].url, y.items[0].title);
  assert.deepEqual(v.map((x) => x.label), ['DHAKA-FLIX · 1080p', 'CircleFTP · 2160p WEB-DL']);
  assert.equal(versionsOf(y.items[1].url, y.items[1].title).length, 1);
  assert.equal(top.items[1].url.indexOf('http://sam.merged/'), 0);
});

test('series: letter folders opened, one flat merged list', async () => {
  const g = await catalog.loadFolder(categories[1].url, 'TV & Web Series');
  assert.deepEqual(g.items.map((i) => i.title.slice(0, 5)), ['Kaiju', 'Dark ', 'Break']);
});

test('home row and search show common titles once', async () => {
  const r = await catalog.categoryRow(categories[0]);
  assert.equal(r.filter((i) => /dune/i.test(i.title)).length, 1);
  await search.rebuild();
  const s = search.search('dune');
  assert.equal(s.length, 1);
  assert.ok(s[0].both && /\/d\//.test(s[0].url));
  assert.equal(s[0].subtitle, 'English Movies');
  assert.equal(search.search('breaking bad').length, 1);
});

test('the playing episode is found in the other copy', async () => {
  const [a, b] = versionsOf(B + '/ds/' + encodeURIComponent('TV Series ★ A — L') + '/' + encodeURIComponent('Breaking Bad (TV Series 2008–2013) 720p') + '/', 'Breaking Bad (TV Series 2008–2013) 720p');
  assert.equal(b.server, 'CircleFTP');
  const s2 = a.url + 'Season%202/Breaking.Bad.S02E02.mkv';
  const r = await catalog.sameOn(b, { url: s2 }, 1);
  assert.match(r.queue[r.index].url, /bb\.s02e02/);
  await assert.rejects(catalog.sameOn(b, { url: a.url + 'Season%201/Breaking.Bad.S01E02.mkv' }, 1), /isn't on CircleFTP/);
  const back = await catalog.sameOn(a, r.queue[0], 0);
  assert.match(back.queue[back.index].url, /S02E02/);
  // Progress made on one server counts for the title.
  store.saveProgress({ url: r.queue[0].url, title: 'x', seriesTitle: 'Breaking Bad', parentUrl: b.url, pos: 500000, dur: 2500000, at: Date.now() });
  const p = await catalog.resolvePlay({ url: a.url, title: a.title });
  assert.match(p.queue[p.index].url, /bb\.s02e02/);
  assert.equal(p.start, 500000);
});

test('labels', () => {
  assert.equal(versionLabel('ENE Repeat (2026) 1080p WEB-DL [Dual Audio] [Hindi+Telugu] x264', B + '/c/'), 'CircleFTP · 1080p WEB-DL · Hindi+Telugu');
  assert.equal(versionLabel('Mutiny (2026) 720p [Dual Audio]', B + '/d/'), 'DHAKA-FLIX · 720p · Dual Audio');
});
