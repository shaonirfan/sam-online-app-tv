/**
 * Reads autoindex / h5ai folder listings (port of DirectoryScraper.kt). A single regex pass
 * instead of DOMParser: folders can hold thousands of links and TV CPUs are slow.
 */
import { HttpError, getText, limiter, sleep } from './http.js';
import { decode, folderUrl, sortBy } from './names.js';
import { rootsOf } from './servers.js';
import { idbGet, idbSet, idbClear } from './store.js';

const VIDEO = /\.(mp4|mkv|avi|mov|webm|m4v|ts|flv|wmv)$/i;
const IMAGE = /\.(jpg|jpeg|png|webp|bmp)$/i;
const SUBS = /\.(srt|vtt|ass|ssa)$/i;
export const classify = (path) => (VIDEO.test(path) ? 'video' : IMAGE.test(path) ? 'image' : SUBS.test(path) ? 'subtitle' : null);
export const isFolder = (e) => e.type === 'folder';
export const isVideo = (e) => e.type === 'video';

const TTL = 10 * 60 * 1000;
let memory = {};
const network = limiter(8);
const inflight = {};
const down = {}; // host -> {n: failures in a row, until: background requests pause until}
const merge = (parts) => (parts.length === 1 ? parts[0] : sortBy([].concat.apply([], parts), (a, b) => (isFolder(b) - isFolder(a)) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0)));

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescapeHtml = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENT[e.toLowerCase()] || m;
});
const text = (html) => unescapeHtml(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

const MONTHS = 'janfebmaraprmayjunjulaugsepoctnovdec';
export function parseDate(s) {
  let m = /(\d{4})-(\d{2})-(\d{2})(?:\s+(\d{2}):(\d{2}))?/.exec(s);
  if (m) return new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)).getTime();
  m = /(\d{2})[-/]([A-Za-z]{3})[-/](\d{4})(?:\s+(\d{2}):(\d{2}))?/.exec(s);
  if (m) {
    const mon = MONTHS.indexOf(m[2].toLowerCase()) / 3;
    return mon >= 0 ? new Date(+m[3], mon, +m[1], +(m[4] || 0), +(m[5] || 0)).getTime() : 0;
  }
  m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  return m ? new Date(+m[3], m[1] - 1, +m[2]).getTime() : 0;
}

export function parseSize(s) {
  const all = s.match(/\b\d+(?:\.\d+)?\s?[KMGT](?:i?B)?\b/gi);
  if (!all) return '';
  const m = /([\d.]+)\s?([KMGT])/i.exec(all[all.length - 1]);
  const b = parseFloat(m[1]) * Math.pow(1024, 'KMGT'.indexOf(m[2].toUpperCase()) + 1);
  if (b >= 1073741824) return (b / 1073741824).toFixed(2) + ' GB';
  return b >= 1048576 ? Math.round(b / 1048576) + ' MB' : Math.round(b / 1024) + ' KB';
}

export function parseListing(html, base) {
  const baseUrl = new URL(base), basePath = decode(baseUrl.pathname).replace(/\/+$/, '');
  const re = /<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  const out = [], seen = {};
  let m;
  while ((m = re.exec(html))) {
    const href = unescapeHtml(m[1] || m[2] || m[3] || '').trim();
    if (!href || /^(#|\?|javascript:|mailto:)/i.test(href) || href === '../' || href === './') continue;
    let u;
    try { u = new URL(href, base); } catch (e) { continue; }
    if (u.host !== baseUrl.host || u.search) continue;
    // Only links *inside* this folder: drops parents, breadcrumbs, sort links and h5ai's assets.
    const path = decode(u.pathname);
    if (path.indexOf(basePath + '/') !== 0 || path.replace(/\/+$/, '') === basePath || path.indexOf('/_h5ai/') >= 0) continue;
    const type = classify(path) || (/\/$/.test(u.pathname) ? 'folder' : null);
    const url = u.origin + u.pathname, key = url.replace(/\/+$/, '');
    if (!type || seen[key]) continue;
    seen[key] = true;
    const label = text(m[4]);
    // Apache shortens long names ("Some.Long.Na..>"); the link itself has the full one.
    const name = (label && !/^parent directory$|\.\.>?$/i.test(label) ? label : path.replace(/\/+$/, '').replace(/^.*\//, '')).replace(/\/+$/, '');
    // What follows the link up to the next one holds its date and size.
    let tail = html.substr(re.lastIndex, 400);
    const cut = tail.search(/<a\s|<\/tr>/i);
    if (cut >= 0) tail = tail.slice(0, cut);
    tail = text(tail);
    out.push({ name, url, type, date: parseDate(tail), size: type === 'folder' ? '' : parseSize(tail), order: out.length });
  }
  return sortBy(out, (a, b) => (isFolder(b) - isFolder(a)) || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0));
}

/**
 * Joins lists from several servers. Once one has answered, the others get 5 more seconds; a slower one
 * is represented by its saved copy. jobs: [{now: () -> Promise(list), saved: () -> Promise(list)}]
 */
export async function gather(jobs) {
  let error = null, answered;
  const first = new Promise((r) => { answered = r; }), LATE = {};
  const parts = await Promise.all(jobs.map((j) => {
    const run = j.now().then((l) => { answered(); return l; }, (e) => { error = e; return null; });
    return Promise.race([run, first.then(() => sleep(5000)).then(() => LATE)]).then((v) => (v === LATE ? j.saved().catch(() => null) : v));
  }));
  const good = parts.filter(Boolean);
  if (!good.length) throw error || new HttpError("Can't reach the server");
  return good;
}

let virtual = () => null;
/** Addresses that aren't folders on a server: fn(url) -> Promise(entries), or null for all others. */
export const setVirtual = (fn) => { virtual = fn; };

/** The saved listing of any age (memory, then disk), or null. No network. */
export async function saved(url) {
  const base = folderUrl(url), roots = rootsOf(base);
  if (roots) {
    const parts = (await Promise.all(roots.map(saved))).filter(Boolean);
    return parts.length ? merge(parts) : null;
  }
  if (memory[base]) return memory[base].entries;
  const d = await idbGet('listings', base);
  return d ? d.entries : null;
}

/**
 * One folder's entries. Fresh listings stay in memory for 10 minutes and are saved on the TV;
 * when the server can't be reached the saved copy is returned (offline browsing).
 */
export async function list(url, opt) {
  opt = opt || {};
  const base = folderUrl(url);
  if (!opt.cacheOnly) { const v = virtual(base); if (v) return v; }
  if (opt.cacheOnly) {
    const s = await saved(base);
    if (!s) throw new Error('Not saved yet');
    return s;
  }
  // A category on several servers reads as one folder; servers that don't answer are left out.
  const roots = rootsOf(base);
  if (roots) {
    return merge(await gather(roots.map((r) => ({ now: () => list(r, opt), saved: () => saved(r) }))));
  }
  const hit = memory[base];
  if (hit && Date.now() - hit.at < TTL) return hit.entries;
  // What the person opens is always really asked, ahead of background work, and once more if the line drops.
  if (opt.force) {
    const ask = () => fetchList(base, Object.assign({}, opt, { timeout: opt.timeout || 15000 }));
    try { return await ask().catch((e) => { if (e.status) throw e; return sleep(700).then(ask); }); } catch (e) {
      const s = await saved(base);
      if (s) return s;
      throw e;
    }
  }
  try { return await fetchList(base, opt); } catch (e) {
    const s = await saved(base);
    if (s) return s;
    throw e;
  }
}

function fetchList(base, opt) {
  const id = (opt.force ? '!' : '') + base; // never wait behind a queued background request
  if (!inflight[id]) {
    const host = base.split('/')[2];
    inflight[id] = network(() => {
      // Three failures in a row: background work leaves the server alone for a minute, so it can't hold up the others.
      if (!opt.force && down[host] && Date.now() < down[host].until) throw new HttpError("Can't reach the server");
      return getText(base, opt.timeout || 15000);
    }, opt.force).then((html) => {
      delete inflight[id];
      delete down[host];
      const entries = parseListing(html, base), at = Date.now();
      memory[base] = { at, entries };
      idbSet('listings', base, { at, entries });
      return entries;
    }, (e) => {
      delete inflight[id];
      if (!e.status) {
        const d = (down[host] = down[host] || { n: 0, until: 0 });
        if (Date.now() >= d.until && ++d.n >= 3) d.until = Date.now() + 60000;
      }
      throw e;
    });
  }
  return inflight[id];
}

export const listOrEmpty = (url, opt) => list(url, opt).catch(() => []);

export function pickPoster(entries) {
  const images = entries.filter((e) => e.type === 'image');
  const named = images.filter((e) => /poster|cover|folder/i.test(e.name));
  return images.length ? (named[0] || images[0]).url : null;
}

/** First image found inside a folder, up to 3 levels deep. */
export async function findPoster(url) {
  let cur = folderUrl(url);
  for (let i = 0; i < 3; i++) {
    const entries = await listOrEmpty(cur, { timeout: 9000 }), p = pickPoster(entries);
    if (p) return p;
    const f = entries.filter(isFolder)[0];
    if (!f) return null;
    cur = f.url;
  }
  return null;
}

export function forgetMemory() { memory = {}; }
export function clearListings() { memory = {}; return idbClear('listings'); }
