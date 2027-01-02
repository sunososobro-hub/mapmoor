// The stairs of real tiles on the real heights, built as tin-apocalypse does it (#174): how many ways get steps and how many stay a path, whether
// land comes through a tread or a side ends above it, and whether one gets from one end to the other, as the player and as one of the dead.
//   NODE_USE_ENV_PROXY=1 node docs/stairs/scan.mjs ../tin-apocalypse [name=lat,lon,tiles around ...]
import {build} from 'esbuild';
import {mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const tin = path.resolve(process.argv[2] ?? '../tin-apocalypse'), root = path.resolve(import.meta.dirname, '../..'), Size = 40075016.68 / 65536;
const Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)(), config = JSON.parse(readFileSync(path.join(tin, 'src/resources/config.json'), 'utf8'));
const Places = process.argv.length > 3 ? process.argv.slice(3) : ['九份=25.1095,121.8440,1', '象山步道=25.0275,121.5735,1', '平地社區（中壢）=24.9566,121.2250,1'];
globalThis.self ??= globalThis;

const outfile = path.join(mkdtempSync(path.join(tmpdir(), 'stairs-')), 'tin.mjs');
const names = {Tile3DFromVectorProvider: 'lib/tile-processing/tile3d/providers/Tile3DFromVectorProvider', TerrainHeightProvider: 'app/terrain/TerrainHeightProvider', OwnElevationFetcher: 'app/terrain/OwnElevationFetcher', Config: 'app/Config',
	WalkCollision: 'app/controls/WalkCollision', stepFloorLift: 'app/controls/floorLift', Converter: 'lib/tile-processing/tile3d/buffers/Tile3DFeaturesToBuffersConverter'};
await build({
	stdin: {contents: `${Object.entries(names).map(([name, from]) => name === 'Converter' ? `export {Tile3DFeaturesToBuffersConverter as Converter} from '~/${from}';` : `export {default as ${name}} from '~/${from}';`).join('')}export {addIsland} from '~/app/terrain/islandLand'; export {setMapmoor} from '~/lib/mapmoor';`, resolveDir: tin, loader: 'ts'},
	bundle: true, format: 'esm', platform: 'node', mainFields: ['module', 'main'], outfile, logLevel: 'error', tsconfigRaw: {compilerOptions: {useDefineForClassFields: false}}, define: {'process.env.NODE_ENV': '"production"'},
	loader: {'.wasm': 'file', '.png': 'empty', '.svg': 'empty', '.webp': 'empty', '.scss': 'empty', '.css': 'empty'},
	plugins: [{name: 'tin', setup(b) { b.onResolve({filter: /^~\//}, a => b.resolve(path.join(tin, 'src', a.path.slice(2)), {kind: a.kind, resolveDir: tin})); }}]
});
const say = console.log; console.log = console.warn = console.error = () => {};
const code = await import(outfile);
// Terrain Tiles are not asked: where our own heights have nothing it is sea
const real = globalThis.fetch; globalThis.fetch = (url, options) => String(url).includes('elevation-tiles-prod') ? Promise.resolve(new Response('')) : real(url, options);
globalThis.createImageBitmap = async () => ({close() {}});
globalThis.document = {createElement: () => ({getContext: () => ({drawImage() {}, getImageData: () => ({data: new Uint8ClampedArray(256 * 256 * 4).map((_, i) => i % 4 === 0 ? 128 : 0)})})})};
code.setMapmoor(Mapmoor);
const elevation = new code.OwnElevationFetcher(`${code.Config.OwnMapEndpoint}/${code.Config.OwnHeightFile}`, code.addIsland), heights = new code.TerrainHeightProvider(12, 13, {fetchHeights: elevation.fetch, keepsFullSize: true});
heights.setFallbackState(false);

const share = (values, t) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * t))] ?? 0;
for (const place of Places) {
	const [name, at] = place.split('='), [lat, lon, around = 0] = at.split(',').map(Number), sum = {built: 0, left: 0, steps: 0, triangles: 0, through: 0, floats: 0, walks: 0, stuck: 0, stuckBefore: 0, ms: 0}, over = [];
	const [cx, cy] = [Math.floor((lon + 180) / 360 * 65536), Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 65536)];
	for (let x = cx - around; x <= cx + around; x++) for (let y = cy - around; y <= cy + around; y++) {
		const scale = Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 65536)), [ox, oz] = [Size * (32768 - y - 1), Size * (x - 32768)];
		const timer = setInterval(() => heights.update(), 5);
		await Promise.all([-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => heights.heightLoader.getOrLoadTile(x + i >> 4, y + j >> 4, 12, 'scan')))); clearInterval(timer);
		let lines = [], stairs;
		code.setMapmoor({...Mapmoor, createStairs: async options => {
			lines = options.map.polylines.filter(({descriptor}) => descriptor.pathClass === 'steps').map(({nodes}) => nodes.map(n => [n.x, n.y]));
			const start = performance.now(); stairs = await Mapmoor.createStairs(options); sum.ms += performance.now() - start; return stairs;
		}});
		const tile = await new code.Tile3DFromVectorProvider({
			overpassEndpoint: '', hasEarthworks: true, isForestDense: true, roadBridges: config.bridges, footbridges: config.bridges.foot, stairs: config.stairs,
			heightPromise: async p => Float64Array.from({length: p.length / 2}, (_, i) => heights.getLandHeight(p[i * 2] + ox, p[i * 2 + 1] + oz, false))
		}).getCollection({x, y, zoom: 16});
		sum.built += stairs.built; sum.left += stairs.left;
		if (!stairs.steps) continue;
		const cell = Mapmoor.getFirstCell(x, y), {stands, steps: {positionBuffer: p}} = stairs;
		if (tile.earthworks) heights.earthworks.add(tile.earthworks, ...cell);
		const ground = (a, b) => heights.getHeightGlobalInterpolated(a + ox, b + oz, true), find = Mapmoor.createStairFinder(stands);
		sum.steps += stands.length / 9; sum.triangles += p.length / 9;
		for (let i = 0; i < stands.length; i += 9) {
			let high = -Infinity;
			for (let u = 0; u <= 4; u++) for (let v = 0; v <= 4; v++) high = Math.max(high, ground(...[0, 1].map(k => ((stands[i + k] * (4 - u) + stands[i + 2 + k] * u) * (4 - v) + (stands[i + 6 + k] * (4 - u) + stands[i + 4 + k] * u) * v) / 16)));
			if (high - stands[i + 8] > 0.05 * scale) sum.through++;
			over.push((stands[i + 8] - high) / scale);
		}
		// The feet of the sides, between the corners where they are measured
		for (let i = 0; i < p.length; i += 18) if (p[i + 1] < -0.2 * scale && p[i + 1] === p[i + 4]) for (let t = 0.1; t < 1; t += 0.1) {
			const [ax, az, bx, bz] = [p[i], p[i + 2], p[i + 3], p[i + 5]], foot = (ground(ax, az) + p[i + 1]) * (1 - t) + (ground(bx, bz) + p[i + 4]) * t;
			if (foot > ground(ax + (bx - ax) * t, az + (bz - az) * t) + 0.01 * scale) { sum.floats++; break; }
		}
		const {extruded} = code.Converter.convert(tile), on = {position: {x: ox, z: oz}, extrudedMesh: {positions: extruded.positionBuffer, data: extruded}, instanceBuffers: new Map(), stairs: stands};
		const collision = new code.WalkCollision(() => [on], Size, false);
		for (const isBuilt of [true, false]) for (const line of lines) for (const way of [line, [...line].reverse()]) {
			const points = way.slice(1).flatMap((b, i) => { const a = way[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05); return Array.from({length: n}, (_, k) => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }).filter(q => Math.min(...q) > 1 && Math.max(...q) < Size - 1);
			if (!points.some(q => find(...q) !== null)) continue;
			on.stairs = isBuilt ? stands : undefined;
			let [a, b] = points[0], i = 0, lift = 0, feet = ground(a, b), still = 0;
			while (i < points.length - 1 && still < 60) {
				const to = points[Math.min(points.length - 1, i + 8)], far = Math.hypot(to[0] - a, to[1] - b) || 1, step = Math.min(far, 1.6 * scale / 60);
				const next = collision.pushOnFoot({x: a + ox, z: b + oz}, a + (to[0] - a) / far * step + ox, b + (to[1] - b) / far * step + oz, feet, 0.35);
				if (Math.hypot(next.x - ox - a, next.z - oz - b) < step / 10) still++;
				[a, b] = [next.x - ox, next.z - oz];
				while (i < points.length - 1 && Math.hypot(points[i + 1][0] - a, points[i + 1][1] - b) <= Math.hypot(points[i][0] - a, points[i][1] - b)) i++;
				lift = code.stepFloorLift(lift, ground(a, b), collision.getFloorHeight(a + ox, b + oz, feet), 1 / 60); feet = ground(a, b) + lift;
			}
			if (isBuilt) sum.walks++;
			if (still >= 60) sum[isBuilt ? 'stuck' : 'stuckBefore']++;
		}
		if (tile.earthworks) heights.earthworks.remove(tile.earthworks, ...cell);
	}
	say(`${name}：${sum.built + sum.left} 段，做成階梯 ${sum.built}、維持步道 ${sum.left}；${sum.steps} 個踏面、${sum.triangles} 個三角形、${sum.ms.toFixed(0)} 毫秒。地高過踏面 5 公分以上 ${sum.through}、側牆懸空 ${sum.floats}；踏面比底下最高的地高 中位數 ${share(over, 0.5).toFixed(2)}、95% ${share(over, 0.95).toFixed(2)}、最多 ${share(over, 1).toFixed(2)} 公尺。走 ${sum.walks} 趟，走不過去 ${sum.stuck}（沒有階梯時 ${sum.stuckBefore}）`);
}
process.exit(0);
