// Whole tiles built by two tin-apocalypse checkouts, the first from before its earthworks and terrain code moved here (a126801a, or
// 347a677b for the day it was connected; 28f85104 for the shore, a5050e0b for the armour of breakwaters and ditches, 91a26abd for the day the shore was connected), the second after that, on the real map and heights. Both need their packages:
//   NODE_USE_ENV_PROXY=1 node docs/d2/compare.mjs ../tin-before ../tin-apocalypse [repeats]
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
const real = globalThis.fetch, got = new Map();
globalThis.fetch = async (url, options) => {
	// Terrain Tiles come as a picture; a made-up one of the same place does for both sides (test/browser.mjs reads a real one)
	if (String(url).includes('elevation-tiles-prod')) return new Response(url);
	const key = `${url} ${new Headers(options?.headers).get('range')}`;
	if (!got.has(key)) got.set(key, real(url, options).then(async r => ({status: r.status, headers: [...r.headers], body: await r.arrayBuffer()})));
	const {status, headers, body} = await got.get(key);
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
const Places = {
	'台北101': tileAt(25.0339, 121.5645), '綠島南寮漁港（高度為假圖）': tileAt(22.6590, 121.4740), '中壢': tileAt(24.9123, 121.1440), '高雄港': tileAt(22.6150, 120.2810),
	'基隆港': tileAt(25.1320, 121.7420), '阿里山': tileAt(23.5100, 120.8030), '淡水河口': tileAt(25.1745, 121.4180), '富士河口湖（高度為假圖）': tileAt(35.5000, 138.7640), '自製島碼頭': tileAt(22.3515, 120.4405),
	'新竹南寮漁港': tileAt(24.8485, 120.9270), '烏石港': tileAt(24.8710, 121.8370), '愛河口': tileAt(22.6190, 120.2880), '日月潭': tileAt(23.8640, 120.9120), '關渡（河口溼地）': tileAt(25.1170, 121.4640),
	'安平外堤（消波塊）': tileAt(22.98336, 120.14538), '烏石港線狀堤（消波塊）': tileAt(24.8645, 121.8440), '烏石港北側突堤（消波塊）': tileAt(24.8680, 121.8435), '台北港北堤（消波塊）': tileAt(25.1717, 121.3740),
	'豐原（水溝）': tileAt(24.2520, 120.7230), '碧潭（步道橋）': tileAt(24.9560, 121.5360)
};
const Size = 40075016.68 / 65536;

/** As TerrainSystem, TileSystem and MapWorkerSystem put it together */
function game(code, tin) {
	const elevation = new code.OwnElevationFetcher(`${code.Config.OwnMapEndpoint}/${code.Config.OwnHeightFile}`, code.addIsland);
	const heights = new code.TerrainHeightProvider(12, 13, {fetchHeights: elevation.fetch, keepsFullSize: true});
	heights.setFallbackState(false);
	return {code, elevation, heights, footbridges: JSON.parse(readFileSync(path.join(tin, 'src/resources/config.json'), 'utf8')).bridges?.foot};
}
async function buildTile({code, heights, footbridges}, x, y, isIsland) {
	code.showIsland(isIsland);
	const around = new Set([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => `${x + i >> 4},${y + j >> 4}`)));
	const wanted = Promise.all([...around].map(k => heights.heightLoader.getOrLoadTile(...k.split(',').map(Number), 12, 'compare')));
	const timer = setInterval(() => heights.update(), 5);
	await wanted; clearInterval(timer);
	if (isIsland) await code.loadIslandLand();
	const [ox, oz] = [Size * (32768 - y - 1), Size * (x - 32768)];
	const ask = get => async p => Float64Array.from({length: p.length / 2}, (_, i) => get(p[i * 2] + ox, p[i * 2 + 1] + oz));
	const params = {overpassEndpoint: '', hasEarthworks: true, isForestDense: true, footbridges, heightPromise: ask((a, b) => heights.getLandHeight(a, b, false)),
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

const [one, two] = [game(before, tinBefore), game(after, tinAfter)], rows = [], times = [0, 0];
let bad = 0;
for (const [name, [x, y]] of Object.entries(Places)) {
	const isIsland = name.startsWith('自製島'), a = await buildTile(one, x, y, isIsland), b = await buildTile(two, x, y, isIsland);
	const parts = Object.keys(a.tile).filter(k => digest(a.tile[k]) !== digest(b.tile[k]));
	if (digest(a.ground) !== digest(b.ground)) parts.push('ground');
	// the tiles the ground is drawn from, near and far
	for (const zoom of [12, 9]) {
		const [p, q] = [one, two].map(g => { g.code.showIsland(isIsland); return g.elevation.fetch(x >> 16 - zoom, y >> 16 - zoom, zoom); });
		if (digest(await p) !== digest(await q)) parts.push(`heights${zoom}`);
	}
	if (isIsland) {
		const floor = code => Float64Array.from({length: 301 * 301}, (_, i) => { const at = code.toMap(-1800 + i % 301 * 11, -2500 + Math.floor(i / 301) * 11); return code.getIslandFloor(at.x, at.z) ?? -9999; });
		if (digest(floor(before)) !== digest(floor(after))) parts.push('floor');
	}
	bad += parts.length > 0;
	const armour = (a.tile.instances ?? []).filter(i => i.instanceType === 'tetrapod' || i.instanceType === 'seaRock').length;
	const ditches = (a.tile.projected ?? []).filter(g => g.uvBuffer[1] === 2 && g.textureIdBuffer[0] === 255).length;
	const heights = [...a.ground].filter(h => h !== -9999), blocks = a.tile.earthworks ? a.tile.earthworks.blocks.length / 672 : 0;
	rows.push(`${name} ${x}/${y}：整地 ${blocks} 格${a.tile.earthworks?.walls ? '＋岸壁' : ''}，${ditches ? `水溝 ${ditches} 段，` : ''}${armour ? `消波塊 ${armour} 顆，` : ''}地面 ${Math.min(...heights).toFixed(2)}～${Math.max(...heights).toFixed(2)} m，${parts.length ? `不同：${parts}` : '全部相同'} ${digest(a.tile)} ${digest(b.tile)}`);
	for (let i = 0; i < repeats; i++) { times[0] += (await buildTile(one, x, y, isIsland)).ms; times[1] += (await buildTile(two, x, y, isIsland)).ms; }
}
const [from, to] = [tinBefore, tinAfter].map(cwd => execFileSync('git', ['rev-parse', '--short=8', 'HEAD'], {cwd, encoding: 'utf8'}).trim());
say(`tin ${from} → ${to}，mapmoor build ${Mapmoor.build}\n${rows.join('\n')}\n建一塊的時間（各 ${repeats} 次合計，不含下載）：舊 ${times[0].toFixed(0)} ms，新 ${times[1].toFixed(0)} ms`);
process.exit(bad ? 1 : 0);
