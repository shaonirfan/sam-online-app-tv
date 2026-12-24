/** Bundles the shared app (../tizen) with the Windows player, platform and mouse parts into ui/. */
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), tv = path.join(root, '../tizen'), out = path.join(root, 'ui');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
rmSync(out, { recursive: true, force: true }); mkdirSync(out);
await build({
  entryPoints: [path.join(root, 'app/desktop.js')], bundle: true, minify: !process.env.DEBUG, charset: 'utf8', target: 'chrome140', format: 'iife', nodePaths: [path.join(root, 'node_modules')], outfile: path.join(out, 'app.js'),
  define: { __VERSION__: JSON.stringify(version), __OS_KEY__: JSON.stringify(process.env.OPENSUBTITLES_API_KEY || '') },
  plugins: [{ name: 'windows', setup(b) { b.onResolve({ filter: /\/(platform|backends)\.js$/ }, (a) => ({ path: path.join(root, 'app', path.basename(a.path)) })); } }],
});
writeFileSync(path.join(out, 'style.css'), readFileSync(path.join(tv, 'style.css'), 'utf8') + readFileSync(path.join(root, 'app/desktop.css'), 'utf8'));
writeFileSync(path.join(out, 'index.html'), readFileSync(path.join(tv, 'index.html'), 'utf8').replace(/<meta name="viewport".*\n/, '').replace(/<script src="\$WEBAPIS.*\n/, ''));
console.log('Built ui/ for v' + version);
