// Whole tiles as tin-apocalypse makes them, and again with every file that has moved here in place of its own (a stand-in where a
// call has changed: shim/, ../d3/shim, and test/buildings/tin with the values of the game). Everything of a tile is compared. Run from this repo, with `npm ci` done in both:
//   node docs/d1/tiles.mjs ../tin-apocalypse [--time]
//   node docs/d1/tiles.mjs <tin before> --wired=<tin after> [--time]    each with the mapmoor.js of its own mapmoor/, as the game runs
//   NODE_USE_ENV_PROXY=1 node docs/d1/tiles.mjs ... --online=54881/28531,58034/25853    these tiles of the live map instead, with the tiles around them
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {build} from 'esbuild';
import {loadSkeletonBuilder} from '../../test/skeletons.mjs';

const root = path.resolve(import.meta.dirname, '../..'), args = process.argv.slice(2), tin = path.resolve(args.find(a => !a.startsWith('--')) ?? '../tin-apocalypse');
const wired = args.find(a => a.startsWith('--wired='))?.slice(8), readCode = folder => new Function(`${readFileSync(path.join(folder, 'mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const T = '~/lib/tile-processing/tile3d', Mapmoor = new Function(`${readFileSync(path.join(root, 'dist/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
const Moved = /^~\/lib\/(?:tile-processing\/(tile3d\/(?:builders|handlers|taiwan)\/\w+|powerline-graph\/\w+)|(road-graph\/\w+))$/, used = new Set();
const StandIns = ['docs/d1/shim', 'docs/d3/shim', 'test/buildings/tin'], buildSkeleton = await loadSkeletonBuilder(tin);
const here = {name: 'here', setup: ({onResolve}) => onResolve({filter: Moved}, ({path: file, importer}) => {
	const name = path.basename(file), [, inTiles, graph] = file.match(Moved), shim = StandIns.map(folder => path.join(root, folder, `${name}.ts`)).find(existsSync);
	const own = name === 'earthworksCutter' ? `earthworks/${name}` : inTiles ?? graph, target = shim ?? path.join(root, 'src', `${own}.ts`);
	if (!existsSync(target) || importer === shim) return undefined;
	used.add(name);
	return {path: target};
})};

async function load(isHere, tin = wired && isHere ? path.resolve(wired) : path.resolve(args.find(a => !a.startsWith('--')) ?? '../tin-apocalypse')) {
	const {outputFiles} = await build({
		stdin: {contents: `export {default as Provider} from '${T}/providers/Tile3DFromVectorProvider'; export {setMapmoor} from '~/lib/mapmoor'; export {ProjectedTextures} from '${T}/textures';
			export {setGroundChoices} from '${T}/groundMaterials'; export {GroundMaterialNames} from ${JSON.stringify(path.join(root, 'src/tile3d/groundMaterials.ts'))}; export {setSkeletonBuilder} from ${JSON.stringify(path.join(root, 'src/tile3d/builders/skeleton.ts'))};
			${wired ? '' : `export {default as Town} from '${T}/taiwan/TaiwanTownHandler';`}`, resolveDir: tin, loader: 'ts'},
		bundle: true, write: false, format: 'cjs', platform: 'node', alias: {'~': path.join(tin, 'src')}, nodePaths: [path.join(root, 'node_modules')], logLevel: 'error',
		tsconfigRaw: {compilerOptions: {useDefineForClassFields: false}}, define: {'process.env.NODE_ENV': '"production"'},
		// the game calls this one as a namespace, which only its own bundler lets through
		plugins: [...isHere && !wired ? [here] : [], {name: 'simplify', setup: ({onLoad}) => onLoad({filter: /VectorAreaHandler\.ts$/}, ({path: file}) => ({loader: 'ts', contents: readFileSync(file, 'utf8').replace('* as Simplify', 'Simplify')}))}]
	});
	const made = {exports: {}};
	new Function('exports', 'module', 'require', outputFiles[0].text)(made.exports, made, createRequire(import.meta.url));
	made.exports.setMapmoor(wired ? readCode(path.join(tin, 'mapmoor')) : Mapmoor);
	made.exports.setSkeletonBuilder(buildSkeleton);
	return made.exports;
}
const sides = {tin: await load(false), here: await load(true)};

// The two lists of names have to mean the same
const other = {Pavement: 'paving_stones', Farmland0: 'farmland_1', Farmland1: 'farmland_2', Farmland2: 'farmland_3'};
const names = Object.keys(sides.tin.ProjectedTextures).map(n => other[n] ?? n.replace(/(?!^)[A-Z]/g, '_$&').toLowerCase());
if (String(names) !== String(sides.here.GroundMaterialNames)) throw new Error(`the names of the materials do not fit: ${names}`);

const digest = value => value === undefined ? 'none' : createHash('sha256').update(JSON.stringify(value, (_, v) => ArrayBuffer.isView(v) ? [v.constructor.name, createHash('sha256').update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).digest('hex')] : Object.is(v, -0) ? '-0' : v)).digest('hex').slice(0, 16);
/** The masks are drawn into one picture of one color: which comes first does not show, and the game no longer puts those of the streets between those of the houses */
const isSamePieces = (a, b) => String(a.map(digest).sort()) === String(b.map(digest).sort());
const Lands = {flat: () => 0, slope: (x, z) => 60 + x * 0.35 + 9 * Math.sin(z / 45)}, folders = [path.join(tin, 'src/lib/tile-processing/tile3d/roadScan'), path.join(root, 'test/fixtures')];
const online = args.find(a => a.startsWith('--online='))?.slice(9).split(','), fetched = new Map();
const {fetchVectorTile} = Mapmoor.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json',
	// Mount Fuji has a file of its own
	smallMapFile: x => x > 57000 ? 't/18d9c93c7c6f9191b74b79a66eef5e0f049560f8.pmtiles' : null});
/** Once for both sides */
const fetchOnline = async (x, y) => {
	if (!fetched.has(`${x}/${y}`)) fetched.set(`${x}/${y}`, fetchVectorTile(x, y, 16));
	return (await fetched.get(`${x}/${y}`))?.slice(0) ?? null;
};
const tiles = online ? new Map(online.map(at => [at, at])) : new Map(folders.flatMap(folder => readdirSync(folder).filter(f => f.endsWith('.pbf')).map(f => [f, path.join(folder, f)])));

/** The game's own numbers, where it has bridges for cars (tin-apocalypse#686) and for people (#1160) */
const Bridges = JSON.parse(readFileSync(path.join(tin, 'src/resources/config.json'), 'utf8')).bridges;

async function make(side, file, land) {
	const [x, y] = (online ? file : path.basename(file)).match(/\d+/g).map(Number), data = online ? null : readFileSync(file), {error} = console;
	const reader = Mapmoor.createVectorTileReader(online ? fetchOnline : async (tx, ty) => tx === x && ty === y ? new Uint8Array(data).buffer : null);
	const map = await reader.getCollection({x, y, zoom: 16}), way = map.polylines.filter(p => p.descriptor.pathType === 'roadway' && p.osmReference?.id).slice(0, 3).map(p => p.osmReference.id);
	let s = 1;
	Math.random = () => (s = s * 16807 % 2147483647) / 2147483647;
	// a few roads with a material of their own, as the config of the game may give them
	side.setGroundChoices(Object.fromEntries(way.map((id, i) => [`way/${id}`, ['concrete', 'cobblestone', 'grass'][i]])));
	const provider = new side.Provider({
		overpassEndpoint: '', smoothNormalsAngle: 30, hasEarthworks: true, isForestDense: false, roadBridges: Bridges, footbridges: Bridges?.foot,
		heightPromise: async p => new Float64Array(p.length / 2).map((_, i) => land(p[i * 2], p[i * 2 + 1])), hooks: {packRoads: roads => new Float32Array(roads.flatMap(r => [r.half, ...r.points.flat()]))}
	});
	provider.vectorProvider = {getCollection: at => reader.getCollection(at), getFeaturesOfTypes: (...at) => reader.getFeaturesOfTypes(...at)};
	console.error = () => {};
	try {
		const t = performance.now(), tile = await provider.getCollection({x, y, zoom: 16});
		return {tile, ms: performance.now() - t};
	} finally { console.error = error; }
}

/** Rows of made-up townhouses, which no tile of the game has: only what belongs to them, as Tin has the drains in there too */
async function makeUp(side, file) {
	const [x, y] = path.basename(file).match(/\d+/g).map(Number), data = readFileSync(file);
	const map = await Mapmoor.createVectorTileReader(async () => new Uint8Array(data).buffer).getCollection({x, y, zoom: 16});
	side.Provider.transformVectorFeaturesToWorldSpace(map, x, y, 16);
	// room for them: every other building of the map is gone
	map.areas = map.areas.filter(({descriptor}, i) => descriptor.type !== 'building' || i % 2);
	const town = new side.Town(map, x, y, true), scale = 1 / Math.cos(Math.atan(Math.sinh(Math.PI * (1 - (y + 0.5) / 32768))));
	town.setMercatorScale(scale);
	const {positions, callback} = town.getRequestedHeightPositions() ?? {positions: [], callback: () => {}};
	callback(new Float64Array(positions.length / 2).map((_, i) => Lands.slope(positions[i * 2], positions[i * 2 + 1])));
	const all = town.getFeatures(), houses = all.filter(f => /^house/.test(f.instanceType));
	return {houses, slabs: all.filter(f => f.type === 'projected').slice(0, houses.length), mask: houses.length ? all.filter(f => f.type === 'mask').pop() : null};
}

let bad = 0;
const middle = list => list.sort((a, b) => a - b)[list.length >> 1].toFixed(0), points = list => list.reduce((sum, g) => sum + g.positionBuffer.length / 3, 0);
for (const [name, file] of [...tiles].sort()) {
	for (const [landName, land] of Object.entries(Lands)) {
		const [before, after] = [(await make(sides.tin, file, land)).tile, (await make(sides.here, file, land)).tile];
		const different = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => digest(before[k]) !== digest(after[k]) && !(k === 'terrainMask' && isSamePieces(before[k], after[k])));
		bad += different.length;
		console.log(`${name} ${landName}: ${different.length ? `NOT the same: ${different.join(', ')}` : 'the same'}; ground ${points(before.projected)} vertices in ${before.projected.length} pieces, on it ${points(before.hugging)} in ${before.hugging.length}, ${before.instances.length} things, ${before.bridges?.length ?? 0} numbers of bridges`);
	}
	if (!wired && !online) {
		const [rows, own] = [await makeUp(sides.tin, file), await makeUp(sides.here, file)], isSame = digest(rows) === digest(own);
		bad += isSame ? 0 : 1;
		console.log(`${name} made-up houses: ${isSame ? 'the same' : 'NOT the same'}, ${rows.houses.length}`);
	}
	if (args.includes('--time')) {
		const ms = {tin: [], here: []};
		for (let i = 0; i < 12; i++) for (const side of i % 2 ? ['tin', 'here'] : ['here', 'tin']) ms[side].push((await make(sides[side], file, Lands.slope)).ms);
		console.log(`  middle of 12 on the slope: tin ${middle(ms.tin)} ms, here ${middle(ms.here)} ms`);
	}
}
if (!wired) console.log(`in place of Tin's: ${[...used].sort().join(', ')}`);
process.exit(bad ? 1 : 0);
