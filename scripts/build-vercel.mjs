// Builds .vercel/output (Vercel Build Output API v3): static web app + one Node function for /api.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const out = '.vercel/output';
const fn = path.join(out, 'functions', 'api.func');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(fn, { recursive: true });
fs.cpSync('dist', path.join(out, 'static'), { recursive: true });

await build({
  entryPoints: ['server/vercel-entry.ts'], outfile: path.join(fn, 'index.js'), bundle: true, platform: 'node', format: 'cjs', target: 'node20',
  external: ['@electric-sql/pglite', 'pg-native', 'pdfjs-dist', 'pdfjs-dist/*', 'canvas'], logLevel: 'warning', legalComments: 'none',
  // packages that load data files with new URL('./x', import.meta.url) get the bundle's own location
  banner: { js: "const __pm_meta_url = require('url').pathToFileURL(__filename).href;" },
  define: { 'import.meta.url': '__pm_meta_url' },
});
// resources the code reads at runtime
fs.cpSync('server/db/migrations', path.join(fn, 'migrations'), { recursive: true });
fs.mkdirSync(path.join(fn, 'fonts'), { recursive: true });
for (const [pkg, files] of [['arimo', ['arimo-latin-400-normal.woff', 'arimo-latin-700-normal.woff', 'arimo-latin-400-italic.woff']], ['tinos', ['tinos-latin-400-normal.woff', 'tinos-latin-700-normal.woff']], ['carlito', ['carlito-latin-400-normal.woff', 'carlito-latin-700-normal.woff']]])
  for (const f of files) fs.copyFileSync(`node_modules/@fontsource/${pkg}/files/${f}`, path.join(fn, 'fonts', f));
// data files read relative to the bundle (pdfkit colour profile, unicode tables)
fs.copyFileSync('node_modules/unicode-properties/data.trie', path.join(fn, 'data.trie'));
fs.cpSync('node_modules/pdfkit/js/standard-fonts', path.join(fn, 'standard-fonts'), { recursive: true });
fs.cpSync('node_modules/pdfkit/js/data', path.join(fn, 'data'), { recursive: true });
// PDF purchase import reads pdfjs at runtime (kept as a normal package)
fs.mkdirSync(path.join(fn, 'node_modules', 'pdfjs-dist'), { recursive: true });
fs.copyFileSync('node_modules/pdfjs-dist/package.json', path.join(fn, 'node_modules', 'pdfjs-dist', 'package.json'));
fs.cpSync('node_modules/pdfjs-dist/legacy', path.join(fn, 'node_modules', 'pdfjs-dist', 'legacy'), { recursive: true, filter: (s) => !s.endsWith('.map') });
fs.writeFileSync(path.join(fn, 'package.json'), JSON.stringify({ type: 'commonjs' }));
fs.writeFileSync(path.join(fn, '.vc-config.json'), JSON.stringify({ runtime: 'nodejs22.x', handler: 'index.js', launcherType: 'Nodejs', shouldAddHelpers: false, maxDuration: 60 }, null, 2));
fs.writeFileSync(path.join(out, 'config.json'), JSON.stringify({
  version: 3,
  routes: [
    { src: '^/assets/(.*)$', headers: { 'cache-control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/(sw\.js|workbox-.*\.js|index\.html)?$', headers: { 'cache-control': 'no-cache' }, continue: true },
    { handle: 'filesystem' },
    { src: '^/api/(.*)$', dest: '/api?__pm=/api/$1' },
    { src: '^/api$', dest: '/api' },
    { src: '^/(.*)$', dest: '/index.html' },
  ],
}, null, 2));
const size = (d) => fs.readdirSync(d, { recursive: true }).reduce((a, f) => { const p = path.join(d, f); return a + (fs.statSync(p).isFile() ? fs.statSync(p).size : 0); }, 0);
console.log(`Vercel output ready. Function size ${(size(fn) / 1048576).toFixed(1)} MB`);
