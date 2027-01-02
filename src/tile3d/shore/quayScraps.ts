import {type Area, getPieces, getRings, getStrip, grow, round, subtract, toArea, unite} from '../taiwan/polygons.ts';
import VectorArea from '../../vector/features/VectorArea.ts';
import VectorPolyline from '../../vector/features/VectorPolyline.ts';
import {VectorAreaDescriptor} from '../../vector/qualifiers/descriptors.ts';
import type {Rule, ScrapRule} from '../../neighbours.ts';
import {getKind} from '../../neighbours/surroundings.ts';

// Bare ground left over beside a quay (#152). The concrete ends along squares of some meters or a fixed way from the water, the road behind it
// runs aslant: a row of wedges stayed between the two. Such a scrap belongs to the concrete around it. The rule is `ScrapRule` of neighbours.ts.
// All sizes are in meters

type Point = [number, number];

export interface LaidGround {
	area: Area;
	descriptor: VectorAreaDescriptor;
}

export interface Surrounding {
	/** What the map draws, without the harbours */
	areas: VectorArea[];
	/** What is not bare besides */
	others: Area;
	polylines: VectorPolyline[];
	scale: number;
	/** Of the tile */
	side: number;
	toArea: (area: VectorArea) => Area;
}

/** What runs so near to the edge of a scrap lies along it */
const Beside = 0.2;
/** Narrower than twice this is a slit between two outlines that run side by side: it joins scraps that have nothing to do with each other */
const Slit = 0.05;
/** A scrap laps over its edge by this, so that nothing shows between the two */
const Lap = 0.1;
/** The edge of a scrap is asked for at places so far apart */
const Step = 0.5;
/** Only what lies so many times the widest scrap from a quay is looked at */
const Reach = 2.5;
/** Ways without a width of their own */
const WalkWidth = 2;
const RoadWidth = 6;

const isForScraps = (rule: Rule): rule is ScrapRule => rule.kind === 'scrap';
const getRingSize = (ring: Point[]): number => Math.abs(ring.reduce((sum, [x, z], i) => {
	const [nextX, nextZ] = ring[(i + 1) % ring.length];

	return sum + x * nextZ - nextX * z;
}, 0)) / 2;

/** Lines by squares of the ground, to ask whether one is near to a place */
class Lines {
	private readonly cells: Map<number, [Point, Point][]> = new Map();

	public constructor(private readonly size: number) {
	}

	public static getKey(i: number, j: number): number {
		return (i + 500) * 10000 + j + 500;
	}

	/** Each stretch lies in every square that is up to one away from it */
	public add(line: Point[]): this {
		for (let k = 1; k < line.length; k++) {
			const [a, b] = [line[k - 1], line[k]], count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / this.size) || 1, known = new Set<number>();

			for (let n = 0; n <= count; n++) {
				const [i, j] = [0, 1].map(axis => Math.floor((a[axis] + (b[axis] - a[axis]) * n / count) / this.size));

				for (let key = 0; key < 9; key++) {
					known.add(Lines.getKey(i + key % 3 - 1, j + Math.floor(key / 3) - 1));
				}
			}

			known.forEach(key => this.cells.has(key) ? this.cells.get(key)!.push([a, b]) : this.cells.set(key, [[a, b]]));
		}

		return this;
	}

	public has(x: number, z: number): boolean {
		return this.cells.has(Lines.getKey(Math.floor(x / this.size), Math.floor(z / this.size)));
	}

	public isNear(x: number, z: number): boolean {
		return this.cells.get(Lines.getKey(Math.floor(x / this.size), Math.floor(z / this.size)))?.some(([[ax, az], [bx, bz]]) => {
			const [dx, dz] = [bx - ax, bz - az], t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

			return (ax + dx * t - x) ** 2 + (az + dz * t - z) ** 2 < Beside * Beside;
		}) ?? false;
	}

	/** The squares in rows, those within `from` and `to` */
	public getArea(from: number, to: number): Area {
		const rows = new Map<number, number[]>(), {size} = this, strips: Point[][] = [], cut = (v: number): number => Math.min(to, Math.max(from, v));

		for (const key of this.cells.keys()) {
			const i = Math.floor(key / 10000) - 500, row = rows.get(i);

			row ? row.push(key % 10000 - 500) : rows.set(i, [key % 10000 - 500]);
		}

		for (const [i, row] of rows) {
			row.sort((a, b) => a - b);

			for (let k = 0, start = 0; k < row.length; k++) {
				if (row[k + 1] !== row[k] + 1) {
					const [x0, x1, z0, z1] = [i * size, (i + 1) * size, row[start] * size, (row[k] + 1) * size].map(cut);

					if (x0 < x1 && z0 < z1) {
						strips.push([[x0, z0], [x1, z0], [x1, z1], [x0, z1]]);
					}

					start = k + 1;
				}
			}
		}

		return unite(toArea(strips, true));
	}
}

/** The same grounds, those of quays with the scraps that belong to them */
export default function joinScraps(laid: LaidGround[], {areas, others, polylines, scale, side, toArea: read}: Surrounding, rules: readonly Rule[]): LaidGround[] {
	const wanted = rules.filter(isForScraps);
	const quays = laid.filter(({area, descriptor}) => descriptor.type === 'quay' && area.length > 0);

	if (wanted.length === 0 || quays.length === 0) {
		return laid;
	}

	const size = Math.max(...wanted.map(rule => rule.maxWidth)) * Reach;
	const toLines = (rings: Point[][]): Lines => rings.reduce((lines, ring) => lines.add(ring), new Lines(size));
	const edges = quays.map(({area}) => getRings(area)), near = toLines(edges.flat());
	const toMeters = (nodes: {x: number; y: number}[]): Point[] => nodes.map((n): Point => [n.x / scale, n.y / scale]);
	// Long straight edges have no corner near: each is walked along
	const isNear = (line: Point[]): boolean => line.some((b, k) => {
		const a = line[k - 1] ?? b, count = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / size) || 1;

		return Array.from({length: count}, (_, n) => (n + 1) / count).some(t => near.has(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
	});
	const beside = areas.map(area => ({area, rings: area.rings.map(({nodes}) => toMeters(nodes))})).filter(({rings}) => rings.some(isNear));
	const ways = polylines.filter(({descriptor: {type, side}, nodes}) => (type === 'path' || type === 'waterway') && !side && nodes.length > 1)
		.map(({descriptor: {width, pathType}, nodes}) => ({line: toMeters(nodes), width: width || (pathType === 'roadway' ? RoadWidth : WalkWidth)}))
		.filter(({line}) => isNear(line));
	const bare = round(subtract(near.getArea(0, side), unite(
		others, ...beside.map(({area}) => read(area)), ...laid.map(({area}) => area), ...ways.map(({line, width}) => getStrip(line, width))
	)), Slit);
	// What goes on over the edge of the tile is a half: over there it has another quay beside it. And what goes on away from the quay is no scrap
	const isCut = (ring: Point[]): boolean => ring.some(([x, z]) => Math.min(x, z) < Slit || Math.max(x, z) > side - Slit ||
		[-1, 1].some(u => [-1, 1].some(v => !near.has(x + u * Beside, z + v * Beside))));
	const own = edges.map(toLines), kinds = new Map<string, Lines>(), found = new Map<LaidGround, Area[]>();

	const getLines = (kind: string): Lines => {
		if (!kinds.has(kind)) {
			kinds.set(kind, toLines(beside.filter(({area}) => getKind(area.descriptor) === kind).flatMap(({rings}) => rings)));
		}

		return kinds.get(kind)!;
	};

	for (const {outer, holes} of getPieces(bare)) {
		const rings = [outer, ...holes];

		if (rings.some(isCut)) {
			continue;
		}

		const places: Point[] = [], weights: number[] = [];

		for (const ring of rings) {
			ring.forEach((a, k) => {
				const b = ring[(k + 1) % ring.length], length = Math.hypot(b[0] - a[0], b[1] - a[1]), count = Math.ceil(length / Step);

				for (let n = 0; n < count; n++) {
					const t = (n + 0.5) / count;

					places.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
					weights.push(length / count);
				}
			});
		}

		const around = weights.reduce((sum, weight) => sum + weight, 0);
		const ground = getRingSize(outer) - holes.reduce((sum, hole) => sum + getRingSize(hole), 0), width = ground * 2 / around;
		const getShare = (isBeside: (place: Point) => boolean): number => places.reduce((sum, place, k) => sum + (isBeside(place) ? weights[k] : 0), 0) / around;
		const isScrap = wanted.some(({maxSize, maxWidth, evidence, threshold}) => ground <= maxSize && width <= maxWidth && evidence.reduce((sum, {edge, full, weight}) =>
			sum + weight * Math.min(1, getShare(([x, z]) => edge === 'quay' ? own.some(lines => lines.isNear(x, z)) : getLines(edge).isNear(x, z)) / full), 0) >= threshold);

		if (isScrap) {
			const [most] = quays.map((quay, k) => ({quay, share: getShare(([x, z]) => own[k].isNear(x, z))})).sort((a, b) => b.share - a.share);

			found.set(most.quay, [...found.get(most.quay) ?? [], grow(subtract(toArea([outer], true), toArea(holes, true)), Lap, false)]);
		}
	}

	return laid.map(ground => found.has(ground) ? {...ground, area: unite(ground.area, ...found.get(ground)!)} : ground);
}
