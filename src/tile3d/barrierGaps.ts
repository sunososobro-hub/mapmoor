import type VectorPolyline from '../vector/features/VectorPolyline.ts';

// A garden wall is one line around the whole lot on the map, and its gate is only a point of that line: what goes through the gate ran
// into the wall (#156). Here fences, walls and hedges are cut open where a way goes through. Only the lines change: what is left of one
// is built as before, each piece with faces at its ends. Walls against the sea have gaps of their own, see `shore/seaWalls.ts`

export type Point = [number, number];
export type Interval = [number, number];

export interface BarrierGapRules {
	/** Meters from the edge of a way to the barrier */
	room: number;
	/** Meters. A shorter piece that would be left at a gap is not built */
	leastPiece: number;
	/** Degrees between both. A way that only runs along a barrier, and sways over it where the map is rough, opens nothing */
	leastCrossing: number;
	/**
	 * Degrees. A way that goes through at less than this opens no more than if it were this, and what of it runs along the barrier after
	 * that opens nothing
	 */
	leastAngle: number;
	/** Of the ways that are bridges on the map (`bridges`), those that lie on the ground all the same. Left out: none, all go over the barrier */
	isLowBridge: (line: VectorPolyline) => boolean;
}

export const DefaultBarrierGaps: BarrierGapRules = {room: 0.6, leastPiece: 1, leastCrossing: 10, leastAngle: 20, isLowBridge: () => false};

/** What one walks or drives on, and how wide in meters where the map does not say. Rails are fenced off on purpose */
const Widths: Readonly<Record<string, number>> = {roadway: 6, footway: 2, cycleway: 3};
/** A way that ends this near goes through: the map has one point for both, rounded. Map units */
const Touch = 0.3;
/** Points nearer than this are one. Map units */
const Same = 0.02;
/** How big a square of the index is, in map units */
const SquareSize = 40;

/** A straight piece of a way. Map units */
export interface Stretch {
	way: number;
	a: Point;
	b: Point;
	/** Where its surface is: the same, or moved to the side it has of a road */
	from: Point;
	to: Point;
	/** Half the width of the gap it needs */
	half: number;
	/** How far a gap may go from where it crosses */
	most: number;
}

const getSine = (degrees: number): number => Math.sin(degrees * Math.PI / 180);

export const isBarrier = ({descriptor: {type, isSeaWall}, nodes}: VectorPolyline): boolean =>
	(type === 'fence' || type === 'wall') && !isSeaWall && nodes.length > 1;

export function getStretches(polylines: VectorPolyline[], bridges: VectorPolyline[], scale: number, {room, leastAngle, isLowBridge}: BarrierGapRules): Stretch[] {
	const raised = new Set(bridges.map(({osmReference}) => osmReference?.id).filter(id => id !== undefined));

	return polylines.flatMap((line, way) => {
		const {descriptor: {type, pathType, width, side}, nodes, osmReference} = line;

		if (type !== 'path' || !(pathType in Widths) || raised.has(osmReference?.id) && !isLowBridge(line)) {
			return [];
		}

		const isHalf = side === 'left' || side === 'right';
		const across = (width || Widths[pathType]) / 2 * scale;
		const half = (isHalf ? across / 2 : across) + room * scale;

		return nodes.slice(1).flatMap((node, i): Stretch[] => {
			const [a, b]: Point[] = [[nodes[i].x, nodes[i].y], [node.x, node.y]];
			const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
			const length = Math.hypot(dx, dz);

			if (length < Same) {
				return [];
			}

			// A sidewalk is a line over that of its road, as wide as both: only its own half is there (`RoadBuilder`)
			const out = isHalf ? across / 2 / length * (side === 'left' ? 1 : -1) : 0;
			const move = ([x, z]: Point): Point => [x + dz * out, z - dx * out];

			return [{way, a, b, from: move(a), to: move(b), half, most: (across + room * scale) / getSine(leastAngle)}];
		});
	});
}

/** What may be near a place. Barriers are few and ways are many */
export class Index {
	private readonly squares: Map<string, Stretch[]> = new Map();

	public constructor(stretches: Stretch[]) {
		for (const stretch of stretches) {
			const {a, b, from, to, half} = stretch;

			Index.forEachSquare([a, b, from, to], half + Touch, key => {
				this.squares.set(key, [...this.squares.get(key) ?? [], stretch]);
			});
		}
	}

	private static forEachSquare(points: Point[], margin: number, callback: (key: string) => void): void {
		const [low, high] = [[0, 1].map(k => Math.floor((Math.min(...points.map(p => p[k])) - margin) / SquareSize)),
			[0, 1].map(k => Math.floor((Math.max(...points.map(p => p[k])) + margin) / SquareSize))];

		for (let i = low[0]; i <= high[0]; i++) {
			for (let j = low[1]; j <= high[1]; j++) {
				callback(`${i}/${j}`);
			}
		}
	}

	public find(a: Point, b: Point): Set<Stretch> {
		const found = new Set<Stretch>();

		Index.forEachSquare([a, b], 0, key => this.squares.get(key)?.forEach(stretch => found.add(stretch)));

		return found;
	}
}

/** From where to where the line through a, in the direction u, is nearer than `half` to the stretch; null where it nowhere is */
export function getSpan([ax, az]: Point, [ux, uz]: Point, {from, to, half}: Pick<Stretch, 'from' | 'to' | 'half'>): Interval | null {
	const [wx, wz] = [to[0] - from[0], to[1] - from[1]];
	const long = Math.hypot(wx, wz);
	const [vx, vz] = [wx / long, wz / long];
	const [px, pz] = [ax - from[0], az - from[1]];
	const covered: Interval[] = [];

	// beside it: two conditions, each of the kind low <= start + slope * t <= high
	let [low, high] = [-Infinity, Infinity];

	for (const [start, slope, least, most] of [[px * vx + pz * vz, ux * vx + uz * vz, 0, long], [px * vz - pz * vx, ux * vz - uz * vx, -half, half]]) {
		if (Math.abs(slope) < 1e-9) {
			if (start < least || start > most) {
				low = Infinity;
			}
		} else {
			const ends = [(least - start) / slope, (most - start) / slope].sort((s, t) => s - t);

			[low, high] = [Math.max(low, ends[0]), Math.min(high, ends[1])];
		}
	}

	if (low < high) {
		covered.push([low, high]);
	}

	// around its ends
	for (const [x, z] of [from, to]) {
		const middle = (x - ax) * ux + (z - az) * uz;
		const off = half * half - (ax + ux * middle - x) ** 2 - (az + uz * middle - z) ** 2;

		if (off > 0) {
			covered.push([middle - Math.sqrt(off), middle + Math.sqrt(off)]);
		}
	}

	return covered.length > 0 ? [Math.min(...covered.map(c => c[0])), Math.max(...covered.map(c => c[1]))] : null;
}

/** The same for what of the line lies within `length` from a on */
function getCovered(a: Point, u: Point, length: number, stretch: Stretch): Interval | null {
	const span = getSpan(a, u, stretch);
	const all: Interval = span && [Math.max(0, span[0]), Math.min(length, span[1])];

	return all && all[0] < all[1] ? all : null;
}

/** How far along the barrier, from a on, the stretch meets it; null where it does not. `least`: sine of the angle between both */
export function getMeeting([ax, az]: Point, [bx, bz]: Point, length: number, {a: [cx, cz], b: [ex, ez]}: Stretch, least: number): number | null {
	const [dx, dz, wx, wz] = [bx - ax, bz - az, ex - cx, ez - cz];
	const long = Math.hypot(wx, wz);
	const cross = dx * wz - dz * wx;

	if (Math.abs(cross) < least * length * long) {
		return null;
	}

	const along = ((cx - ax) * wz - (cz - az) * wx) / cross * length;
	const share = ((cx - ax) * dz - (cz - az) * dx) / cross * long;

	return along >= -Touch && along <= length + Touch && share >= -Touch && share <= long + Touch ? along : null;
}

export function unite(intervals: Interval[]): Interval[] {
	return [...intervals].sort((p, q) => p[0] - q[0]).reduce<Interval[]>((all, [from, to]) => {
		const last = all[all.length - 1];

		if (last && from <= last[1] + Same) {
			last[1] = Math.max(last[1], to);
		} else {
			all.push([from, to]);
		}

		return all;
	}, []);
}

/** The gaps in a line, from and to, along it */
export function getGaps(points: Point[], starts: number[], index: Index, isClosed: boolean, rules: BarrierGapRules): Interval[] {
	const total = starts[starts.length - 1];
	const [leastCrossing, leastAngle] = [getSine(rules.leastCrossing), getSine(rules.leastAngle)];
	const covered = new Map<number, Interval[]>();
	const meetings: {way: number; at: number; most: number}[] = [];

	for (let i = 1; i < points.length; i++) {
		const [a, b] = [points[i - 1], points[i]];
		const length = starts[i] - starts[i - 1];
		const u: Point = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];

		for (const stretch of index.find(a, b)) {
			const {way, a: [cx, cz], b: [ex, ez], most} = stretch;
			const at = getMeeting(a, b, length, stretch, leastCrossing);

			if (at !== null) {
				meetings.push({way, at: starts[i - 1] + at, most});
			}

			if (at !== null || Math.abs(u[0] * (ez - cz) - u[1] * (ex - cx)) >= leastAngle * Math.hypot(ex - cx, ez - cz)) {
				const interval = getCovered(a, u, length, stretch);

				if (interval) {
					covered.set(way, [...covered.get(way) ?? [], [starts[i - 1] + interval[0], starts[i - 1] + interval[1]]]);
				}
			}
		}
	}

	const gaps = meetings.flatMap(({way, at, most}): Interval[] => {
		const own = covered.get(way) ?? [];

		// a closed line goes on where it began
		return unite(isClosed ? [-total, 0, total].flatMap(turn => own.map(([from, to]): Interval => [from + turn, to + turn])) : own)
			.filter(([from, to]) => at >= from - Touch && at <= to + Touch)
			.map(([from, to]): Interval => [Math.max(from, at - most), Math.min(to, at + most)]);
	});

	return unite(!isClosed ? gaps : gaps.flatMap(([from, to]): Interval[] => to - from >= total ? [[0, total]] : [-total, 0, total]
		.map((turn): Interval => [Math.max(0, from + turn), Math.min(total, to + turn)]).filter(([low, high]) => low < high)));
}

/** The pieces of a barrier that are left; the line itself where nothing goes through it */
function cut(line: VectorPolyline, index: Index, scale: number, rules: BarrierGapRules): VectorPolyline[] {
	const nodes = line.nodes.filter(({x, y}, i, all) => i === 0 || Math.hypot(x - all[i - 1].x, y - all[i - 1].y) > Same);

	if (nodes.length < 2) {
		return [line];
	}

	const points = nodes.map(({x, y}): Point => [x, y]);
	const starts = points.reduce<number[]>((all, [x, z], i) =>
		[...all, i === 0 ? 0 : all[i - 1] + Math.hypot(x - points[i - 1][0], z - points[i - 1][1])], []);
	const total = starts[starts.length - 1];
	const [first, last] = [points[0], points[points.length - 1]];
	const isClosed = points.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < Same;
	const gaps = getGaps(points, starts, index, isClosed, rules);

	if (gaps.length === 0) {
		return [line];
	}

	const take = (from: number, to: number): VectorPolyline['nodes'] => {
		const at = (place: number): VectorPolyline['nodes'][0] => {
			const i = Math.max(1, starts.findIndex(start => start >= place));
			const t = (place - starts[i - 1]) / (starts[i] - starts[i - 1]);
			const [a, b] = [nodes[i - 1], nodes[i]];

			return {...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t};
		};

		return [at(from), ...nodes.filter((_, i) => starts[i] > from + Same && starts[i] < to - Same), at(to)];
	};
	const pieces = [...gaps, [total, total] satisfies Interval]
		.map(([to], i): Interval => [i === 0 ? 0 : gaps[i - 1][1], to])
		.filter(([from, to]) => to - from > Same);
	const isJoined = isClosed && pieces.length > 1 && pieces[0][0] < Same && pieces[pieces.length - 1][1] > total - Same;
	const kept = isJoined ? pieces.slice(1, -1) : pieces;
	const lines = kept.map(([from, to]) => ({length: to - from, nodes: take(from, to)}));

	if (isJoined) {
		// around the point where a closed line begins it is one piece
		const [[, to], [from]] = [pieces[0], pieces[pieces.length - 1]];

		lines.push({length: total - from + to, nodes: [...take(from, total).slice(0, -1), ...take(0, to)]});
	}

	return lines.filter(({length}) => length >= rules.leastPiece * scale).map(piece => ({...line, nodes: piece.nodes}));
}

/**
 * The lines with the barriers among them cut open where a way goes through: same order, and the same objects where nothing changes
 * @param bridges which ways are bridges on the map. The ways of tunnels are not in the tiles at all
 */
export default function openBarriers(
	polylines: VectorPolyline[], bridges: VectorPolyline[], scale: number, rules: Partial<BarrierGapRules> = {}
): VectorPolyline[] {
	if (!polylines.some(isBarrier)) {
		return polylines;
	}

	const all = {...DefaultBarrierGaps, ...rules};
	const index = new Index(getStretches(polylines, bridges, scale, all));

	return polylines.flatMap(line => isBarrier(line) ? cut(line, index, scale, all) : [line]);
}
