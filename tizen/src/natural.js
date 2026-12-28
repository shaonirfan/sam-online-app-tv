/**
 * Natural BD (naturalbd.com): a catalogue with its own video servers behind it, instead of folders to read.
 * Its titles get made-up folder addresses, so pages, history, episodes and the player treat them like all others:
 *   http://natural.sam/movie/<id>/Hail Mary (2026)/Hail Mary (2026).mp4
 *   http://natural.sam/series/<id>/Friends (1994)/Season 1/Friends S01E02.mp4
 * The real links are asked for when something is played.
 */
import { NATURAL, isLive, isNatural, titleFolder } from './servers.js';
import { decode, folderUrl, pad2, titleKey } from './names.js';
import { getText } from './http.js';
import { setVirtual } from './scraper.js';
import { addCopy } from './versions.js';

let call = null;
/** fn({path, body}) -> Promise({status, data}): body undefined = GET, null = POST without one. It sends one request with the site's network pass and sign-in. */
export function setTransport(fn, base) { call = fn; site.base = base; }
export const site = { base: '' };
export const isOn = () => !!call;

/** code: SIGNIN | NETWORK | DOWN | NONE */
export class NaturalError extends Error { constructor(message, code) { super(message); this.code = code; this.plain = true; } }

async function ask(path, body) {
  if (!call) throw new NaturalError('Natural BD is not set up', 'DOWN');
  let r;
  try { r = await call({ path, body }); } catch (e) { throw new NaturalError("Natural BD isn't answering.", 'DOWN'); }
  let j = null;
  try { j = JSON.parse(r.data); } catch (e) { /* not JSON */ }
  if (r.status === 403) throw new NaturalError("Natural BD opens only on its partner internet lines, and it didn't accept this one.", 'NETWORK');
  if (r.status === 401) throw new NaturalError('Sign in to Natural BD first.', 'SIGNIN');
  if (r.status < 200 || r.status > 299 || !j) { const e = new NaturalError("Natural BD couldn't answer (" + ((j && j.error) || 'HTTP ' + r.status) + ').', 'DOWN'); e.status = r.status; throw e; }
  return Object.assign(j, { httpStatus: r.status });
}

// ---------------------------------------------------------------- the catalogue
const nameOf = (i) => (i.title || i.original_title || 'Untitled') + (i.year ? ' (' + i.year + ')' : '');
const enc = (s) => encodeURIComponent(s);
export function itemOf(i) {
  const isSeries = i.media_type === 'series', name = nameOf(i);
  return { title: name, url: NATURAL + (isSeries ? 'series/' : 'movie/') + i.id + '/' + enc(name) + '/', poster: i.poster_url || null, y: i.year || 0, isSeries, isVideo: false, subtitle: 'Natural BD', q: [], servers: ['Natural BD'], d: Date.parse(i.updated_at) || 0 };
}
const query = (o) => Object.keys(o).filter((k) => o[k] != null && o[k] !== '' && o[k] !== 0).map((k) => k + '=' + enc(o[k])).join('&');

/** One page of titles: {items, count, next}. o: {q, genre, language, year, sort}; at most 60 at once. */
export async function browse(kind, o, offset, limit) {
  const n = limit || 60, r = await ask('/api/v1/catalog/browse?' + query(Object.assign({ type: kind, limit: n }, o)) + '&offset=' + (offset || 0));
  const raw = r.items || [];
  return { items: raw.map(itemOf), count: r.count || 0, next: (offset || 0) + raw.length, more: raw.length > 0 && (offset || 0) + raw.length < (r.count || 0) };
}
const facts = {};
export async function facets(kind) { return facts[kind] || (facts[kind] = await ask('/api/v1/catalog/facets?type=' + kind)); }

/** Movies and series that match; best first as the site orders them. */
export async function search(text) {
  const [m, s] = await Promise.all(['movie', 'series'].map((k) => browse(k, { q: text }, 0, 24).then((r) => r.items)));
  return m.concat(s);
}

const looked = {};
/** Is this title there too? Then versionsOf() lists it from now on. Resolves to true if it was found. */
export function find(name, isSeries) {
  const key = titleKey(name);
  if (!call || !key) return Promise.resolve(false);
  const id = (isSeries ? 's|' : 'm|') + key, [t, y] = key.split('|');
  if (!looked[id]) {
    looked[id] = browse(isSeries ? 'series' : 'movie', { q: t.slice(-5) === ' ' + y ? t.slice(0, -5) : t }, 0, 24).then((r) => {
      const hit = r.items.filter((i) => titleKey(i.title) === key);
      hit.forEach((i) => addCopy(i.title, i.url, isSeries));
      return hit.length > 0;
    }).catch(() => { delete looked[id]; return false; });
  }
  return looked[id];
}

// ---------------------------------------------------------------- one title as folders
const KEEP = 5 * 60 * 1000, titles = {};
function parse(url) {
  const m = /^http:\/\/natural\.sam\/(movie|series)\/(\d+)\/(?:([^/]+)\/)?(?:Season%20(\d+)\/)?(?:([^/]+)\.mp4)?$/.exec(url);
  if (!m) return null;
  const e = m[5] && / S(\d+)E(\d+)$/.exec(decode(m[5]));
  return { kind: m[1], id: +m[2], season: m[4] != null ? +m[4] : null, episode: e ? +e[2] : null };
}
/** {item, streams} or {item, seasons: [{season, episodes: [{season, episode, streams}]}]} */
function details(kind, id, fresh) {
  const k = kind + id, old = titles[k];
  if (old && !fresh && Date.now() - old.at < KEEP) return old.data;
  const t = titles[k] = { at: Date.now(), data: ask('/api/v1/catalog/play/' + kind + '/' + id) };
  t.data.catch(() => { if (titles[k] === t) delete titles[k]; });
  return t.data;
}
export function forget() { Object.keys(titles).forEach((k) => delete titles[k]); Object.keys(looked).forEach((k) => delete looked[k]); }

const best = (streams) => { const q = (streams || []).map((s) => parseInt(s.quality, 10)).filter((n) => n > 0); return q.length ? Math.max.apply(null, q) + 'p' : ''; };
async function folder(url) {
  const at = parse(url);
  if (!at) throw new NaturalError('This title is no longer on Natural BD.', 'NONE');
  const d = await details(at.kind, at.id), i = d.item || {}, name = nameOf(i), root = NATURAL + at.kind + '/' + at.id + '/' + enc(name) + '/', out = [];
  const add = (e) => out.push(Object.assign({ date: 0, size: '', order: out.length }, e));
  if (at.kind === 'movie') {
    if (!(d.streams || []).length) throw new NaturalError("Natural BD has this title in its list, but no video of it yet.", 'NONE');
    add({ name: name + '.mp4', url: root + enc(name) + '.mp4', type: 'video', size: best(d.streams) });
  } else {
    const seasons = (d.seasons || []).filter((s) => s.season != null && (s.episodes || []).length);
    if (!seasons.length) throw new NaturalError("Natural BD has this series in its list, but no episodes yet.", 'NONE');
    if (at.season == null) seasons.forEach((s) => add({ name: 'Season ' + s.season, url: root + 'Season%20' + s.season + '/', type: 'folder' }));
    else seasons.filter((s) => s.season === at.season).forEach((s) => s.episodes.forEach((e) => {
      const file = (i.title || 'Episode') + ' S' + pad2(e.season) + 'E' + pad2(e.episode);
      add({ name: file + '.mp4', url: root + 'Season%20' + s.season + '/' + enc(file) + '.mp4', type: 'video', size: best(e.streams) });
    }));
  }
  if (i.poster_url) add({ name: 'poster.jpg', url: i.poster_url, type: 'image' });
  return out;
}
setVirtual((url) => (isNatural(url) ? folder(folderUrl(url)) : null));

// ---------------------------------------------------------------- live TV
let seen = null;
const show = (p) => { // "LIVE - Title; more"
  const t = p && String(p.title || '').replace(/^live\s*[-:–]\s*/i, '').split(';')[0].replace(/[\s:]+$/, '').trim(), from = p && Date.parse(p.start), to = p && Date.parse(p.stop);
  return t ? { title: t, from: from || 0, to: to || 0 } : null;
};
/** {channels: [{id, title, url, poster, group, now, next, sport}], groups: [name]}; now / next: {title, from, to} or null. Kept for a minute. */
export async function channels(fresh) {
  if (seen && !fresh && Date.now() - seen.at < 55000) return seen.data;
  const r = await ask('/api/v1/livetv/channels'), had = {}, list = (r.channels || []).filter((c) => c.stream_name && c.health_state !== 'offline' && !had[c.stream_name] && (had[c.stream_name] = true)).map((c) => ({
    id: c.stream_name, title: c.display_title || c.stream_name, url: NATURAL + 'live/' + enc(c.stream_name), poster: full(((c.logo || {}).url || '/livetv/logos/fallback.svg').trim()), group: c.group_name || 'More channels', now: show(c.now), next: show(c.next), sport: !!c.live_sport, live: true, quality: /x(\d+)/.test(c.resolution || '') ? RegExp.$1 + 'p' : '',
  }));
  seen = { at: Date.now(), data: { channels: list, groups: list.map((c) => c.group).filter((g, i, a) => a.indexOf(g) === i) } };
  return seen.data;
}
/** What is on right now; the list can be a minute old, so a programme that has ended gives way to the next one. */
export const onNow = (c) => { const t = Date.now(); return c.now && (!c.now.to || c.now.to > t) ? c.now : c.next && c.next.from <= t && c.next.to > t ? c.next : null; };
/** A link lasts about an hour; then a new one has to be asked for. */
async function liveStream(url) {
  const id = decode(url.slice((NATURAL + 'live/').length));
  const r = await ask('/api/v1/livetv/play/' + enc(id), null).catch((e) => { throw e.status === 409 ? new NaturalError('This channel is off the air right now.', 'NONE') : e; });
  if (!r.playlist_url) throw new NaturalError('Natural BD gave no link for this channel.', 'NONE');
  return [{ url: full(r.playlist_url), source: 'live', label: 'Live', quality: '', mkv: false, subs: [], until: Date.parse(r.expires_at) || 0 }];
}

// ---------------------------------------------------------------- playing
const pick = (d, at) => (at.kind === 'movie' ? d.streams : ((d.seasons || []).filter((s) => s.season === at.season)[0] || { episodes: [] }).episodes.filter((e) => e.episode === at.episode).map((e) => e.streams)[0]) || [];
const full = (u) => (/^https?:/.test(u) ? u : site.base + u);
/**
 * Where a video can be played from, best first:
 * [{url, source, label: 'Server 1', quality, mkv, subs: [{url, lang, label}]}]
 */
export async function streams(videoUrl) {
  if (isLive(videoUrl)) return liveStream(videoUrl);
  const at = parse(videoUrl);
  if (!at) throw new NaturalError('This title is no longer on Natural BD.', 'NONE');
  const d = await details(at.kind, at.id), i = d.item || {}, body = { title: i.title, year: i.year, catalog_item_id: at.id, refresh: false };
  if (at.kind === 'series') Object.assign(body, { season: at.season, episode: at.episode });
  // The site itself asks this way first, and falls back to the title's own list.
  let l = await ask('/api/streams/' + (at.kind === 'movie' ? 'movie' : 'episode'), body).then((r) => r.streams || [], (e) => { if (e.code !== 'DOWN') throw e; return []; });
  if (!l.length) l = pick(await details(at.kind, at.id, true), at);
  if (!l.length) throw new NaturalError('Natural BD has no working copy of this video right now.', 'NONE');
  // Someone who isn't signed in gets the list without its links.
  const open = l.filter((s) => s.direct_playback_url || s.playback_url);
  if (!open.length) throw new NaturalError('Sign in to Natural BD first.', 'SIGNIN');
  return open.map((s) => ({
    url: full(s.direct_playback_url || s.playback_url), hls: s.direct_playback_url && s.playback_url ? full(s.playback_url) : '', source: s.source || '', label: String(s.source_label || s.source || 'Server').replace(/\s*-\s*/, ' '), quality: s.quality || '', mkv: /matroska/.test((s.media || {}).container || ''),
    subs: (s.subtitles || []).filter((t) => t.url).map((t) => ({ url: full(t.url), lang: t.language || 'und', label: t.label || 'Subtitles' })),
  }));
}
/** Real links for a whole playlist: the first one asked for freshly, the others from the title's own list. null = none. */
export const realUrls = (urls) => Promise.all(urls.map(async (u, k) => {
  if (!k || !isNatural(u)) return realUrl(u);
  const at = parse(u), s = pick(await details(at.kind, at.id), at).filter((x) => x.direct_playback_url || x.playback_url)[0];
  return s ? full(s.direct_playback_url || s.playback_url) : null;
}).map((p, k) => (k ? p.catch(() => null) : p)));
/** The real link of any address; ordinary ones stay as they are. */
export const realUrl = async (url) => (isNatural(url) ? (await streams(url))[0].url : url);

/** A text file of the site (a subtitle). */
export async function siteText(url) {
  if (url.indexOf(site.base + '/') !== 0) return getText(url, 12000);
  const r = await call({ path: url.slice(site.base.length) });
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  return r.data;
}

// ---------------------------------------------------------------- the account
/** {name} when signed in, null when not. */
export async function account() {
  try { const r = await ask('/api/v1/auth/me'); return r.user ? { name: r.user.display_name || r.user.email || 'your account' } : null; } catch (e) { if (e.code === 'SIGNIN') return null; throw e; }
}
/** Starts signing in with a code, as the site does for TVs: {code, link, poll(), every (ms), until}. poll: 'waiting' | 'done' | 'expired'; throws when the site took the code but this app still isn't signed in */
export async function startSignIn(device) {
  const r = await ask('/api/v1/auth/device/start', { name: device, web: true }).catch((e) => { // web: the sign-in comes as a cookie, as for its own pages
    throw e.status === 429 ? new NaturalError('Natural BD wants a pause after so many codes. Try again in about ten minutes.', 'WAIT') : e;
  });
  return {
    code: r.code, link: site.base + (r.link_path || '/link'), every: Math.max(3, r.interval || 4) * 1000, until: Date.now() + (r.expires_in || 600) * 1000,
    poll: async () => {
      let x;
      try { x = await ask('/api/v1/auth/device/poll', { poll_id: r.poll_id }); } catch (e) { return e.status === 404 ? 'expired' : 'waiting'; }
      if (x.httpStatus !== 200) return 'waiting';
      forget();
      if (await account()) return 'done';
      throw new NaturalError('Natural BD took the code, but the sign-in did not reach this app (' + Object.keys(x).filter((k) => k !== 'httpStatus').join(', ') + ').', 'LOST');
    },
  };
}
export const signOut = () => ask('/api/v1/auth/logout', {}).then(forget);
export { isLive, isNatural, titleFolder };
