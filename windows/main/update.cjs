/** Finds a newer Windows release on GitHub, checks the download's fingerprint and installs it. */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const API = 'https://api.github.com/repos/shaonirfan/sam-online-app-tv/releases?per_page=60';
const isNewer = (a, b) => { const x = a.split('.'), y = b.split('.'); for (let i = 0; i < 3; i++) if ((+x[i] || 0) !== (+y[i] || 0)) return (+x[i] || 0) > (+y[i] || 0); return false; };

/** {version, url, sha256, page} or null. */
function pick(releases, current) {
  let best = null;
  for (const r of releases) {
    const m = /^windows-v([\d.]+)-/.exec(r.tag_name);
    const a = m && !r.draft && r.assets.find((x) => /Setup.*\.exe$/.test(x.name) && /^sha256:[0-9a-f]{64}$/.test(x.digest || ''));
    if (a && isNewer(m[1], best ? best.version : current)) best = { version: m[1], url: a.browser_download_url, sha256: a.digest.slice(7), page: r.html_url };
  }
  return best;
}
/** get: Chromium's fetch. Node's own gives up on a connection after 250 ms, too short from Bangladesh to GitHub. */
async function check(current, get, api) {
  const r = await get(api || API, { headers: { accept: 'application/vnd.github+json' }, cache: 'no-store', signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub is limiting requests from this network. Try again in an hour' : 'GitHub answered with error ' + r.status);
  return pick(await r.json(), current);
}
async function download(u, dir, onPart, get) {
  const r = await get(u.url);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const total = +r.headers.get('content-length') || 0, hash = crypto.createHash('sha256'), file = path.join(dir, 'SAM-Online-TV-Setup-' + u.version + '.exe');
  const out = fs.createWriteStream(file);
  let n = 0;
  for await (const part of r.body) { hash.update(part); n += part.length; if (total) onPart(n / total); if (!out.write(part)) await new Promise((x) => out.once('drain', x)); }
  await new Promise((yes, no) => { out.once('error', no); out.end(yes); });
  if (hash.digest('hex') !== u.sha256) { fs.unlinkSync(file); throw new Error('The download is damaged'); }
  return file;
}
module.exports = { check, download, pick, isNewer };
