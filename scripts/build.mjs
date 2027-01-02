// src/ -> dist/, which is committed because the CDN serves it from the commit. `--check` fails if dist/ is out of date.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os'; import path from 'node:path'; import { fileURLToPath } from 'node:url'; import { gzipSync } from 'node:zlib'; import vm from 'node:vm';
import { build } from 'esbuild'; import { minify } from 'terser'; import { FILES, sha256 } from './files.mjs';
const root = fileURLToPath(new URL('../', import.meta.url)), dist = path.join(root, 'dist'), check = process.argv.includes('--check');
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')), Blank = '0'.repeat(16);
const banner = what => `/* mapmoor ${version} ${what} | MIT (c) 2026 sunososobro-hub | https://github.com/sunososobro-hub/mapmoor | see NOTICE | built from src/, do not edit */`;
// Clipper brings a library of its own for numbers with more than 53 bits, a quarter of its size; the browser has BigInt for that (#174: the limit of what
// a game downloads). Points further than 47 km from the corner of a tile need it, so it has to work all the same: test/clipper.test.ts
const slimClipper = { name: 'slim-clipper', setup(b) { b.onLoad({ filter: /clipper-lib[\\/]clipper\.js$/ }, async ({ path: file }) => {
  const text = readFileSync(file, 'utf8'), start = text.indexOf('\t// Copyright (c) 2005  Tom Wu'), end = text.indexOf('// end of Int128 section');
  if (start < 0 || end < start) throw new Error('clipper-lib is not the one this was written for');
  return { contents: `${text.slice(0, start)}var Int128 = { op_Equality: (a, b) => a === b, Int128Mul: (a, b) => BigInt(Math.trunc(a)) * BigInt(Math.trunc(b)) };\n${text.slice(end)}`, loader: 'js' };
}); } };
const bundle = async (entry, options) => (await build({ plugins: [slimClipper], entryPoints: [path.join(root, 'src', entry)], bundle: true, write: false, target: 'es2020', charset: 'utf8', legalComments: 'inline', logLevel: 'warning', absWorkingDir: root, ...options })).outputFiles[0].text;
const out = {};
// terser finds what esbuild leaves over: 7% less to download (#201: the limit of what a game downloads). Nothing that could change a number is allowed to it
const squeeze = async (text, preamble) => (await minify(text, { ecma: 2020, compress: { passes: 2 }, format: { comments: 'some', preamble, ecma: 2020 } })).code + '\n';
const blank = await squeeze(await bundle('mapmoor.ts', { format: 'iife', globalName: 'Mapmoor', minify: true, define: { __VERSION__: JSON.stringify(version), __BUILD__: JSON.stringify(Blank) } }), banner('code'));
if (blank.split(JSON.stringify(Blank)).length !== 2) throw new Error('the build number has to appear once in the code');   // with its quotes: 2 ** 64 has as many zeros
const id = sha256(blank).slice(0, 16);
out['mapmoor.js'] = blank.replace(JSON.stringify(Blank), JSON.stringify(id));
out['loader.js'] = await bundle('loader.ts', { format: 'esm', banner: { js: banner('loader') } });
if (!out['loader.js'].includes('webpackIgnore')) throw new Error('loader.js lost the webpackIgnore comment');
const types = mkdtempSync(path.join(tmpdir(), 'mapmoor-'));
try {
  execFileSync(process.execPath, [path.join(root, 'node_modules/typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.types.json'), '--outDir', types], { stdio: 'inherit' });
  for (const f of ['vector.d.ts', 'earthworks.d.ts', 'terrain.d.ts', 'roads.d.ts', 'buildings.d.ts', 'shore.d.ts', 'bridges.d.ts', 'motorways.d.ts', 'forestRoom.d.ts', 'places.d.ts']) out[f] = readFileSync(path.join(root, 'src', f), 'utf8');
  // these and materials.d.ts are not in FILES, so releases made before it can still be locked; the manifest keeps it checked
  for (const f of [...FILES.filter(f => f.endsWith('.d.ts')), 'materials.d.ts', 'neighbours.d.ts', 'placement.d.ts', 'ditches.d.ts', 'footprints.d.ts', 'occupied.d.ts', 'snow.d.ts', 'forestTypes.d.ts', 'tones.d.ts', 'settlement.d.ts']) out[f] = readFileSync(path.join(types, f), 'utf8').replace(/(from\s+'\.\/[\w/-]+)\.ts'/g, "$1'");   // games may use an older TypeScript
} finally { rmSync(types, { recursive: true, force: true }); }
const api = vm.runInNewContext(`${out['mapmoor.js']};Mapmoor`);
out['manifest.json'] = JSON.stringify({ version, build: id, exports: Object.keys(api).sort(), files: Object.fromEntries(Object.keys(out).map(f => [f, { bytes: Buffer.byteLength(out[f]), gzip: gzipSync(out[f], { level: 9 }).length, sha256: sha256(out[f]) }])) }, null, 2) + '\n';
if (check) {
  let have = []; try { have = readdirSync(dist); } catch { /* none */ }
  const read = f => { try { return readFileSync(path.join(dist, f), 'utf8'); } catch { return null; } };
  const bad = [...Object.keys(out).filter(f => f !== 'manifest.json' ? read(f) !== out[f] : withoutGzip(read(f)) !== withoutGzip(out[f])), ...have.filter(f => !(f in out))];
  if (bad.length) { console.error(`dist/ is out of date (${bad.join(', ')}): run npm run build`); process.exit(1); }
} else { rmSync(dist, { recursive: true, force: true }); mkdirSync(dist); for (const [f, s] of Object.entries(out)) writeFileSync(path.join(dist, f), s); }
/** The gzip size depends on the zlib in Node */
function withoutGzip(s) { return s && s.replace(/\n\s*"gzip": \d+,/g, ''); }
const m = JSON.parse(out['manifest.json']); console.log(`mapmoor ${version} build ${id}: dist ok; ` + ['mapmoor.js', 'loader.js'].map(f => `${f} ${m.files[f].bytes} B (${m.files[f].gzip} gzip)`).join(', '));
