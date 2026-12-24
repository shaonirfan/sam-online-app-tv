/**
 * CircleFTP (circleftp.net): every section with playable video, spread over many servers.
 * Its folders hold no pictures, so posters come from the CircleFTP website's own title list.
 */
import { decode, displayTitle, folderUrl, normalize, year } from './names.js';
import { classify } from './scraper.js';
import { request } from './http.js';

const F = (n, path) => 'http://' + n + '.circleftp.net/FILE/' + path + '/';
const TV = 'English%20%26%20Foreign%20TV%20Series', DUB = 'English%20%26%20Foreign%20Dubbed%20Movies', ANIME = 'English%20%26%20Foreign%20Anime%20Series';
const SOUTH = 'Tamil%20Telugu%20%26%20Others', EN = 'English%20Movies';

/** years: the first level is only years / languages, the titles are below it. Newest server first. */
export const circleCategories = [
  { id: 'c-english', name: 'English Movies · Circle', roots: [F('index2', EN), F('index', EN)], years: true },
  { id: 'c-hindi', name: 'Hindi Movies · Circle', roots: [F('index1', 'Hindi%20Movies')], years: true },
  { id: 'c-southdub', name: 'South Hindi Dubbed · Circle', roots: [F('ftp13', SOUTH + '%20Hindi%20Dubbed'), F('ftp17', SOUTH + '%20Hindi%20Dubbed')], years: true },
  { id: 'c-dubbed', name: 'Hollywood Hindi Dubbed · Circle', roots: [F('index2', DUB), F('index', DUB)], years: true },
  { id: 'c-series', name: 'TV Series · Circle', roots: [F('ftp11', TV), F('ftp7', TV), F('ftp9', TV), F('ftp4', TV), F('ftp12', TV), F('ftp6', TV), F('ftp10', 'File/' + TV)], isSeries: true },
  { id: 'c-dubseries', name: 'Dubbed TV Series · Circle', roots: [F('ftp16', 'Dubbed%20TV%20Series%20%26%20Shows')], isSeries: true },
  { id: 'c-hindiseries', name: 'Hindi TV Series · Circle', roots: [F('ftp8', 'Hindi%20TV%20Series')], isSeries: true },
  { id: 'c-anime', name: 'Anime Series · Circle', roots: [F('ftp17', ANIME), F('ftp15', ANIME)], isSeries: true },
  { id: 'c-south', name: 'Tamil Telugu & Others · Circle', roots: [F('ftp13', SOUTH), F('ftp17', SOUTH)], years: true },
  { id: 'c-animation', name: 'Animation Movies · Circle', roots: [F('ftp5', 'Animation%20Movies')], years: true },
  { id: 'c-animdub', name: 'Animation Dubbed · Circle', roots: [F('ftp5', 'Animation%20Dubbed%20Movies')], years: true },
  { id: 'c-foreign', name: 'Foreign Language · Circle', roots: [F('ftp5', 'Foreign%20Language%20Movies')], years: true },
  { id: 'c-docu', name: 'Documentary · Circle', roots: [F('ftp5', 'Documentary')] },
  { id: 'c-indian', name: 'Indian TV Shows · Circle', roots: [F('ftp8', 'Indian%20TV%20Shows')] },
  { id: 'c-wwe', name: 'WWE Wrestling · Circle', roots: [F('ftp5', 'WWE%20Wrestling')], anyYear: true },
  { id: 'c-awards', name: 'Awards Shows · Circle', roots: [F('ftp5', 'English%20Awards%20Show'), F('ftp8', 'Hindi%20Awards%20Shows')] },
].map((c) => Object.assign(c, { circle: true, url: c.roots.length > 1 ? 'http://circle.merged/' + c.id + '/' : c.roots[0] }));

const api = { base: 'http://new.circleftp.net:5000' };
export const setCircleApi = (base) => { api.base = base; };

/** Folder names between the category and this folder: [] for the category itself. */
export function pathIn(cat, url) {
  const u = folderUrl(url);
  if (u === cat.url) return [];
  const root = cat.roots.filter((r) => u.toLowerCase().indexOf(r.toLowerCase()) === 0)[0];
  return root ? u.slice(root.length).split('/').filter(Boolean).map(decode) : [];
}
/** Years, languages and the category itself, as opposed to a title. */
export const isCircleGroup = (cat, url) => pathIn(cat, url).length <= (cat.years ? 1 : 0);

export function posterQuery(name) {
  const cut = displayTitle(name).replace(/\s*\bTV\b[ -]*(mini[ -]*)?series\b.*$/i, '').trim();
  return cut || displayTitle(name);
}

/** The best matching post for a folder name, or null. */
export function matchPost(posts, name, anyYear) {
  const key = (s) => normalize(posterQuery(s)), want = key(name), y = year(name), clean = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const usable = posts.filter((p) => p.imageSm || p.image);
  const exact = usable.filter((p) => clean(p.title || '') === clean(name))[0];
  if (exact) return exact;
  const same = usable.filter((p) => key(p.title || '') === want || normalize(p.name || '') === want);
  // Series carry a range ("2022-2025") that differs between the two; any year in common will do.
  const all = (s) => (s.match(/(19|20)\d\d/g) || []).map(Number), ours = all(name);
  const near = (p) => { const q = all((p.title || '') + ' ' + (p.year || '')); return !y || !q.length || q.some((n) => ours.some((m) => Math.abs(n - m) <= 1)); };
  return same.filter(near)[0] || (anyYear ? same[0] : null) || null;
}

/** Poster of a movie, series, season or episode. undefined = this folder is a group. Throws if the site can't be reached. */
export async function circlePoster(cat, url) {
  const path = pathIn(cat, url), at = cat.years ? 1 : 0;
  if (classify(url)) path.pop();
  if (path.length <= at) return undefined;
  const name = path[at];
  const r = await request(api.base + '/api/posts?order=desc&limit=30&searchTerm=' + encodeURIComponent(posterQuery(name)), { timeout: 10000 });
  if (r.status !== 200) throw new Error('HTTP ' + r.status);
  const p = matchPost(JSON.parse(r.data).posts || [], name, cat.anyYear);
  return p ? api.base + '/uploads/' + (p.imageSm || p.image) : null;
}
