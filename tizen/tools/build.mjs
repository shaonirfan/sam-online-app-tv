/** Bundles the app for 2018+ Samsung TVs and packs an unsigned .wgt (the installer signs it for your TV). */
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const out = path.join(root, 'build'), dist = path.join(root, 'dist');
[out, dist].forEach((d) => { rmSync(d, { recursive: true, force: true }); mkdirSync(d); });

await build({
  entryPoints: [path.join(root, 'app/main.js')], bundle: true, minify: true, charset: 'utf8',
  target: 'chrome56', format: 'iife', outfile: path.join(out, 'app.js'),
  // The OpenSubtitles key comes from the CI secret and is never in the repo.
  define: { __VERSION__: JSON.stringify(version), __OS_KEY__: JSON.stringify(process.env.OPENSUBTITLES_API_KEY || '') },
});
['index.html', 'style.css', 'icon.png'].forEach((f) => copyFileSync(path.join(root, f), path.join(out, f)));
const font = path.join(root, 'node_modules/@fontsource/noto-sans-bengali');
copyFileSync(path.join(font, 'files/noto-sans-bengali-bengali-600-normal.woff2'), path.join(out, 'bangla.woff2'));
copyFileSync(path.join(font, 'LICENSE'), path.join(out, 'bangla-LICENSE.txt'));
// Not bundled or shortened: it runs as it is on Node 4 (2018 TVs).
mkdirSync(path.join(out, 'service'));
writeFileSync(path.join(out, 'service/service.js'), readFileSync(path.join(root, 'service/service.cjs'), 'utf8').replace("'@ROOTS@'", () => JSON.stringify(readFileSync(path.join(root, 'service/roots.pem'), 'utf8'))));
writeFileSync(path.join(out, 'config.xml'), readFileSync(path.join(root, 'config.xml'), 'utf8').replace('@VERSION@', version));
const wgt = path.join(dist, `SAM-Online-TV-Samsung-v${version}.wgt`);
execFileSync('zip', ['-q', '-X', '-r', wgt, '.'], { cwd: out });
copyFileSync(wgt, path.join(dist, 'SAM-Online-TV-Samsung.wgt'));
console.log('Built', path.relative(root, wgt));
