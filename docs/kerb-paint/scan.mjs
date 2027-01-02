// How much of the lines a city has mapped found its edge, over every tile of a folder: node docs/kerb-paint/scan.mjs <folder with x_y.pbf of the new map> [x_y ...]
import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';
import {load} from '../../test/built.ts';
import {getScale} from '../../test/paintOnDrains.mjs';
import {materialNumbers} from '../../test/roadTile.mjs';

const Size = 40075016.68 / 65536, api = load(), [folder, ...only] = process.argv.slice(2), numbers = materialNumbers(api);
const sum = {tiles: 0, matched: 0, noEdge: 0, onRoad: 0, blocked: 0, red: {stone: 0, road: 0}, yellow: {stone: 0, road: 0}}, times = [];
const getLength = points => points.slice(1).reduce((s, [x, z], i) => s + Math.hypot(x - points[i][0], z - points[i][1]), 0);

for (const name of only.length ? only.map(k => `${k}.pbf`) : readdirSync(folder).filter(f => /^\d+_\d+\.pbf$/.test(f)).sort()) {
	const [x, y] = name.slice(0, -4).split('_').map(Number), data = new Uint8Array(readFileSync(path.join(folder, name)));
	const map = await api.createVectorTileReader(async () => data.slice().buffer, {kerbPaint: true}).getCollection({x, y, zoom: 16});
	if (!map.kerbPaint) continue;
	for (const node of [...map.nodes, ...map.polylines.flatMap(p => p.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))]) [node.x, node.y] = [Size - node.y, node.x];
	const surface = api.createRoadSurface({map, scale: getScale(y), materialNumbers: numbers}), start = performance.now(), paint = surface.getEdgePaint();
	times.push(performance.now() - start);
	sum.tiles++;
	for (const [what, meters] of Object.entries(paint.report)) sum[what] += meters;
	for (const [where, lines] of [['stone', paint.onKerb], ['road', paint.onRoad]]) for (const {kind, edge} of lines) sum[kind][where] += getLength(edge);
}

const all = sum.matched + sum.noEdge + sum.onRoad + sum.blocked, km = v => `${(v / 1000).toFixed(1)} km`, share = v => `${km(v)} (${(v / all * 100).toFixed(1)}%)`;
times.sort((a, b) => a - b);
console.log(`${sum.tiles} tiles, ${km(all)} mapped: on an edge ${share(sum.matched)}; no edge near ${share(sum.noEdge)}; on the road ${share(sum.onRoad)}; something between ${share(sum.blocked)}`);
for (const kind of ['red', 'yellow']) console.log(`${kind}: ${km(sum[kind].stone)} on the kerb, ${km(sum[kind].road)} on the road`);
console.log(`ms for each tile: middle ${times[times.length >> 1]?.toFixed(1)}, 95% ${times[Math.floor(times.length * .95)]?.toFixed(1)}, most ${times.at(-1)?.toFixed(1)}`);
