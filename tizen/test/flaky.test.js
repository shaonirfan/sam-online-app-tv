/** A server that drops a connection now and then, as on a busy evening. */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setSources } from '../src/servers.js';
import * as scraper from '../src/scraper.js';
import * as catalog from '../src/catalog.js';

let server, B, drop = 0, asked = 0;
before(async () => {
  server = http.createServer((q, r) => { asked++; if (drop > 0) { drop--; q.socket.destroy(); return; } r.end('<table><tr><td><a href="Movie%20(2024).mkv">Movie (2024).mkv</a></td><td>2026-01-01 10:00</td><td>1 GB</td></tr></table>'); }).listen(0);
  await new Promise((ok) => server.on('listening', ok));
  B = 'http://127.0.0.1:' + server.address().port;
  setSources([{ id: 'x', name: 'X', url: B + '/x/' }]);
});
after(() => server.close());

test('one dropped background request does not block the server', async () => {
  drop = 1;
  await assert.rejects(scraper.list(B + '/x/a/'));
  assert.equal((await scraper.list(B + '/x/b/')).length, 1);
});

test('opening a title retries by itself', async () => {
  drop = 1;
  assert.equal((await catalog.loadFolder(B + '/x/Movie%20(2024)/', 'Movie (2024)')).kind, 'title');
});

test('a silent server is left alone in the background, but always asked when the person opens something', async () => {
  drop = 3;
  for (let i = 0; i < 3; i++) await assert.rejects(scraper.list(B + '/x/c' + i + '/'));
  const n = asked;
  await assert.rejects(scraper.list(B + '/x/d/'));
  assert.equal(asked, n, 'background requests pause');
  assert.equal((await catalog.loadFolder(B + '/x/e/', 'Movie (2024)')).kind, 'title');
  assert.equal((await scraper.list(B + '/x/f/')).length, 1, 'and an answer lifts the pause');
});

test('one hanging server holds a merged list up for 5 seconds at most', async () => {
  const hang = http.createServer(() => {}).listen(0);
  await new Promise((ok) => hang.on('listening', ok));
  setSources([{ id: 'series', name: 'TV', url: B + '/x/', isSeries: true }, { id: 'c-series', name: 'TV', url: 'http://127.0.0.1:' + hang.address().port + '/', roots: ['http://127.0.0.1:' + hang.address().port + '/'], circle: true, isSeries: true }]);
  const t = Date.now();
  await catalog.loadFolder('http://sam.merged/series/', 'TV');
  assert.ok(Date.now() - t < 6500, String(Date.now() - t));
  hang.closeAllConnections(); hang.close();
});
