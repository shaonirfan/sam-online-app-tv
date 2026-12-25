import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { newCode, pageUrl, pairedCode, receive, setPhoneServer, showCode } from '../src/phone.js';

test('phone: the code is random, complete and easy to type', () => {
  assert.equal(pairedCode(), null);
  const seen = new Set(Array.from({ length: 200 }, newCode));
  assert.equal(seen.size, 200);
  seen.forEach((c) => assert.match(c, /^[2-9a-hjkmnp-z]{12}$/));
  assert.ok(seen.has(pairedCode()));
  assert.equal(showCode('abcdefghjkmn'), 'abcd-efgh-jkmn');
  assert.equal(pageUrl('abcdefghjkmn'), 'https://shaonirfan.github.io/sam-online-app-tv/#abcdefghjkmn');
});

test('phone: only subtitle files from the meeting server are taken', async () => {
  const srv = http.createServer((q, r) => { r.end(q.url === '/file/a.srt' ? '\uFEFF1\n00:00:01,000 --> 00:00:02,000\nকেমন আছো\n' : 'not a subtitle'); }).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const server = 'http://127.0.0.1:' + srv.address().port, file = (url, size) => ({ attachment: { name: 'a.srt', url, size: size || 50 } });
  setPhoneServer({ server, page: '' });
  const s = await receive(file(server + '/file/a.srt'));
  assert.equal(s.name, 'a.srt'); assert.ok(s.text.includes('কেমন আছো'));
  await assert.rejects(receive(file(server + '/file/b.srt')), /No subtitle lines/);
  await assert.rejects(receive(file('http://127.0.0.1:1/file/a.srt')), /No file arrived/);
  await assert.rejects(receive(file(server + '.evil.com/file/a.srt')), /No file arrived/);
  await assert.rejects(receive(file(server + '/file/a.srt', 9e6)), /too big/);
  await assert.rejects(receive({ message: 'hi' }), /No file arrived/);
  srv.close();
});
