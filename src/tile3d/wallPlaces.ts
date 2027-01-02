import {findPaintedWindows, isOverlapping, type OpeningRect, type WallLine, type WallVertex} from './openings.ts';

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
	/** Only read for shutters */
	colorBuffer?: Uint8Array;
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

/** Room for something large: its whole footprint is on the roof */
export interface RoofRoom extends Omit<RoofPlace, 'clear'> {
	/** Index into `rooms` */
	room: number;
}

/** Room for a thing in front of a window that is wider than it and goes down to the floor, like a balcony */
export interface BalconyPlace {
	piece: number;
	/** Index into `windows` */
	window: number;
	/** The middle of the foot of the storey, under the window, on the wall */
	x: number;
	y: number;
	z: number;
	rotation: number;
	/** From this floor to the next, meters */
	storey: number;
	/** The floor over the ground in front */
	lift: number;
}

/** Bare wall from the ground up to its top, next to where it ends */
export interface WallStrip {
	piece: number;
	/** On the wall, where it meets the ground */
	x: number;
	y: number;
	z: number;
	rotation: number;
	/** From there to the top of the wall, meters */
	height: number;
}

/** A rolling shutter that is painted on a front, whole as it is drawn: a model may take its place */
export interface ShutterPlace {
	piece: number;
	/** The middle of its foot, on the panel, which stands a few centimeters off the wall; the lower end of the foot where it is slanted */
	x: number;
	y: number;
	z: number;
	rotation: number;
	width: number;
	/** From that lower end to the top, meters */
	height: number;
	/** So much higher the other end of the foot is: it follows the ground. Meters */
	rise: number;
	/** 0xRRGGBB */
	color: number;
	/** Free air in front, no more than was asked for */
	out: number;
	/** The lower end of the foot over the lowest ground in front. Meters */
	lift: number;
	/** A sign, a window or another shutter reaches over it */
	isCrossed: boolean;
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
	/** Windows further up than this over the foot of their building are left out, meters: with towers that saves most of the work */
	highest?: number;
	/** Larger things for the roofs, meters along the longest wall (width) and across; one place for each of them on each roof with room for it */
	rooms?: readonly {width: number; depth: number}[];
	/** From such a thing to the edge of the roof at least, meters */
	roomClear?: number;
	/** What goes in front of a window: half as wide, from and to which height over the floor, and the free air it needs in front, meters */
	balcony?: {
		half: number; bottom: number; top: number; out: number;
		/** Only for these windows, by their building and the middle of their foot: the work for the others is saved */
		isWanted?: (piece: number, x: number, z: number) => boolean;
	};
	/** How much bare wall a strip has to the left and the right of its place as seen from the street, and the free air in front, meters */
	strip?: {left: number; right: number; out: number};
	/** What is a rolling shutter, by its picture and color (0xRRGGBB). Without it no shutters are looked for */
	isShutter?: (textureId: number, color: number) => boolean;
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
/** From the end of a wall to a strip, meters */
const StripIn = 0.06;
/** So close together the next house is looked for in front of a strip, meters */
const StripStep = 0.15;
/** The foot of a strip may be so far off the ground, meters: with more the wall ends in the air, as over an arcade */
const StripOff = 0.15;
/** The painted frame in one storey of its picture, as in `findPaintedWindows` */
const FrameUp = [0.19, 0.81];
/** Nearer to the wall than this is the wall, further off is something on it: a shutter stands out 4 cm. Map units */
const OnWall = 0.02;
/** So far over the highest windows that are asked for the walls are still read: what is beside a window counts. Meters */
const AboveHighest = 6;
/** Two triangles whose ends are so close together along the wall are one shutter. Map units */
const SameEnd = 0.05;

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
	sides: [ax: number, az: number, bx: number, bz: number, bottom: number, top: number, corners: number[][]][];
	/** The others */
	lids: number[][][];
	/** Three corners of each */
	shutters: {wall: Omit<Wall, 'vertices'>; color: number; corners: number[][]}[];
	base: number;
	top: number;
}

function readBuilding(
	{positionBuffer: p, normalBuffer: n, uvBuffer, textureIdBuffer, colorBuffer}: Piece, {isWindow, isShutter}: WallPlaceOptions
): Building {
	const building: Building = {walls: [], sides: [], lids: [], shutters: [], base: Infinity, top: -Infinity};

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

		building.sides.push([from[0], from[2], to[0], to[2], Math.min(...heights), Math.max(...heights), corners]);

		const textureId = textureIdBuffer[i / 3];

		const color = isShutter && colorBuffer ? colorBuffer[i] << 16 | colorBuffer[i + 1] << 8 | colorBuffer[i + 2] : 0;
		const isPanel = isShutter && colorBuffer ? isShutter(textureId, color) : false;

		if (length < 0.01 || !isPanel && !isWindow(textureId)) {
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

		if (isPanel) {
			building.shutters.push({wall: {line: [from[0], from[2], from[0] + dx, from[2] + dz], dx, dz, nx, nz}, color, corners});
			continue;
		}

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
	const p = (b[0] - a[0]) * (z - a[2]) - (b[2] - a[2]) * (x - a[0]);
	const q = (c[0] - b[0]) * (z - b[2]) - (c[2] - b[2]) * (x - b[0]);
	const r = (a[0] - c[0]) * (z - c[2]) - (a[2] - c[2]) * (x - c[0]);

	return p >= -1e-6 && q >= -1e-6 && r >= -1e-6 || p <= 1e-6 && q <= 1e-6 && r <= 1e-6;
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
	private readonly lids: Map<number, {piece: number; corners: number[][]; top: number}[]> = new Map();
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
						const key = Plan.getKey(x, z);

						this.lids.set(key, this.lids.get(key) ?? []);
						this.lids.get(key).push(lid);
					}
				}
			}
		});
	}

	private static getKey(x: number, z: number): number {
		return x * 1e6 + z;
	}

	/** Does another building than this one stand here, higher than `height` */
	public isTaken(x: number, z: number, height: number, piece: number): boolean {
		const lids = this.lids.get(Plan.getKey(Math.floor(x / Cell), Math.floor(z / Cell)));

		return lids !== undefined && lids.some(lid => lid.piece !== piece && lid.top > height && isInTriangle(x, z, lid.corners)) ||
			this.outlines.some(({ring, box: [x0, x1, z0, z1]}) => x > x0 && x < x1 && z > z0 && z < z1 && isInRing(x, z, ring));
	}
}

/** Corners of a polygon while it is cut: a triangle cut by four lines has seven at most */
let [cutting, cut] = [new Float64Array(20), new Float64Array(20)];

/** Of the area of the triangle that starts at `i` of `flat` (along, up), what is in the rectangle */
function getCovered(flat: Float64Array, i: number, {from, to, bottom, top}: OpeningRect): number {
	cutting.set(flat.subarray(i, i + 6));
	let count = 3;

	for (let side = 0; side < 4 && count > 2; side++) {
		const axis = side >> 1;
		const sign = side & 1 ? -1 : 1;
		const edge = side === 0 ? from : side === 1 ? to : side === 2 ? bottom : top;
		let kept = 0;

		for (let k = 0; k < count; k++) {
			const [a, b] = [k * 2, (k + 1) % count * 2];
			const [da, db] = [(cutting[a + axis] - edge) * sign, (cutting[b + axis] - edge) * sign];

			if (da >= 0) {
				cut[kept * 2] = cutting[a];
				cut[kept++ * 2 + 1] = cutting[a + 1];
			}

			if (da * db < 0) {
				const t = da / (da - db);

				cut[kept * 2] = cutting[a] + (cutting[b] - cutting[a]) * t;
				cut[kept++ * 2 + 1] = cutting[a + 1] + (cutting[b + 1] - cutting[a + 1]) * t;
			}
		}

		[cutting, cut] = [cut, cutting];
		count = kept;
	}

	let area = 0;

	for (let k = 0; k < count; k++) {
		const next = (k + 1) % count * 2;

		area += cutting[k * 2] * cutting[next + 1] - cutting[k * 2 + 1] * cutting[next];
	}

	return count > 2 ? Math.abs(area) / 2 : 0;
}

/** How much of the rectangle these triangles of a wall cover, 0 to 1 */
function getShare(flat: Float64Array, rect: OpeningRect): number {
	const {from, to, bottom, top} = rect;
	let covered = 0;

	for (let i = 0; i < flat.length; i += 6) {
		const isOff = flat[i] <= from && flat[i + 2] <= from && flat[i + 4] <= from || flat[i] >= to && flat[i + 2] >= to && flat[i + 4] >= to ||
			flat[i + 1] <= bottom && flat[i + 3] <= bottom && flat[i + 5] <= bottom || flat[i + 1] >= top && flat[i + 3] >= top && flat[i + 5] >= top;

		if (!isOff) {
			covered += getCovered(flat, i, rect);
		}
	}

	return covered / ((to - from) * (top - bottom));
}

/** The lowest and the highest place these triangles have between two places along the wall */
function getReach(flat: Float64Array, from: number, to: number): [number, number] {
	let [low, high] = [Infinity, -Infinity];

	for (let i = 0; i < flat.length; i += 6) {
		for (let k = 0; k < 3; k++) {
			const [a, b] = [i + k * 2, i + (k + 1) % 3 * 2];

			for (const s of [from, to]) {
				if ((flat[a] - s) * (flat[b] - s) <= 0) {
					const t = flat[a] === flat[b] ? 0 : (s - flat[a]) / (flat[b] - flat[a]);
					const y = flat[a + 1] + (flat[b + 1] - flat[a + 1]) * t;

					low = Math.min(low, y);
					high = Math.max(high, y);
				}
			}
		}
	}

	return [low, high];
}

/** Meters to the first thing in front of a window, in steps */
function getOut(
	plan: Plan, sides: Building['sides'], piece: number, {nx, nz}: Pick<Wall, 'nx' | 'nz'>, ends: Point[], {bottom, top}: OpeningRect, scale: number, reach: number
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

/** The strips at these ends of a stretch of wall. `near`: what stands on the wall or just before it; `isFree`: nothing painted or hung there */
function findStrips(
	plan: Plan, piece: number, wall: Wall, near: Building['sides'], spans: [number, number][], isFree: (rect: OpeningRect) => boolean,
	scale: number, {left, right, out}: WallPlaceOptions['strip']
): WallStrip[] {
	const {line: [x0, z0], dx, dz, nx, nz} = wall;
	const along = (x: number, z: number): number => (x - x0) * dx + (z - z0) * dz;
	const off = (x: number, z: number): number => (x - x0) * nx + (z - z0) * nz;
	const isOn = ([ax, az, bx, bz]: Building['sides'][number]): boolean => Math.abs(off(ax, az)) < OnWall && Math.abs(off(bx, bz)) < OnWall;
	const inset = StripIn * scale;
	const wide = (left + right) * scale;
	const starts = spans.flatMap(([from, to]) => to - from < wide + inset * 2 ? [] : [from + inset, to - inset - wide]);
	const strips: WallStrip[] = [];

	for (const from of new Set(starts.map(start => Math.round(start * 100) / 100))) {
		const to = from + wide;
		const beside = near.filter(([ax, az, bx, bz]) => Math.min(along(ax, az), along(bx, bz)) < to && Math.max(along(ax, az), along(bx, bz)) > from);
		const own = beside.filter(isOn);
		const flat = new Float64Array(own.flatMap(([, , , , , , corners]) => corners.flatMap(([x, y, z]) => [along(x, z), y])));
		const [low, high] = [[from, from + 0.02], [to - 0.02, to]].map(([a, b]) => getReach(flat, a, b))
			.reduce(([l, h], [bottom, top]) => [Math.max(l, bottom), Math.min(h, top)]);
		const rect = {from, to, bottom: low, top: high};

		if (high - low < 1 || !isFree(rect) || getShare(flat, rect) < Whole) {
			continue;
		}

		const before = beside.filter(side => !isOn(side));
		const toPoint = (s: number): Point => [x0 + dx * s, z0 + dz * s];

		// A shutter, a canopy, a wing: whatever is nearer than the strip may reach
		if (before.some(([ax, az, bx, bz, bottom, top]) => top > low + 0.05 && bottom < high - 0.05 &&
			Math.max(off(ax, az), off(bx, bz)) > OnWall && Math.min(off(ax, az), off(bx, bz)) < out * scale)) {
			continue;
		}

		// The next house: its corner may reach in just a little
		const count = Math.ceil(Math.max(wide / scale, out) / StripStep);

		if (Array.from({length: count + 1}, (_, i) => i / count).some(s => Array.from({length: count}, (_, i) => (i + 1) / count).some(o => {
			const [x, z] = toPoint(from + wide * s);

			return plan.isTaken(x + nx * o * out * scale, z + nz * o * out * scale, low, piece);
		}))) {
			continue;
		}

		const [x, z] = toPoint(from + left * scale);

		strips.push({piece, x, y: low, z, rotation: Math.atan2(nx, nz), height: (high - low) / scale});
	}

	return strips;
}

function findWindows(
	building: Building, piece: number, plan: Plan,
	{scale, isWindow, signs = [], reach = 1.2, highest = Infinity, balcony, strip}: WallPlaceOptions
): {windows: WindowPlace[]; balconies: BalconyPlace[]; strips: WallStrip[]} {
	const places: WindowPlace[] = [];
	const balconies: BalconyPlace[] = [];
	const strips: WallStrip[] = [];
	const furthest = Math.max(reach, balcony?.out ?? 0);
	const limit = building.base + highest * scale;

	for (const wall of building.walls) {
		const {line: [x0, z0], dx, dz, nx, nz, vertices} = wall;
		const along = ({position: [x, , z]}: WallVertex): number => (x - x0) * dx + (z - z0) * dz;
		const off = (x: number, z: number): number => (x - x0) * nx + (z - z0) * nz;
		const painted = new Map<string, OpeningRect & {textureId: number}>();

		for (let i = 0; i < vertices.length; i += 3) {
			const triangle = vertices.slice(i, i + 3);

			if (triangle.every(({position}) => position[1] > limit + AboveHighest * scale)) {
				continue;
			}

			for (const rect of findPaintedWindows(triangle, wall.line, isWindow)) {
				painted.set([rect.from, rect.to, rect.bottom, rect.top].map(v => v.toFixed(2)).join(), {...rect, textureId: triangle[0].textureId});
			}
		}

		const windows = [...painted.values()];
		const flat = new Float64Array(vertices.length * 2);

		vertices.forEach((vertex, i) => {
			flat[i * 2] = along(vertex);
			flat[i * 2 + 1] = vertex.position[1];
		});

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
			} else if (Math.max(a, b) > 0.02 * scale && Math.min(a, b) < furthest * scale) {
				before.push(side);
			}
		}

		// The stretches of the wall as high as a row of windows: it ends where none goes on
		const rows = new Map<string, [number, number][]>();
		const getSpan = ({from, to, bottom, top}: OpeningRect): [number, number] => {
			const key = `${bottom.toFixed(2)},${top.toFixed(2)}`;

			if (!rows.has(key)) {
				const parts = coplanar.filter(([, , , , low, high]) => low < top && high > bottom)
					.map(([ax, az, bx, bz]) => [(ax - x0) * dx + (az - z0) * dz, (bx - x0) * dx + (bz - z0) * dz].sort((p, q) => p - q) as [number, number])
					.sort(([p], [q]) => p - q);
				const joined: [number, number][] = [];

				for (const [a, b] of parts) {
					const last = joined[joined.length - 1];

					if (last && a < last[1] + 0.05) {
						last[1] = Math.max(last[1], b);
					} else {
						joined.push([a, b]);
					}
				}

				rows.set(key, joined);
			}

			return rows.get(key).filter(([a, b]) => a < to + 0.05 && b > from - 0.05)
				.reduce(([start, end], [a, b]) => [Math.min(start, a), Math.max(end, b)], [from, to]);
		};
		const besides: OpeningRect[] = [...windows, ...boards];

		for (const window of windows) {
			const {from, to, bottom, top, textureId} = window;

			if (bottom > limit || boards.some(board => isOverlapping(board, window)) || getShare(flat, window) < Whole) {
				continue;
			}

			const toPoint = (s: number): Point => [x0 + dx * s, z0 + dz * s];
			const out = getOut(plan, before, piece, wall, [from, (from + to) / 2, to].map(toPoint), window, scale, reach);

			if (out < LeastOut) {
				continue;
			}

			let [left, right] = getSpan(window);

			for (const other of besides) {
				if (other !== window && other.bottom < top && other.top > bottom) {
					if (other.to <= from + 0.01) {
						left = Math.max(left, other.to);
					}

					if (other.from >= to - 0.01) {
						right = Math.min(right, other.from);
					}
				}
			}

			const [x, z] = toPoint((from + to) / 2);

			places.push({
				piece, x, y: bottom, z, rotation: Math.atan2(nx, nz), width: (to - from) / scale, height: (top - bottom) / scale,
				left: Math.max(0, from - left) / scale, right: Math.max(0, right - to) / scale, out, lift: (bottom - building.base) / scale, textureId
			});

			if (balcony && balcony.isWanted?.(piece, x, z) !== false) {
				const storey = (top - bottom) / (FrameUp[1] - FrameUp[0]);
				const floor = bottom - storey * FrameUp[0];
				const middle = (from + to) / 2;
				// The corner of a house next door is found by a line every 0.3 m
				const count = Math.ceil(balcony.half * 2 / OutStep);
				const across = Array.from({length: count + 1}, (_, i) => i / count);
				const rect = {
					from: middle - balcony.half * scale, to: middle + balcony.half * scale,
					bottom: floor + balcony.bottom * scale, top: floor + balcony.top * scale
				};

				if (!besides.some(other => other !== window && isOverlapping(other, rect)) && getShare(flat, rect) >= Whole && getOut(
					plan, before, piece, wall, across.map(t => toPoint(rect.from + (rect.to - rect.from) * t)), rect, scale, balcony.out
				) > balcony.out - 0.01) {
					balconies.push({
						piece, window: places.length - 1, x, y: floor, z, rotation: Math.atan2(nx, nz), storey: storey / scale, lift: (floor - building.base) / scale
					});
				}
			}
		}

		if (strip) {
			const spans = new Map(windows.map(window => getSpan(window)).map(span => [span.map(v => v.toFixed(1)).join(), span]));

			strips.push(...findStrips(
				plan, piece, wall, [...coplanar, ...before], [...spans.values()], rect => !besides.some(other => isOverlapping(other, rect)), scale, strip
			));
		}
	}

	return {windows: places, balconies, strips};
}

/** The painted shutters of one building, each put together from its triangles. `lift` is from the foot of the walls */
function findShutters(
	{shutters, sides, walls, base}: Building, piece: number, plan: Plan, {scale, signs = [], reach = 1.2, isWindow}: WallPlaceOptions
): ShutterPlace[] {
	const panels: {wall: Omit<Wall, 'vertices'>; color: number; from: number; to: number; corners: [number, number][]}[] = [];

	for (const {wall, color, corners} of shutters) {
		const same = panels.find(({wall: {dx, dz, nx, nz, line: [x0, z0]}, color: other}) => (
			other === color && dx * wall.dx + dz * wall.dz > 0.99999 && Math.abs((wall.line[0] - x0) * nx + (wall.line[1] - z0) * nz) < 0.03
		))?.wall ?? wall;
		const flat = corners.map(([x, y, z]): [number, number] => [(x - same.line[0]) * same.dx + (z - same.line[1]) * same.dz, y]);
		const [from, to] = [Math.min(...flat.map(([s]) => s)), Math.max(...flat.map(([s]) => s))];
		const panel = panels.find(other => other.wall === same && other.color === color && Math.abs(other.from - from) < SameEnd && Math.abs(other.to - to) < SameEnd);

		if (panel) {
			panel.corners.push(...flat);
		} else {
			panels.push({wall: same, color, from, to, corners: flat});
		}
	}

	const getRect = ({from, to, corners}: typeof panels[number]): OpeningRect => {
		const heights = corners.map(([, y]) => y);

		return {from, to, bottom: Math.min(...heights), top: Math.max(...heights)};
	};

	return panels.map((panel): ShutterPlace => {
		const {wall, color, from, to, corners} = panel;
		const {line: [x0, z0], dx, dz, nx, nz} = wall;
		const along = (x: number, z: number): number => (x - x0) * dx + (z - z0) * dz;
		const isNear = (x: number, z: number): boolean => Math.abs((x - x0) * nx + (z - z0) * nz) < SignReach * scale;
		const rect = getRect(panel);
		const toPoint = (s: number): Point => [x0 + dx * s, z0 + dz * s];
		const [x, z] = toPoint((from + to) / 2);
		const feet = [from, to].map(end => Math.min(...corners.filter(([s]) => Math.abs(s - end) < SameEnd).map(([, y]) => y)));
		const painted = walls.filter(other => other.dx * dx + other.dz * dz > 0.99999 && Math.abs((other.line[0] - x0) * nx + (other.line[1] - z0) * nz) < 0.1 * scale)
			.flatMap(({vertices}) => findPaintedWindows(vertices.filter((_, i, all) => {
				const first = i - i % 3;

				return [0, 1, 2].some(k => all[first + k].position[1] < rect.top);
			}), [x0 - nx * 0.04 * scale, z0 - nz * 0.04 * scale, x0 - nx * 0.04 * scale + dx, z0 - nz * 0.04 * scale + dz], isWindow));
		const isCrossed = signs.some(sign => isNear(sign.x, sign.z) && isOverlapping(rect, {
			from: along(sign.x, sign.z) - sign.width / 2 * scale, to: along(sign.x, sign.z) + sign.width / 2 * scale,
			bottom: sign.y, top: sign.y + sign.height * scale
		})) || painted.some(window => isOverlapping(window, rect)) ||
			panels.some(other => other !== panel && other.wall === wall && isOverlapping(getRect(other), rect));

		return {
			piece, x, y: rect.bottom, z, rotation: Math.atan2(nx, nz), width: (to - from) / scale, height: (rect.top - rect.bottom) / scale,
			rise: Math.abs(feet[0] - feet[1]) / scale, color, isCrossed, lift: (rect.bottom - base) / scale,
			out: getOut(plan, sides, piece, wall, [from + 0.05, (from + to) / 2, to - 0.05].map(toPoint), rect, scale, reach)
		};
	});
}

/** The flat top of a building, and the grid along its longest wall on which places are looked for */
interface Roof {
	piece: number;
	top: number;
	flat: number[][][];
	/** Its edge: sides of the triangles that only one of them has. ax, az, bx, bz */
	rim: number[][];
	/** Along the longest wall, and across it */
	dx: number;
	dz: number;
	/** From, to along and across */
	box: [number, number, number, number];
	/** As good as by lot, and the same every time */
	getLot: (index: number) => number;
}

function readRoof({lids, sides, top}: Building, piece: number, id: number, scale: number): Roof | null {
	const flat = lids.filter(corners => corners.every(corner => corner[1] > top - 0.05 * scale));

	if (!flat.length) {
		return null;
	}

	const edges = new Map<string, number[]>();

	for (const corners of flat) {
		const names = corners.map(([x, , z]) => `${x.toFixed(2)},${z.toFixed(2)}`);

		corners.forEach((a, i) => {
			const k = (i + 1) % 3;
			const b = corners[k];
			const key = names[i] < names[k] ? `${names[i]},${names[k]}` : `${names[k]},${names[i]}`;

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
		return null;
	}

	const [dx, dz] = [(longest[2] - longest[0]) / length(longest), (longest[3] - longest[1]) / length(longest)];
	const box: Roof['box'] = [Infinity, -Infinity, Infinity, -Infinity];

	for (const [x, , z] of flat.flat()) {
		const [a, b] = [x * dx + z * dz, -x * dz + z * dx];

		box[0] = Math.min(box[0], a);
		box[1] = Math.max(box[1], a);
		box[2] = Math.min(box[2], b);
		box[3] = Math.max(box[3], b);
	}

	return {piece, top, flat, rim, dx, dz, box, getLot: index => (id % 9973 * 31 + index * 7919) % 1009};
}

/** Points of the grid that are so far in from the box around the roof, map units */
function* getTries({flat, dx, dz, box: [minA, maxA, minB, maxB]}: Roof, insetA: number, insetB: number, scale: number): Generator<Point> {
	const step = Math.max(RoofStep * scale, Math.sqrt((maxA - minA) * (maxB - minB) / MostTries));

	for (let a = minA + insetA; a <= maxA - insetA + 0.01; a += step) {
		for (let b = minB + insetB; b <= maxB - insetB + 0.01; b += step) {
			const [x, z] = [a * dx - b * dz, a * dz + b * dx];

			if (flat.some(corners => isInTriangle(x, z, corners))) {
				yield [x, z];
			}
		}
	}
}

/** Places on the flat top of a building, those near its edge first: there they are seen from the street */
function findRoofs(roof: Roof, plan: Plan, {scale, roofClear = 1.2, mostOnRoof = 3}: WallPlaceOptions): RoofPlace[] {
	const {piece, top, rim, dx, dz, getLot} = roof;
	const inset = roofClear * scale;
	const tries: RoofPlace[] = [];

	for (const [x, z] of getTries(roof, inset, inset, scale)) {
		const clear = rim.reduce((near, [ax, az, bx, bz]) => Math.min(near, toSegment(x, z, ax, az, bx, bz)), Infinity) / scale;

		if (clear > roofClear - 0.02) {
			tries.push({piece, x, y: top, z, rotation: Math.atan2(-dz, dx), clear});
		}
	}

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

/** Does the line reach into a rectangle around 0, 0 that is so wide and deep to each side */
function isReaching(ax: number, az: number, bx: number, bz: number, wide: number, deep: number): boolean {
	let [start, end] = [0, 1];

	for (const [at, step, half] of [[ax, bx - ax, wide], [az, bz - az, deep]]) {
		if (Math.abs(step) < 1e-9) {
			if (Math.abs(at) >= half) {
				return false;
			}

			continue;
		}

		const [p, q] = [(-half - at) / step, (half - at) / step];

		start = Math.max(start, Math.min(p, q));
		end = Math.min(end, Math.max(p, q));
	}

	return end - start > 1e-9;
}

/** One place for each of the larger things that the roof has room for, whichever of its four sides looks along the longest wall */
function findRooms(roof: Roof, plan: Plan, {scale, rooms = [], roomClear = 0.4}: WallPlaceOptions): RoofRoom[] {
	const {piece, top, rim, dx, dz, getLot} = roof;

	return rooms.flatMap(({width, depth}, room) => {
		const tries = [width, depth].flatMap((along, turn) => {
			const [wide, deep] = [along, width + depth - along].map(v => v / 2 * scale);

			return [...getTries(roof, wide + roomClear * scale, deep + roomClear * scale, scale)].map(([x, z]) => ({x, z, turn, wide, deep}));
		}).map((place, i) => ({...place, lot: getLot(i)})).sort((p, q) => p.lot - q.lot);

		const free = tries.find(({x, z, wide, deep}) => {
			const toRoof = (px: number, pz: number): Point => [(px - x) * dx + (pz - z) * dz, -(px - x) * dz + (pz - z) * dx];
			const [farA, farB] = [wide, deep].map(far => far + roomClear * scale - 0.02);

			return !rim.some(([ax, az, bx, bz]) => isReaching(...toRoof(ax, az), ...toRoof(bx, bz), farA, farB)) &&
				[-1, 0, 1].every(p => [-1, 0, 1].every(q => !plan.isTaken(
					x + p * wide * dx - q * deep * dz, z + p * wide * dz + q * deep * dx, top + 0.05 * scale, piece
				)));
		});

		return free ? [{
			piece, x: free.x, y: top, z: free.z, rotation: Math.atan2(-dz, dx) + (free.turn + free.lot % 2 * 2) * Math.PI / 2, room
		}] : [];
	});
}

export default async function findWallPlaces(
	options: WallPlaceOptions
): Promise<{windows: WindowPlace[]; roofs: RoofPlace[]; rooms: RoofRoom[]; balconies: BalconyPlace[]; strips: WallStrip[]; shutters: ShutterPlace[]}> {
	const {pieces, scale, outlines = [], getHeights, highest = Infinity} = options;
	const buildings = pieces.map(piece => readBuilding(piece, options));
	const plan = new Plan(buildings, outlines);
	const windows: WindowPlace[] = [];
	const balconies: BalconyPlace[] = [];
	const strips: WallStrip[] = [];
	const shutters = buildings.flatMap((building, i) => building.shutters.length ? findShutters(building, i, plan, options) : []);

	buildings.forEach((building, i) => {
		if (building.walls.length) {
			const found = findWindows(building, i, plan, options);

			balconies.push(...found.balconies.map(balcony => ({...balcony, window: balcony.window + windows.length})));
			found.windows.forEach(window => windows.push(window));
			strips.push(...found.strips);
		}
	});

	// What has no window is no house: canopies, halls, sheds
	const tops = buildings.map((building, i) => building.walls.length ? readRoof(building, i, pieces[i].idBuffer[0], scale) : null).filter(roof => roof !== null);
	const roofs = tops.flatMap(roof => findRoofs(roof, plan, options));
	const rooms = tops.filter(({piece, top}) => top <= buildings[piece].base + highest * scale).flatMap(roof => findRooms(roof, plan, options));

	if (!getHeights || !windows.length && !shutters.length) {
		return {windows, roofs, rooms, balconies, strips, shutters};
	}

	const places = [...windows, ...strips];
	// Of a shutter both ends of its foot
	const feet = shutters.flatMap(({x, z, rotation, width}) => [-0.5, 0.5].map(side => ({
		x: x + Math.cos(rotation) * side * width * scale, z: z - Math.sin(rotation) * side * width * scale, rotation
	})));
	const grounds = await getHeights(new Float64Array([...places, ...feet].flatMap(({x, z, rotation}) => [
		x + Math.sin(rotation) * LeastOut * scale, z + Math.cos(rotation) * LeastOut * scale
	])));

	shutters.forEach((shutter, i) => {
		shutter.lift = shutter.y / scale - Math.min(...grounds.slice(places.length + i * 2, places.length + i * 2 + 2));
	});

	windows.forEach((window, i) => window.lift = window.y / scale - grounds[i]);

	// Those that stay, and the new number of each
	const numbers = new Map<number, number>();

	windows.forEach(({lift}, i) => lift >= LeastLift && numbers.set(i, numbers.size));

	return {
		windows: windows.filter((_, i) => numbers.has(i)), roofs, rooms, shutters,
		balconies: balconies.filter(({window}) => numbers.has(window)).map(balcony => ({
			...balcony, window: numbers.get(balcony.window), lift: balcony.y / scale - grounds[balcony.window]
		})),
		strips: strips.flatMap((strip, i) => {
			const ground = grounds[windows.length + i];
			const over = strip.y / scale - ground;

			// The foot of a wall goes down into the ground
			return over > StripOff || strip.height + over < 1 ? [] : [{...strip, y: ground * scale, height: strip.height + over}];
		})
	};
}
