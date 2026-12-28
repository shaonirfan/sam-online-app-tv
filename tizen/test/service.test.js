/** The helper next to the app: cookies in, cookies out, one pass for all, nothing for strangers. */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../service/service.cjs', import.meta.url)), PORT = 37999;
test('the helper', async () => {
  let passes = 0;
  const site = http.createServer((q, r) => {
    if (q.url === '/pass') { passes++; setTimeout(() => r.end(JSON.stringify({ pass: 'p' + passes })), 60); return; }
    const c = q.headers.cookie || '';
    if (c.indexOf('net_pass=p' + passes) < 0) { r.statusCode = 403; r.end('{}'); return; }
    r.setHeader('Set-Cookie', ['session=new; Path=/; HttpOnly', 'old=; Max-Age=0']);
    r.end(JSON.stringify({ method: q.method, c, len: q.headers['content-length'] }));
  });
  await new Promise((y) => site.listen(0, '127.0.0.1', y));
  const base = 'http://127.0.0.1:' + site.address().port;
  const p = spawn(process.execPath, [file], { env: { ...process.env, SAM_SERVICE_TEST: JSON.stringify({ port: PORT, site: base, pass: base + '/pass' }) } });
  const at = 'http://127.0.0.1:' + PORT, ask = (o, h) => fetch(at + '/ask', { method: 'POST', body: JSON.stringify(o), headers: h || {} });
  try {
    for (let i = 0; i < 50; i++) { if (await fetch(at + '/hello').then(() => true, () => false)) break; await new Promise((y) => setTimeout(y, 100)); }
    const all = await Promise.all([1, 2, 3, 4, 5].map(() => ask({ path: '/api/x', jar: { session: 'a', net_pass: 'fake' } }).then((r) => r.json())));
    assert.ok(all.every((r) => r.status === 200)); assert.equal(passes, 1);
    assert.deepEqual(all[0].set, { session: 'new', old: null }); assert.equal(JSON.parse(all[0].data).c, 'session=a; net_pass=p1');
    passes++; // the pass stops being good
    assert.equal((await (await ask({ path: '/api/x' })).json()).status, 200);
    assert.equal(JSON.parse((await (await ask({ path: '/api/v1/livetv/play/A', body: null })).json()).data).method, 'POST');
    assert.equal((await ask({ path: '/api/v1/auth/password', body: {} })).status, 502);
    assert.equal((await ask({ path: '//other.site/' })).status, 502);
    assert.equal((await ask({ path: '/api/x' }, { Origin: 'http://other.site' })).status, 403);
  } finally { p.kill(); site.close(); }
});
test('its code runs on the Node 4 of 2018 TVs', () => {
  const s = readFileSync(file, 'utf8').replace(/\/\*[^]*?\*\/|\/\/ .*/g, '');
  assert.doesNotMatch(s, /=>|\blet\b|\bconst\b|\basync\b|`|\?\.|\?\?/);
  assert.match(readFileSync(new URL('../service/roots.pem', import.meta.url), 'utf8'), /ISRG Root X1/);
});
