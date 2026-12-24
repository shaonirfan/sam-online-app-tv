/** Bundles the shared app code (../tizen/src) and the Windows interface (app/) into ui/. */
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), out = path.join(root, 'ui');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
rmSync(out, { recursive: true, force: true }); mkdirSync(out);
await build({
  entryPoints: [path.join(root, 'app/main.js')], bundle: true, minify: !process.env.DEBUG, charset: 'utf8', target: 'chrome140', format: 'iife', nodePaths: [path.join(root, 'node_modules')], outfile: path.join(out, 'app.js'),
  define: { __VERSION__: JSON.stringify(version), __OS_KEY__: JSON.stringify(process.env.OPENSUBTITLES_API_KEY || '') },
});
copyFileSync(path.join(root, 'app/style.css'), path.join(out, 'style.css'));
copyFileSync(path.join(root, 'index.html'), path.join(out, 'index.html'));
console.log('Built ui/ for v' + version);
