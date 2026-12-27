/** The Subtitle Explainer's behaviour: compared with files recorded from the web app itself, then the loop against a stand-in for Gemini. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { ExplainSession, explainAll, failure, fromCues, linesOf, looksEnglish, nextBatch, parseSrt, setGemini, sourceText, toMs, toSrt, tryKey } from '../src/explain.js';
import { contextRequest, explainRequest, samplesOf } from '../src/explain-prompts.js';
import { setSetting } from '../src/store.js';

const res = (n) => readFileSync(new URL('../../app/src/test/resources/explainer/' + n, import.meta.url), 'utf8');
const items = parseSrt(res('in.srt')), ids = items.filter((i) => i.text).map((i) => i.id);
const film = { detectedTitle: 'Friends "S1"', synopsis: 'Six friends.', toneAndStyle: 'Sarcasm', characterRelationships: 'Ross & Rachel' };

test('explain: reads, asks and writes exactly like the web app', () => {
  assert.deepEqual(items.map(({ id, startTime, endTime, text }) => ({ id, startTime, endTime, text })), JSON.parse(res('expected_items.json')).map(({ id, startTime, endTime, text }) => ({ id, startTime, endTime, text })));
  assert.equal(contextRequest('Friends.S01E01.srt', samplesOf(items)), res('context.json'));
  assert.equal(explainRequest(items.slice(0, 15), film, 'Bangla'), res('explain_bn.json'));
  assert.equal(explainRequest(items.slice(0, 15), film, 'English'), res('explain_en.json'));
  const done = {};
  items.forEach((i, n) => { if (n % 2 === 0) done[i.id] = ['সহজ ' + i.id, 'ব্যাখ্যা "' + i.id + '"']; });
  assert.equal(toSrt(items, done, 0), res('expected.srt'));
  assert.ok(toSrt(items, done, 1500).startsWith('1\n00:00:02,500 --> 00:00:05,000\n'));
});

test('explain: other formats, languages, repeated numbers', () => {
  assert.deepEqual(linesOf('WEBVTT\n\n00:05.500 --> 00:07.000 align:start\nHi\n').map((l) => [l.id, l.startTime, l.e]), [['1', '00:00:05,500', 7000]]);
  assert.deepEqual(parseSrt('4\n00:00:01,000 --> 00:00:02,000\na\n\n4\n00:00:03,000 --> 00:00:04,000\nb\n').map((l) => l.id), ['1', '2']);
  assert.ok(looksEnglish(items)); assert.ok(looksEnglish(fromCues([{ s: 0, e: 1, t: "Café, isn't it? 😀" }])));
  assert.ok(!looksEnglish(fromCues([{ s: 0, e: 1, t: 'তুমি কেমন আছো?' }]))); assert.ok(!looksEnglish(fromCues([{ s: 0, e: 1, t: 'यह क्या है' }])));
  assert.equal(failure(429, '{"error":{"details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}').kind, 'day');
});

let server, requests = [], reply;
const text = (o) => JSON.stringify({ candidates: [{ content: { parts: [{ text: typeof o === 'string' ? o : JSON.stringify(o) }] } }] });
const isContext = (b) => b.includes('sampling of subtitle'), asked = (b) => JSON.parse(JSON.parse(b).contents[0].parts[0].text.split('to process:\n')[1]).map((x) => x.id);
const answer = (l) => text(l.map((id) => ({ id, simplified: 's' + id, explanation: 'e' + id })));
before(async () => {
  server = http.createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }); q.on('end', () => { requests.push(q.method + ' ' + q.url); const [c, t] = q.headers['x-goog-api-key'] === 'k' ? (q.method === 'GET' ? [200, '{}'] : reply(b)) : [400, '{"error":{"message":"API key not valid."}}']; r.statusCode = c; r.end(t); }); }).listen(0, '127.0.0.1');
  await new Promise((y) => server.once('listening', y));
  setGemini({ base: 'http://127.0.0.1:' + server.address().port, rateWait: 10, retryWait: 10 });
  setSetting('geminiKey', 'k');
});
after(() => server.close());
const go = async (pos, work, alive) => { let w = work || { context: null, done: {} }; await explainAll(items, 'a.srt', 'Bangla', w, { alive: alive || (() => true), position: () => pos, wait() {}, work: async (x) => { w = x; } }); return w; };

test('explain: starts at the scene on screen, waits at limits, asks for skipped lines again', async () => {
  requests = []; const order = [];
  reply = (b) => { if (isContext(b)) return [200, text(film)]; if (requests.length === 3) return [429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}']; if (requests.length === 4) return [503, 'busy']; const l = asked(b); order.push(l); return [200, answer(l.filter((x) => x !== '20'))]; };
  const w = await go(toMs('00:30:00,000'));
  assert.equal(requests[0], 'POST /v1beta/models/gemini-3.1-flash-lite:generateContent');
  assert.equal(order[0][0], '30'); assert.deepEqual(Object.keys(w.done).sort(), ids.filter((i) => i !== '20').sort());
  assert.equal(order.filter((l) => l.includes('20')).length, 3); assert.deepEqual(w.done['7'], ['s7', 'e7']); assert.equal(w.context.detectedTitle, film.detectedTitle);
  const n = requests.length; await go(0, { context: w.context, done: { ...w.done, 20: ['a', 'b'] } }); assert.equal(requests.length, n);
  assert.equal(nextBatch(items, w.done, {}, 0)[0].id, '20');
});

test('explain: stops for a bad key, the daily limit and nonsense; goes on without the film', async () => {
  reply = (b) => (isContext(b) ? [200, text(film)] : [429, '{"error":{"details":[{"quotaId":"PerDay"}]}}']);
  await assert.rejects(go(0), { kind: 'day' });
  reply = () => [200, text('not json')];
  await assert.rejects(go(0), /couldn't be read/);
  reply = (b) => { if (isContext(b)) return [500, 'x']; assert.ok(b.includes('Could not auto-detect the cinematic plot summary')); return [200, answer(asked(b))]; };
  const w = await go(0); assert.equal(w.context, null); assert.equal(Object.keys(w.done).length, ids.length);
  let on = true; requests = []; reply = (b) => { on = false; return [200, answer(asked(b))]; }; await go(0, { context: film, done: {} }, () => on); assert.equal(requests.length, 1);
  assert.equal(await tryKey('k'), null); assert.match(await tryKey('bad'), /accept this API key/);
});

test('explain: a whole video, kept for next time, following the subtitle when it is moved', async () => {
  reply = (b) => [200, isContext(b) ? text(film) : answer(asked(b))];
  let offset = 0; const files = [], item = { url: 'http://x/Movie%20One.2020.mkv' }, notes = [];
  const make = () => new ExplainSession({ position: () => 0, sources: () => [async () => { throw new Error('gone'); }, sourceText('1\n00:00:01,000 --> 00:00:02,000\nতুমি\n', () => 0), sourceText(res('in.srt'), () => offset)], fetched() {}, changed() {}, notice: (t) => notes.push(t), file: async (n, t) => { files.push([n, t]); return 'Downloads'; } });
  const until = async (s) => { for (let i = 0; i < 300 && !/^Explanation (ready,|stopped)/.test(s.status); i++) await new Promise((r) => setTimeout(r, 10)); };
  const a = make(); a.open(item); assert.equal(a.language, '');
  a.choose(item, 'Bangla'); await until(a);
  assert.equal(a.status, 'Explanation ready, saved in Downloads'); assert.equal(files[0][0], 'Movie One.2020_explained.bn.srt'); assert.deepEqual(notes, []);
  assert.deepEqual([a.at(7500).original, a.at(7500).simplified, a.at(7500).note], ['No number here', 's3', 'e3']); assert.equal(a.at(7500), a.at(7600)); assert.equal(a.at(9500), null);
  offset = 2000; assert.equal(a.at(7500).simplified, 's2'); assert.equal(a.at(9500).simplified, 's3'); await a.export(); assert.ok(files[1][1].startsWith('1\n00:00:03,000'));
  requests = []; const b = make(); b.open(item); await until(b); assert.equal(b.language, 'Bangla'); assert.equal(requests.length, 0);
  b.open({ url: 'http://x/Next.mkv' }); await until(b); assert.equal(b.language, 'Bangla', 'the next episode goes on');
  b.choose({ url: 'http://x/Next.mkv' }, ''); b.open({ url: 'http://x/Next.mkv' }); assert.equal(b.language, '');
});
