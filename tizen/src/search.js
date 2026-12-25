/** Library-wide title index and ranked search (port of SearchRepository.kt). */
import { sourceFor, shownName, sources as origins } from './servers.js';
import { setIndexLookup } from './versions.js';
import { decode, displayTitle, normalize, parentUrl, sortBy, titleKey, year } from './names.js';
import { listOrEmpty } from './scraper.js';
import { limiter, sleep } from './http.js';
import { getPoster, idbGet, idbSet } from './store.js';

const GROUP = /(★|\s[—–-]\s|^\(?\d{4}\)?(\s|$|-)|^\(?\d{4}\s*[—–-]\s*\d{4}\)?|^[a-z0-9#]\s*[—–-]\s*[a-z0-9]$|^[a-z0-9#]$|^(tv\s+)?(movies|series|collection|dubbed|1080p|720p|4k|hindi|english|bangla|korean|anime|cartoon)\b)/i;
const DAY = 864e5;
const sources = () => origins.map((c) => c.id).join() + '#3'; // the number changes when titles are cleaned differently

let entries = [], loading = null, building = null;
export const state = { ready: false, building: false, count: 0, builtAt: 0 };
let listener = () => {};
export const onState = (fn) => { listener = fn; };
const notify = (patch) => { Object.assign(state, patch); listener(state); };

function entry(title, url, cat, isVideo, d) {
  return { title, url, d: d || 0, cat: cat.name, isSeries: !!cat.isSeries, isVideo, key: normalize(title), t: normalize(displayTitle(title)) };
}

/** Saved with every field pre-computed, so loading ~30k titles is a plain read. */
export function load() {
  if (!loading) {
    loading = idbGet('kv', 'index').then((d) => {
      if (d && d.v === 1) { entries = d.entries; notify({ ready: entries.length > 0, count: entries.length, builtAt: d.src === sources() ? d.builtAt : 0 }); } // new sections: refresh soon
    });
  }
  return loading;
}

/** Loads the saved index now; a refresh crawl (missing or over a day old) waits [delay] ms. */
export async function warmUp(delay) {
  await load();
  if (state.ready && Date.now() - state.builtAt < DAY) return;
  if (delay) await sleep(delay);
  if (state.ready && Date.now() - state.builtAt < DAY) return; // built meanwhile
  return rebuild();
}

export function rebuild() {
  if (building) return building;
  const run = async () => {
    await load();
    const had = state.ready, fresh = [], crawlPermit = limiter(3); // leaves connections for browsing
    if (!had) entries = fresh; // searchable while the first index is still growing
    notify({ building: true });
    const crawl = async (cat, url, depth) => {
      const items = await crawlPermit(() => listOrEmpty(url));
      const children = [];
      for (let i = 0; i < items.length; i++) {
        const e = items[i];
        if (i && i % 150 === 0) await sleep(0); // keep the remote responsive on slow TVs
        if (e.type === 'folder') {
          const n = decode(e.name);
          const group = cat.circle ? cat.years && depth === 0 : (GROUP.test(n) || n.length <= 2) && depth < 2;
          if (group) children.push(e.url);
          else fresh.push(entry(e.name, e.url, cat, false, e.date));
        } else if (e.type === 'video') fresh.push(entry(e.name, e.url, cat, true, e.date));
      }
      if (!had) notify({ count: fresh.length });
      await Promise.all(children.map((c) => crawl(cat, c, depth + 1)));
    };
    await Promise.all(origins.map((c) => crawl(c, c.url, 0)));
    const seen = {}, result = fresh.filter((e) => (seen[e.url] ? false : (seen[e.url] = true)));
    // A crawl made while the servers are unreachable must not replace a good index.
    if (result.length && (!had || result.length > entries.length * 0.5)) {
      entries = result;
      const builtAt = Date.now();
      await idbSet('kv', 'index', { v: 1, builtAt, entries, src: sources() });
      notify({ builtAt });
    }
    notify({ building: false, ready: entries.length > 0, count: entries.length });
  };
  const end = () => { building = null; if (state.building) notify({ building: false }); };
  building = run().then(end, end);
  return building;
}

/** All indexed entries of the given sources (by name): [{title, url, d, isVideo, isSeries, t}] */
export const entriesOf = (names) => entries.filter((e) => names.indexOf(e.cat) >= 0);

export function search(query, limit) {
  const q = normalize(query);
  if (!q) return [];
  const tokens = q.split(' '), multi = tokens.length > 1, hits = [];
  const all = (s) => tokens.every((k) => s.indexOf(k) >= 0);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i], t = e.t;
    let r;
    if (t === q) r = 0;
    else if (t.indexOf(q + ' ') === 0) r = 1;
    else if ((' ' + t + ' ').indexOf(' ' + q + ' ') >= 0) r = 2;
    else if (t.indexOf(q) === 0) r = 3;
    else if (t.indexOf(' ' + q) >= 0) r = 4;
    else if (t.indexOf(q) >= 0) r = 5;
    else if (multi && all(t)) r = 6;
    else if (e.key.indexOf(q) >= 0) r = 7;
    else if (multi && all(e.key)) r = 8;
    else continue;
    hits.push({ r: r + (e.isVideo ? 10 : 0), e, y: +(year(e.title) || 0) });
  }
  const seen = {}, out = [];
  const sorted = sortBy(hits, (a, b) => a.r - b.r || a.e.t.length - b.e.t.length || b.y - a.y);
  for (let i = 0; i < sorted.length && out.length < (limit || 150); i++) {
    // One result per title and year, however many servers and qualities have it.
    const e = sorted[i].e, key = titleKey(e.title), k = key ? (e.isSeries ? 's|' : 'm|') + key : e.t + '|' + e.cat, first = seen[k];
    if (first) {
      if (!first.isVideo && !e.isVideo) {
        const a = sourceFor(first.url), b = sourceFor(e.url);
        if (a && b && !!a.circle !== !!b.circle) first.both = true;
        // DHAKA-FLIX's copy is the one opened first.
        if (a && b && a.circle && !b.circle) Object.assign(first, { title: e.title, url: e.url, subtitle: shownName(e.url), poster: first.poster || getPoster(e.url) });
      }
      continue;
    }
    out.push(seen[k] = { title: e.title, url: e.url, subtitle: shownName(e.url) || e.cat, isVideo: e.isVideo, isSeries: e.isSeries, poster: getPoster(e.isVideo ? parentUrl(e.url) : e.url) });
  }
  return out;
}

/** Every indexed copy of a title: key is "title|year". */
setIndexLookup((key, isSeries) => {
  const t = key.slice(0, key.lastIndexOf('|'));
  return entries.filter((e) => !e.isVideo && !!e.isSeries === isSeries && e.t.indexOf(t) === 0 && titleKey(e.title) === key);
});

export function suggestions(query, results) {
  const q = normalize(query), seen = {}, out = [];
  if (!q) return out;
  for (let i = 0; i < results.length && out.length < 6; i++) {
    const t = displayTitle(results[i].title), n = normalize(t);
    if (results[i].isVideo || seen[n] || (n.indexOf(q) !== 0 && n.indexOf(' ' + q) < 0)) continue;
    seen[n] = true;
    out.push(t);
  }
  return out;
}
