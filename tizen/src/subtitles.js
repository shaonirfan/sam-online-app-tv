/** Side-loaded subtitles: finding them next to the video, decoding and parsing SRT / VTT / ASS. */
import { decode, lastSegment, parentUrl } from './names.js';
import { listOrEmpty } from './scraper.js';
import { request, sleep } from './http.js';

const LANGS = { en: 'en', eng: 'en', english: 'en', bn: 'bn', ben: 'bn', bangla: 'bn', bengali: 'bn', hi: 'hi', hin: 'hi', hindi: 'hi', ar: 'ar', es: 'es', spa: 'es', fr: 'fr', ko: 'ko', kor: 'ko', ja: 'ja', jpn: 'ja', zh: 'zh', chi: 'zh' };
const LABEL = { en: 'English', bn: 'Bangla', hi: 'Hindi', ar: 'Arabic', es: 'Spanish', fr: 'French', ko: 'Korean', ja: 'Japanese', zh: 'Chinese' };
const base = (n) => decode(n).replace(/\.[^.]*$/, '').toLowerCase().replace(/[._\-\s]+/g, ' ').trim();

/** Subtitles in the video's folder (or its "Subs" sub-folder) that belong to it. 4 s budget. */
export function findSubtitles(videoUrl) {
  const work = async () => {
    const entries = await listOrEmpty(parentUrl(videoUrl), { timeout: 8000 });
    const vb = base(lastSegment(videoUrl));
    let subs = entries.filter((e) => e.type === 'subtitle');
    const dir = entries.filter((e) => e.type === 'folder' && /sub/i.test(e.name))[0];
    if (dir) subs = subs.concat((await listOrEmpty(dir.url, { timeout: 6000 })).filter((e) => e.type === 'subtitle'));
    const match = subs.filter((e) => { const b = base(e.name); return b && (vb.indexOf(b) === 0 || b.indexOf(vb) === 0); });
    const chosen = match.length ? match : entries.filter((e) => e.type === 'video').length <= 1 ? subs : [];
    return chosen.map((e, i) => {
      const lang = base(e.name).split(' ').reverse().map((t) => LANGS[t]).filter(Boolean)[0] || 'und';
      return { url: e.url, lang, label: (LABEL[lang] || (chosen.length === 1 ? 'Subtitles' : 'Subtitles ' + (i + 1))) + ' · ' + e.url.replace(/^.*\./, '').toUpperCase() };
    });
  };
  return Promise.race([work().catch(() => []), sleep(4000).then(() => [])]);
}

/** UTF-8 (or UTF-16 with a BOM); anything else is treated as Windows-1252, common in old SRTs. */
export function decodeText(buffer) {
  const b = new Uint8Array(buffer);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  const s = new TextDecoder('utf-8').decode(b);
  return s.indexOf('\uFFFD') >= 0 ? new TextDecoder('windows-1252').decode(b) : s;
}

export async function fetchSubtitle(url) {
  const r = await request(url, { binary: true, timeout: 15000 });
  if (r.status < 200 || r.status > 299) throw new Error('Subtitle HTTP ' + r.status);
  return parseSubtitle(decodeText(r.data));
}

const time = (h, m, s, f) => ((+h || 0) * 3600 + +m * 60 + +s) * 1000 + Math.round(+('0.' + (f || 0)) * 1000);

/** -> [{s, e, t}] in ms, sorted. Handles SRT, WebVTT and ASS/SSA. */
export function parseSubtitle(text) {
  text = text.replace(/\r\n?/g, '\n');
  const cues = [];
  if (/^\s*Dialogue:/m.test(text)) {
    let cols = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'], events = false;
    text.split('\n').forEach((line) => {
      if (/^\[/.test(line)) events = /^\[events\]/i.test(line);
      else if (events && /^Format:/.test(line)) cols = line.slice(7).split(',').map((c) => c.trim());
      else if (/^Dialogue:/.test(line)) {
        const f = line.slice(9).split(',');
        const body = f.slice(cols.length - 1).join(',');
        const a = /(\d+):(\d+):(\d+)[.:](\d+)/.exec(f[cols.indexOf('Start')]), z = /(\d+):(\d+):(\d+)[.:](\d+)/.exec(f[cols.indexOf('End')]);
        if (!a || !z || /\\p[1-9]/.test(body)) return; // \p = vector drawing, not text
        const t = clean(body);
        if (t) cues.push({ s: time(a[1], a[2], a[3], a[4]), e: time(z[1], z[2], z[3], z[4]), t });
      }
    });
  } else {
    const re = /(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})[ \t]*-->[ \t]*(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})[^\n]*\n([\s\S]*?)(?=\n[ \t]*\n|$(?![\s\S]))/g;
    const all = text + '\n\n'; // joined once: doing it for every line froze TVs on long files
    let m;
    while ((m = re.exec(all))) {
      const t = clean(m[9]);
      if (t) cues.push({ s: time(m[1], m[2], m[3], m[4]), e: time(m[5], m[6], m[7], m[8]), t });
    }
  }
  return cues.sort((a, b) => a.s - b.s);
}

/** Plain text with line breaks; styling tags, ASS overrides and HTML entities removed. */
export function clean(s) {
  return s.replace(/\{[^}]*\}/g, '').replace(/\\N|\\n|<br\s*\/?>/gi, '\n').replace(/\\h/g, ' ').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .split('\n').map((l) => l.trim()).filter(Boolean).join('\n');
}

/** Text to show at [ms]; overlapping cues are stacked. */
export function cueAt(cues, ms) {
  let lo = 0, hi = cues.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cues[mid].s <= ms) lo = mid + 1; else hi = mid; }
  const out = [];
  for (let i = lo - 1; i >= 0 && i > lo - 12; i--) if (cues[i].e > ms && out.indexOf(cues[i].t) < 0) out.unshift(cues[i].t);
  return out.join('\n');
}
