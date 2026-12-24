/** Downloads the mpv build that ships with the app and checks it is exactly the expected one. */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const URL_ = 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip';
const SHA = 'c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../mpv');
if (existsSync(path.join(dir, 'mpv.exe'))) process.exit(0);
const r = await fetch(URL_);
if (!r.ok) throw new Error('mpv download: HTTP ' + r.status);
const b = Buffer.from(await r.arrayBuffer()), got = createHash('sha256').update(b).digest('hex');
if (got !== SHA) throw new Error('mpv download has the wrong fingerprint: ' + got);
mkdirSync(dir, { recursive: true });
const zip = path.join(dir, 'mpv.zip');
writeFileSync(zip, b);
const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/tar.exe') : 'bsdtar';
execFileSync(tar, ['-xf', 'mpv.zip'], { cwd: dir });
['mpv.zip', 'mpv.com', 'mpv-register.bat', 'mpv-unregister.bat'].forEach((f) => rmSync(path.join(dir, f), { force: true }));
console.log('mpv ready in', dir);
