const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto'), fs = require('node:fs'), os = require('node:os');
const update = require('../main/update.cjs'), pot = require('../main/potplayer.cjs');
const rel = (tag, name, digest, draft) => ({ tag_name: tag, draft: !!draft, html_url: 'page', assets: [{ name, digest, browser_download_url: 'https://x/' + name }] });
const D = 'sha256:' + 'a'.repeat(64);

test('update: newest Windows release only', () => {
  const list = [rel('v9.0.0-1', 'SAM-Setup.exe', D), rel('windows-v1.0.9-3', 'S-Setup-v1.0.9.exe', D), rel('windows-v1.0.10-4', 'S-Setup-v1.0.10.exe', D), rel('windows-v2.0.0-5', 'S-Setup.exe', D, true), rel('windows-v3.0.0-6', 'S-Setup.exe', null)];
  assert.equal(update.pick(list, '1.0.0').version, '1.0.10');
  assert.equal(update.pick(list, '1.0.10'), null);
});
test('update: a changed download is refused', async () => {
  const body = Buffer.from('installer'), get = async () => new Response(body, { headers: { 'content-length': '9' } }), sha = crypto.createHash('sha256').update(body).digest('hex');
  const f = await update.download({ version: '1.0.1', url: 'x', sha256: sha }, os.tmpdir(), () => {}, get);
  assert.equal(fs.readFileSync(f, 'utf8'), 'installer'); fs.unlinkSync(f);
  await assert.rejects(update.download({ version: '1.0.1', url: 'x', sha256: 'b'.repeat(64) }, os.tmpdir(), () => {}, get), /damaged/);
});
test('PotPlayer command line', () => {
  const one = (url, o) => pot.commandLine({ items: [{ url }], ...o });
  assert.deepEqual(one('http://h/A%20%26%20B/x (1).mkv', { start: 3723400, sub: 'http://h/x.srt' }), ['"http://h/A%20%26%20B/x%20(1).mkv"', '/new', '/seek=01:02:03', '/sub="http://h/x.srt"']);
  assert.equal(one('http://h/a" /x "b.mkv')[0], '"http://h/a%22%20/x%20%22b.mkv"');
  assert.throws(() => one('file:///c:/x'), /web address/);
  assert.equal(pot.playlist([{ title: 'S01\nE01', url: 'http://h/1.mkv' }, { title: 'E02', url: 'http://h/2.mkv' }]), '#EXTM3U\n#EXTINF:-1,S01 E01\nhttp://h/1.mkv\n#EXTINF:-1,E02\nhttp://h/2.mkv\n');
  // Titles as the real PotPlayer 26.10 shows them.
  const eps = ['S01 · E01', 'S01 · E02', 'S01 · E02'].map((title, i) => ({ title: 'Some Show ' + title, url: 'http://h/' + i }));
  assert.equal(pot.indexIn('Some Show S01 · E02 - PotPlayer', eps), 1);
  assert.equal(pot.indexIn('Some Show S01 · E02 (2) - PotPlayer', eps), 2);
  assert.equal(pot.indexIn('PotPlayer', eps), -1);
  assert.equal(pot.indexIn('film.mkv - PotPlayer', eps.slice(0, 1)), 0);
});
