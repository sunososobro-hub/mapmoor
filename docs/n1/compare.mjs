// Whole tiles built by two tin-apocalypse checkouts, the first without the neighbour rules (28f85104), the second with them: what there is more or
// less of, the time of a tile, and what 5 x 5 tiles download (#43). Both need their packages:
//   NODE_USE_ENV_PROXY=1 node docs/n1/compare.mjs ../tin-before ../tin-apocalypse [repeats]
import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {mkdtempSync, readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';

const [tinBefore, tinAfter] = [process.argv[2] ?? '../tin-before', process.argv[3] ?? '../tin-apocalypse'].map(p => path.resolve(p)), repeats = Number(process.argv[4] ?? 5);
const root = path.resolve(import.meta.dirname, '../..'), dir = mkdtempSync(path.join(tmpdir(), 'd2-'));
globalThis.Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
globalThis.self ??= globalThis;

const names = ['Tile3DFromVectorProvider:lib/tile-processing/tile3d/providers/Tile3DFromVectorProvider', 'EarthworksMap:lib/earthworks/EarthworksMap',
	'TerrainHeightProvider:app/terrain/TerrainHeightProvider', 'OwnElevationFetcher:app/terrain/OwnElevationFetcher', 'Config:app/Config'];
const entry = names.map(n => n.split(':')).map(([name, from]) => `export {default as ${name}} from '~/${from}';`).join('') +
	"export * from '~/app/terrain/islandLand'; export {toMap, showIsland} from '~/lib/scenery/island'; export {setMapmoor} from '~/lib/mapmoor'; export {getFirstCell} from '~/lib/earthworks/EarthworksMap';";
async function bundle(name, tin) {
	const outfile = path.join(dir, `${name}.mjs`);
	await build({
		stdin: {contents: entry, resolveDir: tin, loader: 'ts'}, bundle: true, format: 'esm', platform: 'node', mainFields: ['module', 'main'], outfile, logLevel: 'error',
		tsconfigRaw: {compilerOptions: {useDefineForClassFields: false}}, define: {'process.env.NODE_ENV': '"production"'},
		loader: {'.wasm': 'file', '.png': 'empty', '.svg': 'empty'},
		plugins: [{name: 'tin', setup(b) {
			// only for the web; roofs are not what is compared here, and Tin's own tests leave them out as well
			b.onResolve({filter: /^straight-skeleton$/}, () => ({path: 'skeleton', namespace: 'stub'}));
			b.onLoad({filter: /.*/, namespace: 'stub'}, () => ({contents: 'export const SkeletonBuilder = {buildFromPolygon: () => null};'}));
			b.onLoad({filter: /VectorAreaHandler\.ts$/}, a => ({contents: readFileSync(a.path, 'utf8').replace('* as Simplify', 'Simplify'), loader: 'ts'}));
			b.onResolve({filter: /^~\//}, a => b.resolve(path.join(tin, 'src', a.path.slice(2)), {kind: a.kind, resolveDir: tin}));
		}}]
	});
	return import(outfile);
}

// every range is downloaded once: the same bytes for both, and the times are not those of the network
const real = globalThis.fetch, got = new Map(); let side = 0; const used = [new Set(), new Set()], sizes = new Map();
globalThis.fetch = async (url, options) => {
	// Terrain Tiles come as a picture; a made-up one of the same place does for both sides (test/browser.mjs reads a real one)
	if (String(url).includes('elevation-tiles-prod')) return new Response(url);
	const key = `${url} ${new Headers(options?.headers).get('range')}`;
	if (!got.has(key)) got.set(key, real(url, options).then(async r => ({status: r.status, headers: [...r.headers], body: await r.arrayBuffer()})));
	used[side].add(key);
	const {status, headers, body} = await got.get(key); sizes.set(key, body.byteLength);
	return new Response(body.slice(0), {status, headers});
};
globalThis.createImageBitmap = async blob => ({url: await blob.text(), close() {}});
globalThis.document = {createElement: () => { let from; return {getContext: () => ({drawImage: image => { from = image.url; }, getImageData: () => ({data: paint(from)})})}; }};
function paint(url) {
	const [zoom, x, y] = url.match(/(\d+)\/(\d+)\/(\d+)\.png/).slice(1).map(Number), data = new Uint8ClampedArray(256 * 256 * 4), size = 2 ** (13 - zoom);
	for (let i = 0; i < 65536; i++) {
		const [u, v] = [(x + i % 256 / 256) * size, (y + (i >> 8) / 256) * size], value = 32768 + (u > 7200 ? 900 + 700 * Math.sin(u * 9) * Math.cos(v * 7) + 60 * Math.sin(u * 90) : 1.5 + 1.5 * Math.sin(u * 90));
		data.set([value >> 8, value & 255, value * 256 & 255, 255], i * 4);
	}
	return data;
}
Math.random = () => 0.37;
const say = console.log; console.log = console.warn = console.error = () => {}; // a line for every roof without its skeleton and every unknown tag

const [before, after] = [await bundle('old', tinBefore), await bundle('new', tinAfter)];
for (const code of [before, after])  code.setMapmoor(Mapmoor);

const tileAt = (lat, lon) => [Math.floor((lon + 180) / 360 * 65536), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536)];
// PLACES='烏石=24.869,121.84 …' takes others
const Places = process.env.PLACES ? Object.fromEntries(process.env.PLACES.split(' ').map(p => p.split('=')).map(([name, at]) => [name, tileAt(...at.split(',').map(Number))])) : {'綠島': [54881, 28531], '九份': [54949, 28043], '烏來': [54894, 28100], '豐原': [54744, 28214], '中壢': tileAt(24.9123, 121.1440), '台北101': tileAt(25.0339, 121.5645)};
const Size = 40075016.68 / 65536;

/** As TerrainSystem, TileSystem and MapWorkerSystem put it together */
function game(code) {
	const elevation = new code.OwnElevationFetcher(`${code.Config.OwnMapEndpoint}/${code.Config.OwnHeightFile}`, code.addIsland);
	const heights = new code.TerrainHeightProvider(12, 13, {fetchHeights: elevation.fetch, keepsFullSize: true});
	heights.setFallbackState(false);
	return {code, elevation, heights};
}
async function buildTile({code, heights}, x, y, isIsland) {
	code.showIsland(isIsland);
	const around = new Set([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => `${x + i >> 4},${y + j >> 4}`)));
	const wanted = Promise.all([...around].map(k => heights.heightLoader.getOrLoadTile(...k.split(',').map(Number), 12, 'compare')));
	const timer = setInterval(() => heights.update(), 5);
	await wanted; clearInterval(timer);
	if (isIsland) await code.loadIslandLand();
	const [ox, oz] = [Size * (32768 - y - 1), Size * (x - 32768)];
	const ask = get => async p => Float64Array.from({length: p.length / 2}, (_, i) => get(p[i * 2] + ox, p[i * 2 + 1] + oz));
	const params = {overpassEndpoint: '', hasEarthworks: true, isForestDense: true, heightPromise: ask((a, b) => heights.getLandHeight(a, b, false)),
		...(isIsland && {finePromise: ask((a, b) => code.getIslandLand(a, b) ?? NaN)})};
	const t = performance.now(), tile = await new code.Tile3DFromVectorProvider(params).getCollection({x, y, zoom: 16}), ms = performance.now() - t;
	// what people, cars and things ask for
	const cell = code.getFirstCell(x, y);
	if (tile.earthworks) heights.earthworks.add(tile.earthworks, ...cell);
	const ground = Float64Array.from({length: 101 * 101}, (_, i) => heights.getHeightGlobalInterpolated(ox + (i % 101) * Size / 100, oz + Math.floor(i / 101) * Size / 100, i % 2 === 0) ?? -9999);
	if (tile.earthworks) heights.earthworks.remove(tile.earthworks, ...cell);
	return {tile, ground, ms};
}
function digest(value) {
	const hash = createHash('sha256'), seen = new Set();
	(function walk(v) {
		if (ArrayBuffer.isView(v)) { hash.update(`${v.constructor.name}${v.length}`); hash.update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)); }
		else if (v && typeof v === 'object') {
			if (seen.has(v)) { hash.update('again'); return; }
			seen.add(v);
			const pairs = v instanceof Map || v instanceof Set ? [...v.entries()] : Object.entries(v);
			for (const [k, w] of pairs) { hash.update(`${k}:`); walk(w); }
			hash.update('}');
		} else hash.update(`${typeof v}${Object.is(v, -0) ? '-0' : String(v)};`);
	})(value);
	return hash.digest('hex').slice(0, 12);
}


const games = [game(before), game(after)], times = [0, 0];
const count = tile => { const o = {}; for (const i of tile.instances) o[i.instanceType] = (o[i.instanceType] ?? 0) + 1; for (const p of tile.projected) { const k = `tex${p.textureIdBuffer[0]}/z${p.zIndex}`; o[k] = (o[k] ?? 0) + p.positionBuffer.length / 9; } o.water = tile.water ? tile.water.reduce((a, b) => { while (b) { a += b & 1; b >>= 1; } return a; }, 0) : 0; o.hugging = tile.hugging.reduce((a, h) => a + h.positionBuffer.length / 9, 0); return o; };
for (const [name, [x, y]] of Object.entries(Places)) {
	const out = [];
	for (side of [0, 1]) out.push(await buildTile(games[side], x, y, false));
	const [a, b] = out.map(o => count(o.tile));
	say(name, x, y, digest(out[0].tile) === digest(out[1].tile) ? '相同' : Object.keys({...a, ...b}).filter(k => (a[k] ?? 0) !== (b[k] ?? 0)).map(k => `${k} ${a[k] ?? 0}→${b[k] ?? 0}`).join(', ') || 'differs');
	const t = [0, 0];
	for (let i = 0; i < repeats; i++) for (side of i % 2 ? [0, 1] : [1, 0]) t[side] += (await buildTile(games[side], x, y, false)).ms;
	say(`   ms/tile ${t.map(v => (v / repeats).toFixed(1)).join(' → ')}`); times[0] += t[0]; times[1] += t[1];
}
say('total ms', times.map(v => v.toFixed(0)).join(' → '));
// what a player who comes to a place downloads: 5 x 5 tiles
for (const [name, [x, y]] of Object.entries(Places)) {
	const kb = [];
	for (const s of [0, 1]) { const g = game([await bundle('old2' + name, tinBefore), await bundle('new2' + name, tinAfter)][s]); g.code.setMapmoor(Mapmoor); side = s; used[s] = new Set();
		for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) await buildTile(g, x + i, y + j, false).catch(() => {});
		kb.push(`${used[s].size} 次 ${([...used[s]].reduce((n, k) => n + sizes.get(k), 0) / 1024).toFixed(0)} KB`); }
	say(name, '5x5 下載', kb.join(' → '));
}
process.exit(0);
