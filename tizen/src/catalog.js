/** Rows, folder classification (grid / movie / series), posters and play queues (port of CatalogRepository.kt). */
import { categories, isNatural, mergedAt, shownName, sourceFor, titleFolder } from './servers.js';
import { listMerged, mergeTitles, versionsOf } from './versions.js';
import { decode, displayTitle, episodeLabel, folderUrl, lastSegment, naturalCompare, parentUrl, sortBy, sortNatural, year } from './names.js';
import { classify, findPoster, isFolder, isVideo, list, listOrEmpty, pickPoster } from './scraper.js';
import { limiter, sleep } from './http.js';
import * as store from './store.js';
import { circlePoster, isCircleGroup } from './circle.js';

const SEASON = /(\bseason\b|\bs\d{1,2}\b|\bseries\s*\d{1,2}\b|\bpart\s*\d{1,2}\b|\bvol(ume)?\.?\s*\d{1,2}\b|\bbook\s*\d{1,2}\b|\bchapter\s*\d{1,2}\b)/i;
const GROUP = /(★|\s[—–-]\s|^[a-z0-9#]\s*[—–-]\s*[a-z0-9]$|^\(?\d{4}\)?(\s|$)|^\(?\d{4}\s*[—–-]\s*\d{4}\)?)/i;
const LEADING_YEAR = /^\(?(19\d{2}|20\d{2})/;

export const isSeasonName = (n) => SEASON.test(decode(n));
export function hasSeasons(entries) {
  const f = entries.filter(isFolder), n = f.filter((e) => isSeasonName(e.name)).length;
  return n > 0 && n * 2 >= f.length;
}

// ---------------------------------------------------------------- posters
const posterJobs = limiter(4);
export function cachedPoster(url) {
  return store.getPoster(classify(url) ? parentUrl(url) : folderUrl(url));
}
export async function posterFor(url) {
  const folder = classify(url) ? parentUrl(url) : folderUrl(url);
  if (store.getPoster(folder) || store.isPosterMiss(folder)) return store.getPoster(folder);
  return posterJobs(async () => {
    if (store.getPoster(folder)) return store.getPoster(folder);
    const cat = sourceFor(folder), shelf = mergedAt(folder);
    let p;
    if (shelf) {
      // A merged year shows its newest title's poster.
      const e = shelf.group && byDate(await listMerged(shelf.cat, shelf.group).catch(() => []))[0], src = e && sourceFor(e.url);
      if (!e) return null;
      p = src.circle ? await circlePoster(src, e.url).catch(() => null) : await findPoster(e.url);
    } else if (cat && cat.circle) {
      try { p = await circlePoster(cat, url); } catch (e) { return null; } // website down: ask again next time
      // A year or language folder shows its newest title's poster.
      if (p === undefined) {
        const f = byDate((await listOrEmpty(folder)).filter(isFolder))[0];
        p = f && folder !== cat.url && !isCircleGroup(cat, f.url) ? await circlePoster(cat, f.url).catch(() => null) : null;
      }
    } else p = await findPoster(folder);
    store.putPoster(folder, p);
    return p;
  });
}

// ---------------------------------------------------------------- home rows
let rows = {};
export async function loadSavedRows() { rows = (await store.idbGet('kv', 'rows')) || {}; return rows; }
export const savedRows = () => rows;

function freshness(e, nested) {
  const d = Math.max(e.date || 0, nested || 0), y = parseInt(year(e.name), 10);
  const boost = y >= 1990 && y <= 2035 ? (y - 1990) * 864e5 * 365 : 0;
  return d > 0 ? d + boost : boost + e.order * 1000;
}
const maxDate = (entries, base) => entries.reduce((m, e) => Math.max(m, e.date || 0), base || 0);
const byFresh = (entries) => sortBy(entries, (a, b) => freshness(b) - freshness(a));

/** Newest titles of a category, crawled through its year / A-Z / season folders. */
export async function categoryRow(cat, limit) {
  limit = limit || 20;
  const scan = async () => {
    // Newest of every server in turn; a title both have appears once.
    const parts = await Promise.all((cat.members || [cat]).map((s) => scanCategory(s, limit))), mixed = [];
    for (let i = 0; i < limit; i++) parts.forEach((p) => { if (p[i]) mixed.push(p[i]); });
    return mergeTitles(mixed).slice(0, limit);
  };
  let items = await scan();
  if (!items.length) { await sleep(450); items = await scan(); }
  if (items.length) { rows[cat.id] = items; store.idbSet('kv', 'rows', rows); }
  return items;
}

const byDate = (entries) => sortBy(entries, (a, b) => (b.date || 0) - (a.date || 0));

/** CircleFTP: titles sit at a known depth and carry dates, so a few listings are enough. */
async function newestOnCircle(cat, limit) {
  let items = (await listOrEmpty(cat.url)).filter(isFolder);
  if (cat.years) {
    const byYear = items.some((e) => LEADING_YEAR.test(e.name));
    const top = byYear ? sortBy(items, (a, b) => (parseInt(year(b.name), 10) || 0) - (parseInt(year(a.name), 10) || 0)).slice(0, 3) : byDate(items).slice(0, 8);
    items = [].concat.apply([], await Promise.all(top.map((f) => listOrEmpty(f.url)))).filter(isFolder);
  }
  return byDate(items).slice(0, limit).map((e) => ({ title: e.name, url: e.url, poster: store.getPoster(e.url), subtitle: shownName(e.url) }));
}

async function scanCategory(cat, limit) {
  if (cat.circle) return newestOnCircle(cat, limit);
  const top = (await listOrEmpty(cat.url)).filter(isFolder);
  const first = sortBy(top, (a, b) => (LEADING_YEAR.test(b.name.trim()) - LEADING_YEAR.test(a.name.trim())) || freshness(b) - freshness(a)).slice(0, 8);
  const per = await Promise.all(first.map((f) => scanTop(cat, f, limit)));
  const queues = per.map((l) => sortBy(l, (a, b) => b.score - a.score));
  const seen = {}, merged = [];
  // Round-robin so one huge folder can't crowd out the rest.
  while (merged.length < limit && queues.some((q) => q.length)) {
    queues.forEach((q) => {
      if (!q.length || merged.length >= limit) return;
      const c = q.shift();
      if (!seen[c.url]) { seen[c.url] = true; merged.push(c); }
    });
  }
  return sortBy(merged, (a, b) => b.score - a.score).map((c) => {
    if (c.poster) store.putPoster(c.url, c.poster);
    return { title: c.title, url: c.url, poster: c.poster || store.getPoster(c.url), subtitle: shownName(c.url) };
  });
}

async function scanTop(cat, folder, limit) {
  const inside = await listOrEmpty(folder.url), insideMax = maxDate(inside);
  const cand = (e, poster, nested) => ({ url: e.url, title: e.name, poster, score: freshness(e, nested) });
  if (inside.some(isVideo) || (cat.isSeries && hasSeasons(inside))) return [cand(folder, pickPoster(inside), insideMax)];
  const children = byFresh(inside.filter(isFolder)).slice(0, Math.min(limit, 8));
  const found = await Promise.all(children.map(async (child) => {
    const items = await listOrEmpty(child.url), poster = pickPoster(items), m = maxDate(items, insideMax);
    if (items.some(isVideo) || hasSeasons(items)) return [cand(child, poster, m)];
    const out = [];
    for (const deep of byFresh(items.filter(isFolder)).slice(0, 4)) {
      const di = await listOrEmpty(deep.url);
      if (!di.some(isVideo)) continue;
      const dp = pickPoster(di) || poster, dm = maxDate(di, m);
      if (isSeasonName(deep.name)) {
        out.push({ url: child.url, title: child.name, poster: poster || dp, score: freshness(deep, dm) });
        break;
      }
      out.push(cand(deep, dp, dm));
    }
    return out;
  }));
  return [].concat.apply([], found);
}

// ---------------------------------------------------------------- folders
const videosOf = (entries) => sortBy(entries.filter(isVideo), (a, b) => naturalCompare(a.name, b.name));
const toEpisodes = (videos, series) => videos.map((e, i) => ({ title: series ? episodeLabel(e.name, i + 1) : displayTitle(e.name), url: e.url, size: e.size }));

/** {kind:'grid', items} or {kind:'title', item, seasons, files, isSeries}. cacheOnly = saved listings, no network. */
export async function loadFolder(url, title, posterHint, cacheOnly) {
  const folder = folderUrl(url), opt = { cacheOnly, force: !cacheOnly };
  const merged = mergedAt(folder), cat = merged ? null : sourceFor(folder);
  const entries = merged ? await listMerged(merged.cat, merged.group, opt) : await list(folder, opt);
  const videos = videosOf(entries), folders = entries.filter(isFolder);
  const name = decode(title || lastSegment(folder));
  const group = merged ? true : cat && cat.natural ? false : cat && cat.circle ? isCircleGroup(cat, folder) : GROUP.test(name) || !!(cat && folder === cat.url);
  let seasons = !group && hasSeasons(entries) ? folders.filter((e) => isSeasonName(e.name)) : [];
  // Season folders with unusual names: peek inside the first one.
  if (!videos.length && !seasons.length && cat && cat.isSeries && folders.length && folders.length <= 40 && !group) {
    if ((await listOrEmpty(folders[0].url, opt)).some(isVideo)) seasons = folders;
  }
  const sub = shownName(folder);
  if (!videos.length && !seasons.length) {
    const items = mergeTitles(folders.map((e) => ({ title: e.name, url: e.url, poster: store.getPoster(e.url), subtitle: sub, y: year(e.name) })));
    const years = items.filter((i) => i.y).length > items.length / 2;
    return { kind: 'grid', items: sortNatural(items, (i) => i.title, (a, b) => (years ? (b.y || 0) - (a.y || 0) : 0)) };
  }
  const poster = pickPoster(entries) || posterHint || store.getPoster(folder) || (cacheOnly ? null : await posterFor(folder));
  if (poster) store.putPoster(folder, poster);
  const isSeries = seasons.length > 0 || videos.length > 2;
  return {
    kind: 'title', isSeries,
    item: { title: name, url: folder, poster, subtitle: sub },
    seasons: sortBy(seasons, (a, b) => naturalCompare(a.name, b.name)).map((e) => ({ name: decode(e.name), url: e.url })),
    files: toEpisodes(videos, isSeries),
  };
}

export async function episodes(season, cacheOnly) {
  return toEpisodes(videosOf(await list(season.url, { cacheOnly, force: !cacheOnly })), true);
}

export async function related(url) {
  const folder = folderUrl(url), cat = sourceFor(folder);
  if (!cat || cat.natural || folder === cat.url) return [];
  const all = (await listOrEmpty(parentUrl(folder))).filter((e) => isFolder(e) && folderUrl(e.url) !== folder);
  let seed = 7;
  for (let i = 0; i < folder.length; i++) seed = (seed * 31 + folder.charCodeAt(i)) >>> 0;
  for (let i = all.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const j = Math.floor(seed / 4294967296 * (i + 1)), t = all[i];
    all[i] = all[j]; all[j] = t;
  }
  return mergeTitles(all.slice(0, 24).map((e) => ({ title: e.name, url: e.url, poster: store.getPoster(e.url), subtitle: shownName(e.url) }))).slice(0, 20);
}

// ---------------------------------------------------------------- play queues
export function toQueue(eps, item) {
  return eps.map((e) => ({ url: e.url, title: e.title, seriesTitle: displayTitle(item.title), parentUrl: folderUrl(item.url), poster: item.poster }));
}
const resumeAt = (url) => { const p = store.progressFor(url); return store.inProgress(p) ? p.pos : 0; };
export const planFor = (queue, index) => ({ queue, index, start: resumeAt(queue[index].url) });

/** Every video in the file's folder, starting at that file and its saved position. */
export async function siblingsPlan(videoUrl, seriesTitle, poster) {
  const folder = parentUrl(videoUrl), videos = videosOf(await listOrEmpty(folder)), many = videos.length > 2;
  const parent = isNatural(videoUrl) ? titleFolder(videoUrl) : isSeasonName(lastSegment(folder)) ? parentUrl(folder) : folder;
  poster = poster || store.getPoster(parent) || store.getPoster(folder);
  let queue = videos.map((v, i) => ({ url: v.url, title: many ? episodeLabel(v.name, i + 1) : displayTitle(v.name), seriesTitle, parentUrl: parent, poster }));
  let index = queue.map((q) => q.url).indexOf(videoUrl);
  if (index < 0) { queue = [{ url: videoUrl, title: displayTitle(lastSegment(videoUrl)), seriesTitle, parentUrl: parent, poster }]; index = 0; }
  return planFor(queue, index);
}

/** "Play" on any item: resume point, else first episode / file. */
export async function resolvePlay(item) {
  if (item.isVideo) return siblingsPlan(item.url, item.seriesTitle || displayTitle(item.title), item.poster);
  const last = store.lastWatchedUnder(versionsOf(item.url, item.title).map((v) => v.url));
  const c = await loadFolder(item.url, item.title, item.poster);
  if (c.kind !== 'title') throw new Error('Nothing playable in this folder');
  if (last) return siblingsPlan(last.url, displayTitle(c.item.title), c.item.poster);
  const eps = c.files.length ? c.files : c.seasons.length ? await episodes(c.seasons[0]) : [];
  if (!eps.length) throw new Error('No video files found');
  return planFor(toQueue(eps, c.item), 0);
}

const numbers = (url) => {
  const file = decode(lastSegment(url)), m = /s(\d{1,2})\s*[ ._-]*e(\d{1,3})/i.exec(file);
  if (m) return { season: +m[1], episode: +m[2] };
  const s = /(?:season|\bs)\s*(\d{1,2})\b/i.exec(decode(lastSegment(parentUrl(url)))), e = /^Episode (\d+)$/.exec(episodeLabel(file, 0));
  return { season: s ? +s[1] : null, episode: e && +e[1] ? +e[1] : null };
};

/** The same film or episode in another copy of the title: {queue, index}. Throws when that copy doesn't have it. */
export async function sameOn(version, playing, at) {
  const c = await loadFolder(version.url, version.title, playing.poster), src = sourceFor(playing.url);
  if (c.kind !== 'title') throw new Error('Nothing playable there');
  if (!(src && src.isSeries) && c.files.length && !c.seasons.length) return { queue: toQueue(c.files, c.item), index: Math.min(at < c.files.length && c.files.length > 1 ? at : 0, c.files.length - 1) };
  const want = numbers(playing.url), lists = [];
  const right = c.seasons.filter((s) => { const m = /(\d{1,2})/.exec(displayTitle(s.name)); return want.season == null || (m && +m[1] === want.season); });
  for (const s of right) lists.push(await episodes(s).catch(() => []));
  if (c.files.length) lists.unshift(c.files);
  for (const eps of lists) {
    const i = eps.map((e) => { const n = numbers(e.url); return want.episode != null && n.episode === want.episode && (n.season == null || want.season == null || n.season === want.season); }).indexOf(true);
    if (i >= 0) return { queue: toQueue(eps, c.item), index: i };
  }
  if (want.episode == null && lists.length && lists[0][at]) return { queue: toQueue(lists[0], c.item), index: at };
  throw new Error("This episode isn't on " + version.server);
}

export { categories, versionsOf };
