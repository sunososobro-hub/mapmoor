// Scraps of other ground on and beside the concrete of quays (#152), counted from outside: it knows nothing of the rules that take them away.
// For the test, with a few tiles, and for docs/n1/scraps.mjs, with whole harbours from the net. Plain JavaScript as shoreCases.mjs
import clipper from 'clipper-lib';

const { Clipper, ClipperOffset, Paths, PolyTree } = clipper;
export const Size = 40075016.68 / 65536;
const Unit = 1000, Shore = 255;
export const Numbers = { water: 0, shore: Shore, concrete: 39 };
/** What is wider or larger than this is a piece of land of its own, and what is smaller a fault of drawing nobody sees. Meters, square meters */
const Widest = 3, Largest = 300, Smallest = 1;
/** So far from the water a game draws the concrete bank of a river. Meters */
const Bank = 1.6;

export const getScale = y => Math.cosh(Math.PI * (1 - (y + 0.5) / 32768));
/** As a game turns a tile: x to the north */
export function turn(map) {
	const nodes = [...map.polylines, ...map.areas, ...map.seaBarriers ?? []].flatMap(f => f.nodes ?? f.rings.flatMap(r => r.nodes));
	for (const n of new Set(nodes)) [n.x, n.y] = [Size - n.y, n.x];
	return map;
}

const run = (type, subject, clip = [], into = new Paths()) => {
	const c = new Clipper();
	c.AddPaths(subject, 0, true);
	if (clip.length) c.AddPaths(clip, 1, true);
	c.Execute(type, into, 1, 1);
	return into;
};
const [Intersection, Union, Difference] = [0, 1, 2];
const toPath = (points, scale) => {
	const path = points.map(([x, z]) => ({ X: Math.round(x / scale * Unit), Y: Math.round(z / scale * Unit) }));
	return Clipper.Orientation(path) ? path : path.reverse();
};
const toPaths = ({ rings }, scale) => {
	const [outer, holes] = [r => r.type !== 0, r => r.type === 0].map(is => rings.filter(is).map(r => toPath(r.nodes.map(n => [n.x, n.y]), scale)));
	return run(Difference, outer, holes);
};
const getSize = paths => Math.abs(paths.reduce((sum, path) => sum + Clipper.Area(path), 0)) / Unit ** 2;
const offset = (paths, by, end) => { const o = new ClipperOffset(2, 30), out = new Paths(); o.AddPaths(paths, 1, end); o.Execute(out, by * Unit); return out; };
const getLength = ring => ring.reduce((sum, p, i) => sum + Math.hypot(p.X - ring[(i + 1) % ring.length].X, p.Y - ring[(i + 1) % ring.length].Y), 0) / Unit;

/** The tile with its ground judged by what it has itself, the tiles around as `around` gives them */
export function judge(api, map, y, around = [], names = ['waterway', 'path', 'harbourRoad', 'harbour', 'harbourSide', 'mole', 'apron']) {
	const rules = api.getSurroundingRules().filter(({ name }) => names.includes(name)), own = api.getSurroundings(map);
	return { polylines: api.typeLines(map, y, around, { own, rules }), areas: map.areas.concat(api.typeGround(map, y, around, { own, rules })) };
}

const isQuay = ({ descriptor }) => descriptor.type === 'quay';

/** Narrow bare ground with quay along 45 % of its edge or more. Left out: what goes on over the edge of the tile, and what lies at a house or on the water */
export function findBare({ areas, polylines }, scale) {
	const side = Size / scale * Unit, tile = [[0, 0], [side, 0], [side, side], [0, side]].map(([X, Y]) => ({ X: Math.round(X), Y: Math.round(Y) }));
	const quay = areas.filter(isQuay).flatMap(a => toPaths(a, scale));
	if (quay.length === 0) return [];
	const ways = polylines.filter(({ descriptor: { type, side }, nodes }) => (type === 'path' || type === 'waterway') && !side && nodes.length > 1).flatMap(({ descriptor: d, nodes }) =>
		offset([nodes.map(n => ({ X: Math.round(n.x / scale * Unit), Y: Math.round(n.y / scale * Unit) }))], (d.width || (d.pathType === 'roadway' ? 6 : 2)) / 2, 2));
	const bare = run(Difference, [tile], [...quay, ...areas.filter(a => !isQuay(a)).flatMap(a => toPaths(a, scale)), ...ways]);
	// slits of a few centimeters tie together what lies apart
	const tree = run(Union, offset(offset(bare, -0.05, 4), 0.05, 4), [], new PolyTree()), found = [];
	const kept = areas.filter(({ descriptor: { type } }) => ['building', 'buildingPart', 'water', 'sand'].includes(type)).flatMap(a => toPaths(a, scale));
	const visit = node => node.Childs().forEach(piece => {
		const rings = [piece.Contour(), ...piece.Childs().map(hole => hole.Contour())], size = getSize([rings[0]]) - rings.slice(1).reduce((sum, r) => sum + getSize([r]), 0);
		const width = size * 2 / rings.reduce((sum, r) => sum + getLength(r), 0);
		if (size >= Smallest && size <= Largest && width <= Widest && !rings[0].some(p => Math.min(p.X, p.Y) < 60 || Math.max(p.X, p.Y) > side - 60)) {
			const around = run(Difference, offset(rings, 0.2, 4), rings), share = ground => getSize(run(Intersection, around, ground)) / getSize(around);
			if (share(quay) >= 0.45 && share(kept) < 0.1) found.push({ size, width, at: [rings[0][0].X / Unit, rings[0][0].Y / Unit] });
		}
		piece.Childs().forEach(visit);
	});
	visit(tree);
	return found;
}

/** Concrete banks that lie on top of a quay, after `levelSea`: `ground` is what `createShoreGround` gives */
export function findBanks({ areas }, ground, scale) {
	const quay = areas.filter(isQuay).flatMap(a => toPaths(a, scale)), banks = [];
	for (const { positionBuffer: p, uvBuffer: uv, textureIdBuffer: ids, zIndex } of ground) {
		for (let i = 0; i < ids.length; i += 3) {
			const corners = [i, i + 1, i + 2];
			// On the level of the sea, or a stream; V: in town a bank is a wall
			if (ids[i] !== Shore || zIndex !== 8.5 || corners.some(k => p[k * 3 + 1] > 5000) || corners.every(k => uv[k * 2 + 1] < 0.5)) continue;
			const points = corners.flatMap((k, n) => {
				const next = corners[(n + 1) % 3], [u, w] = [uv[k * 2] + Bank, uv[next * 2] + Bank], t = u / (u - w);
				return [...(u >= 0 ? [[p[k * 3], p[k * 3 + 2]]] : []), ...(u * w < 0 ? [[p[k * 3] + (p[next * 3] - p[k * 3]) * t, p[k * 3 + 2] + (p[next * 3 + 2] - p[k * 3 + 2]) * t]] : [])];
			});
			if (points.length > 2) banks.push(toPath(points, scale));
		}
	}
	return quay.length && banks.length ? run(Intersection, run(Union, banks), quay).map(path => ({ size: getSize([path]), at: [path[0].X / Unit, path[0].Y / Unit] })).filter(({ size }) => size >= Smallest) : [];
}

/** The shore of a tile as a game makes it. `isKept`: with the coast given to `createShoreGround` as well */
export function getShoreGround(api, map, { areas, polylines }, scale, getNatural, isKept, around = []) {
	const coast = api.createTileCoast({ map: { areas, polylines }, own: api.getShoreOnTile(map), around, getNatural, scale });
	const earthworks = api.createEarthworks({ strips: [], getNatural, coast });
	const ground = api.useEarthworks(earthworks, () => api.createShoreGround({ map: { areas, polylines }, scale, materialNumbers: Numbers, ...(isKept && { coast }) }).getFeatures());
	if (coast) api.levelSea({ projected: ground, coast, materialNumbers: Numbers });
	return ground;
}
