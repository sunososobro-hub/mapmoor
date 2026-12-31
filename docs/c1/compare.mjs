// Old parser (in a tin-apocalypse checkout) against dist/mapmoor.js, on real tiles. Run from this repo:
//   NODE_USE_ENV_PROXY=1 node docs/c1/compare.mjs ../tin-apocalypse
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync, mkdtempSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';

const tin = path.resolve(process.argv[2] ?? '../tin-apocalypse'), root = path.resolve(import.meta.dirname, '../..');
const out = path.join(mkdtempSync(path.join(tmpdir(), 'c1-')), 'old.mjs');
await build({
	stdin: {contents: "export {default as PBF} from '~/lib/tile-processing/vector/providers/PBFVectorFeatureProvider'; export {default as fetchTile} from '~/lib/tile-processing/vector/providers/fetchVectorTile'; export {setMapmoor} from '~/lib/mapmoor';", resolveDir: tin, loader: 'ts'},
	bundle: true, format: 'esm', platform: 'node', outfile: out, alias: {'~': path.join(tin, 'src')}, nodePaths: [path.join(root, 'node_modules')],
	tsconfigRaw: {compilerOptions: {useDefineForClassFields: false}}, define: {'process.env.NODE_ENV': '"production"'}, logLevel: 'error'
});
const old = await import(out);
const Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const version = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {cwd: tin, encoding: 'utf8'}).trim();

old.setMapmoor(Mapmoor); // the game's road table already comes from mapmoor (B3)

// every range is downloaded once, so the times are parsing and not the network
const real = globalThis.fetch, got = new Map();
globalThis.fetch = async (url, options) => {
	const key = `${url} ${new Headers(options?.headers).get('range')}`;
	if (!got.has(key)) got.set(key, real(url, options).then(async r => ({status: r.status, headers: [...r.headers], body: await r.arrayBuffer()})));
	const {status, headers, body} = await got.get(key);
	return new Response(body.slice(0), {status, headers});
};
const Base = 'https://map.jovenven.com';
const Fuji = 't/9c16f6abc50c6920de7dc56fc3b01938f4726bd7.pmtiles';
const [fx, fy] = [Math.floor((138.73 + 180) / 360 * 65536), Math.floor((1 - Math.asinh(Math.tan(35.36 * Math.PI / 180)) / Math.PI) / 2 * 65536)];
const isFuji = (x) => x > 50000 && x < 65536 && Math.abs(x - fx) < 100;
const source = Mapmoor.createVectorTileSource({endpoint: Base, smallMapFile: x => isFuji(x) ? Fuji : null});
const tile = (lat, lon) => [Math.floor((lon + 180) / 360 * 65536), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536)];
const Tiles = {
	'台北101': tile(25.0339, 121.5645), '綠島南寮': tile(22.6745, 121.4725), '中壢': tile(24.9123, 121.1440),
	'高雄港': tile(22.6150, 120.2810), '阿里山': tile(23.5100, 120.8030), '基隆港': tile(25.1320, 121.7420),
	'富士河口湖': tile(35.5000, 138.7640), '富士吉田': tile(35.4870, 138.8000), '富士山頂': [fx, fy]
};
const seeded = () => { let s = 1; Math.random = () => (s = s * 16807 % 2147483647) / 2147483647; };
const hash = c => createHash('sha256').update(JSON.stringify(c)).digest('hex').slice(0, 12);
let bad = 0, oldMs = 0, newMs = 0;
const rows = [];
for (const [name, [x, y]] of Object.entries(Tiles)) {
	const data = await source.fetchVectorTile(x, y, 16), before = await old.fetchTile(x, y, 16);
	if (!data || !before || Buffer.compare(Buffer.from(data), Buffer.from(before))) throw new Error(`${name}: no tile or other bytes`);
	const oldReader = new old.PBF(), newReader = Mapmoor.createVectorTileReader(async () => data.slice(0));
	const at = {x, y, zoom: 16};
	const parse = async reader => { seeded(); return reader.getCollection(at); };
	const a = await parse(oldReader), b = await parse(newReader);
	const same = hash(a) === hash(b);
	bad += !same;
	rows.push(`${name} ${x}/${y}: 點 ${a.nodes.length} 線 ${a.polylines.length} 面 ${a.areas.length} ${same ? '相同' : '不同'} ${hash(a)} ${hash(b)}`);
	for (let i = 0; i < 40; i++) {
		let t = performance.now(); await parse(oldReader); if (i >= 10) oldMs += performance.now() - t;
		t = performance.now(); await parse(newReader); if (i >= 10) newMs += performance.now() - t;
	}
}
console.log(`tin ${version}, mapmoor build ${Mapmoor.build}\n${rows.join('\n')}\n解析時間（每塊 30 次合計，下載只做一次）：舊 ${oldMs.toFixed(0)} ms，新 ${newMs.toFixed(0)} ms`);
process.exit(bad ? 1 : 0);
