import {type Flight} from './flights.ts';
import type {StairRules} from './rules.ts';
import {getStationAt, type Point, type Station} from './stairLine.ts';

// Triangles of stairs: a tread and a riser for each step, and a curb on either side with a wall down into the slope. Meters

/** From one section to the next a side wall has the height of the land only at its ends */
const WallPiece = 2;
/** What of a curb may be straightened */
const Uneven = 0.06;
/** Of the way: places nearer than this are one */
const Same = 1e-4;

/** Corners of triangles. Heights count from the sea, or with `isFoot` from the land there */
export interface Corners {
	x: number[];
	z: number[];
	y: number[];
	isFoot: boolean[];
	normal: number[];
	/** Meters on the surface */
	uv: number[];
}

interface Corner {
	point: Point;
	y: number;
	isFoot?: boolean;
	u: number;
	v: number;
}

export const createCorners = (): Corners => ({x: [], z: [], y: [], isFoot: [], normal: [], uv: []});

/** Four corners in a row around it */
function addQuad(out: Corners, [a, b, c, d]: [Corner, Corner, Corner, Corner], [nx, ny, nz]: [number, number, number]): void {
	for (const {point: [x, z], y, isFoot = false, u, v} of [a, b, c, a, c, d]) {
		out.x.push(x);
		out.z.push(z);
		out.y.push(y);
		out.isFoot.push(isFoot);
		out.normal.push(nx, ny, nz);
		out.uv.push(u, v);
	}
}

/** To the right of the way is more than 0. `side` -1 or 1, `inward` from the outer edge */
function getEdge({x, z, dx, dz, left, right}: Station, side: number, inward: number): Point {
	const across = side < 0 ? inward - left : right - inward;

	return [x - dz * across, z + dx * across];
}

/** Places between two where the edges of the stairs are not straight */
function getBends(stations: Station[], from: number, to: number): number[] {
	const bends: number[] = [];
	let last = getStationAt(stations, from);

	stations.forEach((station, i) => {
		if (station.along <= from + Same || station.along >= to - Same) {
			return;
		}

		const next = stations[i + 1].along > to ? getStationAt(stations, to) : stations[i + 1];
		const t = (station.along - last.along) / (next.along - last.along);
		const isBent = [-1, 1].some(side => {
			const [a, b, c] = [last, station, next].map(at => getEdge(at, side, 0));

			return Math.hypot(a[0] + (c[0] - a[0]) * t - b[0], a[1] + (c[1] - a[1]) * t - b[1]) > 0.01;
		});

		if (isBent) {
			bends.push(station.along);
			last = station;
		}
	});

	return bends;
}

/** The upper edge of the curbs: over the edges of the steps, and level beside a landing */
function getCurbLine({treads, isDown}: Flight, {curbHeight, longTread, tread: run}: StairRules): [along: number, height: number][] {
	const line: [number, number][] = [];
	// From below, whichever way that is
	const up = isDown ? [...treads].reverse() : treads;
	const direction = isDown ? -1 : 1;

	up.forEach(({from, to, height}, i) => {
		const [near, far] = isDown ? [to, from] : [from, to];

		line.push([near, height + curbHeight]);

		if (i === up.length - 1) {
			line.push([far, height + curbHeight]);
		} else if (to - from > longTread) {
			line.push([far - direction * run, height + curbHeight]);
		}
	});

	return isDown ? line.reverse() : line;
}

const getAt = (line: [number, number][], along: number): number => {
	const i = Math.min(line.length - 1, Math.max(1, line.findIndex(([at]) => at >= along)));
	const [[a, low], [b, high]] = [line[i - 1], line[i]];

	return b - a < Same ? high : low + (high - low) * Math.min(1, Math.max(0, (along - a) / (b - a)));
};

/** Those places of a line that it cannot do without (Douglas and Peucker) */
function simplify(line: [number, number][]): [number, number][] {
	const [first, last] = [line[0], line[line.length - 1]];
	let [worst, at] = [Uneven, -1];

	for (let i = 1; i < line.length - 1; i++) {
		const t = (line[i][0] - first[0]) / (last[0] - first[0] || 1);
		const off = Math.abs(first[1] + (last[1] - first[1]) * t - line[i][1]);

		[worst, at] = off > worst ? [off, i] : [worst, at];
	}

	return at === -1 ? [first, last] : [...simplify(line.slice(0, at + 1)).slice(0, -1), ...simplify(line.slice(at))];
}

/**
 * One flight
 * @returns the outlines one stands on: x, z of four corners and the height, nine numbers each
 */
export default function addFlight(out: Corners, stations: Station[], flight: Flight, rules: StairRules): number[] {
	const {treads, rise, isDown} = flight;
	const {curb, curbHeight, foot} = rules;
	const stands: number[] = [];
	const [start, end] = [treads[0].from, treads[treads.length - 1].to];
	const cache = new Map<number, Station>();
	const at = (along: number): Station => {
		cache.has(along) || cache.set(along, getStationAt(stations, along));

		return cache.get(along);
	};
	/** Along the way and up, so that the picture goes on over the edge of a step */
	const getV = (along: number, height: number): number => along + Math.abs(height - treads[0].height);

	/** Upright across the way. `low` is not given at an end, where it goes down into the land */
	const addRiser = (along: number, high: number, low: number | null, isForward: boolean): void => {
		const station = at(along);
		const [left, right] = [-1, 1].map(side => getEdge(station, side, low === null ? 0 : curb));
		const way = isForward ? 1 : -1;
		const [bottom, depth] = low === null ? [{y: -foot, isFoot: true}, rise] : [{y: low}, high - low];
		const width = Math.hypot(right[0] - left[0], right[1] - left[1]);
		const v = getV(along, high);

		addQuad(out, [
			{point: left, ...bottom, u: 0, v: v - depth}, {point: right, ...bottom, u: width, v: v - depth}, {point: right, y: high, u: width, v}, {point: left, y: high, u: 0, v}
		], [station.dx * way, 0, station.dz * way]);
	};

	treads.forEach(({from, to, height}, i) => {
		const places = [from, ...getBends(stations, from, to), to];

		for (let k = 1; k < places.length; k++) {
			const [a, b] = [at(places[k - 1]), at(places[k])];

			if (b.along - a.along < Same) {
				continue;
			}

			const [al, ar, br, bl] = [getEdge(a, -1, curb), getEdge(a, 1, curb), getEdge(b, 1, curb), getEdge(b, -1, curb)];
			const [va, vb] = [getV(a.along, height), getV(b.along, height)];

			addQuad(out, [
				{point: al, y: height, u: 0, v: va}, {point: ar, y: height, u: a.left + a.right, v: va},
				{point: br, y: height, u: b.left + b.right, v: vb}, {point: bl, y: height, u: 0, v: vb}
			], [0, 1, 0]);
			stands.push(...getEdge(a, -1, 0), ...getEdge(a, 1, 0), ...getEdge(b, 1, 0), ...getEdge(b, -1, 0), height);
		}

		if (i > 0) {
			addRiser(from, Math.max(height, treads[i - 1].height), Math.min(height, treads[i - 1].height), isDown);
		}
	});

	// Both ends, as wide as it all is
	addRiser(start, treads[0].height, null, false);
	addRiser(end, treads[treads.length - 1].height, null, true);

	const line = simplify(getCurbLine(flight, rules));
	const marks = [...new Set([...line.map(([along]) => along), ...getBends(stations, start, end)])].sort((a, b) => a - b);
	const places = marks.filter((along, i) => i === 0 || along - marks[i - 1] > Same).flatMap((along, i, all) => {
		const count = i === 0 ? 1 : Math.ceil((along - all[i - 1]) / WallPiece);

		return i === 0 ? [along] : Array.from({length: count}, (_, k) => all[i - 1] + (along - all[i - 1]) * (k + 1) / count);
	});
	// Below the treads beside it
	const deep = curbHeight + rise + 0.05;

	for (const side of [-1, 1]) {
		for (let i = 0; i < places.length; i++) {
			const b = at(places[i]);
			const high = getAt(line, places[i]);
			const [outer, inner] = [getEdge(b, side, 0), getEdge(b, side, curb)];

			if (i === 0 || i === places.length - 1) {
				// Its own end, above that of the steps
				const level = i === 0 ? treads[0].height : treads[treads.length - 1].height;
				const way = i === 0 ? -1 : 1;

				addQuad(out, [
					{point: outer, y: level, u: 0, v: 0}, {point: inner, y: level, u: curb, v: 0},
					{point: inner, y: high, u: curb, v: high - level}, {point: outer, y: high, u: 0, v: high - level}
				], [b.dx * way, 0, b.dz * way]);
			}

			if (i === 0) {
				continue;
			}

			const a = at(places[i - 1]);
			const before = getAt(line, places[i - 1]);
			const [outerA, innerA] = [getEdge(a, side, 0), getEdge(a, side, curb)];
			const length = Math.hypot(outer[0] - outerA[0], outer[1] - outerA[1]) || 1;
			const [nx, nz] = [-(outer[1] - outerA[1]) / length * side, (outer[0] - outerA[0]) / length * side];
			const slope = (high - before) / length;
			const size = Math.hypot(slope, 1);
			const [u, v] = [a.along, b.along];

			addQuad(out, [
				{point: outerA, y: before, u: 0, v: u}, {point: innerA, y: before, u: curb, v: u}, {point: inner, y: high, u: curb, v}, {point: outer, y: high, u: 0, v}
			], [-(outer[0] - outerA[0]) / length * slope / size, 1 / size, -(outer[1] - outerA[1]) / length * slope / size]);
			addQuad(out, [
				{point: innerA, y: before - deep, u, v: -deep}, {point: inner, y: high - deep, u: v, v: -deep}, {point: inner, y: high, u: v, v: 0}, {point: innerA, y: before, u, v: 0}
			], [-nx, 0, -nz]);
			addQuad(out, [
				{point: outerA, y: -foot, isFoot: true, u, v: 0}, {point: outer, y: -foot, isFoot: true, u: v, v: 0},
				{point: outer, y: high, u: v, v: 1}, {point: outerA, y: before, u, v: 1}
			], [nx, 0, nz]);
		}
	}

	return stands;
}
