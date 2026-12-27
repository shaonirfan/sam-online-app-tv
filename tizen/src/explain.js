/**
 * Explains the English subtitle with Gemini, as the Subtitle Explainer web app does, and keeps the result as a
 * second subtitle. Port of the Android app's data/explain and ExplainSession.kt; used on Samsung and Windows.
 */
import { contextRequest, explainRequest, samplesOf } from './explain-prompts.js';
import { MkvSubtitles, bestTrack } from './mkv.js';
import { decode, lastSegment } from './names.js';
import { request, sleep } from './http.js';
import { decodeText, parseSubtitle } from './subtitles.js';
import { idbGet, idbSet, load, save, settings } from './store.js';
import { language as langName } from './tracks.js';
import * as online from './opensubtitles.js';

const MODEL = 'gemini-3.1-flash-lite', BATCH = 15;
const config = { base: 'https://generativelanguage.googleapis.com', rateWait: 16500, retryWait: 5000 };
export const setGemini = (c) => Object.assign(config, c); // tests
export const hasKey = () => !!settings.geminiKey;

// ---------------------------------------------------------------- SRT, as the web app reads and writes it
const TIME = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/;
const two = (n) => (n < 10 ? '0' : '') + n;
export function toMs(t) { const m = TIME.exec(t); return m ? ((+m[1] || 0) * 3600 + +m[2] * 60 + +m[3]) * 1000 + +(m[4] + '00').slice(0, 3) : 0; }
export function stamp(ms) { ms = Math.max(0, Math.round(ms)); const s = Math.floor(ms / 1000); return two(Math.floor(s / 3600)) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60) + ',' + ('00' + ms % 1000).slice(-3); }
const line = (id, a, z, text) => ({ id, startTime: a, endTime: z, text, s: toMs(a), e: toMs(z) });

/** -> [{id, startTime, endTime, text, s, e}] */
export function parseSrt(text) {
  const items = [], seen = {};
  text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split(/\n\s*\n/).forEach((block) => {
    const l = block.split('\n').map((x) => x.trim()).filter(Boolean), n = /^\d+$/.test(l[0]) ? 1 : 0;
    if (l.length < 2 || l[n].indexOf('-->') < 0) return;
    const t = l[n].split('-->');
    items.push(line(n ? l[0] : String(items.length + 1), t[0].trim(), t.slice(1).join('-->').trim(), l.slice(n + 1).join('\n')));
  });
  // Answers are matched by id, so files that repeat a number are renumbered.
  const twice = items.some((i) => seen[i.id] || !(seen[i.id] = true));
  if (twice) items.forEach((i, n) => { i.id = String(n + 1); });
  return items;
}
/** Lines from any other format the players read: [{s, e, t}] */
export const fromCues = (cues) => cues.map((c, i) => line(String(i + 1), stamp(c.s), stamp(c.e), c.t));
export const linesOf = (text) => (/^\s*(\uFEFF)?\s*WEBVTT/.test(text) || /^\s*Dialogue:/m.test(text) ? fromCues(parseSubtitle(text)) : parseSrt(text));

/** The web app's "stacked" layout. offset: how far the person moved the subtitle in time. */
export function toSrt(items, done, offset) {
  const at = (t) => (offset ? stamp(toMs(t) + offset) : t.replace('.', ','));
  return items.map((i, n) => {
    const d = done[i.id] || [];
    return (n + 1) + '\n' + at(i.startTime) + ' --> ' + at(i.endTime) + '\n' + i.text + '\n<font color="#fbbf24"><i>💡 ' + (d[0] || i.text) + '</i>\n<i>📝 ' + (d[1] || 'N/A') + '</i></font>\n\n';
  }).join('');
}
const plain = (s) => s.replace(/<[^>]*>|\{\\[^}]*\}/g, '').trim();

/** Unlabelled files can be in any language; Bangla, Hindi, Arabic... are recognised by their letters. */
export function looksEnglish(items) {
  let all = 0, latin = 0;
  items.slice(0, 200).forEach((i) => { for (const c of plain(i.text)) { if (c < 'A' || /[\s\d!-@[-`{-\u00BF\u2000-\u2BFF]/.test(c)) continue; all++; if (c < '\u0250') latin++; } });
  return !all || latin > all * 0.8;
}

// ---------------------------------------------------------------- Gemini
export class GeminiError extends Error { constructor(message, kind) { super(message); this.kind = kind; } } // rate | day | key | other

export function failure(status, data) {
  let m = '';
  try { m = JSON.parse(data).error.message || ''; } catch (e) { /* not JSON */ }
  if (status === 429 && data.indexOf('PerDay') >= 0) return new GeminiError("Today's Gemini limit is used up. What is explained so far is saved.", 'day');
  if (status === 429 || data.indexOf('RESOURCE_EXHAUSTED') >= 0) return new GeminiError("Gemini's limit per minute is reached", 'rate');
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key/.test(data)) return new GeminiError("Gemini doesn't accept this API key", 'key');
  return new GeminiError(('Gemini error ' + status + ' ' + m.slice(0, 120)).trim(), 'other');
}
async function call(method, path, key, body) {
  const headers = { 'x-goog-api-key': key };
  if (body) headers['Content-Type'] = 'application/json';
  let r;
  try { r = await request(config.base + '/v1beta/models/' + MODEL + path, { method, headers, body, timeout: 90000 }); } catch (e) { throw new GeminiError("Couldn't reach Gemini. Is this device connected to the internet?", 'other'); }
  if (r.status < 200 || r.status > 299) throw failure(r.status, String(r.data));
  return r.data;
}
async function generate(body) {
  const r = JSON.parse(await call('POST', ':generateContent', settings.geminiKey, body)), c = (r.candidates || [])[0] || {};
  return JSON.parse((((c.content || {}).parts) || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim());
}
/** Asks Google whether the key works (free). Returns null or what is wrong. */
export async function tryKey(key) {
  try { await call('GET', '', key); } catch (e) { return e.message; }
  return null;
}

export const unknownFilm = (file) => ({
  detectedTitle: file.replace(/\.srt$/i, '').replace(/[-_]/g, ' '),
  synopsis: 'Could not auto-detect the cinematic plot summary. The AI will explain dialogues using standard colloquial language cues.',
  toneAndStyle: 'Conversational dialogues with potential idiomatic details.',
  characterRelationships: 'General dialogical character interactions.',
});

/** The next lines to explain: from the one being watched on, then from the start. */
export function nextBatch(items, done, misses, ms) {
  const open = items.filter((i) => i.text.trim() && !done[i.id] && (misses[i.id] || 0) < 3), ahead = open.filter((i) => i.e >= ms);
  return (ahead.length ? ahead : open).slice(0, BATCH);
}

/**
 * The web app's loop: the film first, then 15 lines at a time, waiting 16.5 s at the limit per minute.
 * on: {alive(), position(), wait(bool), work(work) -> Promise}. work: {context, done: {id: [simplified, explanation]}}
 */
export async function explainAll(items, file, language, work, on) {
  const misses = {};
  const attempt = async (job) => {
    for (let failures = 0; ;) {
      try { const r = await job(); on.wait(false); return r; } catch (e) {
        if (!on.alive()) return null;
        if (e.kind === 'key' || e.kind === 'day') throw e;
        if (e.kind === 'rate') { on.wait(true); await sleep(config.rateWait); } else {
          if (++failures >= 3) throw e.kind ? e : new GeminiError("Gemini sent an answer that couldn't be read", 'other');
          await sleep(config.retryWait);
        }
        if (!on.alive()) return null;
      }
    }
  };
  if (!nextBatch(items, work.done, misses, 0).length) return work;
  let context = work.context;
  if (!context) {
    try { context = await attempt(() => generate(contextRequest(file, samplesOf(items)))); if (!on.alive()) return work; work = { context, done: work.done }; await on.work(work); } catch (e) {
      if (e.kind !== 'other') throw e;
      context = unknownFilm(file);
    }
  }
  while (on.alive()) {
    const batch = nextBatch(items, work.done, misses, on.position());
    if (!batch.length) return work;
    const list = await attempt(() => generate(explainRequest(batch, context, language)));
    if (!on.alive()) return work;
    const done = Object.assign({}, work.done);
    batch.forEach((b) => {
      const a = (Array.isArray(list) ? list : []).filter((x) => x && String(x.id) === b.id && x.simplified)[0];
      if (a) done[b.id] = [String(a.simplified), String(a.explanation || '')]; else misses[b.id] = (misses[b.id] || 0) + 1; // asked again, but not for ever
    });
    work = { context: work.context, done };
    await on.work(work);
    await sleep(150);
  }
  return work;
}

// ---------------------------------------------------------------- one video
/** Filed under the subtitle's text, so moving it in time or changing server keeps the work. */
function cacheKey(items, language) {
  let a = 5381, b = 52711;
  const s = items.map((i) => i.id + '\n' + i.text).join('\n\n');
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = (a * 33 ^ c) >>> 0; b = (b * 31 + c) >>> 0; }
  return 'explained|' + language + '|' + items.length + '|' + s.length + '|' + a.toString(36) + b.toString(36);
}
const chosen = (url) => load('explainOn', {})[url];
function choose(url, language) {
  const all = load('explainOn', {}), keys = Object.keys(all);
  if (keys.length > 300) keys.slice(0, 100).forEach((k) => delete all[k]);
  delete all[url]; all[url] = language;
  save('explainOn', all);
}
const from = (text) => { const l = linesOf(text); return l.length && looksEnglish(l) ? l : null; };

/** Ways to get the English subtitle, tried in this order: each is () -> Promise of {items, offset()} or null. */
export const sourceText = (text, offset) => async () => { const items = from(text); return items && { items, offset }; };
export const sourceFile = (url, offset) => async () => {
  const r = await request(url, { binary: true, timeout: 20000 });
  const items = r.status === 200 && from(decodeText(r.data));
  return items ? { items, offset } : null;
};
export const sourceMkv = (open, offset, busy) => async () => {
  const f = await open();
  if (!f) return null;
  const text = f.tracks.filter((t) => t.text), t = bestTrack(text, (l) => langName(l) === 'English') || bestTrack(text, (l) => !langName(l));
  if (!t) return null;
  busy();
  const cues = await new MkvSubtitles(f, t).everything(), items = cues && fromCues(cues);
  return items && items.length && looksEnglish(items) ? { items, offset } : null;
};

export class ExplainSession {
  /** on: {position(), sources() -> list, fetched(saved), changed(), notice(text), file(name, srt) -> Promise of where it is} */
  constructor(on) { this.on = on; this.language = ''; this.clear(); }
  clear() { this.run = null; this.items = []; this.done = {}; this.status = ''; this.src = null; this.finished = false; }
  stop() { this.clear(); this.on.changed(); }

  /** A video was opened: goes on with what was chosen for it, or for the episode before it. */
  open(item) {
    const c = chosen(item.url), l = c == null ? this.language : c;
    this.language = '';
    this.clear();
    if (l && hasKey()) this.start(item, l); else this.on.changed();
  }
  choose(item, language) { choose(item.url, language); this.clear(); this.language = ''; if (language) this.start(item, language); else this.on.changed(); }
  /** The video got another subtitle. */
  restart() { if (this.language && this.item) { const l = this.language; this.clear(); this.start(this.item, l); } }

  say(s) { this.status = s; this.on.changed(); }
  get count() { return Object.keys(this.done).length; }
  progress() { return 'Explaining in ' + this.language + ': ' + this.count + ' of ' + this.items.filter((i) => i.text.trim()).length + ' lines'; }

  async start(item, language) {
    const run = this.run = {}, alive = () => this.run === run;
    this.item = item; this.language = language;
    this.say('Explanation: looking for an English subtitle');
    try {
      let src = null;
      for (const get of this.on.sources(() => { if (alive()) this.say('Explanation: reading the subtitle inside the video'); })) {
        src = await get().catch(() => null);
        if (!alive()) return;
        if (src) break;
      }
      if (!src) src = await this.fetchOnline(item, alive);
      if (!alive()) return;
      const key = cacheKey(src.items, language), work = (await idbGet('kv', key)) || { context: null, done: {} };
      if (!alive()) return;
      this.src = src; this.items = src.items; this.done = work.done; this.i = 0;
      this.say(this.progress());
      const file = decode(lastSegment(item.url)).replace(/\.[^.]*$/, '');
      await explainAll(src.items, file + '.srt', language, work, {
        alive, position: () => this.on.position() - src.offset(),
        wait: (on) => { if (alive()) this.say(this.progress() + (on ? ", waiting for Gemini's limit" : '')); },
        work: async (w) => { await idbSet('kv', key, w); if (alive()) { this.done = w.done; this.say(this.progress()); } },
      });
      if (!alive()) return;
      this.finished = true;
      this.name = file.replace(/[\\/:*?"<>|]+/g, '_') + '_explained' + (language === 'Bangla' ? '.bn' : '.en') + '.srt';
      this.say('Explanation ready');
      await this.export();
    } catch (e) {
      if (!alive()) return;
      this.say('Explanation stopped: ' + e.message);
      this.on.notice(e.message + (e.kind === 'key' ? '. Change it in Settings.' : ''));
    }
  }
  /** Writes the .srt again after the subtitle was moved in time, too. */
  async export() {
    const run = this.run;
    if (!this.finished) return;
    try {
      const where = await this.on.file(this.name, toSrt(this.items, this.done, this.src.offset()));
      if (run === this.run) this.say('Explanation ready' + (where ? ', saved in ' + where : ''));
    } catch (e) { if (run === this.run) this.on.notice("The explanation is ready, but the .srt file couldn't be saved: " + e.message); }
  }
  async fetchOnline(item, alive) {
    if (!online.isConfigured()) throw new Error('This video has no English subtitle to explain');
    const best = (await online.searchOnline(item.url, item.seriesTitle))[0];
    if (!best || best.other) throw new Error('No English subtitle was found for this film');
    if (!alive()) return null;
    const r = await online.downloadOnline(best, item.url), items = linesOf(r.saved.text);
    if (!items.length) throw new Error('The English subtitle found online is empty');
    if (alive()) this.on.fetched(r.saved);
    return { items, offset: () => r.saved.offset || 0 };
  }

  /** What to show at a play time: {original, simplified, note} or null. The same object while the line stays. */
  at(ms) {
    if (!this.items.length || !this.src) return null;
    const t = ms - this.src.offset(), l = this.items;
    if (!(this.cur && t >= this.cur.s && t < this.cur.e) || this.curOf !== l) {
      this.cur = null; this.curOf = l;
      for (let i = l.length - 1; i >= 0; i--) if (t >= l[i].s && t < l[i].e) { this.cur = l[i]; break; }
    }
    const d = this.cur && this.done[this.cur.id];
    if (!d) return null;
    if (this.shown && this.shown.d === d && this.shown.of === this.cur) return this.shown;
    return (this.shown = { d, of: this.cur, original: plain(this.cur.text), simplified: plain(d[0]), note: plain(d[1]) });
  }
}
