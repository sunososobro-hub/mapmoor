// Where walls, fences and hedges of real tiles lie across a road or path, before and after `openBarriers` (#156), and whether two tiles
// open the same gaps along the edge between them.
//   node docs/barriers/scan.mjs <folder of x_y.pbf> [--list]
import {readdirSync, readFileSync} from 'node:fs';
import openBarriers from '../../src/tile3d/barrierGaps.ts';

const Size = 40075016.68 / 65536, folder = process.argv[2], isListed = process.argv.includes('--list');
const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url))}\nreturn Mapmoor;`)();
const Walked = ['roadway', 'footway', 'cycleway'];
const isBarrier = ({descriptor: {type, isSeaWall}}) => (type === 'wall' || type === 'fence') && !isSeaWall;
const getScale = y => Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 65536));

async function read(x, y) {
	const data = new Uint8Array(readFileSync(`${folder}/${x}_${y}.pbf`));
	if (data.length === 0) return null;
	const map = await api.createVectorTileReader(async () => data.slice().buffer).getCollection({x, y, zoom: 16});
	for (const node of map.polylines.flatMap(p => p.nodes)) [node.x, node.y] = [Size - node.y, node.x];
	return map;
}

/** Every place in the tile where the middle of a way meets a barrier, with the angle between them in degrees */
export function getCrossings({polylines, bridges = []}, barriers) {
	const over = new Set(bridges.map(b => b.osmReference?.id)), found = [];
	const ways = polylines.filter(({descriptor: d}) => d.type === 'path' && Walked.includes(d.pathType) && !['left', 'right', 'both'].includes(d.side));
	for (const wall of barriers) for (const way of ways) for (let i = 1; i < wall.nodes.length; i++) for (let j = 1; j < way.nodes.length; j++) {
		const [a, b, c, d] = [wall.nodes[i - 1], wall.nodes[i], way.nodes[j - 1], way.nodes[j]];
		const [dx, dy, wx, wy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y], cross = dx * wy - dy * wx;
		const [p, q] = [((c.x - a.x) * wy - (c.y - a.y) * wx) / cross, ((c.x - a.x) * dy - (c.y - a.y) * dx) / cross];
		if (!(p >= 0 && p <= 1 && q >= 0 && q <= 1)) continue;
		const at = [a.x + dx * p, a.y + dy * p];
		if (at.some(v => v < 0 || v > Size)) continue;
		const angle = Math.asin(Math.min(1, Math.abs(cross) / Math.hypot(dx, dy) / Math.hypot(wx, wy))) * 180 / Math.PI;
		const same = found.find(f => f.wall === wall.osmReference?.id && f.way === way.osmReference?.id && Math.hypot(f.at[0] - at[0], f.at[1] - at[1]) < 0.5);
		if (same) { same.angle = Math.max(same.angle, angle); continue; }
		found.push({wall: wall.osmReference?.id, way: way.osmReference?.id, kind: way.descriptor.roadClass ?? way.descriptor.pathClass ?? way.descriptor.pathType, at, angle, isBridge: over.has(way.osmReference?.id)});
	}
	return found;
}

const count = all => ({through: all.filter(c => !c.isBridge && c.angle >= 10).length, along: all.filter(c => !c.isBridge && c.angle < 10).length, bridges: all.filter(c => c.isBridge).length});
const sum = {tiles: 0, barriers: 0, cut: 0, before: {through: 0, along: 0, bridges: 0}, after: {through: 0, along: 0, bridges: 0}, ms: 0, edges: 0, overEdges: 0, otherLines: 0, apart: []}, left = new Map();

/** Where the barriers of a tile cross or come near one of its edges: what stands within a strip along it, one letter per 0.25 units */
function getEdge(lines, side) {
	const spots = [];
	for (const {nodes} of lines) for (let i = 1; i < nodes.length; i++) {
		const [a, b] = [nodes[i - 1], nodes[i]], [k, to] = side;
		if ((a[k] - to) * (b[k] - to) < 0) spots.push(a[k === 'x' ? 'y' : 'x'] + (b[k === 'x' ? 'y' : 'x'] - a[k === 'x' ? 'y' : 'x']) * (to - a[k]) / (b[k] - a[k]));
	}
	return spots.filter(s => s > 0 && s < Size).sort((p, q) => p - q);
}

for (const file of readdirSync(folder).filter(f => f.endsWith('.pbf'))) {
	const [x, y] = file.split(/[_.]/).map(Number), map = await read(x, y);
	if (!map) continue;
	const scale = getScale(y), barriers = map.polylines.filter(isBarrier), start = performance.now();
	const open = openBarriers(map.polylines, map.bridges ?? [], scale);
	sum.ms += performance.now() - start;
	const after = open.filter(isBarrier), kept = new Set(after), [was, is] = [getCrossings(map, barriers), getCrossings(map, after)];
	sum.tiles++; sum.barriers += barriers.length; sum.cut += barriers.filter(b => !kept.has(b)).length;
	for (const [name, all] of [['before', was], ['after', is]]) for (const [k, n] of Object.entries(count(all))) sum[name][k] += n;
	if (isListed) for (const c of is) if (!c.isBridge) console.log(file, JSON.stringify(c));
	for (const [[dx, dy], [k, mine, theirs]] of [[[1, 0], ['y', Size, 0]], [[0, -1], ['x', Size, 0]]]) left.set(`${x + dx}/${y + dy}/${k}/${theirs}`, {spots: getEdge(after, [k, mine]), before: getEdge(barriers, [k, mine]).length, file});
	for (const k of ['x', 'y']) left.set(`${x}/${y}/${k}/0/own`, {spots: getEdge(after, [k, 0]), before: getEdge(barriers, [k, 0]).length, file});
}
for (const [key, mine] of left) {
	const other = left.get(`${key}/own`);
	if (key.endsWith('own') || !other) continue;
	sum.edges++;
	sum.overEdges += mine.before;
	if (mine.before !== other.before) sum.otherLines++;
	else if (mine.spots.length !== other.spots.length || mine.spots.some((s, i) => Math.abs(s - other.spots[i]) > 0.5)) sum.apart.push(`${mine.file} ${other.file}: ${mine.spots.map(s => s.toFixed(1))} | ${other.spots.map(s => s.toFixed(1))}`);
}
console.log(JSON.stringify(sum, null, 1));
