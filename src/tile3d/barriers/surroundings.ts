import type VectorArea from '../../vector/features/VectorArea.ts';
import type VectorPolyline from '../../vector/features/VectorPolyline.ts';
import {getSpan, type Interval, type Point} from '../barrierGaps.ts';
import Grid from '../taiwan/Grid.ts';

// What a barrier is moved away from, and what it is not moved into (#195). Meters

export interface Road {
	way: number;
	a: Point;
	b: Point;
	half: number;
	/** The way goes on there: a bend, which is round */
	goesOn: [boolean, boolean];
}

interface Line {
	a: Point;
	b: Point;
	half: number;
}

/** Where the map does not say how wide a roadway is */
const UsualWidth = 6;
/** So far to both sides along the barrier one looks for a house: farther than the next place that asks, for the corners in between */
const Beside = 1.2;
/** Between a barrier and a house or water */
const Gap = 0.05;
const Solid = ['building', 'buildingPart', 'water'];

const toPoints = (nodes: {x: number; y: number}[], scale: number): Point[] => nodes.map(({x, y}): Point => [x / scale, y / scale]);

/** Where the line through p in the direction n meets the one from a to b, along n; null where it does not */
function getHit([px, pz]: Point, [nx, nz]: Point, [ax, az]: Point, [bx, bz]: Point): number | null {
	const [dx, dz] = [bx - ax, bz - az];
	const cross = nx * dz - nz * dx;

	if (Math.abs(cross) < 1e-9) {
		return null;
	}

	const share = ((ax - px) * nz - (az - pz) * nx) / cross;

	return share >= 0 && share <= 1 ? ((ax - px) * dz - (az - pz) * dx) / cross : null;
}

function isInside(x: number, z: number, ring: Point[]): boolean {
	let is = false;

	for (let i = 1; i < ring.length; i++) {
		const [[ax, az], [bx, bz]] = [ring[i - 1], ring[i]];

		if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) {
			is = !is;
		}
	}

	return is;
}

function getDistance([x, z]: Point, [ax, az]: Point, [bx, bz]: Point): {distance: number; share: number} {
	const [dx, dz] = [bx - ax, bz - az];
	const share = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1);
	const t = Math.min(1, Math.max(0, share));

	return {distance: Math.hypot(ax + dx * t - x, az + dz * t - z), share};
}

export default class Surroundings {
	private readonly roads = new Grid<Road>(20);
	private readonly edges = new Grid<[Point, Point]>(20);
	private readonly lines = new Grid<Line>(20);
	private readonly corners = new Grid<Point[]>(20);

	/** @param corners closed outlines of what is paved at junctions on top of the roads, meters */
	public constructor({polylines, areas, isRaised, corners, scale}: {
		polylines: VectorPolyline[]; areas: VectorArea[]; isRaised: (line: VectorPolyline) => boolean; corners: Point[][]; scale: number;
	}) {
		polylines.forEach((line, way) => {
			const {descriptor: {type, pathType, width, side}, nodes} = line;
			const points = toPoints(nodes, scale);
			const isWalk = type === 'path' && (pathType === 'footway' || pathType === 'cycleway') && !side;

			if (type === 'path' && pathType === 'roadway' && !isRaised(line)) {
				const half = (width || UsualWidth) / 2;

				points.slice(1).forEach((b, i) => this.roads.addAround(
					{way, a: points[i], b, half, goesOn: [i > 0, i < points.length - 2]}, [points[i], b], half
				));
			} else if (type === 'waterway' || type === 'path' && (pathType === 'railway' || pathType === 'tramway') || isWalk && !isRaised(line)) {
				// Rails are drawn twice as wide as the map says, for their bed
				const half = (width || 2) / (type === 'waterway' || isWalk ? 2 : 1);

				points.slice(1).forEach((b, i) => this.lines.addAround({a: points[i], b, half}, [points[i], b], half));
			}
		});

		for (const {descriptor, rings} of areas) {
			if (Solid.includes(descriptor.type)) {
				for (const points of rings.map(({nodes}) => toPoints(nodes, scale))) {
					points.forEach((b, i) => {
						const edge: [Point, Point] = [points[i === 0 ? points.length - 1 : i - 1], b];

						this.edges.addAround(edge, edge, 0);
					});
				}
			}
		}

		corners.forEach(outline => this.corners.addAround(outline, outline, 0));
	}

	/** The roads that run the same way as the barrier, each with where along n the barrier would be too near to it */
	public getRoads(p: Point, u: Point, n: Point, {reach, room, most}: {reach: number; room: number; most: number}): {way: number; span: Interval}[] {
		const found: {way: number; span: Interval}[] = [];

		for (const {way, a, b, half} of this.roads.find(p[0] - reach, p[1] - reach, p[0] + reach, p[1] + reach)) {
			const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
			const length = Math.hypot(dx, dz);

			if (length < 0.02 || Math.abs(u[0] * dz - u[1] * dx) > most * length) {
				continue;
			}

			const span = getSpan(p, n, {from: a, to: b, half: half + room});

			if (span && span[0] < reach && span[1] > -reach) {
				found.push({way, span});
			}
		}

		return found;
	}

	/** How far the barrier may move along n, back (not above 0) and forth, before it is in a house, in water, on rails or on a path */
	public getLimits(p: Point, u: Point, n: Point, {reach, half}: {reach: number; half: number}): Interval {
		let [back, forth] = [-Infinity, Infinity];
		const around = [p[0] - reach, p[1] - reach, p[0] + reach, p[1] + reach] as const;
		const edges = this.edges.find(...around);
		const keepOff = (from: number, to: number): void => {
			if (from + to > 0) {
				forth = Math.min(forth, Math.max(0, from - half - Gap));
			} else {
				back = Math.max(back, Math.min(0, to + half + Gap));
			}
		};

		if (edges.size > 0) {
			for (const along of [-Beside, 0, Beside]) {
				const from: Point = [p[0] + u[0] * along, p[1] + u[1] * along];

				for (const [a, b] of edges) {
					const hit = getHit(from, n, a, b);

					if (hit !== null && Math.abs(hit) <= reach) {
						keepOff(hit, hit);
					}
				}
			}
		}

		for (const {a, b, half: across} of this.lines.find(...around)) {
			const [dx, dz] = [b[0] - a[0], b[1] - a[1]];

			// What goes through the barrier does not hold it: that is a gate
			if (Math.abs(u[0] * dz - u[1] * dx) <= Math.SQRT1_2 * Math.hypot(dx, dz)) {
				const span = getSpan(p, n, {from: a, to: b, half: across});

				if (span && Math.hypot(dx, dz) > 0.02) {
					keepOff(...span);
				}
			}
		}

		return [back, forth];
	}

	/** How far it is to what is paved at the corner of a junction, below 0 on it; up to `reach` */
	public getCornerDistance(p: Point, reach: number): number {
		let nearest = reach;

		for (const outline of this.corners.find(p[0] - reach, p[1] - reach, p[0] + reach, p[1] + reach)) {
			const distance = Math.min(...outline.slice(1).map((b, i) => getDistance(p, outline[i], b).distance));

			nearest = Math.min(nearest, isInside(p[0], p[1], outline) ? -distance : distance);
		}

		return nearest;
	}

	/** False where nothing from one place to the other can stand on the asphalt */
	public hasRoadAt(a: Point, b: Point, half: number): boolean {
		const box = [Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half] as const;
		const isIn = ([ax, az]: Point, [bx, bz]: Point, across: number): boolean => Math.min(ax, bx) - across <= box[2] && Math.max(ax, bx) + across >= box[0] &&
			Math.min(az, bz) - across <= box[3] && Math.max(az, bz) + across >= box[1];

		return this.corners.find(...box).size > 0 || Array.from(this.roads.find(...box)).some(road => isIn(road.a, road.b, road.half));
	}

	/** Whether something as wide as twice `half` stands on the asphalt here. A road ends square */
	public isOnRoad(p: Point, half: number): boolean {
		return Array.from(this.roads.find(p[0] - half, p[1] - half, p[0] + half, p[1] + half)).some(({a, b, half: across, goesOn}) => {
			const {distance, share} = getDistance(p, a, b);

			return distance < across + half && (share >= 0 || goesOn[0]) && (share <= 1 || goesOn[1]);
		}) || this.getCornerDistance(p, 1) < half;
	}

	public isThroughHouse(a: Point, b: Point): boolean {
		const n: Point = [b[0] - a[0], b[1] - a[1]];

		return Array.from(this.edges.find(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]))).some(([c, d]) => {
			const hit = getHit(a, n, c, d);

			return hit !== null && hit > 0 && hit < 1;
		});
	}
}
