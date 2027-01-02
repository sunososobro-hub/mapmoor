import {GutterPiece} from './gutters.ts';
import {Point} from './roadNetwork.ts';
import {getLuck} from './streetPlan.ts';

/**
 * What lies on the drains along a street (#196): plates of concrete, a grate every few meters, and a whole row of grates only here and there.
 * The map says nothing about it, so these are rules. All sizes are in meters
 */

export interface DrainCoverRules {
	/** From grate to grate (6), and how much of that is more or less by chance (0.2) */
	spacing: number;
	jitter: number;
	/** A piece of drain shorter than this has no grate (2) */
	shortest: number;
	/** No two grates nearer than this, but in a row (2) */
	least: number;
	/** A crossing this near to the corner has its grate on the side away from it, one farther away on both (12) */
	corner: number;
	/** A place is low when the drain is higher by `dip` (0.2) on both sides of it, within `reach` (40). By `hollow` (0.5): a row of grates */
	dip: number;
	hollow: number;
	reach: number;
	/** How long a row is in a hollow (6), and on either side of the way into a car park (3) */
	hollowRow: number;
	parkingRow: number;
	/** Of the concrete: how much of it is laid with each strip of `sheet.concrete`, in any unit ([2, 1, 1]) */
	shares: readonly number[];
	/** How the picture is laid out (meshmoor `road/drain_covers`) */
	sheet: {
		/** Side by side across it, each as wide as the drain (4); which are concrete ([0, 1, 2]) and which grates (3) */
		strips: number;
		concrete: readonly number[];
		grate: number;
		/** Plates along it (4) and the length of one (0.5) */
		plates: number;
		plate: number;
		/** Left out at both sides of a strip, as a share of the picture (1/512) */
		margin: number;
	};
}

export const DefaultDrainCovers: DrainCoverRules = {
	spacing: 6, jitter: 0.2, shortest: 2, least: 2, corner: 12, dip: 0.2, hollow: 0.5, reach: 40, hollowRow: 6, parkingRow: 3, shares: [2, 1, 1],
	sheet: {strips: 4, concrete: [0, 1, 2], grate: 3, plates: 4, plate: 0.5, margin: 1 / 512}
};

/** What a game leaves out stays as it is */
export const getDrainCoverRules = ({sheet, ...rules}: Partial<Omit<DrainCoverRules, 'sheet'>> & {sheet?: Partial<DrainCoverRules['sheet']>} = {}): DrainCoverRules =>
	({...DefaultDrainCovers, ...rules, sheet: {...DefaultDrainCovers.sheet, ...sheet}});

/** `cover`: concrete, `inlet`: a single grate, `row`: of grates */
export type CoverKind = 'cover' | 'inlet' | 'row';

export interface Cover {
	line: [Point, Point];
	kind: CoverKind;
	/** U of its two sides, and V where it begins */
	u: [number, number];
	v: number;
}

type RunEnd = 'border' | 'open' | 'plain';

/** One side of a street from corner to corner, over its bends and where the map cuts it in two */
export interface DrainRun {
	pieces: {line: [Point, Point]; from: number; to: number}[];
	length: number;
	ends: [RunEnd, RunEnd];
}

const getLength = ([[ax, az], [bx, bz]]: Point[]): number => Math.hypot(bx - ax, bz - az);
const mix = ([ax, az]: Point, [bx, bz]: Point, t: number): Point => t === 0 ? [ax, az] : t === 1 ? [bx, bz] : [ax + (bx - ax) * t, az + (bz - az) * t];
/** Ends of two pieces no farther apart than this go on into each other */
const JoinReach = 0.6;
/** And when the street does not turn by more than about 50 degrees */
const JoinTurn = 0.64;
/** How far beyond its end a run is asked whether the road opens there */
const OpenReach = [0.5, 1.5, 3];

/** Where a run is after so many meters, and the way it goes there */
export function getPlace({pieces}: DrainRun, at: number): {point: Point; way: Point} {
	const {line, from, to} = pieces.find(piece => at <= piece.to) ?? pieces[pieces.length - 1];
	const [[ax, az], [bx, bz]] = line;
	const length = to - from || 1;

	return {point: mix(line[0], line[1], Math.min(1, Math.max(0, (at - from) / length))), way: [(bx - ax) / length, (bz - az) / length]};
}

const reverse = (lines: [Point, Point][]): [Point, Point][] => lines.map(([a, b]): [Point, Point] => [b, a]).reverse();

/**
 * @param size of the tile: what ends at its border goes on in the next one
 * @param isOpen whether the edge of the road leaves the line here, for a side street or a driveway
 */
export function getDrainRuns(pieces: GutterPiece[], size: number, isOpen: (x: number, z: number) => boolean): DrainRun[] {
	const chains: [Point, Point][][] = [];
	let last: GutterPiece | null = null;

	for (const piece of pieces) {
		if (last?.strand === piece.strand && Math.abs(piece.from - last.to) < 0.05) {
			chains[chains.length - 1].push(piece.line);
		} else {
			chains.push([piece.line]);
		}

		last = piece;
	}

	// The same street, cut in two by the map
	const ends = new Map<string, Set<[Point, Point][]>>();
	const getKeys = ([x, z]: Point): string[] => [-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => `${Math.floor(x) + i},${Math.floor(z) + j}`));
	const getKey = ([x, z]: Point): string => `${Math.floor(x)},${Math.floor(z)}`;
	const getEnds = (chain: [Point, Point][]): Point[] => [chain[0][0], chain[chain.length - 1][1]];
	const file = (chain: [Point, Point][]): void => getEnds(chain).forEach(end => {
		const key = getKey(end);

		ends.set(key, (ends.get(key) ?? new Set()).add(chain));
	});
	const drop = (chain: [Point, Point][]): void => getEnds(chain).forEach(end => ends.get(getKey(end))?.delete(chain));
	const goesOn = (a: [Point, Point], b: [Point, Point]): boolean => {
		const [[ux, uz], [vx, vz]] = [a, b].map(([p, q]) => [q[0] - p[0], q[1] - p[1]]);

		return getLength([a[1], b[0]]) < JoinReach && ux * vx + uz * vz > JoinTurn * getLength(a) * getLength(b);
	};
	const joined = new Set<[Point, Point][]>();

	for (let chain of chains) {
		for (let isFound = true; isFound;) {
			isFound = false;

			const near = new Set(getEnds(chain).flatMap(getKeys).flatMap(key => Array.from(ends.get(key) ?? [])));

			for (const other of near) {
				const both = [[other, chain], [chain, other], [reverse(other), chain], [chain, reverse(other)]]
					.find(([a, b]) => goesOn(a[a.length - 1], b[0]));

				if (both) {
					drop(other);
					joined.delete(other);
					chain = both.flat();
					isFound = true;
					break;
				}
			}
		}

		joined.add(chain);
		file(chain);
	}

	const isAtBorder = (point: Point): boolean => point.some(v => v < 0.01 || v > size - 0.01);

	return Array.from(joined, chain => {
		const [start, end] = getEnds(chain);
		// Plates are counted from a border: there the next tile begins with a whole one too
		const lines = isAtBorder(end) && !isAtBorder(start) ? reverse(chain) : chain;
		let length = 0;
		const run: DrainRun = {pieces: lines.map(line => ({line, from: length, to: length += getLength(line)})), length: 0, ends: ['plain', 'plain']};

		run.length = length;
		run.ends = <DrainRun['ends']>[0, length].map((at, i) => {
			const {point: [x, z], way: [dx, dz]} = getPlace(run, at);
			const sign = i === 0 ? -1 : 1;

			return isAtBorder([x, z]) ? 'border' : OpenReach.some(d => isOpen(x + dx * d * sign, z + dz * d * sign)) ? 'open' : 'plain';
		});

		return run;
	});
}

/** Every so many meters the height of a run is asked for */
const HeightStep = 5;

export const getHeightPlaces = (run: DrainRun): Point[] => {
	const count = Math.max(1, Math.ceil(run.length / HeightStep));

	return Array.from({length: count + 1}, (_, i) => getPlace(run, run.length * i / count).point);
};

/** Where water collects: meters along the run, and how much higher the lower one of its two sides gets */
export function getLowPlaces(heights: ArrayLike<number>, length: number, {dip, reach}: Pick<DrainCoverRules, 'dip' | 'reach'>): {at: number; depth: number}[] {
	const step = length / (heights.length - 1);
	const count = Math.max(1, Math.round(reach / step));
	const places: {at: number; depth: number}[] = [];

	for (let i = 1; i < heights.length - 1; i++) {
		const [before, after] = [-1, 1].map(side => {
			let most = -Infinity;

			for (let k = 1; k <= count && heights[i + side * k] !== undefined; k++) {
				// Something lower, or as low and counted already: not the lowest place
				if (heights[i + side * k] < heights[i] || side < 0 && heights[i - k] === heights[i]) {
					break;
				}

				most = Math.max(most, heights[i + side * k] - heights[i]);
			}

			return most;
		});
		const depth = Math.min(before, after);

		if (depth >= dip) {
			places.push({at: i * step, depth});
		}
	}

	return places;
}

/** A cell is one plate long. What lies in each: nothing said yet is concrete */
type Cells = (CoverKind | undefined)[];

/**
 * @param crossings from where to where white bars lie beside the run, in order
 * @param isParking whether there is the way into a car park at its first and its last end
 */
export function layCells(
	run: Pick<DrainRun, 'length' | 'ends' | 'pieces'>, crossings: [number, number][], low: {at: number; depth: number}[], isParking: [boolean, boolean], rules: DrainCoverRules
): Cells {
	const {plate} = rules.sheet;
	const count = Math.floor(run.length / plate + 1e-6);
	const cells: Cells = new Array(Math.ceil(run.length / plate - 1e-6)).fill(undefined);

	if (run.length < rules.shortest || count < 1) {
		return cells;
	}

	const isCrossed = (k: number): boolean => crossings.some(([from, to]) => (k + 1) * plate > from && k * plate < to);
	// A grate does not lie over a bend
	const bends = new Set(run.pieces.slice(1).filter(({from}) => Math.abs(from / plate - Math.round(from / plate)) > 0.02).map(({from}) => Math.floor(from / plate)));
	const fits = (k: number): boolean => k >= 0 && k < count && !isCrossed(k);
	const apart = Math.round(rules.least / plate);
	const isFree = (k: number): boolean => {
		for (let i = Math.max(0, k - apart + 1); i < Math.min(count, k + apart); i++) {
			if (cells[i]) {
				return false;
			}
		}

		return true;
	};
	/** In this cell or the nearest one that will do, on one side of it only where `way` is given */
	const put = (k: number, way: number = 0): void => {
		const order = Array.from({length: apart * 2}, (_, i) => way ? k + way * i : k + (i % 2 ? 1 : -1) * Math.ceil(i / 2));
		const found = order.find(i => fits(i) && isFree(i) && !bends.has(i)) ?? order.find(i => fits(i) && isFree(i));

		if (found !== undefined) {
			cells[found] = 'inlet';
		}
	};
	const putRow = (from: number, to: number): void => {
		for (let k = Math.max(0, from); k < Math.min(count, to); k++) {
			if (!isCrossed(k)) {
				cells[k] = 'row';
			}
		}
	};
	const parking = Math.round(rules.parkingRow / plate);
	const hollow = Math.round(rules.hollowRow / plate);

	if (isParking[0]) {
		putRow(0, parking);
	}

	if (isParking[1]) {
		putRow(count - parking, count);
	}

	for (const {at, depth} of low) {
		const k = Math.floor(at / plate);

		if (depth >= rules.hollow) {
			putRow(k - (hollow >> 1), k - (hollow >> 1) + hollow);
		}
	}

	for (const [from, to] of crossings) {
		// Of two ends the nearer one
		const [before, after] = [run.ends[0] === 'open' ? from : Infinity, run.ends[1] === 'open' ? run.length - to : Infinity];
		const isAtCorner = Math.min(before, after) < rules.corner;

		if (!isAtCorner || before > after) {
			put(Math.floor(from / plate + 1e-6) - 1, -1);
		}

		if (!isAtCorner || before <= after) {
			put(Math.ceil(to / plate - 1e-6), 1);
		}
	}

	// One plate from the corner
	const middle = count >> 1;

	if (run.ends[0] === 'open') {
		put(Math.min(1, middle), 1);
	}

	if (run.ends[1] === 'open') {
		put(Math.max(count - 2, middle), -1);
	}

	low.forEach(({at}) => put(Math.floor(at / plate)));

	// Between those as many as fit, at much the same distance. At a border half of it, and the other half in the next tile
	const half = rules.spacing / plate / 2;
	const marks = [-half, ...cells.flatMap((kind, k) => kind ? [k] : []), count - 1 + half];

	for (let i = 1; i < marks.length; i++) {
		const [from, to] = [marks[i - 1], marks[i]];
		const parts = Math.round((to - from) * plate / rules.spacing);

		for (let j = 1; j < parts; j++) {
			const step = (to - from) / parts;
			const k = from + step * j;
			const {point: [x, z]} = getPlace(run, Math.min(run.length, Math.max(0, k * plate)));
			// The first and the last one of a border stay where the next tile counts on them
			const isLoose = k > half + 1 && k < count - half - 2;

			put(Math.round(k + (isLoose ? (getLuck(x, z, 5) * 2 - 1) * rules.jitter * step : 0)));
		}
	}

	return cells;
}

/** The strips to draw, each straight and of one kind */
export function getCovers(run: DrainRun, cells: Cells, {sheet, shares}: DrainCoverRules): Cover[] {
	const {plate, plates, strips, margin} = sheet;
	const covers: Cover[] = [];
	const total = sheet.concrete.reduce((sum, _, i) => sum + (shares[i] ?? 0), 0);
	let piece = 0;

	for (let k = 0; k < cells.length;) {
		const kind = cells[k] ?? 'cover';
		let end = k + 1;

		while (end < cells.length && (cells[end] ?? 'cover') === kind && kind !== 'inlet') {
			end++;
		}

		const [from, to] = [k * plate, Math.min(run.length, end * plate)];
		const {point: [x, z]} = getPlace(run, (from + to) / 2);
		// Another strip of the picture and another plate to begin with: none of it is seen to come back
		let strip = sheet.grate;

		if (kind === 'cover') {
			let luck = getLuck(x, z, 6) * total;

			strip = sheet.concrete.find((_, i) => (luck -= shares[i] ?? 0) < 0) ?? sheet.concrete[0];
		}

		const first = Math.floor(getLuck(x, z, 7) * plates);

		while (piece > 0 && run.pieces[piece].from > from) {
			piece--;
		}

		for (; piece < run.pieces.length; piece++) {
			const {line, from: start, to: stop} = run.pieces[piece];
			const [a, b] = [Math.max(from, start), Math.min(to, stop)];

			if (b - a > 1e-3) {
				const at = (s: number): Point => mix(line[0], line[1], (s - start) / (stop - start));

				covers.push({
					line: [at(a), at(b)], kind,
					u: [strip / strips + margin, (strip + 1) / strips - margin],
					v: (first + (a - from) / plate) / plates % 1
				});
			}

			if (stop >= to) {
				break;
			}
		}

		piece = Math.min(piece, run.pieces.length - 1);
		k = end;
	}

	return covers;
}

/** From where to where the run lies within reach of something, looked at every half meter */
export function getStretches(run: DrainRun, getTest: (a: Point, b: Point) => ((x: number, z: number) => boolean) | null): [number, number][] {
	const found: [number, number][] = [];
	/** Between the bars of one crossing */
	const gap = 1.5;

	for (const {line, from, to} of run.pieces) {
		const isNear = getTest(...line);

		if (!isNear) {
			continue;
		}

		const steps = Math.max(1, Math.ceil((to - from) / 0.25));

		for (let i = 0; i <= steps; i++) {
			if (isNear(...mix(line[0], line[1], i / steps))) {
				const at = from + (to - from) * i / steps;
				const last = found[found.length - 1];

				if (last && at - last[1] < gap) {
					last[1] = at;
				} else {
					found.push([at, at]);
				}
			}
		}
	}

	return found;
}

/**
 * The ways into car parks: a driveway from a street to a lot, no longer than `longest`. Each is where it leaves the street
 * @param isOnLot whether a place is on the ground of a car park
 */
export function getParkingMouths(
	driveways: {points: Point[]; halfWidth: number}[], isOnStreet: (x: number, z: number) => boolean, isOnLot: (x: number, z: number) => boolean, longest: number = 60
): {point: Point; reach: number}[] {
	return driveways.flatMap(({points, halfWidth}) => [points, points.slice().reverse()].flatMap(way => {
		if (!isOnStreet(...way[0])) {
			return [];
		}

		let length = 0;

		for (let i = 1; i < way.length && length < longest; i++) {
			const step = getLength([way[i - 1], way[i]]);

			for (let s = 1; s <= step && length + s < longest; s++) {
				if (isOnLot(...mix(way[i - 1], way[i], s / step))) {
					return [{point: way[0], reach: halfWidth + 6}];
				}
			}

			length += step;
		}

		return [];
	}));
}
