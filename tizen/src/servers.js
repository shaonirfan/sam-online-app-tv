/** Where everything comes from (sources) and what the person sees (categories: the same kind of source merged). */
import { circleCategories } from './circle.js';

/** The nine DHAKA-FLIX sections, then CircleFTP's; identical to the Android app (Servers.kt). */
export const sources = [
  { id: 'english', name: 'English Movies', url: 'http://172.16.50.7/DHAKA-FLIX-7/English%20Movies/' },
  { id: 'english1080', name: 'English Movies 1080p', url: 'http://172.16.50.14/DHAKA-FLIX-14/English%20Movies%20%281080p%29/' },
  { id: 'imdb250', name: 'IMDb Top 250', url: 'http://172.16.50.14/DHAKA-FLIX-14/IMDb%20Top-250%20Movies/' },
  { id: 'hindi', name: 'Hindi Movies', url: 'http://172.16.50.14/DHAKA-FLIX-14/Hindi%20Movies/' },
  { id: 'south', name: 'South Indian Hindi Dubbed', url: 'http://172.16.50.14/DHAKA-FLIX-14/SOUTH%20INDIAN%20MOVIES/Hindi%20Dubbed/' },
  { id: 'series', name: 'TV & Web Series', url: 'http://172.16.50.12/DHAKA-FLIX-12/TV-WEB-Series/', isSeries: true },
  { id: 'anime', name: 'Anime & Cartoon', url: 'http://172.16.50.10/DHAKA-FLIX-10/Anime%20%26%20Cartoon%20TV%20Series/', isSeries: true },
  { id: 'korean', name: 'Korean TV & Web Series', url: 'http://172.16.50.14/DHAKA-FLIX-14/KOREAN%20TV%20%26%20WEB%20Series/', isSeries: true },
  { id: 'animation', name: 'Animation Movies', url: 'http://172.16.50.14/DHAKA-FLIX-14/Animation%20Movies/' },
].concat(circleCategories);

/** Shown category -> its sources, best one first. Sources not listed here get a category of their own. */
const MERGED = [
  ['english', ['english', 'english1080', 'c-english']],
  ['hindi', ['hindi', 'c-hindi']],
  ['south', ['south', 'c-southdub']],
  ['series', ['series', 'c-series']],
  ['anime', ['anime', 'c-anime']],
  ['animation', ['animation', 'c-animation']],
];
export const mergedUrl = (id, group) => 'http://sam.merged/' + id + '/' + (group ? encodeURIComponent(group) + '/' : '');

export const categories = [];
function build() {
  const done = {}, out = [];
  sources.forEach((s) => {
    if (done[s.id]) return;
    const m = MERGED.filter((x) => x[1].indexOf(s.id) >= 0)[0];
    const members = m ? m[1].map((id) => sources.filter((x) => x.id === id)[0]).filter(Boolean) : [s];
    members.forEach((x) => { done[x.id] = true; });
    const id = m ? m[0] : s.id, name = members[0].name.replace(' · Circle', '');
    // One source: its own folder. Several: a made-up address that stands for all of them.
    const c = { id, name, isSeries: !!s.isSeries, members, url: members.length > 1 ? mergedUrl(id) : s.url };
    members.forEach((x) => { x.shown = c; });
    out.push(c);
  });
  categories.splice.apply(categories, [0, categories.length].concat(out));
}
build();

/** Tests and the browser preview swap in a local fake server. */
export function setSources(list) { sources.splice.apply(sources, [0, sources.length].concat(list)); build(); }

/** Natural BD's titles: made-up addresses too, see natural.js. Not in [sources]: there are no folders to crawl. */
export const NATURAL = 'http://natural.sam/';
export const isNatural = (url) => url.indexOf(NATURAL) === 0;
/** A TV channel: http://natural.sam/live/<channel> */
export const isLive = (url) => url.indexOf(NATURAL + 'live/') === 0;
/** Its title folder, for any address inside it. */
export const titleFolder = (url) => url.replace(/^(http:\/\/natural\.sam\/[^/]+\/\d+\/(?:[^/]+\/)?).*$/, '$1');
const naturalSources = [['movie', 'Movies'], ['series', 'Series'], ['live', 'Live TV']].map(([id, name]) => ({ id: 'n-' + id, name: name + ' · Natural BD', url: NATURAL + id + '/', isSeries: id === 'series', natural: true, shown: { name, members: [] } }));

/** The source a real folder or file belongs to. */
export function sourceFor(url) {
  if (isNatural(url)) return naturalSources.filter((s) => url.indexOf(s.url) === 0)[0] || null;
  const u = url.toLowerCase();
  return sources.filter((c) => (c.roots || []).concat(c.url).some((r) => u.indexOf(r.toLowerCase()) === 0))[0] || null;
}
/** {cat, group} for a made-up merged address, else null. */
export function mergedAt(url) {
  const m = /^http:\/\/sam\.merged\/([^/]+)\/(?:([^/]+)\/)?$/.exec(url), cat = m && categories.filter((c) => c.id === m[1])[0];
  return cat ? { cat, group: m[2] ? decodeURIComponent(m[2]) : null } : null;
}
/** Name shown under a title. */
export function shownName(url) { const m = mergedAt(url), s = m ? null : sourceFor(url); return m ? m.cat.name : s ? s.shown.name : ''; }
export const serverName = (url) => { const s = sourceFor(url); return s && s.natural ? 'Natural BD' : s && s.circle ? 'CircleFTP' : 'DHAKA-FLIX'; };

/** The real folders behind a source that is spread over several servers, else null. */
export function rootsOf(url) {
  const c = sources.filter((x) => x.roots && x.roots.length > 1 && x.url === url)[0];
  return c ? c.roots : null;
}
