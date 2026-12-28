/** Persistence: IndexedDB for big data (listings, search index), localStorage for settings and library. */
const DB = 'samonline';
let dbp = null;
const mem = { kv: {}, listings: {} }; // used when IndexedDB is unavailable, and in tests

function db() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('kv');
        r.result.createObjectStore('listings').createIndex('at', 'at');
      };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(null);
      r.onblocked = () => resolve(null);
    } catch (e) { resolve(null); }
  });
  return dbp;
}

export async function idbGet(store, key) {
  const d = await db();
  if (!d) return mem[store][key];
  return new Promise((resolve) => {
    try {
      const r = d.transaction(store).objectStore(store).get(key);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => resolve(undefined);
    } catch (e) { resolve(undefined); }
  });
}

export async function idbSet(store, key, value) {
  const d = await db();
  if (!d) { mem[store][key] = value; return; }
  return new Promise((resolve) => {
    try {
      const t = d.transaction(store, 'readwrite');
      t.objectStore(store).put(value, key);
      t.oncomplete = t.onerror = t.onabort = () => resolve();
    } catch (e) { resolve(); }
  });
}

export async function idbClear(store) {
  const d = await db();
  if (!d) { mem[store] = {}; return; }
  return new Promise((resolve) => {
    const t = d.transaction(store, 'readwrite');
    t.objectStore(store).clear();
    t.oncomplete = t.onerror = t.onabort = () => resolve();
  });
}

/** Keeps the newest [max] saved listings. */
export async function pruneListings(max) {
  const d = await db();
  if (!d) return;
  const t = d.transaction('listings', 'readwrite'), os = t.objectStore('listings');
  const c = os.count();
  c.onsuccess = () => {
    let extra = c.result - max;
    if (extra <= 0) return;
    const cur = os.index('at').openCursor();
    cur.onsuccess = () => {
      if (!cur.result || extra-- <= 0) return;
      cur.result.delete();
      cur.result.continue();
    };
  };
}

const lsMem = {};
export function load(key, fallback) {
  try {
    const v = typeof localStorage === 'undefined' ? lsMem[key] : localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch (e) { return fallback; }
}
export function save(key, value) {
  const s = JSON.stringify(value);
  try { if (typeof localStorage === 'undefined') lsMem[key] = s; else localStorage.setItem(key, s); } catch (e) { lsMem[key] = s; }
}

// ---------------------------------------------------------------- settings
const DEFAULTS = { autoplayNext: true, audioLanguage: '', subtitleLanguage: 'en', heroAutoRotate: true, osUser: '', osPass: '', geminiKey: '', subSize: 100, exSize: 100 };
export const settings = Object.assign({}, DEFAULTS, load('settings', {}));
export function setSetting(key, value) { settings[key] = value; save('settings', settings); }

export const LANG_AUDIO = [['', 'File default'], ['en', 'English'], ['hi', 'Hindi'], ['bn', 'Bangla'], ['ja', 'Japanese'], ['ko', 'Korean'], ['ta', 'Tamil'], ['te', 'Telugu'], ['zh', 'Chinese'], ['es', 'Spanish']];
export const LANG_SUBS = [['', 'Off'], ['en', 'English'], ['bn', 'Bangla'], ['hi', 'Hindi'], ['ar', 'Arabic'], ['es', 'Spanish']];

// ---------------------------------------------------------------- library: My List + watch progress
let myList = load('mylist', []);
let progress = load('progress', {});

export const getMyList = () => myList;
export const isSaved = (url) => myList.some((t) => t.url === url);
export function toggleSaved(t) {
  const had = isSaved(t.url);
  myList = had ? myList.filter((x) => x.url !== t.url) : [t].concat(myList);
  save('mylist', myList);
  return !had;
}

export const fraction = (p) => (p && p.dur > 0 ? Math.max(0, Math.min(1, p.pos / p.dur)) : 0);
export const inProgress = (p) => { const f = fraction(p); return f >= 0.02 && f <= 0.95; };
export const progressFor = (url) => progress[url] || null;
const newest = () => sortKeys(progress);
function sortKeys(map) { return Object.keys(map).map((k) => map[k]).sort((a, b) => b.at - a.at); }

export function saveProgress(p) {
  progress[p.url] = p;
  const all = newest();
  if (all.length > 400) { progress = {}; all.slice(0, 400).forEach((x) => { progress[x.url] = x; }); }
  save('progress', progress);
}
export function removeProgress(url) { delete progress[url]; save('progress', progress); }
/** folder: one address, or all copies of a title. */
export const lastWatchedUnder = (folder) => { const all = [].concat(folder); return newest().filter((p) => all.some((f) => p.url.indexOf(f) === 0))[0] || null; };

/** One entry per title: the most recently watched, still unfinished episode. */
export function continueWatching() {
  const seen = {};
  return newest().filter((p) => {
    const k = p.parentUrl || p.url;
    // Watched half on one server and half on the other: only the latest counts.
    const n = (p.seriesTitle || p.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || k;
    if (seen[k] || seen['n|' + n]) return false;
    seen[k] = seen['n|' + n] = true;
    return inProgress(p);
  }).slice(0, 20);
}

// ---------------------------------------------------------------- posters (folder url -> image url)
let posters = {}, misses = {}, posterTimer = 0;
export async function loadPosters() {
  const p = await idbGet('kv', 'posters');
  if (p) { posters = Object.assign(p.posters || {}, posters); misses = p.misses || {}; }
}
export const getPoster = (folder) => posters[folder] || null;
export const isPosterMiss = (folder) => Date.now() - (misses[folder] || 0) < 3 * 864e5;
export function putPoster(folder, url) {
  if (url) { if (posters[folder] === url) return; posters[folder] = url; delete misses[folder]; } else misses[folder] = Date.now();
  if (!posterTimer) posterTimer = setTimeout(() => { posterTimer = 0; idbSet('kv', 'posters', { posters, misses }); }, 3000);
}
export function clearPosters() { posters = {}; misses = {}; idbSet('kv', 'posters', { posters, misses }); }
export const posterCount = () => Object.keys(posters).length;
