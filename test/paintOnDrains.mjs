// How much paint lies on the covers of the drains along the streets of a real tile (#153), as a game gets it: the finished ground, flat. Used by
// drains.test.ts; `node test/paintOnDrains.mjs [x_y ...] [--dist=folder] [--tiles=folder] [--crossings]` prints it, with the crossings of the map (#172) for the last
import {readFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {inside} from './built.ts';
import {materialNumbers} from './roadTile.mjs';

const World = 40075016.68, Size = World / 65536;
const getLat = y => { const n = Math.PI - 2 * Math.PI * y / 65536; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };
export const getScale = y => 1 / Math.cos(getLat(y) * Math.PI / 180);
const polygons = inside("export {toArea, unite, intersect} from './tile3d/taiwan/polygons.ts'; export {getRings} from './tile3d/taiwan/polygons.ts';");
const getSize = area => polygons.getRings(area).reduce((sum, ring) => sum + ring.slice(1).reduce((s, [x, z], i) => s + ring[i][0] * z - x * ring[i][1], 0) / 2, 0);

/** What `createRoadSurface` and `createStreet` lay on the roads of a tile, each piece in meters. `reading`: more options of the reader, `tile`: another than the one of the folder, `options`: of the street */
export async function layStreets(api, x, y, folder = new URL('fixtures/', import.meta.url), mappedCrossings = false, reading = {}, tile = null, options = {}) {
	const data = new Uint8Array(tile ?? readFileSync(new URL(`${x}_${y}.pbf`, folder))), scale = getScale(y), numbers = materialNumbers(api);
	const map = await api.createVectorTileReader(async () => data.slice().buffer, {...mappedCrossings && {extras: ['crossings']}, ...reading}).getCollection({x, y, zoom: 16});
	for (const node of [...map.nodes, ...map.crossings ?? [], ...map.polylines.flatMap(p => p.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))]) [node.x, node.y] = [Size - node.y, node.x];
	const lines = api.createMapObjects({map, scale, ground: {materialNumbers: numbers}, hasRoadSurface: true}).lines;
	const roadSurface = api.createRoadSurface({map, scale, materialNumbers: numbers, mappedCrossings});
	const street = api.createStreet({map, x, y, scale, ground: {materialNumbers: numbers}, scooterColors: 8, houseWidth: 4.5, roadSurface, ...options});
	// Heights first, for all of them, then what there is: the order every game has to keep
	for (const part of [roadSurface, street]) { const asked = part.getRequestedHeightPositions(); asked?.callback(new Float64Array(asked.positions.length / 2)); }
	const names = Object.fromEntries(Object.entries(numbers).map(([name, number]) => [number, name]));
	const features = [lines, roadSurface, street].flatMap(part => part.getFeatures()).filter(({type}) => type === 'projected');
	return features.map((feature, order) => ({feature, order, zIndex: feature.zIndex, material: names[feature.textureIdBuffer[0]], triangles: getTriangles(feature.positionBuffer, scale), uv: feature.uvBuffer}));
}

function getTriangles(p, scale) {
	return Array.from({length: p.length / 9}, (_, i) => [0, 3, 6].map(k => [p[i * 9 + k] / scale, p[i * 9 + k + 2] / scale]));
}

const Paints = ['red_paint', 'road_paint'];
/** Red lines are so wide: what lies on a cover is told in meters of line */
const RedWidth = 0.12;

/** Meters of red line and square meters of white paint on the covers, all of it and what is drawn over them and so can be seen */
export function measure(pieces) {
	const out = {red: 0, covers: 0, redOnCovers: 0, redSeen: 0, whiteOnCovers: 0, whiteSeen: 0, redOnWhite: 0}, cells = new Map();
	const key = (i, j) => i * 1000 + j, box = t => [0, 1].map(k => [Math.min(...t.map(p => p[k])), Math.max(...t.map(p => p[k]))].map(v => Math.floor(v / 10)));
	// Pieces of one material lie over each other where two strips meet: united, square by square
	for (const piece of pieces) for (const triangle of piece.triangles) {
		const kind = Paints.includes(piece.material) ? `${piece.material} ${piece.zIndex}` : piece.material === 'drain_grate' ? `cover ${piece.zIndex}` : null;
		if (!kind) continue;
		const [[a, b], [c, d]] = box(triangle);
		for (let i = a; i <= b; i++) for (let j = c; j <= d; j++) { const at = key(i, j), cell = cells.get(at) ?? cells.set(at, {i, j, kinds: {}}).get(at); (cell.kinds[kind] ??= []).push(triangle); }
	}
	for (const {i, j, kinds} of cells.values()) {
		const square = polygons.toArea([[[i * 10, j * 10], [i * 10 + 10, j * 10], [i * 10 + 10, j * 10 + 10], [i * 10, j * 10 + 10]]], true);
		const areas = Object.entries(kinds).map(([kind, triangles]) => { const [name, z] = kind.split(' '); return {name, z: +z, area: polygons.intersect(polygons.unite(polygons.toArea(triangles, true)), square)}; });
		for (const a of areas) {
			if (a.name === 'red_paint') out.red += getSize(a.area) / RedWidth;
			if (a.name === 'cover') out.covers += getSize(a.area);
			for (const b of areas) {
				if (a.name === 'red_paint' && b.name === 'road_paint') out.redOnWhite += getSize(polygons.intersect(a.area, b.area));
				if (a.name !== 'cover' || b.name === 'cover') continue;
				const size = getSize(polygons.intersect(a.area, b.area)), [all, seen, unit] = b.name === 'red_paint' ? ['redOnCovers', 'redSeen', RedWidth] : ['whiteOnCovers', 'whiteSeen', 1];
				out[all] += size / unit;
				if (b.z >= a.z) out[seen] += size / unit;
			}
		}
	}
	return Object.fromEntries(Object.entries(out).map(([name, value]) => [name, +value.toFixed(2)]));
}

/**
 * Meters of red line on the white line along the edge of a marked road, which the game draws from the texture coordinates of the asphalt:
 * 0.15 m wide, its middle 0.7 m from the edge (`getRoad` in tin-apocalypse)
 */
export function measureEdgeLines(pieces) {
	const cells = new Map(), key = (x, z) => Math.floor(x / 10) * 1000 + Math.floor(z / 10), inTriangle = (x, z, [a, b, c]) => {
		const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]), u = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / d, v = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / d;
		return u >= 0 && v >= 0 && u + v <= 1 ? [u, v, 1 - u - v] : null;
	};
	for (const piece of pieces) if (piece.zIndex >= 13 && piece.zIndex < 28) piece.triangles.forEach((triangle, i) => {
		const [xs, zs] = [0, 1].map(k => triangle.map(p => p[k])), entry = {piece, triangle, i};
		for (let x = Math.floor(Math.min(...xs) / 10); x <= Math.max(...xs) / 10; x++) for (let z = Math.floor(Math.min(...zs) / 10); z <= Math.max(...zs) / 10; z++) { const at = x * 1000 + z; (cells.get(at) ?? cells.set(at, []).get(at)).push(entry); }
	});
	const isOnLine = (x, z) => {
		let top = null;
		for (const entry of cells.get(key(x, z)) ?? []) {
			const {piece} = entry;
			if (top && (piece.zIndex < top.piece.zIndex || piece.zIndex === top.piece.zIndex && piece.order < top.piece.order)) continue;
			const weights = inTriangle(x, z, entry.triangle);
			if (weights) top = {...entry, weights};
		}
		if (!top || !/^(asphalt|concrete)_road$/.test(top.piece.material)) return false;
		const u = top.weights.reduce((sum, w, k) => sum + w * top.piece.uv[top.i * 6 + k * 2], 0), code = Math.floor(u / 3), lanes = code % 81, across = u - code * 3 - 1;
		const forward = lanes % 9, backward = Math.floor(lanes / 9), total = forward + backward;
		return Math.abs(Math.min(across - (0.5 - forward / 8), 0.5 + backward / 8 - across) * 24 - (total > 1 ? 0.85 - 0.07 / total : 0.7)) < 0.075;
	};
	let found = 0;
	for (const {material, triangles} of pieces) if (material === 'red_paint') for (const t of triangles) {
		const size = Math.abs((t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1])) / 2 / RedWidth;
		const [a, b, l] = [0, 1, 2].map(k => [t[k], t[(k + 1) % 3]]).map(([p, q]) => [p, q, Math.hypot(p[0] - q[0], p[1] - q[1])]).reduce((m, o) => o[2] > m[2] ? o : m), steps = Math.ceil(l / 0.05);
		for (let i = 0; i < steps; i++) { const s = (i + 0.5) / steps, [x, z] = [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]; if (isOnLine(x, z)) { found += size / steps; if (process.env.SHOW) console.log(x.toFixed(1), z.toFixed(1)); } }
	}
	return +found.toFixed(2);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const args = process.argv.slice(2), get = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3), folder = name => get(name) && pathToFileURL(`${get(name)}/`);
	const api = new Function(`${readFileSync(new URL('mapmoor.js', folder('dist') ?? new URL('../dist/', import.meta.url)), 'utf8')}\nreturn Mapmoor;`)();
	const tiles = args.filter(a => !a.startsWith('--')), sum = {};
	for (const name of tiles.length ? tiles : ['54735_28238', '54821_28082', '54882_28049', '54894_28055']) {
		const pieces = await layStreets(api, ...name.split('_').map(Number), folder('tiles'), args.includes('--crossings')), found = {...measure(pieces), redOnEdgeLines: measureEdgeLines(pieces)};
		Object.entries(found).forEach(([k, v]) => sum[k] = +((sum[k] ?? 0) + v).toFixed(2));
		console.log(name, JSON.stringify(found));
	}
	console.log('all', JSON.stringify(sum));
}
