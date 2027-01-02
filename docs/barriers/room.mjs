// How far walls, fences and hedges of real tiles stand from the edge of the roads beside them, before and after `clearBarriers` (#195), and
// whether two tiles agree where the barrier goes over the edge between them. Measured on the lines, apart from the code that moves them.
//   node docs/barriers/room.mjs <folder of x_y.pbf> [--list] [--way=338598196] [--most=4]
import {readdirSync, readFileSync} from 'node:fs';
import {buildSync} from 'esbuild';

// not a public function: what the game gets are the walls already (`createMapObjects`)
const source = buildSync({bundle: true, write: false, format: 'esm', stdin: {resolveDir: new URL('../../src/tile3d', import.meta.url).pathname, contents:
	"export {default as openBarriers} from './barrierGaps.ts'; export {default as clearBarriers} from './barrierRoom.ts'"}}).outputFiles[0].text;
const {openBarriers, clearBarriers} = await import(`data:text/javascript,${encodeURIComponent(source)}`);

const Size = 40075016.68 / 65536, folder = process.argv[2];
const get = name => process.argv.find(a => a.startsWith(`--${name}`))?.split('=')[1];
const isListed = process.argv.includes('--list'), only = get('way'), rules = get('most') ? {most: +get('most')} : {};
const api = new Function(`${readFileSync(new URL('../../dist/mapmoor.js', import.meta.url))}\nreturn Mapmoor;`)();
const isBarrier = ({descriptor: {type, isSeaWall}, nodes}) => (type === 'wall' || type === 'fence') && !isSeaWall && nodes.length > 1;
const getScale = y => Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 65536));
const Step = 0.25;

async function read(x, y) {
	const data = new Uint8Array(readFileSync(`${folder}/${x}_${y}.pbf`));
	if (data.length === 0) return null;
	const map = await api.createVectorTileReader(async () => data.slice().buffer).getCollection({x, y, zoom: 16}), seen = new Set();
	for (const node of [...map.polylines, ...(map.bridges ?? []), ...map.areas.flatMap(a => a.rings)].flatMap(p => p.nodes)) if (!seen.has(node)) {
		seen.add(node);
		[node.x, node.y] = [Size - node.y, node.x];
	}
	return map;
}

/** Meters of barrier in the tile by how far the face towards the nearest road is from it. `along`: both run within 20 degrees */
export function measure(barriers, {polylines, bridges = []}, scale) {
	const over = new Set(bridges.map(b => b.osmReference?.id)), cells = new Map(), sum = {all: 0, on: 0, near: 0, onAlong: 0, nearAlong: 0}, spots = [];
	for (const {descriptor: d, nodes, osmReference} of polylines) if (d.pathType === 'roadway' && !over.has(osmReference?.id)) for (let i = 1; i < nodes.length; i++) {
		const [a, b] = [nodes[i - 1], nodes[i]].map(n => [n.x / scale, n.y / scale]), half = (d.width || 6) / 2, road = {a, b, half, id: osmReference?.id, isFirst: i === 1, isLast: i === nodes.length - 1};
		for (let m = Math.floor((Math.min(a[0], b[0]) - half - 3) / 20); m <= (Math.max(a[0], b[0]) + half + 3) / 20; m++)
			for (let n = Math.floor((Math.min(a[1], b[1]) - half - 3) / 20); n <= (Math.max(a[1], b[1]) + half + 3) / 20; n++) cells.set(`${m}/${n}`, [...cells.get(`${m}/${n}`) ?? [], road]);
	}
	for (const {descriptor: d, nodes, osmReference} of barriers) for (let i = 1; i < nodes.length; i++) {
		const [a, b] = [nodes[i - 1], nodes[i]].map(n => [n.x / scale, n.y / scale]), long = Math.hypot(b[0] - a[0], b[1] - a[1]), count = Math.ceil(long / Step);
		for (let k = 0; k < count; k++) {
			const t = (k + 0.5) / count, [x, z] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
			if (Math.min(x, z) < 0 || Math.max(x, z) > Size / scale) continue;
			let best = {gap: Infinity};
			for (const road of cells.get(`${Math.floor(x / 20)}/${Math.floor(z / 20)}`) ?? []) {
				const [dx, dz] = [road.b[0] - road.a[0], road.b[1] - road.a[1]], l = Math.hypot(dx, dz) || 1;
				const along = ((x - road.a[0]) * dx + (z - road.a[1]) * dz) / l / l, s = Math.min(1, Math.max(0, along));
				// it ends square
				if (along < 0 && road.isFirst || along > 1 && road.isLast) continue;
				const gap = Math.hypot(road.a[0] + dx * s - x, road.a[1] + dz * s - z) - road.half - (d.type === 'wall' ? (d.width ?? 0.8) / 2 : 0);
				if (gap < best.gap) best = {gap, road: road.id, isAlong: Math.abs(dx * (b[1] - a[1]) - dz * (b[0] - a[0])) < Math.sin(Math.PI / 9) * l * long};
			}
			const part = long / count;
			sum.all += part;
			// a millimeter of rounding is none
			for (const [name, is] of [['on', best.gap < -0.001], ['near', best.gap >= -0.001 && best.gap < 0.8]]) if (is) {
				sum[name] += part;
				if (best.isAlong) sum[`${name}Along`] += part;
				if (name === 'on') spots.push({way: osmReference?.id, road: best.road, at: [x, z], gap: best.gap, part, isAlong: best.isAlong});
			}
		}
	}
	return {sum, spots};
}

/** Where the barriers go over the edges of the tile, along that edge in meters */
const getEdge = (lines, k, to, scale) => lines.flatMap(({nodes}) => nodes.slice(1).flatMap((b, i) => {
	const a = nodes[i], other = k === 'x' ? 'y' : 'x', far = [a[k] - to, b[k] - to];
	return Math.min(...far.map(Math.abs)) < 1e-3 && Math.abs(far[0] - far[1]) > 1e-3 ? [(Math.abs(far[0]) < 1e-3 ? a : b)[other] / scale] : far[0] * far[1] < 0 ? [(a[other] + (b[other] - a[other]) * far[0] / (far[0] - far[1])) / scale] : [];
})).filter(s => s > 0 && s < Size / scale).sort((p, q) => p - q);

const total = {tiles: 0, before: {}, after: {}, moved: 0, thinned: 0, gone: 0, over: [], ms: 0, edges: 0, widest: 0, apart: []}, edges = new Map();
const add = (to, from) => Object.entries(from).forEach(([k, v]) => to[k] = (to[k] ?? 0) + v);

for (const file of readdirSync(folder).filter(f => f.endsWith('.pbf'))) {
	const [x, y] = file.split(/[_.]/).map(Number), map = await read(x, y);
	if (!map) continue;
	const scale = getScale(y), bridges = map.bridges ?? [];
	if (only) map.polylines = map.polylines.filter(l => !isBarrier(l) || l.osmReference?.id === +only);
	const open = lines => openBarriers(lines, bridges, scale);
	const corners = api.createRoadSurface({map, scale, materialNumbers: Object.fromEntries(api.getGroundMaterials().map((m, i) => [m, i]))}).shape.corners;
	const before = open(map.polylines).filter(isBarrier), start = performance.now();
	open(map.polylines);
	const middle = performance.now();
	const made = clearBarriers({...map, bridges, scale, rules: {roadCorners: corners, ...rules}, open});
	total.ms += performance.now() - middle - (middle - start);
	const after = made.polylines.filter(isBarrier), [was, is] = [measure(before, map, scale), measure(after, map, scale)];
	total.tiles++;
	add(total.before, was.sum);
	add(total.after, is.sum);
	total.moved += made.report.moved; total.thinned += made.report.thinned; total.gone += made.report.gone;
	total.over.push(...made.report.over.map(o => ({file, ...o})));
	if (isListed) for (const s of is.spots) console.log(file, JSON.stringify(s));
	for (const [dx, dy, k, mine, theirs] of [[1, 0, 'y', Size, 0], [0, -1, 'x', Size, 0]]) edges.set(`${x + dx}/${y + dy}/${k}`, {...edges.get(`${x + dx}/${y + dy}/${k}`), out: {spots: getEdge(after, k, mine, scale), file}});
	for (const k of ['x', 'y']) edges.set(`${x}/${y}/${k}`, {...edges.get(`${x}/${y}/${k}`), own: {spots: getEdge(after, k, 0, scale), file}});
}
for (const {out, own} of edges.values()) if (out && own) {
	total.edges += own.spots.length;
	if (out.spots.length === own.spots.length) total.widest = Math.max(total.widest, ...out.spots.map((s, i) => Math.abs(s - own.spots[i])));
	else total.apart.push(`${out.file} ${own.file}: ${out.spots.map(s => s.toFixed(2))} | ${own.spots.map(s => s.toFixed(2))}`);
}
console.log(JSON.stringify(total, (k, v) => typeof v === 'number' ? Math.round(v * 100) / 100 : v, 1));
