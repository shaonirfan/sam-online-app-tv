import test from 'node:test';
import assert from 'node:assert/strict';
import * as natural from '../src/natural.js';
import { episodes, loadFolder, sameOn, siblingsPlan, versionsOf } from '../src/catalog.js';
import { serverName, titleFolder } from '../src/servers.js';

const link = (u) => [{ source: 'ebox', source_label: 'Server - 2', quality: '1080p', direct_playback_url: u, media: { container: 'mp4' }, subtitles: [{ label: 'English', language: 'en', url: '/s/1' }] }];
const film = { id: 7, media_type: 'movie', title: 'Rebel: Part 2/3?', year: 2024, poster_url: 'http://img/p.jpg' }, show = { id: 8, media_type: 'series', title: 'Friends', year: 1994, poster_url: 'http://img/f.jpg' };
let signed = true, last = null, answer = null;
natural.setTransport(async ({ path, body }) => {
  last = { path, body };
  const ok = (o) => ({ status: 200, data: JSON.stringify(o) }), u = (x) => link(signed ? x : '');
  if (answer) return answer;
  if (/browse/.test(path)) { const s = /type=series/.test(path); return ok({ items: [s ? show : film], count: 1 }); }
  if (/play\/movie\/7/.test(path)) return ok({ item: film, streams: u('/vod/a.mp4') });
  if (/play\/series\/8/.test(path)) return ok({ item: show, seasons: [1, 2, 10].map((s) => ({ season: s, episodes: [1, 2, 3].map((e) => ({ season: s, episode: e, streams: u('/vod/' + s + '-' + e + '.mp4') })) })) });
  if (/streams\/movie/.test(path)) return ok({ streams: u('/vod/fresh.mp4') });
  if (/streams\/episode/.test(path)) return ok({ streams: [] });
  return { status: 404, data: '{"error":"not_found"}' };
}, 'https://site');

test('a film opens as a folder with one video, whatever is in its name', async () => {
  const [m] = await natural.search('rebel'), c = await loadFolder(m.url, m.title, m.poster);
  assert.equal(c.kind, 'title'); assert.equal(c.isSeries, false); assert.equal(c.files.length, 1); assert.equal(c.item.poster, 'http://img/p.jpg'); assert.equal(serverName(m.url), 'Natural BD');
  const p = await siblingsPlan(c.files[0].url);
  assert.equal(p.queue.length, 1); assert.equal(p.queue[0].parentUrl, m.url); assert.equal(titleFolder(c.files[0].url), m.url);
  const s = await natural.streams(c.files[0].url);
  assert.deepEqual(last.body, { title: film.title, year: 2024, catalog_item_id: 7, refresh: false });
  assert.equal(s[0].url, 'https://site/vod/fresh.mp4'); assert.equal(s[0].label, 'Server 2'); assert.deepEqual(s[0].subs, [{ url: 'https://site/s/1', lang: 'en', label: 'English' }]);
});
test('a series has seasons and episodes, and the whole playlist gets links', async () => {
  const s = (await natural.search('friends'))[1], c = await loadFolder(s.url, s.title);
  assert.deepEqual(c.seasons.map((x) => x.name), ['Season 1', 'Season 2', 'Season 10']);
  const eps = await episodes(c.seasons[1]);
  assert.deepEqual(eps.map((e) => e.title), ['S02 · E01', 'S02 · E02', 'S02 · E03']);
  const p = await siblingsPlan(eps[1].url, 'Friends');
  assert.equal(p.index, 1); assert.equal(p.queue[0].parentUrl, s.url);
  assert.deepEqual(await natural.realUrls(p.queue.map((q) => q.url)), ['https://site/vod/2-1.mp4', 'https://site/vod/2-2.mp4', 'https://site/vod/2-3.mp4']);
});
test('the same episode is found from a copy on another server', async () => {
  const other = 'http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/F/Friends%20%28TV%20Series%201994-2004%29/';
  assert.equal(await natural.find('Friends (TV Series 1994-2004) 1080p', true), true);
  const v = versionsOf(other, 'Friends (TV Series 1994-2004) 1080p');
  assert.deepEqual(v.map((x) => x.server), ['DHAKA-FLIX', 'Natural BD']);
  const r = await sameOn(v[1], { url: other + 'Season%202/Friends.S02E03.mkv' }, 2);
  assert.equal(r.index, 2); assert.match(r.queue[2].url, /Friends%20S02E03\.mp4$/);
  assert.equal(await natural.find('Friends (1995)', true), false);
});
test('says what is missing: a sign-in, the line, the site', async () => {
  const url = 'http://natural.sam/movie/7/x/x.mp4', code = (c) => (e) => e.code === c;
  signed = false; natural.forget(); await assert.rejects(natural.streams(url), code('SIGNIN')); signed = true; natural.forget();
  answer = { status: 403, data: '{"error":"network_not_allowed"}' }; await assert.rejects(natural.browse('movie', {}), code('NETWORK'));
  answer = { status: 502, data: '<html>' }; await assert.rejects(natural.browse('movie', {}), code('DOWN'));
  answer = { status: 401, data: '{}' }; assert.equal(await natural.account(), null);
  answer = null;
});
test('signing in: a cookie sign-in is asked for, and a code is never followed by another one', async () => {
  let me = 401, poll = 202;
  natural.setTransport(async ({ path, body }) => {
    last = { path, body };
    if (/start/.test(path)) return poll === 429 ? { status: 429, data: '{"error":"too_many_requests"}' } : { status: 200, data: '{"code":"123456","poll_id":"p","expires_in":600,"interval":3}' };
    if (/poll/.test(path)) return { status: poll, data: '{"token":"x"}' };
    return { status: me, data: me === 200 ? '{"user":{"display_name":"A"}}' : '{"error":"unauthorized"}' };
  }, 'https://site');
  const s = await natural.startSignIn('TV');
  assert.deepEqual(last.body, { name: 'TV', web: true }); assert.equal(await s.poll(), 'waiting');
  poll = 200; await assert.rejects(s.poll(), (e) => e.code === 'LOST' && /token/.test(e.message));
  me = 200; assert.equal(await s.poll(), 'done');
  poll = 404; assert.equal(await s.poll(), 'expired');
  poll = 429; await assert.rejects(natural.startSignIn('TV'), (e) => e.code === 'WAIT');
});
test('channels: what is on, no doubles, and a link of their own', async () => {
  const at = (m) => new Date(Date.now() + m * 60000).toISOString(), c = (n, x) => Object.assign({ stream_name: n, display_title: n, health_state: 'healthy', logo: { url: '/l.png' }, group_name: 'G' }, x);
  natural.setTransport(async ({ path, body }) => {
    last = { path, body };
    if (/channels/.test(path)) return { status: 200, data: JSON.stringify({ channels: [c('A b', { now: { title: 'LIVE - One; x', start: at(-60), stop: at(-1) }, next: { title: 'Two:', start: at(-1), stop: at(30) } }), c('A b'), c('Off', { health_state: 'offline' })] }) };
    return /Gone/.test(path) ? { status: 409, data: '{}' } : { status: 200, data: '{"playlist_url":"/hls/x.m3u8?vt=1"}' };
  }, 'https://site');
  const l = (await natural.channels(true)).channels;
  assert.equal(l.length, 1); assert.equal(l[0].poster, 'https://site/l.png'); assert.equal(l[0].now.title, 'One'); assert.equal(natural.onNow(l[0]).title, 'Two');
  assert.equal(serverName(l[0].url), 'Natural BD'); assert.equal((await natural.streams(l[0].url))[0].url, 'https://site/hls/x.m3u8?vt=1');
  assert.deepEqual(last, { path: '/api/v1/livetv/play/A%20b', body: null });
  await assert.rejects(natural.streams('http://natural.sam/live/Gone'), /off the air/);
});
