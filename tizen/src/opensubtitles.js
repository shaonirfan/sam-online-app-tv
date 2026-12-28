/** English subtitles from OpenSubtitles.com (port of OpenSubtitlesClient.kt / OnlineSubtitleRepository.kt). */
import { decode, displayTitle, lastSegment, sortBy, year } from './names.js';
import { request } from './http.js';
import { decodeText } from './subtitles.js';
import { idbGet, idbSet, settings } from './store.js';

/* global __OS_KEY__, __VERSION__ */
const config = {
  key: typeof __OS_KEY__ === 'undefined' ? '' : __OS_KEY__,
  agent: 'SAMOnlineTV v' + (typeof __VERSION__ === 'undefined' ? '1.0.0' : __VERSION__),
  base: 'https://api.opensubtitles.com/api/v1',
};
export const configure = (c) => Object.assign(config, c);
export const isConfigured = () => !!config.key;
let token = null;

export class SubtitleError extends Error {
  constructor(message, code) { super(message); this.quota = code === 'quota'; this.needsLogin = code === 'login'; }
}

async function api(method, path, body, auth) {
  if (!config.key) throw new SubtitleError("Online subtitles aren't set up in this build (no API key)");
  // Browsers can't set User-Agent, so the API accepts X-User-Agent instead.
  const headers = { 'Api-Key': config.key, 'X-User-Agent': config.agent, Accept: 'application/json' };
  if (body) headers['Content-Type'] = 'application/json';
  if (auth && token) headers.Authorization = 'Bearer ' + token;
  let r;
  try { r = await request(config.base + path, { method, headers, body: body && JSON.stringify(body), timeout: 20000 }); } catch (e) {
    throw new SubtitleError("Can't reach OpenSubtitles. Is this device connected to the internet?");
  }
  let json = {};
  try { json = JSON.parse(r.data); } catch (e) { /* error pages aren't JSON */ }
  if (r.status >= 200 && r.status < 300) return json;
  if (r.status === 406) throw new SubtitleError(json.message || 'Daily subtitle download limit reached', 'quota');
  if (r.status === 401) throw new SubtitleError(path === '/login' ? 'Wrong OpenSubtitles username or password' : 'Log in under Settings → Subtitles account first', 'login');
  if (r.status === 429) throw new SubtitleError('OpenSubtitles is busy, try again in a few seconds');
  throw new SubtitleError(json.message || 'OpenSubtitles error ' + r.status);
}

export async function login(username, password) {
  token = null;
  const r = await api('POST', '/login', { username, password });
  if (!r.token) throw new SubtitleError('Login failed');
  token = r.token;
  if (r.base_url && /^https:/.test(config.base)) config.base = 'https://' + r.base_url + '/api/v1';
  return (r.user && r.user.allowed_downloads) || 20;
}
export function logout() { token = null; }

async function find(params) {
  const p = Object.assign({ languages: 'en' }, params);
  // Lowercase values in alphabetical key order; anything else makes the API redirect.
  const qs = Object.keys(p).filter((k) => p[k] != null && p[k] !== '').sort().map((k) => k + '=' + encodeURIComponent(String(p[k]).toLowerCase())).join('&');
  const r = await api('GET', '/subtitles?' + qs);
  return (r.data || []).map((d) => {
    const a = d.attributes || {}, f = (a.files || [])[0] || {};
    return { id: f.file_id, release: a.release || f.file_name || 'Subtitle', lang: a.language, downloads: a.download_count || 0, exact: !!a.moviehash_match, sdh: !!a.hearing_impaired, film: a.feature_details || {} };
  });
}

// ---------------------------------------------------------------- the right film, not one with a similar name
/** Letters and digits only: "WALL·E" = "Wall-E". */
export const plainTitle = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[\s!-\/:-@[-`{-~\u00A1-\u00BF\u2000-\u206F]+/g, '');
const noArticle = (s) => String(s || '').replace(/^\s*(the|an?)\s+/i, '');
/** 2: the same title, 1: the same but for "The" or in another language, 0: another film. */
export function titleScore(q, names, otherNames, itsYear) {
  if (q.year && +itsYear && Math.abs(q.year - itsYear) > 1) return 0;
  const want = plainTitle(q.title), bare = plainTitle(noArticle(q.title));
  if (!want) return 0;
  if (names.some((n) => plainTitle(n) === want)) return 2;
  return names.concat(otherNames).some((n) => { const p = plainTitle(noArticle(n)); return p && p === bare; }) ? 1 : 0;
}
const showName = (f) => f.parent_title || (/ - S\d+E\d+/i.test(f.movie_name || '') ? f.movie_name.replace(/ - S\d+E\d+.*$/i, '') : f.title);
const scoreOf = (q, s) => (s.exact ? 3 : titleScore(q, [q.season != null ? showName(s.film) : s.film.title], [], q.season != null ? null : s.film.year));
/** OpenSubtitles' own list of films knows the ones whose few subtitles drown among a famous namesake's. */
async function byFilm(q, ep) {
  const look = async (y) => (await api('GET', '/features?query=' + encodeURIComponent(q.title.toLowerCase()) + (y ? '&year=' + y : ''))).data || [];
  let best = 0, ids = [];
  const take = (list) => list.forEach((x) => {
    const a = x.attributes || {}, show = /tv/i.test(a.feature_type || '');
    if (a.feature_type && show !== (q.season != null)) return;
    const n = titleScore(q, [a.title], [a.original_title].concat(a.title_aka || []), q.season != null ? null : a.year);
    if (n > best) { best = n; ids = []; }
    if (n && n === best && ids.indexOf(a.feature_id) < 0) ids.push(a.feature_id);
  });
  take(await look(q.season == null && q.year));
  if (!best && q.year && q.season == null) take(await look());
  let out = [];
  for (const id of ids.slice(0, 3)) out = out.concat(await find(q.season != null ? Object.assign({ parent_feature_id: id }, ep) : { id }));
  return { best, list: out };
}

/** Title / year / SxxEyy guessed from the file name, falling back to the folder title. */
export function queryFrom(videoUrl, seriesTitle) {
  const file = decode(lastSegment(videoUrl));
  const m = /\bs(\d{1,2})[ ._-]*e(\d{1,3})\b/i.exec(file) || /\b(\d{1,2})x(\d{2,3})\b/i.exec(file);
  const own = m && m.index === 0 ? '' : displayTitle(m ? file.slice(0, m.index) : file).replace(/^[ .-]+|[ .-]+$/g, '');
  const title = seriesTitle && (m || own.length < 2) ? displayTitle(seriesTitle) : own || displayTitle(seriesTitle || '');
  return { title, year: m ? null : +(year(file) || year(seriesTitle || '')) || null, season: m ? +m[1] : null, episode: m ? +m[2] : null };
}

/**
 * Subtitles made for this exact file first (by fingerprint), then those of the same film; most downloaded first.
 * Only when there are none: those of similarly named films, marked with other = the film's name.
 * typed: a title the person typed instead ("Hail Mary 2026").
 */
export async function searchOnline(videoUrl, seriesTitle, typed) {
  const q = queryFrom(videoUrl, seriesTitle);
  if (typed) { q.title = displayTitle(typed) || typed; q.year = q.season == null ? +year(typed) || null : null; }
  const ep = q.season != null ? { season_number: q.season, episode_number: q.episode, type: 'episode' } : {};
  const hash = await movieHash(videoUrl).catch(() => null);
  let res = [];
  if (hash) res = await find(Object.assign({ moviehash: hash }, ep)).catch(() => []);
  if (res.filter((s) => s.exact).length < 3) {
    res = res.concat(await find(Object.assign({ query: q.title, year: q.year }, ep)));
    res.forEach((s) => { s.score = scoreOf(q, s); });
    if (!res.some((s) => s.score >= 2)) {
      const own = await byFilm(q, ep).catch(() => ({ list: [] }));
      own.list.forEach((s) => { s.score = own.best; });
      res = own.list.concat(res);
    }
  }
  const seen = {};
  res = res.filter((s) => s.id && String(s.lang).toLowerCase() === 'en' && !seen[s.id] && (seen[s.id] = true));
  const best = Math.max(0, ...res.map((s) => (s.exact ? 2 : s.score || 0)));
  if (best) res = res.filter((s) => s.exact || s.score === best);
  else res.forEach((s) => { const f = s.film; s.other = (f.parent_title || f.title || s.release) + (f.year && !f.parent_title ? ' (' + f.year + ')' : ''); });
  const odd = (s) => /\bforced\b|commentary/i.test(s.release); // only foreign parts, or somebody talking about the film
  return sortBy(res, (a, b) => (b.exact - a.exact) || (odd(a) - odd(b)) || (a.sdh - b.sdh) || b.downloads - a.downloads).slice(0, 25);
}

const key = (videoUrl) => 'sub:' + videoUrl;
/** {text, offset} downloaded earlier for this video, or undefined. */
export const cachedOnline = (videoUrl) => idbGet('kv', key(videoUrl));
export const removeOnline = (videoUrl) => idbSet('kv', key(videoUrl), undefined);
export const saveOnline = (videoUrl, sub) => idbSet('kv', key(videoUrl), sub);

export async function downloadOnline(sub, videoUrl) {
  const ensure = async () => { if (!token && settings.osUser && settings.osPass) await login(settings.osUser, settings.osPass); };
  await ensure();
  const ask = () => api('POST', '/download', { file_id: sub.id, sub_format: 'srt' }, true);
  let r;
  try { r = await ask(); } catch (e) {
    if (!e.needsLogin || !settings.osUser) throw e;
    token = null; // expired: log in once more
    await ensure();
    r = await ask();
  }
  if (!r.link) throw new SubtitleError(r.message || 'No download link');
  const f = await request(r.link, { binary: true, timeout: 20000 });
  if (f.status < 200 || f.status > 299) throw new SubtitleError('Subtitle file HTTP ' + f.status);
  const saved = { text: decodeText(f.data), offset: 0 };
  await saveOnline(videoUrl, saved);
  return { saved, remaining: r.remaining == null ? -1 : r.remaining };
}

// ---------------------------------------------------------------- fingerprint
/** Size + first and last 64 KB summed as little-endian 64-bit words (four 16-bit limbs: no BigInt on older TVs). */
export function hashOf(size, head, tail) {
  const sum = [size % 65536, Math.floor(size / 65536) % 65536, Math.floor(size / 4294967296) % 65536, Math.floor(size / 281474976710656)];
  [head, tail].forEach((buf) => {
    const w = new Uint16Array(buf);
    for (let i = 0; i < w.length; i++) sum[i & 3] += w[i];
  });
  let carry = 0;
  const limbs = sum.map((v) => { const t = v + carry; carry = Math.floor(t / 65536); return t % 65536; });
  return limbs.reverse().map((v) => ('000' + v.toString(16)).slice(-4)).join('');
}

let realUrl = async (url) => url;
/** For videos whose address here isn't the one they are played from. */
export const setRealUrl = (fn) => { realUrl = fn; };
export async function movieHash(address) {
  const url = await realUrl(address);
  const CHUNK = 65536;
  const h = await request(url, { method: 'HEAD', timeout: 8000 });
  const size = +h.header('Content-Length');
  if (!(size >= CHUNK * 2)) return null;
  const part = async (from) => {
    const r = await request(url, { binary: true, timeout: 10000, headers: { Range: 'bytes=' + from + '-' + (from + CHUNK - 1) } });
    if (r.status !== 206 || r.data.byteLength !== CHUNK) throw new Error('No range support');
    return r.data;
  };
  return hashOf(size, await part(0), await part(size - CHUNK));
}
