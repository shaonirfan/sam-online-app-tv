/** Turns raw names like "Dune.Part.Two.2024.1080p.WEB-DL" into readable titles (port of NameCleaner.kt). */
const YEAR = /(^|\D)(19[3-9]\d|20[0-4]\d)(?!\d)/;
const QUALITY = /\b(2160p|1080p|720p|480p|4k|uhd|hdr|hdr10|web[- ]?dl|webrip|bluray|blu[- ]?ray|brrip|bdrip|dvdrip|hdrip|hdtv|x264|x265|h\.?264|h\.?265|hevc|10bit|aac\d?(\.\d)?|ddp?\d?(\.\d)?|atmos|dts|esub|esubs|dual[- ]audio|amzn|dsnp|hmax|yts|yify|rarbg|psa|galaxyrg|tigole|qxr|pahe)\b.*$/i;
const FILE_EXT = /\.(mp4|mkv|avi|mov|webm|m4v|ts|srt|vtt|jpg|png|jpeg|webp)$/i;

export function decode(raw) {
  try { return decodeURIComponent(raw); } catch (e) { return raw; }
}

export const pad2 = (n) => (String(n).length < 2 ? '0' + n : String(n));
const trimChars = (s, set) => {
  let a = 0, b = s.length;
  while (a < b && set.indexOf(s[a]) >= 0) a++;
  while (b > a && set.indexOf(s[b - 1]) >= 0) b--;
  return s.slice(a, b);
};

export function year(raw) {
  let s = decode(raw), last = null, m;
  while ((m = YEAR.exec(s))) { last = m[2]; s = s.slice(m.index + m[0].length); }
  return last;
}

/** What two copies of the same movie / series have in common, whatever the server and quality: "title|first year". */
export function titleKey(raw) {
  const t = normalize(displayTitle(raw)), all = decode(raw).match(/(?:19[3-9]|20[0-4])\d/g) || [];
  // The year that follows the title, not one that is part of it ("1923", "2012 (2009)").
  const y = all.filter((v) => t.split(' ').indexOf(v) < 0)[0] || (all.length > 1 ? all[all.length - 1] : all[0]);
  return t && y ? t + '|' + y : null;
}

export function displayTitle(raw) {
  let s = decode(raw).trim().replace(/\/+$/, '');
  if (FILE_EXT.test(s)) s = s.replace(/\.[^.]*$/, '');
  s = s.replace(/^\s*\d{1,3}\s*[.)\-]\s+/, ''); // "089. Oppenheimer (2023)"
  s = s.replace(/_/g, ' ').replace(/(\w)\.(?=\w)/g, '$1 ').replace(QUALITY, '');
  const y = YEAR.exec(s);
  if (y) {
    const at = y.index + y[1].length;
    if (at > 2) s = s.slice(0, at);
  }
  s = s.replace(/[(\[{]\s*[)\]}]/g, '').replace(/\s*[(\[{][^)\]}]*$/, '').replace(/\s+/g, ' ');
  s = trimChars(s, ' -.,').replace(/[\s(\[-]+$/, '').replace(/(\S)\s+TV[ -]*(mini[ -]*)?series$/i, '$1');
  return s || decode(raw).trim().replace(/\/+$/, '');
}

export function episodeLabel(raw, fallback) {
  const n = decode(raw);
  let m = /s(\d{1,2})\s*e(\d{1,3})/i.exec(n);
  if (m) return 'S' + pad2(m[1]) + ' · E' + pad2(m[2]);
  m = /\b(?:ep(?:isode)?|e)\s*\.?\s*(\d{1,3})\b/i.exec(n);
  return 'Episode ' + (m ? parseInt(m[1], 10) : fallback);
}

export function normalize(input) {
  return decode(input).toLowerCase().replace(/[._\-()+\[\]{}:,'!&·•–—‘’“”]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** "Episode 2" < "Episode 10". */
export function naturalCompare(a, b) {
  const ra = a.toLowerCase().match(/\d+|\D+/g) || [], rb = b.toLowerCase().match(/\d+|\D+/g) || [];
  for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
    let x = ra[i], y = rb[i];
    if (/^\d/.test(x) && /^\d/.test(y)) {
      x = x.replace(/^0+/, ''); y = y.replace(/^0+/, '');
      if (x.length !== y.length) return x.length - y.length;
    }
    if (x !== y) return x < y ? -1 : 1;
  }
  return ra.length - rb.length;
}

/** Sorts by name (then optional first comparison), splitting every name only once: lists can hold thousands. */
export function sortNatural(list, nameOf, before) {
  const split = (s) => (s.toLowerCase().match(/\d+|\D+/g) || []).map((r) => (/^\d/.test(r) ? r.replace(/^0+/, '') : r)), num = (r) => r === '' || (r >= '0' && r < ':');
  return list.map((v, i) => ({ v, i, k: split(nameOf(v)) })).sort((p, q) => {
    const f = before ? before(p.v, q.v) : 0;
    if (f) return f;
    for (let i = 0; i < Math.min(p.k.length, q.k.length); i++) {
      const x = p.k[i], y = q.k[i];
      if (x === y) continue;
      if (num(x) && num(y) && x.length !== y.length) return x.length - y.length;
      return x < y ? -1 : 1;
    }
    return p.k.length - q.k.length || p.i - q.i;
  }).map((p) => p.v);
}

/** Stable sort (Array.sort isn't stable before Chromium 70). */
export function sortBy(list, cmp) {
  return list.map((v, i) => [v, i]).sort((p, q) => cmp(p[0], q[0]) || p[1] - q[1]).map((p) => p[0]);
}

export const lastSegment = (url) => url.replace(/\/+$/, '').replace(/^.*\//, '');
export const folderUrl = (url) => (/\/$/.test(url) ? url : url + '/');
export const parentUrl = (url) => url.replace(/\/+$/, '').replace(/[^/]*$/, '');
