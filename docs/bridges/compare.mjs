// The bridges of the live map as tin-apocalypse makes them with its own code, and as it does with the code here (mapmoor#67): which ways have
// one, the meshes the page draws, its walls, and the height somebody stands at all over them. Every number has to be the same to the last bit.
//   NODE_USE_ENV_PROXY=1 node docs/bridges/compare.mjs <tin before> <tin after> [54892/28073 ...]     `npm ci` done in both
// Whole tiles are compared by docs/d1/tiles.mjs. Ground and water are made up: nothing else of the tiles is needed, and the height file is large
import {createHash} from 'node:crypto';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {build} from 'esbuild';

const args = process.argv.slice(2), folders = args.slice(0, 2).map(f => path.resolve(f)), asked = args.slice(2);
// around the suspension bridge of Bitan, the bridges over the Tamsui, Taipei 101, Nanfang'ao, Douliu; the last three have bridges with sidewalks of their own
const Places = asked.length ? asked : ['54892/28073', '54886/28056', '54898/28058', '54953/28148', '54712/28322', '54893/28067', '54899/28052', '54891/28053'];
const Size = 40075016.68 / 65536, T = '~/lib/tile-processing/tile3d';
const scaleOf = y => 1 / Math.cos(Math.atan(Math.sinh(Math.PI * (1 - (y + 0.5) / 32768))));
Object.assign(globalThis, {self: globalThis, location: {search: ''}});

/** The page without what it would ask a browser for */
const Stubs = {
	'~/app/world/ResourceLoader': 'export default {onImageLoad() {}, get() {}, request() {}}',
	'~/app/systems/ControlsSystem': 'export default class ControlsSystem {}',
	'~/app/systems/TerrainSystem': 'export default class TerrainSystem {}',
	'~/app/systems/TileSystem': 'export default class TileSystem {}',
	'~/app/world/ModelLibrary': 'export default {loadRemote: file => globalThis.loadModel(file)}'
};
async function load(tin) {
	const isOld = existsSync(path.join(tin, 'src/lib/tile-processing/tile3d/roadBridges.ts'));
	const {outputFiles} = await build({
		stdin: {contents: `export {default as createBridges} from '~/app/three/bridges'; export {default as WalkCollision} from '~/app/controls/WalkCollision';
			export {getRoadBridgeRules, getFootbridgeRules} from '~/app/world/bridgeRules'; export {packRoads} from '~/lib/game/traffic'; export {setMapmoor} from '~/lib/mapmoor';
			export {MaterialNumbers} from '${T}/materialNumbers';
			${isOld ? `export {default as roads} from '${T}/roadBridges'; export {default as paths} from '${T}/footbridges';` : ''}`, resolveDir: tin, loader: 'ts'},
		bundle: true, write: false, format: 'cjs', platform: 'node', alias: {'~': path.join(tin, 'src')}, logLevel: 'error', loader: {'.glb': 'empty'},
		tsconfigRaw: {compilerOptions: {useDefineForClassFields: false}}, define: {'process.env.NODE_ENV': '"production"'},
		plugins: [{name: 'page', setup({onResolve, onLoad}) {
			onResolve({filter: /^~\/app\/(world|systems)\/(ResourceLoader|ControlsSystem|TerrainSystem|TileSystem|ModelLibrary)$/}, ({path: file}) => ({path: file, namespace: 'stub'}));
			onLoad({filter: /./, namespace: 'stub'}, ({path: file}) => ({contents: Stubs[file]}));
		}}]
	});
	const made = {exports: {}}, api = new Function(`${readFileSync(path.join(tin, 'mapmoor/mapmoor.js'), 'utf8')}\nreturn Mapmoor;`)();
	new Function('exports', 'module', 'require', outputFiles[0].text)(made.exports, made, createRequire(path.join(tin, 'package.json')));
	const side = made.exports;
	side.setMapmoor(api);
	return {...side, api, isOld, tin};
}
const sides = [await load(folders[0]), await load(folders[1])];
if (!sides[0].isOld || sides[1].isOld) throw new Error('first the game with bridges of its own, then the one that asks mapmoor');
globalThis.loadModel = async file => { const d = readFileSync(path.join(folders[0], 'src/resources/library', path.basename(file))); return d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength); };

const {fetchVectorTile} = sides[0].api.createVectorTileSource({endpoint: 'https://map.jovenven.com', index: 'v/map.json'}), reader = sides[0].api.createVectorTileReader(fetchVectorTile);
const bytes = v => createHash('sha256').update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength)).digest('hex');
const digest = value => createHash('sha256').update(JSON.stringify(value, (_, v) => ArrayBuffer.isView(v) ? [v.constructor.name, v.length, bytes(v)] : Object.is(v, -0) ? '-0' : v) ?? 'none').digest('hex').slice(0, 16);

/** A tile with its nodes moved to places in it, as the game does before it asks */
async function getMap(x, y) {
	const map = await reader.getCollection({x, y, zoom: 16}), lines = [...map.polylines, ...map.bridges ?? [], ...map.areas.flatMap(({rings}) => rings)];
	for (const node of new Set([...map.nodes, ...lines.flatMap(({nodes}) => nodes)])) [node.x, node.y] = [Size - node.y, node.x];
	return map;
}
// hills and valleys, some of it not known yet in the last look but one
const ground = (x, z) => 30 + 12 * Math.sin(x / 190) + 9 * Math.cos(z / 130) + 4 * Math.sin((x + z) / 37);
const isWet = (x, z) => Math.sin(x / 150) * Math.cos(z / 170) > 0.3;

async function make(side, maps, [mx, my]) {
	const {api} = side, out = {}, tiles = new Map(), scale = scaleOf(my), corner = (x, y) => ({x: 20037508.34 - (y + 1) * Size, z: x * Size - 20037508.34});
	const rules = side.getRoadBridgeRules(''), foot = side.getFootbridgeRules('');
	for (const {x, y, map} of maps) {
		const s = scaleOf(y), list = [map.bridges ?? [], map.polylines, map.areas, Size, s], options = {map, size: Size, scale: s};
		const roads = side.isOld ? side.roads(...list, rules) : api.getRoadBridges({...options, rules, materialNumbers: side.MaterialNumbers});
		const paths = side.isOld ? side.paths(...list, foot) : api.getFootbridges({...options, rules: foot});
		const spots = Array.from({length: 2500}, (_, i) => ({x: (i % 50 + 0.5) * Size / 50, y: (Math.floor(i / 50) + 0.5) * Size / 50}));
		out[`${x}/${y}`] = {
			pieces: [roads.pieces, paths.pieces], raised: map.polylines.map(l => [roads.isRaised(l), paths.isRaised(l)]), outlines: map.areas.map(a => [roads.isOutline(a), paths.isOutline(a)]),
			ground: roads.toGround(map.polylines).map(l => [l.osmReference?.id, l.nodes.map(n => [n.x, n.y])]), below: spots.map(roads.isBelow)
		};
		const streets = map.polylines.filter(l => l.descriptor.pathType === 'roadway').map(l => ({
			points: l.nodes.map(n => [n.x, n.y]), half: (l.descriptor.width || 6) / 2 * s, oneway: false, rank: 1, isBridge: roads.isRaised(l)
		}));
		tiles.set(`${x}/${y}`, {position: corner(x, y), extrudedMesh: {}, localId: tiles.size, roads: side.packRoads(streets), bridges: new Float32Array([...roads.pieces, ...paths.pieces])});
	}
	const collision = new side.WalkCollision(() => [], Size), middle = corner(mx, my), loaders = {height0: {loadedCount: 0}, height1: {loadedCount: 0}};
	collision.isWet = isWet;
	let group, isLate = true;
	const systems = {
		ControlsSystem: {collision}, TileSystem: {tiles},
		TerrainSystem: {areaLoaders: loaders, terrainHeightProvider: {getHeightGlobalInterpolated: (x, z) => isLate && Math.sin(x / 200) > 0.8 ? null : ground(x, z)}}
	};
	const part = side.createBridges({
		systemManager: {getSystem: ({name}) => systems[name.replace(/\d+$/, '')]}, world: {add: g => { group = g; }}, materials: {createDeck: () => ({})},
		camera: {position: {x: Size / 2, z: Size / 2}}, pivot: {x: middle.x, y: middle.z}, work: {add: steps => { for (const _ of steps()); }}
	});
	const look = name => {
		out[name] = {
			meshes: group.children.map(m => [m.position.toArray(), m.castShadow, Object.entries(m.geometry.attributes).map(([k, a]) => [k, a.array])]),
			walls: collision.solids.map(({position, extrudedMesh}) => [position, extrudedMesh.positions])
		};
		out[name].corners = group.children.reduce((sum, m) => sum + m.geometry.attributes.position.count, 0);
	};
	part.update(100); look('first look, heights missing');
	isLate = false; loaders.height0.loadedCount++;
	part.update(100); look('second look');
	// the towers of a suspension bridge come after the rest
	await new Promise(done => setTimeout(done, 300));
	part.update(100); look('with towers');
	const heights = [], along = [], walks = [];
	for (let i = 0; i < 900; i++) for (let j = 0; j < 900; j++) {
		const [x, z] = [middle.x + (i - 300) * Size / 300 + 0.13, middle.z + (j - 300) * Size / 300 + 0.07], found = collision.decks[0](x, z);
		if (found.length) {
			heights.push(i, j, ...found);
			along.push(...[0, 0.8, 1.6, 2.4].map(h => collision.getRoadDeck(x, z, h)));
		}
	}
	// people and cars that go over every raised line from its one end to the other
	for (const {x, y, map} of maps) for (const {nodes} of map.bridges ?? []) {
		const who = {}, at = corner(x, y);
		let feet = ground(at.x + nodes[0].x, at.z + nodes[0].y);
		nodes.slice(1).forEach((b, k) => {
			const a = nodes[k], n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.5);
			for (let i = 0; i <= n; i++) {
				const [px, pz] = [at.x + a.x + (b.x - a.x) * i / n, at.z + a.y + (b.y - a.y) * i / n];
				feet = collision.getFloorHeight(px, pz, feet) ?? ground(px, pz);
				walks.push(feet, collision.followDeck(who, px, pz, ground(px, pz)), ground(px, pz));
			}
		});
	}
	return Object.assign(out, {heights, along, walks});
}

let bad = 0;
for (const place of Places) {
	const [mx, my] = place.split('/').map(Number), maps = [];
	for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) maps.push({x: mx + dx, y: my + dy, map: await getMap(mx + dx, my + dy)});
	const [before, after] = [await make(sides[0], maps, [mx, my]), await make(sides[1], maps, [mx, my])];
	const different = Object.keys(before).filter(k => digest(before[k]) !== digest(after[k])), all = Object.values(before).filter(v => v.pieces);
	bad += different.length;
	console.log(`${place} and the eight around: ${different.length ? `NOT the same: ${different.join(', ')}` : 'the same'}; numbers of pieces: roads ${all.reduce((s, v) => s + v.pieces[0].length, 0)}, paths ${all.reduce((s, v) => s + v.pieces[1].length, 0)}; ` +
		`corners drawn ${before['first look, heights missing'].corners}, ${before['second look'].corners}, ${before['with towers'].corners}; walls ${before['with towers'].walls.length}; ${before.heights.length} numbers of heights, ${before.walks.length / 3} steps of walks, ${before.walks.filter((_, i) => i % 3 === 2 && before.walks[i - 1] - before.walks[i] > 1).length} of them over 1 m up`);
}
process.exit(bad ? 1 : 0);
