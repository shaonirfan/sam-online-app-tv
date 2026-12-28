/** The same movie or series on both servers (or in two qualities) shown once, with all its copies known. */
import { decode, folderUrl, lastSegment, naturalCompare, sortBy, titleKey } from './names.js';
import { mergedUrl, serverName, sourceFor } from './servers.js';
import { gather, isFolder, list } from './scraper.js';

const known = {}; // key -> {url: raw folder name}
const keyOf = (name, isSeries) => { const k = titleKey(name); return k ? (isSeries ? 's|' : 'm|') + k : null; };

/** One item per title, first copy first. items: [{title, url, ...}] */
export function mergeTitles(items) {
  const seen = {}, out = [];
  items.forEach((i) => {
    const s = sourceFor(i.url), k = keyOf(i.title, s && s.isSeries);
    if (!k) { out.push(i); return; }
    (known[k] = known[k] || {})[folderUrl(i.url)] = i.title;
    if (seen[k]) { if (!seen[k].poster && i.poster) seen[k].poster = i.poster; return; }
    seen[k] = i;
    out.push(i);
  });
  return out;
}

/** A copy found some other way than in a listing. */
export function addCopy(name, url, isSeries) { const k = keyOf(name, isSeries); if (k) (known[k] = known[k] || {})[folderUrl(url)] = name; }

let indexLookup = () => [];
/** The search index knows every copy: fn(titleKey, isSeries) -> [{title, url}] */
export const setIndexLookup = (fn) => { indexLookup = fn; };

/** "CircleFTP · 1080p WEB-DL · Hin+Eng" */
export function versionLabel(name, url) {
  const n = decode(name), out = [serverName(url)];
  const q = /(2160p|1080p|720p|480p)/i.exec(n), kind = /\b(WEB-?DL|WEB-?Rip|Blu-?Ray|BR-?Rip|HD-?Rip|HDTV|DVD-?Rip|HDTC|HDCAM|CAM)\b/i.exec(n);
  if (q || kind) out.push([q && q[0], kind && kind[0]].filter(Boolean).join(' '));
  const langs = /\[([A-Za-z]{3,}(?:\+[A-Za-z]{3,})+)/.exec(n), dub = /\b(dual audio|multi audio|hindi dubbed)\b/i.exec(n);
  if (langs || dub) out.push(langs ? langs[1] : dub[0]);
  return out.join(' · ');
}

/** Every copy of a title folder: [{url, title, label, server}], this one included. */
export function versionsOf(url, name) {
  const u = folderUrl(url), s = sourceFor(u), k = keyOf(name || lastSegment(u), s && s.isSeries), all = {};
  if (k) {
    Object.keys(known[k] || {}).forEach((x) => { all[x] = known[k][x]; });
    indexLookup(k.slice(2), !!(s && s.isSeries)).forEach((e) => { all[folderUrl(e.url)] = e.title; });
  }
  all[u] = all[u] || name || decode(lastSegment(u));
  const order = (x) => { const c = sourceFor(x); return c ? (c.natural ? 8 : c.shown.members.indexOf(c)) : 9; };
  const out = sortBy(Object.keys(all), (a, b) => order(a) - order(b) || naturalCompare(b, a)).map((x) => ({ url: x, title: all[x], label: versionLabel(all[x], x), server: serverName(x) }));
  // Two copies with the same label stay apart by number.
  const n = {};
  out.forEach((v) => { n[v.label] = (n[v.label] || 0) + 1; if (n[v.label] > 1) v.label += ' (' + n[v.label] + ')'; });
  return out;
}

// ---------------------------------------------------------------- merged categories
const YEARLIKE = /^\(?((?:19|20)\d{2})\)?(?:\s*(?:&|and)\s*(before|after)|\s*[-–—]\s*((?:19|20)\d{2}))?/i;
const GROUP = /(★|\s[—–-]\s|^[a-z0-9#]\s*[—–-]\s*[a-z0-9]$)/i;
/** "(2024) 1080p" and "2024" are the same shelf; null = not a year folder. */
export function shelfOf(name) {
  const n = decode(name).trim(), m = YEARLIKE.exec(n);
  if (!m || /\((?:TV|(?:19|20)\d{2})/i.test(n.slice(m[0].length))) return null;
  return m[2] ? m[1] + ' & ' + m[2][0].toUpperCase() + m[2].slice(1).toLowerCase() : m[3] ? m[1] + '-' + m[3] : m[1];
}

/** Titles of a series source as one flat list ("TV Series ★ A — L" folders are opened). */
async function flat(src, opt) {
  const top = (await list(src.url, opt)).filter(isFolder);
  if (src.circle) return top;
  const parts = await Promise.all(top.map((e) => (GROUP.test(decode(e.name)) ? list(e.url, opt).then((l) => l.filter(isFolder), () => []) : [e])));
  return [].concat.apply([], parts);
}
const flatten = (parts) => [].concat.apply([], parts);
const onlyFolders = (url, opt) => list(url, opt).then((l) => l.filter(isFolder));
const both = (items, fn, opt) => gather(items.map((x) => ({ now: () => fn(x, opt), saved: () => fn(x, { cacheOnly: true }) }))).then(flatten);

/** Entries of a merged category (shelves for movies, titles for series) or of one shelf. */
export async function listMerged(cat, group, opt) {
  if (cat.isSeries) return both(cat.members, flat, opt);
  const tops = await both(cat.members.map((m) => m.url), onlyFolders, opt);
  const shelves = {}, out = [];
  tops.forEach((e) => {
    const label = shelfOf(e.name);
    if (!label) { out.push(e); return; }
    if (!shelves[label]) { shelves[label] = { name: label, type: 'folder', date: 0, order: out.length, parts: [] }; out.push(shelves[label]); }
    shelves[label].parts.push(e.url);
    shelves[label].date = Math.max(shelves[label].date, e.date || 0);
  });
  if (group) {
    if (!shelves[group]) throw new Error('This folder is no longer on the servers');
    return both(shelves[group].parts, onlyFolders, opt);
  }
  return out.map((e) => (e.parts ? Object.assign(e, { url: mergedUrl(cat.id, e.name) }) : e));
}
