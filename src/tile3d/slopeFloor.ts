// The ground floor of a house on a slope (#69): level with the ground on the side of the road, not with the lowest or the highest corner.
// The same rule everywhere; nothing here knows a place.

export type Point = [number, number];

/** Meters between two heights asked for along a wall: the ground between the corners has bumps of its own */
export const SampleStep = 2;
/** A road further from a wall than this is not the one its door opens on. Meters */
export const FrontReach = 15;
/** Walls this much further from the road than the nearest one are no longer its front. Meters */
const FrontSlack = 3;
/** Ground may rise this high up the walls at the back before the floor goes up with it: the most a house is let into the hill. Meters */
export const MaxBuried = 3;
/** The top storey of a house stays out of the hill at the back: this much of its walls. Meters */
export const TopStorey = 3;

/**
 * How deep the ground at the back may reach up walls this high before the floor goes up with it: all but the top storey,
 * so that a tall house on a steep street keeps its front level with the road. A low house no more than half its walls,
 * no house less than `MaxBuried` (where its walls let it)
 */
export function getBuried(walls: number): number {
	return Math.max(0, Math.min(MaxBuried, walls / 2), walls - TopStorey);
}

export interface FloorPlan {
	/** Where to ask for the ground: along every wall of the outline, corners too */
	samples: Point[];
	/** Same length: which of them are along the front, the walls facing the nearest road */
	isFront: boolean[];
}

const distanceToSegment = ([px, pz]: Point, [ax, az]: Point, [bx, bz]: Point): {distance: number; at: Point} => {
	const dx = bx - ax, dz = bz - az, length = dx * dx + dz * dz;
	const t = length > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / length)) : 0;
	const at: Point = [ax + dx * t, az + dz * t];

	return {distance: Math.hypot(px - at[0], pz - at[1]), at};
};

/** Without the first point again at its end */
const openRing = (outline: Point[]): Point[] => {
	const [first, last] = [outline[0], outline[outline.length - 1]];

	return outline.length > 1 && first[0] === last[0] && first[1] === last[1] ? outline.slice(0, -1) : outline.slice();
};

/** The nearest point on any of the roads */
function getNearest(point: Point, roads: Point[][]): {distance: number; at: Point} | null {
	let best: {distance: number; at: Point} | null = null;

	for (const road of roads) {
		for (let i = 1; i < road.length; i++) {
			const found = distanceToSegment(point, road[i - 1], road[i]);

			if (!best || found.distance < best.distance) {
				best = found;
			}
		}
	}

	return best;
}

export interface Wall {
	a: Point;
	b: Point;
	/** Units of the outline */
	length: number;
	/** Does it face the nearest road, near enough for the door to open on it */
	isFront: boolean;
}

/** The walls of an outline (closed or not), one after the other; none for less than a triangle */
export function getWalls(outline: Point[], roads: Point[][], scale: number): Wall[] {
	const ring = openRing(outline);

	if (ring.length < 3) {
		return [];
	}

	// Counter-clockwise or not, so that the outside of each wall is known
	let area = 0;

	for (let i = 0; i < ring.length; i++) {
		const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
		area += ax * bz - bx * az;
	}

	const side = area > 0 ? 1 : -1;
	const walls = ring.map((a, i) => {
		const b = ring[(i + 1) % ring.length];
		const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
		const nearest = length > 0 ? getNearest(middle, roads) : null;
		// Outwards: for a counter-clockwise ring the right of a → b
		const outwards: Point = length > 0 ? [side * (b[1] - a[1]) / length, -side * (b[0] - a[0]) / length] : [0, 0];
		const faces = nearest !== null && (nearest.at[0] - middle[0]) * outwards[0] + (nearest.at[1] - middle[1]) * outwards[1] > 0;

		return {a, b, length, distance: faces ? nearest.distance / scale : Infinity};
	});
	const closest = Math.min(...walls.map(wall => wall.distance));

	return walls.map(({a, b, length, distance}) => ({a, b, length, isFront: distance <= FrontReach && distance <= closest + FrontSlack}));
}

/**
 * Points along the outline (closed or not) to ask the height of, and which face the road.
 * `scale`: units of the outline and of the roads in a meter
 */
export function planFloor(outline: Point[], roads: Point[][], scale: number): FloorPlan {
	const ring = openRing(outline);
	const samples: Point[] = [];
	const isFront: boolean[] = [];

	if (ring.length < 3) {
		return {samples: ring, isFront: ring.map(() => false)};
	}

	for (const {a, b, length, isFront: front} of getWalls(ring, roads, scale)) {
		const steps = Math.max(1, Math.ceil(length / scale / SampleStep));

		// Each wall from its first corner up to the next one, which starts the next wall
		for (let k = 0; k < steps; k++) {
			samples.push([a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps]);
			isFront.push(front);
		}

		// The corner at the end belongs to this front too
		if (front) {
			samples.push([b[0], b[1]]);
			isFront.push(true);
		}
	}

	return {samples, isFront};
}

/**
 * Height of the ground floor: the highest ground along the front, so that no door is under it; no road near, `fallback`.
 * Raised where the ground at the back would otherwise reach higher up the walls than `buried`
 */
export function getFloor(heights: ArrayLike<number>, isFront: boolean[], fallback: number, buried: number = MaxBuried): number {
	let front = -Infinity, highest = -Infinity;

	for (let i = 0; i < heights.length; i++) {
		highest = Math.max(highest, heights[i]);

		if (isFront[i]) {
			front = Math.max(front, heights[i]);
		}
	}

	if (front === -Infinity) {
		return fallback;
	}

	return Math.max(front, highest - buried);
}
