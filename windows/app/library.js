/** Titles as the pages show them: every category's full list, built from the search index. */
import { categories, serverName, sources } from '../../tizen/src/servers.js';
import { displayTitle, folderUrl, sortBy, titleKey, year } from '../../tizen/src/names.js';
import { entriesOf, state } from '../../tizen/src/search.js';
import * as store from '../../tizen/src/store.js';

export const quality = (name) => { const m = /(2160p|\b4k\b|1080p|720p|480p)/i.exec(name); return m ? (/4k/i.test(m[1]) ? '2160p' : m[1].toLowerCase()) : ''; };
const made = {};

/** Every title of a category once: {title, name, y, url, d, q: [qualities], servers: [names], n: copies, isSeries, isVideo} */
export function titlesOf(cat) {
  const stamp = state.builtAt + '|' + (state.building && !state.ready ? state.count : '') + '|' + state.count;
  if (made[cat.id] && made[cat.id].stamp === stamp) return made[cat.id].list;
  const names = cat.members.map((m) => m.name), seen = new Map(), list = [];
  sortBy(entriesOf(names), (a, b) => names.indexOf(a.cat) - names.indexOf(b.cat)).forEach((e) => {
    const k = titleKey(e.title) || e.t, q = quality(decodeURIComponentSafe(e.title)), s = serverName(e.url);
    let t = seen.get(k);
    if (!t) { t = { title: e.title, name: displayTitle(e.title), y: +(year(e.title) || 0), url: e.url, d: 0, q: [], servers: [], n: 0, isSeries: e.isSeries, isVideo: e.isVideo }; seen.set(k, t); list.push(t); }
    if (t.isVideo && !e.isVideo) Object.assign(t, { url: e.url, title: e.title, isVideo: false });
    t.d = Math.max(t.d, e.d || 0); t.n++;
    if (q && !t.q.includes(q)) t.q.push(q);
    if (!t.servers.includes(s)) t.servers.push(s);
  });
  made[cat.id] = { stamp, list };
  return list;
}
const decodeURIComponentSafe = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };

const text = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
export const SORTS = [['new', 'Newest first'], ['name', 'Name, A to Z'], ['year', 'Release year'], ['old', 'Oldest first']];
export function sorted(list, how) {
  const by = { name: (a, b) => text.compare(a.name, b.name), new: (a, b) => b.d - a.d || b.y - a.y || text.compare(a.name, b.name), year: (a, b) => b.y - a.y || text.compare(a.name, b.name), old: (a, b) => (a.y || 9999) - (b.y || 9999) || text.compare(a.name, b.name) }[how];
  return list.slice().sort(by);
}

/** Watched state of one file. */
export const watched = (url) => store.fraction(store.progressFor(url)) > 0.95;
export function setWatched(items, on, parent) {
  items.forEach((v) => { if (on) store.saveProgress({ url: v.url, title: v.title, seriesTitle: parent && displayTitle(parent.title), parentUrl: parent && folderUrl(parent.url), poster: parent && parent.poster, pos: 1, dur: 1, at: Date.now() }); else store.removeProgress(v.url); });
}
export const hasServer = (name) => sources.some((s) => (s.circle ? 'CircleFTP' : 'DHAKA-FLIX') === name);
export { categories };
