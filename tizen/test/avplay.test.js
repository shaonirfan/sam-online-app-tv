/** The AVPlay backend against a mock that is as strict about states as Samsung's documentation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { AvplayBackend } from '../src/backends.js';

function mockAvplay(opt = {}) {
  let state = 'NONE', cb = {}, pos = 0, seeking = false;
  const log = [], need = (name, ...ok) => { log.push(name); if (!ok.includes(state)) throw new Error(`InvalidStateError ${name} in ${state}`); };
  const api = {
    log, fire: (n, ...a) => cb[n](...a),
    getState: () => state,
    open(u) { need('open', 'NONE', 'IDLE'); if (opt.badUrl) throw new Error('PLAYER_ERROR_INVALID_URI'); state = 'IDLE'; },
    close() { need('close', 'NONE', 'IDLE', 'READY', 'PLAYING', 'PAUSED'); state = 'NONE'; },
    stop() { need('stop', 'IDLE', 'READY', 'PLAYING', 'PAUSED'); state = 'IDLE'; },
    setListener(l) { cb = l; },
    setDisplayRect() { need('rect', 'IDLE', 'READY', 'PLAYING', 'PAUSED'); }, setDisplayMethod() {}, setStreamingProperty() { need('prop', 'IDLE'); },
    prepareAsync(ok, bad) { need('prepare', 'IDLE'); setTimeout(() => { if (opt.fail) bad({ name: 'PLAYER_ERROR_CONNECTION_FAILED' }); else { state = 'READY'; ok(); } }, 5); },
    play() { need('play', 'READY', 'PAUSED'); state = 'PLAYING'; }, pause() { need('pause', 'PLAYING'); state = 'PAUSED'; },
    seekTo(ms, ok) { need('seek' + ms, 'IDLE', 'READY', 'PLAYING', 'PAUSED'); if (seeking) throw new Error('InvalidAccessError'); seeking = true; setTimeout(() => { seeking = false; pos = ms; ok(); }, 10); },
    getCurrentTime: () => pos, getDuration: () => 5400000,
    getTotalTrackInfo: () => [
      { index: 0, type: 'VIDEO', extra_info: '{"fourCC":"H264"}' },
      { index: 1, type: 'AUDIO', extra_info: '{"language":"hin","channels":"6","fourCC":"AC3"}' },
      { index: 2, type: 'AUDIO', extra_info: '{"language":"eng","channels":"2","fourCC":"AACL"}' },
      { index: 3, type: 'TEXT', extra_info: '{"track_lang":"eng","subtitle_type":"1","fourCC":"SRT"}' },
      { index: 4, type: 'TEXT', extra_info: 'broken' }],
    getCurrentStreamInfo: () => [{ index: 0, type: 'VIDEO' }, { index: 1, type: 'AUDIO' }],
    setSelectTrack(t, i) { need('select' + t + i, 'PLAYING'); }, suspend() {}, restore() {},
  };
  globalThis.webapis = { avplay: api, productinfo: { isUdPanelSupported: () => true } };
  return api;
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function player(opt) {
  const av = mockAvplay(opt), ev = [];
  const cb = {};
  ['ready', 'buffering', 'ended', 'error', 'subtitle'].forEach((n) => { cb[n] = (...a) => ev.push([n, ...a]); });
  return { av, ev, p: new AvplayBackend(cb) };
}

test('resumes at the saved position before playing', async () => {
  const { av, ev, p } = player();
  p.open('http://x/a.mkv', 90000);
  await wait(40);
  assert.deepEqual(ev, [['ready']]);
  assert.ok(av.log.indexOf('seek90000') < av.log.indexOf('play'));
  assert.ok(p.playing());
});

test('fast seeks never overlap; the last one wins', async () => {
  const { av, p } = player();
  p.open('http://x/a.mkv', 0); await wait(20);
  p.seek(1000); p.seek(2000); p.seek(3000); await wait(40);
  assert.deepEqual(av.log.filter((l) => /^seek/.test(l)), ['seek1000', 'seek3000']);
  assert.equal(p.time(), 3000);
});

test('tracks, and switching only while playing', async () => {
  const { p } = player();
  p.open('http://x/a.mkv', 0); await wait(20);
  const t = p.tracks();
  assert.deepEqual(t.map((x) => [x.type, x.index, x.lang, x.channels, x.codec]), [['AUDIO', 1, 'hin', 6, 'AC3'], ['AUDIO', 2, 'eng', 2, 'AACL'], ['TEXT', 3, 'eng', 0, 'SRT'], ['TEXT', 4, '', 0, '']]);
  assert.equal(p.currentAudio(), 1);
  assert.equal(p.select('AUDIO', 2), true);
  p.pause();
  assert.equal(p.select('AUDIO', 1), false);
});

test('next episode reuses the player and ignores events of the old video', async () => {
  const { av, ev, p } = player();
  p.open('http://x/a.mkv', 0); p.open('http://x/b.mkv', 0); await wait(30);
  assert.equal(ev.filter((e) => e[0] === 'ready').length, 1);
  av.fire('onstreamcompleted');
  assert.deepEqual(ev.pop(), ['ended']);
  p.open('http://x/c.mkv', 0); await wait(20);
  assert.ok(p.playing());
  p.close();
  assert.equal(av.getState(), 'NONE');
});

test('failures are reported once', async () => {
  for (const [o, code] of [[{ fail: true }, 'PLAYER_ERROR_CONNECTION_FAILED'], [{ badUrl: true }, /INVALID_URI|Error/]]) {
    const { ev, p } = player(o);
    p.open('http://x/a.mkv', 0); await wait(20);
    assert.equal(ev.length, 1);
    assert.match(ev[0][1], code instanceof RegExp ? code : new RegExp(code));
  }
});
