import {cutAt, findPaintedWindows, isOverlapping, type OpeningRect, type WallLine, type WallVertex} from './openings.ts';

// Where a game may hang something on the walls of the map's buildings, or stand it on their roofs (tin-apocalypse#1330). Read off the
// finished triangles, so that it agrees with what is drawn: slopes, arcades, shutters and houses cut from one block are all in there.
// Which model goes there, how many of them and how far they are seen is the game's. Places are tile map units, sizes meters

type Point = [number, number];

/** As `createAreas` gives it, heights scaled */
interface Piece {
	positionBuffer: Float32Array;
	normalBuffer: Float32Array;
	uvBuffer: Float32Array;
	textureIdBuffer: Uint8Array;
	idBuffer: Uint32Array;
}

export interface WindowPlace {
	/** Index into `pieces` */
	piece: number;
	/** The middle of the foot of the painted frame, on the wall */
	x: number;
	y: number;
	z: number;
	/** Of the wall, pointing out: the front (+z) of a model turned by it looks away from the wall */
	rotation: number;
	width: number;
	height: number;
	/** Bare wall beside it as high as the frame, to the next window, the end of the wall or a sign, as seen from the street */
	left: number;
	right: number;
	/** Free air in front, no more than was asked for */
	out: number;
	/** The foot over the ground in front */
	lift: number;
	/** The picture it is painted in */
	textureId: number;
}

export interface RoofPlace {
	piece: number;
	x: number;
	y: number;
	z: number;
	/** Along the longest wall */
	rotation: number;
	/** To the nearest edge of the roof */
	clear: number;
}

export interface WallPlaceOptions {
	pieces: readonly Piece[];
	scale: number;
	isWindow: (textureId: number) => boolean;
	/** Outlines (x, z) of buildings that are not in `pieces`, whatever their height */
	outlines?: readonly Point[][];
	/** Boards on the walls: the middle of their foot, and their size in meters */
	signs?: readonly {x: number; y: number; z: number; width: number; height: number}[];
	/** As everywhere: meters for x, z pairs. Without it nothing is known of the ground, and `lift` is from the foot of the walls */
	getHeights?: (positions: Float64Array) => Promise<Float64Array>;
	/** Meters in front of a wall that are looked at */
	reach?: number;
	/** A place on a roof is at least so far from its edge, meters, and there are no more than so many on one roof */
	roofClear?: number;
	mostOnRoof?: number;
}

/** With less air than this in front of it a wall stands against the next house: nobody sees it. Meters */
const LeastOut = 0.3;
/** So many steps are looked at on the way out */
const OutStep = 0.3;
/** A foot lower than this over the ground is in the ground somewhere. Meters */
const LeastLift = 0.25;
/** Of a window so much has to be on the wall: the end of a wall or a gable cuts others */
const Whole = 0.985;
/** A sign further off the wall than this is not on it, meters */
const SignReach = 1;
/** Triangles of roofs are looked up by squares so wide, map units */
const Cell = 12;
const RoofStep = 1.5;
const MostTries = 150;
/** Two places on one roof are so far from each other at least, meters */
const RoofApart = 2.6;

interface Wall {
	line: WallLine;
	/** Along the wall, and out of it */
	dx: number;
	dz: number;
	nx: number;
	nz: number;
	vertices: WallVertex[];
}

interface Building {
	walls: Wall[];
	/** Every upright triangle, seen from above: its ends, and from which height to which */
	sides: [ax: number, az: number, bx: number, bz: number, bottom: number, top: number][];
	/** The others */
	lids: number[][][];
	base: number;
	top: number;
}

function readBuilding({positionBuffer: p, normalBuffer: n, uvBuffer, textureIdBuffer}: Piece, isWindow: (textureId: number) => boolean): Building {
	const building: Building = {walls: [], sides: [], lids: [], base: Infinity, top: -Infinity};

	for (let i = 0; i + 9 <= p.length; i += 9) {
		const corners = [0, 3, 6].map(k => [p[i + k], p[i + k + 1], p[i + k + 2]]);
		const [a, b, c] = corners;
		const [ux, uy, uz, vx, vy, vz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2], c[0] - a[0], c[1] - a[1], c[2] - a[2]];
		const up = Math.abs(uz * vx - ux * vz);
		const size = Math.hypot(uy * vz - uz * vy, up, ux * vy - uy * vx);

		if (size === 0) {
			continue;
		}

		const heights = corners.map(corner => corner[1]);

		building.base = Math.min(building.base, ...heights);
		building.top = Math.max(building.top, ...heights);

		if (up / size > 0.2) {
			building.lids.push(corners);
			continue;
		}

		// The two corners that are the furthest apart seen from above
		const pairs = [[a, b], [b, c], [c, a]].map(([from, to]) => ({from, to, length: Math.hypot(to[0] - from[0], to[2] - from[2])}));
		const {from, to, length} = pairs.reduce((longest, pair) => pair.length > longest.length ? pair : longest);

		building.sides.push([from[0], from[2], to[0], to[2], Math.min(...heights), Math.max(...heights)]);

		const textureId = textureIdBuffer[i / 3];

		if (length < 0.01 || !isWindow(textureId)) {
			continue;
		}

		// Out of the wall, whichever way the triangle goes round; walls of a round house have slanted normals
		const [mx, mz] = [0, 2].map(k => n[i + k] + n[i + 3 + k] + n[i + 6 + k]);
		let [dx, dz] = [(to[0] - from[0]) / length, (to[2] - from[2]) / length];

		// The same way round for every triangle: seen from the street it goes from left to right
		if (dz * mx - dx * mz > 0) {
			[dx, dz] = [-dx, -dz];
		}

		const [nx, nz] = [-dz, dx];
		const off = a[0] * nx + a[2] * nz;
		let wall = building.walls.find(other => (
			other.dx * dx + other.dz * dz > 0.99999 && Math.abs(other.line[0] * nx + other.line[1] * nz - off) < 0.03
		));

		if (!wall) {
			wall = {line: [from[0], from[2], from[0] + dx, from[2] + dz], dx, dz, nx, nz, vertices: []};
			building.walls.push(wall);
		}

		corners.forEach((position, k) => wall.vertices.push({
			position, uv: [uvBuffer[(i / 3 + k) * 2], uvBuffer[(i / 3 + k) * 2 + 1]], textureId
		}));
	}

	return building;
}

const cross = (ax: number, az: number, bx: number, bz: number): number => ax * bz - az * bx;

function isInTriangle(x: number, z: number, [a, b, c]: number[][]): boolean {
	const sides = [[a, b], [b, c], [c, a]].map(([p, q]) => cross(q[0] - p[0], q[2] - p[2], x - p[0], z - p[2]));

	return sides.every(side => side >= -1e-6) || sides.every(side => side <= 1e-6);
}

function isInRing(x: number, z: number, ring: readonly Point[]): boolean {
	let inside = false;

	ring.forEach(([ax, az], i) => {
		const [bx, bz] = ring[(i + 1) % ring.length];

		if (az > z !== bz > z && x < (bx - ax) * (z - az) / (bz - az) + ax) {
			inside = !inside;
		}
	});

	return inside;
}

function toSegment(x: number, z: number, ax: number, az: number, bx: number, bz: number): number {
	const [dx, dz] = [bx - ax, bz - az];
	const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

	return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

/** What stands at a place seen from above */
class Plan {
	private readonly lids: Map<string, {piece: number; corners: number[][]; top: number}[]> = new Map();
	private readonly outlines: {ring: readonly Point[]; box: number[]}[];

	public constructor(buildings: Building[], outlines: readonly Point[][]) {
		this.outlines = outlines.map(ring => {
			const [xs, zs] = [ring.map(p => p[0]), ring.map(p => p[1])];

			return {ring, box: [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]};
		});

		buildings.forEach(({lids}, piece) => {
			for (const corners of lids) {
				const [xs, zs] = [0, 2].map(k => corners.map(corner => Math.floor(corner[k] / Cell)));
				const lid = {piece, corners, top: Math.max(...corners.map(corner => corner[1]))};

				for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
					for (let z = Math.min(...zs); z <= Math.max(...zs); z++) {
						const key = `${x},${z}`;

						this.lids.set(key, this.lids.get(key) ?? []);
						this.lids.get(key).push(lid);
					}
				}
			}
		});
	}

	/** Does another building than this one stand here, higher than `height` */
	public isTaken(x: number, z: number, height: number, piece: number): boolean {
		const lids = this.lids.get(`${Math.floor(x / Cell)},${Math.floor(z / Cell)}`) ?? [];

		return lids.some(lid => lid.piece !== piece && lid.top > height && isInTriangle(x, z, lid.corners)) ||
			this.outlines.some(({ring, box: [x0, x1, z0, z1]}) => x > x0 && x < x1 && z > z0 && z < z1 && isInRing(x, z, ring));
	}
}

/** How much of the rectangle these triangles of the wall cover, 0 to 1 */
function getShare(wall: Wall, {from, to, bottom, top}: OpeningRect, along: (v: WallVertex) => number): number {
	let covered = 0;

	for (let i = 0; i < wall.vertices.length; i += 3) {
		let part = [0, 1, 2].map(k => [along(wall.vertices[i + k]), wall.vertices[i + k].position[1]]);

		if (part.every(([x]) => x <= from) || part.every(([x]) => x >= to) || part.every(([, y]) => y <= bottom) || part.every(([, y]) => y >= top)) {
			continue;
		}

		for (const [axis, sign, edge] of [[0, 1, from], [0, -1, to], [1, 1, bottom], [1, -1, top]]) {
			part = cutAt(part, point => (point[axis] - edge) * sign);
		}

		covered += Math.abs(part.reduce((sum, [x, y], k) => {
			const next = part[(k + 1) % part.length];

			return sum + cross(x, y, next[0], next[1]);
		}, 0)) / 2;
	}

	return covered / ((to - from) * (top - bottom));
}

/** Meters to the first thing in front of a window, in steps */
function getOut(
	plan: Plan, sides: Building['sides'], piece: number, {nx, nz}: Wall, ends: Point[], {bottom, top}: OpeningRect, scale: number, reach: number
): number {
	let free = reach;

	for (const [x, z] of ends) {
		// Its own walls: a wing, a corridor, a house with a corner cut out
		for (const [ax, az, bx, bz, low, high] of sides) {
			const [ex, ez] = [bx - ax, bz - az];
			const turned = cross(nx, nz, ex, ez);

			if (high <= bottom || low >= top || Math.abs(turned) < 1e-6) {
				continue;
			}

			const far = cross(ax - x, az - z, ex, ez) / turned;
			const share = cross(ax - x, az - z, nx, nz) / turned;

			if (far > 0.02 * scale && share >= 0 && share <= 1) {
				free = Math.min(free, far / scale);
			}
		}

		for (let out = OutStep; out < free + OutStep; out += OutStep) {
			const at = Math.min(out, reach);

			if (plan.isTaken(x + nx * at * scale, z + nz * at * scale, bottom, piece)) {
				free = Math.min(free, out - OutStep);
				break;
			}
		}
	}

	return free;
}

function findWindows(
	building: Building, piece: number, plan: Plan, {scale, isWindow, signs = [], reach = 1.2}: WallPlaceOptions
): WindowPlace[] {
	const places: WindowPlace[] = [];

	for (const wall of building.walls) {
		const {line: [x0, z0], dx, dz, nx, nz, vertices} = wall;
		const along = ({position: [x, , z]}: WallVertex): number => (x - x0) * dx + (z - z0) * dz;
		const off = (x: number, z: number): number => (x - x0) * nx + (z - z0) * nz;
		const painted = new Map<string, OpeningRect & {textureId: number}>();

		for (let i = 0; i < vertices.length; i += 3) {
			const triangle = vertices.slice(i, i + 3);

			for (const rect of findPaintedWindows(triangle, wall.line, isWindow)) {
				painted.set([rect.from, rect.to, rect.bottom, rect.top].map(v => v.toFixed(2)).join(), {...rect, textureId: triangle[0].textureId});
			}
		}

		const windows = [...painted.values()];
		const boards = signs.filter(({x, z}) => Math.abs(off(x, z)) < SignReach * scale).map(({x, y, z, width, height}): OpeningRect => {
			const middle = (x - x0) * dx + (z - z0) * dz;

			return {from: middle - width / 2 * scale, to: middle + width / 2 * scale, bottom: y, top: y + height * scale};
		});
		const coplanar: Building['sides'] = [];
		/** Its own walls that stand in front of this one */
		const before: Building['sides'] = [];

		for (const side of building.sides) {
			const [a, b] = [off(side[0], side[1]), off(side[2], side[3])];

			if (Math.abs(a) < 0.05 && Math.abs(b) < 0.05) {
				coplanar.push(side);
			} else if (Math.max(a, b) > 0.02 * scale && Math.min(a, b) < reach * scale) {
				before.push(side);
			}
		}

		// The pieces of the wall as high as a window: it ends where none goes on
		const spans = new Map<string, [number, number]>();
		const getSpan = ({from, to, bottom, top}: OpeningRect): [number, number] => {
			const key = `${bottom.toFixed(2)},${top.toFixed(2)},${Math.round(from)}`;

			if (!spans.has(key)) {
				const parts = coplanar.filter(([, , , , low, high]) => low < top && high > bottom).map(([ax, az, bx, bz]) => [(ax - x0) * dx + (az - z0) * dz, (bx - x0) * dx + (bz - z0) * dz].sort((p, q) => p - q));
				let [start, end] = [from, to];

				for (let isLonger = true; isLonger;) {
					isLonger = false;

					for (const [a, b] of parts) {
						if (a < end + 0.05 && b > start - 0.05 && (a < start - 0.001 || b > end + 0.001)) {
							[start, end] = [Math.min(start, a), Math.max(end, b)];
							isLonger = true;
						}
					}
				}

				spans.set(key, [start, end]);
			}

			return spans.get(key);
		};

		for (const window of windows) {
			const {from, to, bottom, top, textureId} = window;

			if (boards.some(board => isOverlapping(board, window)) || getShare(wall, window, along) < Whole) {
				continue;
			}

			const toPoint = (s: number): Point => [x0 + dx * s, z0 + dz * s];
			const out = getOut(plan, before, piece, wall, [from, (from + to) / 2, to].map(toPoint), window, scale, reach);

			if (out < LeastOut) {
				continue;
			}

			const [start, end] = getSpan(window);
			const beside = [...windows, ...boards].filter(other => other !== window && other.bottom < top && other.top > bottom);
			const left = beside.reduce((near, other) => other.to <= from + 0.01 ? Math.max(near, other.to) : near, start);
			const right = beside.reduce((near, other) => other.from >= to - 0.01 ? Math.min(near, other.from) : near, end);
			const [x, z] = toPoint((from + to) / 2);

			places.push({
				piece, x, y: bottom, z, rotation: Math.atan2(nx, nz), width: (to - from) / scale, height: (top - bottom) / scale,
				left: Math.max(0, from - left) / scale, right: Math.max(0, right - to) / scale, out, lift: (bottom - building.base) / scale, textureId
			});
		}
	}

	return places;
}

/** Places on the flat top of a building, those near its edge first: there they are seen from the street */
function findRoofs(building: Building, piece: number, id: number, plan: Plan, {scale, roofClear = 1.2, mostOnRoof = 3}: WallPlaceOptions): RoofPlace[] {
	const {lids, sides, top} = building;
	const flat = lids.filter(corners => corners.every(corner => corner[1] > top - 0.05 * scale));

	if (!flat.length) {
		return [];
	}

	// Its edge: sides of the triangles that only one of them has
	const edges = new Map<string, number[]>();

	for (const corners of flat) {
		corners.forEach((a, i) => {
			const b = corners[(i + 1) % 3];
			const key = [a, b].map(([x, , z]) => `${x.toFixed(2)},${z.toFixed(2)}`).sort().join();

			if (edges.has(key)) {
				edges.delete(key);
			} else {
				edges.set(key, [a[0], a[2], b[0], b[2]]);
			}
		});
	}

	const rim = [...edges.values()];
	const length = ([ax, az, bx, bz]: number[]): number => Math.hypot(bx - ax, bz - az);
	const longest = rim.reduce((best, edge) => length(edge) > length(best) + 0.01 ? edge : best, rim[0]);

	if (!longest || !sides.length || length(longest) < 0.1) {
		return [];
	}

	const [dx, dz] = [(longest[2] - longest[0]) / length(longest), (longest[3] - longest[1]) / length(longest)];
	const points = flat.flat().map(([x, , z]) => [x * dx + z * dz, -x * dz + z * dx]);
	const [minA, maxA, minB, maxB] = [0, 1].flatMap(k => [Math.min(...points.map(p => p[k])), Math.max(...points.map(p => p[k]))]);
	const inset = roofClear * scale;
	const step = Math.max(RoofStep * scale, Math.sqrt((maxA - minA) * (maxB - minB) / MostTries));
	const tries: RoofPlace[] = [];

	for (let a = minA + inset; a <= maxA - inset + 0.01; a += step) {
		for (let b = minB + inset; b <= maxB - inset + 0.01; b += step) {
			const [x, z] = [a * dx - b * dz, a * dz + b * dx];

			if (!flat.some(corners => isInTriangle(x, z, corners))) {
				continue;
			}

			const clear = Math.min(...rim.map(([ax, az, bx, bz]) => toSegment(x, z, ax, az, bx, bz))) / scale;

			if (clear > roofClear - 0.02) {
				tries.push({piece, x, y: top, z, rotation: Math.atan2(-dz, dx), clear});
			}
		}
	}

	// As good as by lot among those as near to the edge, and the same every time
	const getLot = (index: number): number => (id % 9973 * 31 + index * 7919) % 1009;
	const order = tries.map((place, i) => ({place, near: Math.round(place.clear * 2), lot: getLot(i)}))
		.sort((p, q) => p.near - q.near || p.lot - q.lot);
	const kept: RoofPlace[] = [];

	for (const {place} of order) {
		if (kept.length >= mostOnRoof) {
			break;
		}

		const {x, y, z} = place;
		// Another part of the building, or the next house, goes on up here
		const isFree = [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]].every(([p, q]) => (
			!plan.isTaken(x + p * inset * 0.7, z + q * inset * 0.7, y + 0.05 * scale, piece)
		));

		if (isFree && kept.every(other => Math.hypot(other.x - x, other.z - z) >= RoofApart * scale)) {
			kept.push(place);
		}
	}

	return kept;
}

export default async function findWallPlaces(options: WallPlaceOptions): Promise<{windows: WindowPlace[]; roofs: RoofPlace[]}> {
	const {pieces, scale, isWindow, outlines = [], getHeights} = options;
	const buildings = pieces.map(piece => readBuilding(piece, isWindow));
	const plan = new Plan(buildings, outlines);
	const windows = buildings.flatMap((building, i) => building.walls.length ? findWindows(building, i, plan, options) : []);
	// What has no window is no house: canopies, halls, sheds
	const roofs = buildings.flatMap((building, i) => building.walls.length ? findRoofs(building, i, pieces[i].idBuffer[0], plan, options) : []);

	if (!getHeights || !windows.length) {
		return {windows, roofs};
	}

	const grounds = await getHeights(new Float64Array(windows.flatMap(({x, z, rotation}) => [
		x + Math.sin(rotation) * LeastOut * scale, z + Math.cos(rotation) * LeastOut * scale
	])));

	windows.forEach((window, i) => window.lift = window.y / scale - grounds[i]);

	return {windows: windows.filter(({lift}) => lift >= LeastLift), roofs};
}
