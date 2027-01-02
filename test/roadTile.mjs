// The roads of a real tile through the public functions, as a game asks for them. Used by roads.test.ts; `node test/roadTile.mjs --write` keeps
// the answers, after docs/d1/tiles.mjs said that whole tiles are the same as before
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const Size = 611.4962158203125, read = f => readFileSync(new URL(f, import.meta.url));
const digest = value => createHash('sha256').update(JSON.stringify(value, (_, v) => ArrayBuffer.isView(v) ? [v.constructor.name, ...v] : v)).digest('hex').slice(0, 16);
export const materialNumbers = api => Object.fromEntries(api.getGroundMaterials().map((name, i) => [name, name === 'shore' ? 255 : i]));

/** A tile as roads.d.ts wants it: nodes moved to x to the north, y to the east */
export async function readMap(api, x, y) {
	const data = new Uint8Array(read(`fixtures/${x}_${y}.pbf`)), map = await api.createVectorTileReader(async () => data.slice().buffer).getCollection({x, y, zoom: 16});
	for (const node of [...map.nodes, ...map.polylines.flatMap(p => p.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))]) [node.x, node.y] = [Size - node.y, node.x];
	return map;
}

export async function askRoadTile(api, x, y, scale, isTown) {
	const map = await readMap(api, x, y), land = (px, pz) => 60 + px * 0.35 + 9 * Math.sin(pz / 45), numbers = materialNumbers(api), ground = {materialNumbers: numbers};
	const roads = map.polylines.filter(p => p.descriptor.pathType === 'roadway').map(({descriptor, nodes}) => ({points: nodes.map(n => [n.x, n.y]), halfWidth: (descriptor.width || 6) / 2 * scale}));
	const works = api.createEarthworks({strips: api.getRoadStrips(roads, Size, land), getNatural: land}), getHeights = async p => new Float64Array(p.length / 2).map((_, i) => (land(p[i * 2], p[i * 2 + 1]) + works.getChange(p[i * 2], p[i * 2 + 1])) / scale);
	const roadSurface = isTown ? api.createRoadSurface({map, scale, materialNumbers: numbers}) : null;
	if (isTown) api.movePolesOffRoads({map, space: api.createMapRoadSpace({map, scale}), scale});
	const {points, lines, junctions} = api.createMapObjects({map, scale, ground, hasRoadSurface: isTown});
	const parts = {points, lines, wires: api.createPowerlines({map, scale}), banks: api.createBanks({map, scale}), ...isTown && {roadSurface, street: api.createStreet({map, x, y, scale, ground, scooterColors: 8, houseWidth: 4.5, roadSurface})}};
	const out = {}, things = [];
	// Heights for all of them first, as every game does: the street tells the road surface where its drains are (#153)
	for (const part of Object.values(parts)) {
		const asked = part.getRequestedHeightPositions();
		if (asked) asked.callback(await getHeights(asked.positions));
	}
	for (const [name, part] of Object.entries(parts)) {
		const features = api.useEarthworks(works, () => part.getFeatures());
		things.push(...features.filter(f => f.type === 'instance'));
		out[name] = `${features.length} ${digest(features)}`;
	}
	out.junctions = `${junctions.length} ${digest(junctions)}`;
	const kept = await api.keepOffRoads({things, space: api.createMapRoadSpace({map, scale, fills: roadSurface?.shape.fills}), scale, getHeights});
	out.kept = `${kept.length} of ${things.length} ${digest(kept)}`;
	return out;
}

/** A town in Taiwan, one with divided roads, and a town in Japan, which has no road surface of its own */
export const Tiles = {'54821_28082': [1.1, true], '54735_28238': [1.098, true], '58029_25847': [1.23, false]};
export const askAll = async api => Object.fromEntries(await Promise.all(Object.entries(Tiles).map(async ([name, [scale, isTown]]) => [name, await askRoadTile(api, ...name.split('_').map(Number), scale, isTown)])));

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--write')) {
	const api = new Function(`${read('../dist/mapmoor.js')}\nreturn Mapmoor;`)(), answers = await askAll(api);
	writeFileSync(new URL('fixtures/roads.json', import.meta.url), JSON.stringify(answers, null, '\t') + '\n');
	console.log(answers);
}
