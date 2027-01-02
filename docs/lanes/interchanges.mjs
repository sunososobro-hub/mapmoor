// Writes test/fixtures/interchanges.json.gz: the roads of 20 tiles with interchanges, from the north to the south of Taiwan, and of the
// tiles around them. From the map that is live. NODE_USE_ENV_PROXY=1 node docs/lanes/interchanges.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { FetchSource, PMTiles } from 'pmtiles';

const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url), 'utf8')}\nreturn Mapmoor;`)();
const Size = 611.4962158203125, Count = 20, Base = 'https://map.jovenven.com/', round = value => Math.round(value * 1000) / 1000;
const { file } = await (await fetch(`${Base}v/map.json`)).json(), archive = new PMTiles(new FetchSource(Base + file)), kept = new Map();

/** Only what the lanes ask for */
async function read(x, y) {
	const key = `${x}_${y}`;
	if (kept.has(key)) return kept.get(key);
	const found = await archive.getZxy(16, x, y);
	if (!found) return kept.set(key, null).get(key);
	const map = await api.createVectorTileReader(async () => found.data.slice(0)).getCollection({ x, y, zoom: 16 });
	const move = ({ x: px, y: py }) => [round(Size - py), round(px)];
	const tile = {
		roads: map.polylines.filter(({ descriptor: d }) => d.type === 'path' && d.pathType === 'roadway' && ['asphalt', 'concrete'].includes(d.pathMaterial))
			.map(({ descriptor: d, nodes }) => [d.roadClass, d.lanesForward ?? 1, d.lanesBackward ?? 1, d.width, ...nodes.flatMap(move)]),
		signals: map.nodes.filter(({ descriptor }) => descriptor.type === 'trafficSignals').map(move)
	};
	return kept.set(key, tile).get(key);
}
const isMotorway = ([name]) => name.startsWith('motorway');
const toMap = ({ roads }) => ({ polylines: roads.map(([roadClass, , , , ...points]) => ({ descriptor: { type: 'path', pathType: 'roadway', roadClass }, nodes: points.flatMap((p, i) => i % 2 ? [] : [{ x: p, y: points[i + 1] }]) })) });

// Along the motorways from tile to tile
const open = [[54893, 28046], [54820, 28084], [54712, 28223], [54650, 28460]].flatMap(([x, y]) => Array.from({ length: 81 }, (_, i) => [x - 4 + i % 9, y - 4 + Math.floor(i / 9)])), seen = new Set(), found = [];
for (const [x, y] of open) {
	if (seen.has(`${x}_${y}`)) continue;
	seen.add(`${x}_${y}`);
	const tile = await read(x, y);
	if (!tile?.roads.some(isMotorway)) continue;
	open.push(...api.getLaneTilesAround(toMap(tile)).map(([dx, dy]) => [x + dx, y + dy]));
	// Where ramps begin on a motorway, or end on it
	const ends = new Set(tile.roads.filter(([name]) => name === 'motorway_link').flatMap(points => [points.slice(4, 6).join(), points.slice(-2).join()]));
	const on = new Set(tile.roads.filter(([name]) => name === 'motorway').flatMap(([, , , , ...p]) => p.flatMap((v, i) => i % 2 ? [] : [`${v},${p[i + 1]}`])));
	const count = [...ends].filter(end => on.has(end) && end.split(',').every(v => v > 0 && v < Size)).length;
	if (count > 1) found.push({ x, y, count });
}
found.sort((a, b) => a.y - b.y || a.x - b.x);
const chosen = Array.from({ length: Count }, (_, i) => found[Math.floor((i + 0.5) * found.length / Count)]), tiles = {};
for (const [i, { x, y }] of chosen.entries()) {
	const around = api.getLaneTilesAround(toMap(tiles[`${x}_${y}`] = await read(x, y))).map(([dx, dy]) => [x + dx, y + dy]);
	// Of some also what the ones around need, and those around them, to put them together
	for (let ring = 0; ring < 2 && i % 5 === 0; ring++) {
		for (const [ax, ay] of [...around]) if (await read(ax, ay)) around.push(...api.getLaneTilesAround(toMap(await read(ax, ay))).map(([dx, dy]) => [ax + dx, ay + dy]));
	}
	for (const [ax, ay] of around) if (await read(ax, ay)) tiles[`${ax}_${ay}`] = await read(ax, ay);
}
const data = gzipSync(JSON.stringify({ file, interchanges: chosen.map(({ x, y }) => `${x}_${y}`), tiles }), { level: 9 });
writeFileSync(new URL('../../test/fixtures/interchanges.json.gz', import.meta.url), data);
console.log(`${seen.size} tiles seen, ${found.length} with interchanges, ${Object.keys(tiles).length} kept, ${data.length} bytes`, chosen.map(({ x, y, count }) => `${x}_${y}:${count}`).join(' '));
