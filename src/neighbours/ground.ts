import type {VectorArea, VectorFeatureCollection, VectorNode} from '../vector.js';
import type {GroundRule, Judgement, NeighbourKind, Rule} from '../neighbours.ts';
import {getPieces, getStrip, subtract, toArea, unite, type Area} from '../tile3d/taiwan/polygons.ts';
import {type Box, getBoxGap, getNeeded, getReachOf, getReasons} from './judge.ts';
import {getIsTaken, layBlocks} from './blocks.ts';
import {getCorner, getTiles, type NearTile, type Place, Places} from './places.ts';
import {isStreet, type Shapes, TileSize, Units} from './surroundings.ts';

// What bare ground is, by what lies around it. It is judged at the corners of a grid which is the same for all tiles, and the edge runs
// between them where the sum comes to the threshold, so the two tiles beside a seam draw the same edge up to it

type Point = [number, number];

/** Corners are asked for in blocks of so many a side: most of a tile has nothing of what a rule is about */
const Block = 8;
/** Out on the water, further than so many squares from its edge, nothing is asked: that is cut away after */
const Brim = 2;
/** What stands on the ground */
const NotGround = ['building', 'buildingPart'];
/** A walk without a width of its own. Meters, as in `layQuays` */
const WalkWidth = 2;
const StreetWidth = 6;

/** Sums at the corners, `side` of them a side and one more all around which is outside */
interface Field {
	side: number;
	step: number;
	sums: Float64Array;
}

/** The outlines of what is at or above the threshold, in units: those around it turn one way, those of holes the other */
export function trace({side, step, sums}: Field, threshold: number): Point[][] {
	const row = side + 2;
	const isIn = (i: number, j: number): boolean => sums[i * row + j] >= threshold;
	const toUnits = (k: number): number => Math.min(side - 1, Math.max(0, k - 1)) * step;
	/** From the edge where a stretch of outline comes into a square to the one where it leaves, and where on it */
	const next = new Map<number, number>(), places = new Map<number, Point>();

	// Edges by their lower corner, and whether they run along z
	const cross = (i: number, j: number, m: number, n: number): number => {
		const key = (Math.min(i, m) * row + Math.min(j, n)) * 2 + (j === n ? 0 : 1);

		if (!places.has(key)) {
			const [a, b] = i < m || j < n ? [[i, j], [m, n]] : [[m, n], [i, j]];
			const [from, to] = [sums[a[0] * row + a[1]], sums[b[0] * row + b[1]]];
			const t = (threshold - from) / (to - from);
			const at = (k: 0 | 1): number => toUnits(a[k]) + (toUnits(b[k]) - toUnits(a[k])) * t;

			places.set(key, [at(0), at(1)]);
		}

		return key;
	};

	for (let i = 0; i < row - 1; i++) {
		for (let j = 0; j < row - 1; j++) {
			const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
			const inside = corners.map(([m, n]) => isIn(m, n));

			for (let k = 0; k < 4; k++) {
				if (!inside[k] || inside[(k + 1) % 4]) {
					continue;
				}

				// Around the corners that are out, up to the next that is in
				let end = (k + 1) % 4;

				while (!inside[(end + 1) % 4]) {
					end = (end + 1) % 4;
				}

				const [a, b, c, d] = [corners[k], corners[(k + 1) % 4], corners[end], corners[(end + 1) % 4]];

				next.set(cross(a[0], a[1], b[0], b[1]), cross(c[0], c[1], d[0], d[1]));
			}
		}
	}

	const rings: Point[][] = [];

	while (next.size > 0) {
		const ring: Point[] = [];
		let [key] = next.keys();

		while (next.has(key)) {
			const to = next.get(key)!, place = places.get(key)!, last = ring[ring.length - 1];

			if (!last || last[0] !== place[0] || last[1] !== place[1]) {
				ring.push(place);
			}

			next.delete(key);
			key = to;
		}

		if (ring.length > 2) {
			rings.push(ring);
		}
	}

	return rings;
}

/** Waves of the edges of natural ground, in a tile: whole numbers, so that it goes on over the seam as it comes back at the other side. Meters in Taiwan: 35, 13 */
const Waves = [[16, 0.7], [43, 0.3]] as const;

/** -1 to 1 at the corners of a grid, and smooth between them */
function getNoise(x: number, z: number, count: number, seed: number): number {
	const at = (i: number, j: number): number => {
		let hash = Math.imul((i % count + count) % count + 1, 374761393) ^ Math.imul((j % count + count) % count + 1, 668265263) ^ Math.imul(seed, 2147483647);

		hash = Math.imul(hash ^ hash >>> 13, 1274126177);

		return ((hash ^ hash >>> 16) >>> 0) / 2147483648 - 1;
	};
	const [u, v] = [x / Units * count, z / Units * count], [i, j] = [Math.floor(u), Math.floor(v)];
	const [s, t] = [u - i, v - j].map(w => w * w * (3 - 2 * w));

	return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
}

/** Somewhere near, at most `reach` off: what is asked there gives an edge that wanders. The same from either side of a seam */
const shake = ([x, z]: Place, reach: number): Place => [0, 1].map(k =>
	(k ? z : x) + reach / Math.SQRT2 * Waves.reduce((sum, [count, share], i) => sum + share * getNoise(x, z, count, i * 2 + k + 1), 0)) as Place;

/** The sums of a rule at the corners of a tile, and the mean of those that come to the threshold; null where none does */
function judge(rule: GroundRule, places: Places, isAllowed?: (x: number, y: number) => boolean, isTaken?: ((x: number, z: number) => boolean) | null): {field: Field; mean: number} | null {
	const {beside, evidence, threshold, stoppedBy = [], squares = 128, rough = 0} = rule;
	const {unitsPerMeter} = places.tiles[0];
	const step = Units / squares, side = squares + 1;
	const sums = new Float64Array((side + 2) ** 2);
	let count = 0, total = 0;

	const ask = (x: number, z: number): number => {
		// It is cut out after: only its edge must not show
		if (isTaken?.(x, z)) {
			return 1;
		}

		const place: Place = [x, z], judged = rough > 0 ? shake(place, rough * unitsPerMeter) : place;
		const {way, distance} = places.getWayTo(beside.kind, place, beside.within, unitsPerMeter);

		if (distance === Infinity || way && stoppedBy.some(kind => places.isCrossed(kind, place, way)) ||
			distance === 0 && !places.isNearEdge(beside.kind, place, Brim * step) ||
			isAllowed && !isAllowed(x / Units * TileSize, z / Units * TileSize)) {
			return 0;
		}

		return Math.max(0, evidence.reduce((sum, one) => sum + one.weight * places.weigh(one, judged, unitsPerMeter), 0));
	};

	for (let i = 0; i < side; i += Block) {
		for (let j = 0; j < side; j += Block) {
			const middle = (Block - 1) / 2;
			const reach = beside.within + Math.SQRT2 * middle * step / unitsPerMeter;

			if (places.getNearest(beside.kind, [(i + middle) * step, (j + middle) * step], reach, unitsPerMeter) === Infinity) {
				continue;
			}

			for (let m = i; m < Math.min(side, i + Block); m++) {
				for (let n = j; n < Math.min(side, j + Block); n++) {
					const sum = ask(m * step, n * step);

					sums[(m + 1) * (side + 2) + n + 1] = sum;

					if (sum >= threshold) {
						count++;
						total += sum;
					}
				}
			}
		}
	}

	return count === 0 ? null : {field: {side, step, sums}, mean: total / count};
}

/** Which tiles around have a say: those within reach of where there can be such ground on this one */
export function getAskedForGround(rule: GroundRule, own: Shapes, unitsPerMeter: number): [number, number][] {
	const reach = getReachOf(rule) * unitsPerMeter * 1.01;
	const reasons = getReasons(rule, own) ?? [];

	return [-1, 0, 1].flatMap(dy => [-1, 0, 1].map((dx): [number, number] => [dx, dy])).filter(([dx, dy]) => {
		const {x, z} = getCorner(dx, dy);

		// Ground lies within reach of what the rule needs, and looks as far again
		return (dx || dy) && reasons.some(box => getBoxGap(box, [x, x + Units, z, z + Units]) <= reach * 2);
	});
}

export function layGround(
	{areas, polylines}: Pick<VectorFeatureCollection, 'areas' | 'polylines'>, own: Shapes, tileY: number, around: readonly NearTile[], rules: readonly Rule[],
	isAllowed?: (rule: string, x: number, y: number) => boolean
): VectorArea[] {
	const places = new Places(getTiles(own, tileY, around));
	const square: Box = [0, Units, 0, Units];
	const wanted = rules.filter((rule): rule is GroundRule => rule.kind === 'ground' &&
		getNeeded(rule, places.tiles)!.some(box => getBoxGap(box, square) <= rule.beside.within * places.tiles[0].unitsPerMeter));
	/** Tile units in a meter */
	const scale = places.tiles[0].unitsPerMeter / Units * TileSize;
	const toMeters = (nodes: {x: number; y: number}[]): Point[] => nodes.map((n): Point => [n.x / scale, n.y / scale]);
	const found: VectorArea[] = [];
	let taken: Area = [];

	const add = (ground: Area, judgement: Judgement, minSize: number = 6, rough: number = 0): void => {
		const {type, partOf, material} = judgement;

		// The first rule that says something about a place counts
		taken = unite(taken, ground);
		found.push(...getPieces(ground, minSize).map(({outer, holes}): VectorArea => ({
			type: 'area', osmReference: {type: 0, id: 0},
			descriptor: partOf === 'quay' ? {type: 'harbour', harbourKind: 'land', judged: judgement} : {type: 'ground', material: material ?? type, judged: judgement, ...(rough > 0 && {fringe: rough / 2})},
			rings: [outer, ...holes].map((points, i) => ({
				type: i === 0 ? 1 : 0,
				nodes: [...points, points[0]].map(([x, z]): VectorNode => ({
					type: 'node', osmReference: {type: 0, id: 0}, descriptor: {}, x: x * scale, y: z * scale, rotation: 0
				}))
			}))
		})));
	};

	// Whole blocks first: the others have what is left
	for (const {ground, rule, judgement} of layBlocks(rules, places.tiles, {areas, polylines}, scale)) {
		add(subtract(ground, taken), judgement, rule.minSize);
	}

	const isTaken = wanted.length > 0 ? getIsTaken(rules, places.tiles) : null;

	for (const rule of wanted) {
		const judged = judge(rule, places, isAllowed && ((x, y): boolean => isAllowed(rule.name, x, y)), rule.first.partOf && isTaken);

		if (!judged) {
			continue;
		}

		const {partOf} = rule.first;
		const outlines = trace(judged.field, rule.threshold).map(ring => ring.map(([x, z]): Point => [
			x / places.tiles[0].unitsPerMeter, z / places.tiles[0].unitsPerMeter
		]));
		const box = [0, 1].flatMap(k => [Math.min, Math.max].map(pick => outlines.reduce((most, ring) => ring.reduce((m, p) => pick(m, p[k]), most), outlines[0][0][k])));
		const isInBox = (points: Point[]): boolean => [0, 1].every(k =>
			points.some(p => p[k] >= box[k * 2]) && points.some(p => p[k] <= box[k * 2 + 1]));
		const mapped = areas.filter(({descriptor}) => !partOf && !NotGround.includes(descriptor.type) || descriptor.type === 'water')
			.map(({rings}) => rings.map(ring => ({points: toMeters(ring.nodes), isHole: ring.type === 0})))
			.filter(rings => rings.some(({points}) => isInBox(points)));
		const stops = polylines.filter(({descriptor, nodes}) => nodes.length > 1 && isStop(rule.stoppedBy ?? [], descriptor))
			.map(({descriptor, nodes}) => ({points: toMeters(nodes), width: descriptor.width || (descriptor.pathType === 'roadway' ? StreetWidth : WalkWidth)}))
			.filter(({points}) => isInBox(points));
		const ground = subtract(unite(toArea(outlines)), unite(
			taken, ...mapped.map(rings => subtract(
				unite(...rings.filter(({isHole}) => !isHole).map(({points}) => toArea([points], true))),
				unite(...rings.filter(({isHole}) => isHole).map(({points}) => toArea([points], true)))
			)), ...stops.map(({points, width}) => getStrip(points, width))
		));
		const judgement: Judgement = {
			...rule.first, rule: rule.name, confidence: Math.round(Math.min(1, Math.max(0, (judged.mean - rule.threshold) / (1 - rule.threshold))) * 100) / 100
		};

		add(ground, judgement, rule.minSize, rule.rough);
	}

	return found;
}

const isStop = (kinds: readonly NeighbourKind[], {type, pathType, roadClass}: {type: string; pathType?: string; roadClass?: string}): boolean =>
	type === 'path' && (pathType === 'roadway' ? kinds.includes('roadway') || kinds.includes('street') && isStreet(roadClass) :
	(pathType === 'footway' || pathType === 'cycleway') && kinds.includes('path'));
