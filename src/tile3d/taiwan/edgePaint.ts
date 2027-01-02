import Grid from './Grid.ts';
import {Point} from './roadNetwork.ts';

/**
 * Where the red and yellow lines a city has mapped (#175, docs/kerb-paint.md) lie on the edges of the roads here. Those are not where the
 * real ones are: a road of the map is mostly narrower, so that its lines lie meters behind its edge. Each line is laid on the edge it runs
 * along: the same way, on the side it is on, with no other road and no house between. All sizes are in meters
 */

export type PaintKind = 'red' | 'yellow';

export interface MappedLine {
	kind: PaintKind;
	points: Point[];
}

export interface EdgePaintRules {
	/** A line belongs to an edge up to this far before it, off the road */
	reach: number;
	/** And up to this far on the road, never beyond its middle */
	inside: number;
	/** Between a line and its edge, in degrees */
	maxAngle: number;
	/** So much of a house may lie between the two: the arcade before a shop, an outline that is not quite in its place */
	throughHouse: number;
	/** Round a corner, and over a place where no edge was found, a line goes on along the edge: up to so much longer than itself */
	cornerSlack: number;
	/**
	 * A narrow road is often drawn a little to the side of the real one, so that both of its lines are nearest to the same edge. Where a line
	 * has another one so far outside of it (from, to) and is itself on the road, on the whole at least `nearEdge` from its edge (negative: on
	 * the road), it is the one of the other side
	 */
	roadWidth: [number, number];
	nearEdge: number;
	/** Gaps shorter than that are closed, pieces shorter than that left out */
	leastGap: number;
	leastPiece: number;
}

export const DefaultEdgePaintRules: EdgePaintRules = {
	reach: 14, inside: 3, maxAngle: 25, throughHouse: 2.5, cornerSlack: 6, roadWidth: [2.5, 12], nearEdge: -0.4, leastGap: 1, leastPiece: 1
};

export type Span = [number, number];

/** A stretch of one of the edges, in meters along it */
export interface PaintedEdge {
	kind: PaintKind;
	edge: number;
	span: Span;
}

/** Meters of line, by what became of them */
export interface EdgePaintReport {
	matched: number;
	/** No edge runs that way near it */
	noEdge: number;
	/** On a road, but further from its edge than the rules let it be: a divider, a road drawn much too wide */
	onRoad: number;
	/** A house or the edge of another road lies between */
	blocked: number;
}

interface Edge {
	a: Point;
	b: Point;
	/** Unit vector along it */
	dx: number;
	dz: number;
	length: number;
	ring: number;
	/** Along the ring to `a` */
	from: number;
}

interface Hit {
	ring: number;
	at: number;
	/** Meters from the edge, off the road; negative on it */
	out: number;
	foot: Point;
	edge: Edge;
}

interface Sample {
	point: Point;
	dx: number;
	dz: number;
	length: number;
}

const Step = 2;
/** The way a line runs is taken over so much of it, either side: a jag in it is not a turn */
const Smoothing = 1;
/** Beyond the end of an edge that still counts as beside it */
const EndSlack = 0.3;
/** Where the map ends a road, its edge runs across it, over the end of its middle line: nobody paints there */
const AcrossEnd = 0.2;
/** Where two strips of road just fail to meet, the outline runs in and back again: no wider than that it is no edge */
const SlitWidth = 0.1;
/** Shorter ones are only a rough edge, over which the paint goes on */
const LeastSlit = 0.5;
const CellSize = 8;
/** Most lines lie this near to their edge: looked for there first */
const Nearby = 3;

const cross = (ax: number, az: number, bx: number, bz: number): number => ax * bz - az * bx;

/** Where along a-b (0 to 1) it meets c-d; null where it does not */
function getCrossing([ax, az]: Point, [bx, bz]: Point, [cx, cz]: Point, [dx, dz]: Point): number | null {
	const [rx, rz, sx, sz] = [bx - ax, bz - az, dx - cx, dz - cz];
	const det = cross(rx, rz, sx, sz);

	if (det === 0) {
		return null;
	}

	const t = cross(cx - ax, cz - az, sx, sz) / det;
	const u = cross(cx - ax, cz - az, rx, rz) / det;

	return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** A point of a line for every two meters or so of it, and the way the line runs there */
function getSamples(points: Point[]): Sample[] {
	const sums = getSums(points);
	const total = sums[sums.length - 1];
	const count = Math.max(1, Math.round(total / Step));
	const at = (s: number): Point => {
		const i = findAfter(sums, s);
		const t = Math.min(1, Math.max(0, (s - sums[i - 1]) / (sums[i] - sums[i - 1] || 1)));
		const [[ax, az], [bx, bz]] = [points[i - 1], points[i]];

		return [ax + (bx - ax) * t, az + (bz - az) * t];
	};

	return total === 0 ? [] : Array.from({length: count}, (_, i) => {
		const s = (i + 0.5) / count * total;
		const [[ax, az], [bx, bz]] = [at(Math.max(0, s - Smoothing)), at(Math.min(total, s + Smoothing))];
		const length = Math.hypot(bx - ax, bz - az) || 1;

		return {point: at(s), dx: (bx - ax) / length, dz: (bz - az) / length, length: total / count};
	});
}

/** Spans of one ring, in order and apart from each other */
export function unite(spans: Span[], gap: number): Span[] {
	const out: Span[] = [];

	for (const [from, to] of spans.slice().sort((a, b) => a[0] - b[0])) {
		const last = out[out.length - 1];

		if (last && from <= last[1] + gap) {
			last[1] = Math.max(last[1], to);
		} else {
			out.push([from, to]);
		}
	}

	return out;
}

export const subtract = (spans: Span[], others: Span[]): Span[] =>
	others.reduce((left, [from, to]) => left.flatMap(([a, b]): Span[] =>
		to <= a || from >= b ? [[a, b]] : [...(from > a ? [<Span>[a, from]] : []), ...(to < b ? [<Span>[to, b]] : [])]), spans);

export const intersect = (spans: Span[], others: Span[]): Span[] => spans.flatMap(([a, b]) => others
	.map(([from, to]): Span => [Math.max(a, from), Math.min(b, to)]).filter(([from, to]) => to > from));

/**
 * @param edges closed outlines of what is paved, with the road on their left, as `getRoadShape` has them
 * @param houses outlines
 */
export default function getEdgePaint({lines, edges: rings, roads, houses, rules: {reach, inside, maxAngle, throughHouse, cornerSlack, roadWidth, nearEdge, leastGap, leastPiece}, size, trace}: {
	lines: MappedLine[];
	edges: Point[][];
	roads: {points: Point[]; halfWidth: number}[];
	houses: Point[][];
	rules: EdgePaintRules;
	/** Side of the tile: only what lies on it is reported */
	size: number;
	/** Told of every two meters or so of a line that found its edge, for tests and counts */
	trace?: (line: MappedLine, point: Point, foot: Point) => void;
}): {painted: PaintedEdge[]; report: EdgePaintReport} {
	const report: EdgePaintReport = {matched: 0, noEdge: 0, onRoad: 0, blocked: 0};
	const edges = new Grid<Edge>(CellSize);
	const walls = new Grid<Point[]>(CellSize * 2);
	const middles = new Grid<{a: Point; b: Point}>(CellSize);
	const ends = new Grid<Point>(CellSize);
	/** Of each ring, where it runs across the end of a road */
	const caps = new Map<number, Span[]>();
	const lengths: number[] = [];

	for (const {points} of roads) {
		for (const end of [points[0], points[points.length - 1]]) {
			ends.addAround(end, [end], AcrossEnd);
		}
	}

	rings.forEach((ring, index) => {
		let from = 0;

		for (let i = 1; i < ring.length; i++) {
			const [a, b] = [ring[i - 1], ring[i]];
			const length = Math.hypot(b[0] - a[0], b[1] - a[1]);

			if (length > 0) {
				const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];

				if (Array.from(ends.find(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]))).some(([x, z]) => {
					const along = (x - a[0]) * dx + (z - a[1]) * dz;

					return along > 0 && along < length && Math.abs(cross(dx, dz, x - a[0], z - a[1])) < AcrossEnd;
				})) {
					caps.set(index, [...caps.get(index) ?? [], [from, from + length]]);
				} else {
					edges.addAround({a, b, dx, dz, length, ring: index, from}, [a, b], 0);
				}
			}

			// A turn right back, and how far the two run over each other
			const [ux, uz] = i > 1 ? [a[0] - ring[i - 2][0], a[1] - ring[i - 2][1]] : [0, 0];
			const before = Math.hypot(ux, uz);

			if (length > 0 && before > 0 && ux * (b[0] - a[0]) + uz * (b[1] - a[1]) < 0) {
				const both = Math.min(length, before);

				if (both > LeastSlit && Math.abs(cross(ux, uz, b[0] - a[0], b[1] - a[1])) / (length * before) * both < SlitWidth) {
					caps.set(index, [...caps.get(index) ?? [], [from - both, from + both]]);
				}
			}

			from += length;
		}

		lengths.push(from);
	});
	houses.forEach(house => walls.addAround(house, house, 0));
	roads.forEach(({points}) => points.slice(1).forEach((b, i) => middles.addAround({a: points[i], b}, [points[i], b], 0)));

	const leastCosine = Math.cos(maxAngle * Math.PI / 180);
	/** What of the way between two points runs through houses */
	const getWalled = (a: Point, b: Point): number => {
		const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
		let walled = 0;

		for (const house of walls.find(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]))) {
			const cuts = house.map((q, i) => getCrossing(a, b, house[(i || house.length) - 1], q)).filter(t => t !== null).sort((s, t) => s - t);

			if (cuts.length > 0) {
				// An odd number: one end lies in the house. A wall behind `a` says which
				const isIn = (x: number, z: number): boolean => house.reduce((is, [bx, bz], i) => {
					const [ax, az] = house[(i || house.length) - 1];

					return (az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax ? !is : is;
				}, false);
				const all = [...(isIn(...a) ? [0] : []), ...cuts, ...(isIn(...b) ? [1] : [])];

				for (let i = 1; i < all.length; i += 2) {
					walled += (all[i] - all[i - 1]) * length;
				}
			}
		}

		return walled;
	};
	const isCrossed = (a: Point, b: Point, things: Iterable<{a: Point; b: Point}>): boolean => {
		for (const thing of things) {
			const t = getCrossing(a, b, thing.a, thing.b);

			if (t !== null && t > 1e-6 && t < 1 - 1e-3) {
				return true;
			}
		}

		return false;
	};
	/** The nearest edge it may belong to. With `opposite`: of those on the other side of the road */
	const findWithin = (around: number, {point, dx, dz}: Sample, opposite: Edge | null): Hit | 'noEdge' | 'onRoad' | 'blocked' => {
		const [x, z] = point;
		const found: {edge: Edge; out: number; along: number}[] = [];
		let isOnRoad = false;

		for (const edge of edges.find(x - around, z - around, x + around, z + around)) {
			const {a, dx: ex, dz: ez, length} = edge;

			if (Math.abs(dx * ex + dz * ez) < leastCosine || opposite && opposite.dx * ex + opposite.dz * ez > 0) {
				continue;
			}

			const along = (x - a[0]) * ex + (z - a[1]) * ez;
			// The road is on the left of the edge
			const out = -cross(ex, ez, x - a[0], z - a[1]);

			if (along < -EndSlack || along > length + EndSlack || Math.abs(out) > around) {
				continue;
			}

			if (-out > (opposite ? roadWidth[1] : inside)) {
				isOnRoad = true;
				continue;
			}

			found.push({edge, out, along: Math.min(length, Math.max(0, along))});
		}

		found.sort((a, b) => Math.abs(a.out) - Math.abs(b.out));

		for (const {edge, out, along} of found) {
			const {a, dx: ex, dz: ez, ring, from} = edge;
			const foot: Point = [a[0] + ex * along, a[1] + ez * along];
			const box = <const>[Math.min(x, foot[0]), Math.min(z, foot[1]), Math.max(x, foot[0]), Math.max(z, foot[1])];

			if (!isCrossed(point, foot, edges.find(...box)) && (opposite || out >= 0 || !isCrossed(point, foot, middles.find(...box))) &&
				(Math.abs(out) <= throughHouse || getWalled(point, foot) <= throughHouse)) {
				return {ring, at: from + along, out, foot, edge};
			}
		}

		return found.length > 0 ? 'blocked' : isOnRoad ? 'onRoad' : 'noEdge';
	};
	const find = (sample: Sample, opposite: Edge | null = null): ReturnType<typeof findWithin> => {
		const near = opposite || reach <= Nearby ? 'noEdge' : findWithin(Nearby, sample, null);

		return typeof near === 'string' ? findWithin(Math.max(reach, opposite ? roadWidth[1] : inside), sample, opposite) : near;
	};
	const hits = lines.map(line => ({line, samples: getSamples(line.points).map(sample => ({sample, hit: find(sample)}))}));
	/** How far out the outermost line is, by ring and every two meters along it */
	const outermost = new Map<string, number>();
	const getKey = (ring: number, at: number): string => `${ring} ${Math.round(at / 2)}`;

	for (const {hit} of hits.flatMap(({samples}) => samples)) {
		if (typeof hit !== 'string') {
			const key = getKey(hit.ring, hit.at);

			outermost.set(key, Math.max(outermost.get(key) ?? -Infinity, hit.out));
		}
	}

	const getOuter = ({ring, at, out}: Hit): number => outermost.get(getKey(ring, at)) - out;
	const hasOuter = (hit: Hit | string): hit is Hit =>
		typeof hit !== 'string' && getOuter(hit) >= roadWidth[0] && getOuter(hit) <= roadWidth[1];
	/** To the edge on the other side of the road, where no line is */
	const turnOver = (sample: Sample, hit: Hit): Hit => {
		const other = find(sample, hit.edge);

		return typeof other === 'string' || [-2, 0, 2].some(d => outermost.has(getKey(other.ring, other.at + d))) ? hit : other;
	};
	const spans: Record<PaintKind, Map<number, Span[]>> = {red: new Map(), yellow: new Map()};

	for (const {line, samples} of hits) {
		const list = spans[line.kind];
		const add = (ring: number, from: number, to: number): void => {
			if (!list.has(ring)) {
				list.set(ring, []);
			}

			// Over the place where the list of points begins
			for (const turn of [0, -lengths[ring], lengths[ring]]) {
				const [a, b] = [Math.max(0, from + turn), Math.min(lengths[ring], to + turn)];

				if (b > a) {
					list.get(ring).push([a, b]);
				}
			}
		};
		const inner = samples.map(({hit}) => hit).filter(hasOuter);
		const isOfOtherSide = inner.length > 0 && inner.reduce((sum, {out}) => sum + out, 0) / inner.length < nearEdge;
		let last: Hit | null = null;
		/** Of the line since `last` */
		let passed = 0;

		for (const {sample, hit: nearest} of samples) {
			const {point: [x, z], length} = sample;

			passed += length;

			if (x >= 0 && z >= 0 && x < size && z < size) {
				report[typeof nearest === 'string' ? nearest : 'matched'] += length;
			}

			if (typeof nearest === 'string') {
				continue;
			}

			const hit = isOfOtherSide && hasOuter(nearest) ? turnOver(sample, nearest) : nearest;

			trace?.(line, sample.point, hit.foot);
			add(hit.ring, hit.at - length / 2, hit.at + length / 2);

			if (last?.ring === hit.ring) {
				const whole = lengths[hit.ring];
				// The shorter way round
				const step = ((hit.at - last.at) % whole + whole * 1.5) % whole - whole / 2;

				if (Math.abs(step) <= passed * 1.5 + Math.abs(last.out) + Math.abs(hit.out) + cornerSlack) {
					add(hit.ring, Math.min(last.at, last.at + step), Math.max(last.at, last.at + step));
				}
			}

			[last, passed] = [hit, 0];
		}
	}

	const painted: PaintedEdge[] = [];

	rings.forEach((_, index) => {
		const across = caps.get(index) ?? [];
		const red = subtract(unite(spans.red.get(index) ?? [], leastGap), across);
		const yellow = subtract(unite(spans.yellow.get(index) ?? [], leastGap), [...red, ...across]);

		for (const [kind, list] of <const>[['red', red], ['yellow', yellow]]) {
			for (const [from, to] of list) {
				if (to - from >= leastPiece || to - from >= lengths[index]) {
					painted.push({kind, edge: index, span: [from, to]});
				}
			}
		}
	});

	return {painted, report};
}

/** How far along a line each of its points is */
export function getSums(line: Point[]): number[] {
	const sums = [0];

	for (let i = 1; i < line.length; i++) {
		sums.push(sums[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
	}

	return sums;
}

/** The first of them that is further than `at`, and the last one where none is */
function findAfter(sums: number[], at: number): number {
	let [low, high] = [1, sums.length - 1];

	while (low < high) {
		const middle = (low + high) >> 1;

		if (sums[middle] > at) {
			high = middle;
		} else {
			low = middle + 1;
		}
	}

	return low;
}

/** The part of a line between two places along it. @param sums those of the line, where many parts of it are cut */
export function cut(line: Point[], [from, to]: Span, sums: number[] = getSums(line)): Point[] {
	const at = (i: number, s: number): Point => {
		const [[ax, az], [bx, bz]] = [line[i - 1], line[i]];
		const [start, end] = [sums[i - 1], sums[i]];

		return s <= start ? line[i - 1] : s >= end ? line[i] : [ax + (bx - ax) * (s - start) / (end - start), az + (bz - az) * (s - start) / (end - start)];
	};
	let i = findAfter(sums, from);
	const points = [at(i, from)];

	for (; i < line.length && sums[i - 1] < to; i++) {
		if (sums[i] > sums[i - 1]) {
			points.push(at(i, to));
		}
	}

	return points;
}
