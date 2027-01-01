// The one rule for the openings of a house (tin-apocalypse#1203): doors, roll-up shutters and windows never share a place on
// a wall, and a home has one shutter at most. Whatever puts openings on a wall asks here: the shop fronts of the map
// (VectorAreaHandler), and a game that cuts doors into those houses or builds houses of its own parts.
// Rectangles are on one wall: `from`/`to` along it, `bottom`/`top` in height, in the units of the wall

export type OpeningKind = 'door' | 'shutter' | 'window';

export interface OpeningRect {
	from: number;
	to: number;
	bottom: number;
	top: number;
}

export interface Opening extends OpeningRect {
	kind: OpeningKind;
	/** One can really go in and out by it: not so for a shutter that is only painted on */
	isWayIn?: boolean;
	/** Which home it belongs to, for the one shutter it may have */
	home?: number | string;
}

/** A vertex of a wall: heights are the second number of `position`. Whatever else it carries is copied along */
export interface WallVertex {
	position: number[];
	uv: number[];
	textureId: number;
	normal?: number[];
}

/** Two ends of a wall seen from above */
export type WallLine = readonly [x0: number, z0: number, x1: number, z1: number];

/** The window with its lintel and sill, as parts of one repetition of its picture: the widest of the pictures (tin-apocalypse#943) */
const FrameAcross = [0.22, 0.78];
const FrameUp = [0.19, 0.81];
/** Openings that only touch do not overlap */
const Slack = 0.005;
/** How far off its line a wall may be */
const OffWall = 0.08;
const Order: Record<OpeningKind, number> = {shutter: 0, door: 1, window: 2};

export function isOverlapping(a: OpeningRect, b: OpeningRect): boolean {
	return a.from < b.to - Slack && b.from < a.to - Slack && a.bottom < b.top - Slack && b.bottom < a.top - Slack;
}

/**
 * Which of the openings wanted on a wall stay. A way in wins over one that is only painted on: a front too narrow for both
 * keeps the one that can be walked through. Then shutter, door, window; and a home has one shutter
 */
export function fitOpenings<T extends Opening>(openings: readonly T[]): {kept: T[]; dropped: T[]} {
	const rank = ({kind, isWayIn}: Opening): number => (isWayIn ? 0 : 3) + Order[kind];
	const kept: T[] = [];
	const dropped: T[] = [];
	const homes = new Set<number | string>();

	for (const opening of [...openings].sort((a, b) => rank(a) - rank(b))) {
		const isSecondShutter = opening.kind === 'shutter' && opening.home !== undefined && homes.has(opening.home);

		if (isSecondShutter || kept.some(other => isOverlapping(other, opening))) {
			dropped.push(opening);
			continue;
		}

		kept.push(opening);

		if (opening.kind === 'shutter' && opening.home !== undefined) {
			homes.add(opening.home);
		}
	}

	return {kept, dropped};
}

/** What breaks the rule among the openings of one wall, one line for each. For the checks of a game: nothing is changed */
export function findOpeningFaults(openings: readonly Opening[]): string[] {
	const faults: string[] = [];
	const shutters = new Map<number | string, number>();

	openings.forEach((a, i) => {
		for (const b of openings.slice(i + 1)) {
			if (isOverlapping(a, b)) {
				faults.push(`${a.kind} on ${b.kind}`);
			}
		}

		if (a.kind === 'shutter' && a.home !== undefined) {
			shutters.set(a.home, (shutters.get(a.home) ?? 0) + 1);
		}
	});

	return faults.concat([...shutters.values()].filter(count => count > 1).map(count => `${count} shutters in one home`));
}

/** The part of a convex polygon where side() is not negative; `between` makes the corner where an edge crosses */
export function cutAt<T>(polygon: T[], side: (p: T) => number, between?: (a: T, b: T, t: number) => T): T[] {
	const result: T[] = [];
	const lerp = between ?? ((a: T, b: T, t: number): T => (a as number[]).map((v, i) => v + ((b as number[])[i] - v) * t) as T);

	polygon.forEach((a, i) => {
		const b = polygon[(i + 1) % polygon.length];
		const sa = side(a);
		const sb = side(b);

		if (sa >= 0) {
			result.push(a);
		}

		if (sa * sb < 0) {
			result.push(lerp(a, b, sa / (sa - sb)));
		}
	});

	return result;
}

interface WindowWall {
	s: number[];
	y: number[];
	across: [number, number];
	up: [number, number];
}

/** The same window whichever triangle it is read from */
const getKey = ({from, to, bottom, top}: OpeningRect): string => [from, to, bottom, top].map(v => v.toFixed(2)).join();

function getAlong([x0, z0, x1, z1]: WallLine): {along: (v: WallVertex) => number; off: (v: WallVertex) => number} {
	const length = Math.hypot(x1 - x0, z1 - z0) || 1;
	const [dx, dz] = [(x1 - x0) / length, (z1 - z0) / length];

	return {
		along: ({position: [x, , z]}): number => (x - x0) * dx + (z - z0) * dz,
		off: ({position: [x, , z]}): number => (x - x0) * dz - (z - z0) * dx
	};
}

/** This part of every repetition of the picture that a stretch of the wall runs over, in the units of the stretch */
function cells(at: number[], [zero, slope]: [number, number], [start, end]: number[]): number[][] {
	const [a, b] = [zero + slope * Math.min(...at), zero + slope * Math.max(...at)].sort((p, q) => p - q);
	const result: number[][] = [];

	for (let n = Math.floor(a); n < b && result.length < 40; n++) {
		result.push([(n + start - zero) / slope, (n + end - zero) / slope].sort((p, q) => p - q));
	}

	return result;
}

/** One triangle of a wall with windows: where it is along the wall and in height, and its uv as straight lines of those */
function readWindowWall(triangle: WallVertex[], along: (v: WallVertex) => number): WindowWall | null {
	const s = triangle.map(along);
	const y = triangle.map(v => v.position[1]);
	/** uv as a straight line of the position: a vertex far from the first one in that direction tells its slope */
	const line = (at: number[], uv: number[]): [number, number] | null => {
		const far = at[1] !== at[0] && Math.abs(at[1] - at[0]) > Math.abs(at[2] - at[0]) ? 1 : 2;
		const slope = (uv[far] - uv[0]) / (at[far] - at[0]);

		return Number.isFinite(slope) && Math.abs(slope) > 1e-4 ? [uv[0] - slope * at[0], slope] : null;
	};
	const across = line(s, triangle.map(v => v.uv[0]));
	const up = line(y, triangle.map(v => v.uv[1]));

	return across && up ? {s, y, across, up} : null;
}

/** Strictly in the triangle, whichever way it goes round */
function isInCorners([ax, bx, cx]: number[], [ay, by, cy]: number[], x: number, y: number): boolean {
	const p = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
	const q = (cx - bx) * (y - by) - (cy - by) * (x - bx);
	const r = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);

	return p > 0 && q > 0 && r > 0 || p < 0 && q < 0 && r < 0;
}

/**
 * The windows painted on one wall: whole frames, even where the wall ends inside one
 *
 * @param vertices three for each triangle, of the wall and of anything else
 * @param isWindow is this a picture with a window in it (glass fronts are not: a door belongs in them)
 */
export function findPaintedWindows(
	vertices: readonly WallVertex[], line: WallLine, isWindow: (textureId: number) => boolean
): OpeningRect[] {
	const {along, off} = getAlong(line);
	const found: OpeningRect[] = [];

	for (let i = 0; i + 3 <= vertices.length; i += 3) {
		const triangle = vertices.slice(i, i + 3);

		if (!isWindow(triangle[0].textureId) || triangle.some(v => Math.abs(off(v)) > OffWall)) {
			continue;
		}

		const wall = readWindowWall(triangle, along);

		if (!wall) {
			continue;
		}

		const {s, y, across, up} = wall;
		const corners = s.map((at, k) => [at, y[k]]);
		// Its box is not enough: a long thin piece left over from a cut has a box that covers what it does not show
		const shows = (from: number, to: number, bottom: number, top: number): boolean => {
			// Nearly always the middle is in it, and that is enough
			if (to - from > Slack * 4 && top - bottom > Slack * 4 && isInCorners(s, y, (from + to) / 2, (bottom + top) / 2)) {
				return true;
			}

			let part = corners;

			for (const [axis, sign, edge] of [[0, 1, from], [0, -1, to], [1, 1, bottom], [1, -1, top]]) {
				part = cutAt(part, ([a, b]) => ((axis ? b : a) - edge) * sign - Slack);
			}

			return part.length > 2;
		};

		for (const [from, to] of cells(s, across, FrameAcross)) {
			for (const [bottom, top] of cells(y, up, FrameUp)) {
				if (shows(from, to, bottom, top)) {
					found.push({from, to, bottom, top});
				}
			}
		}
	}

	return found;
}

function mix<V extends WallVertex>(a: V, b: V, t: number): V {
	const lerp = (p: number[], q: number[]): number[] => p.map((v, i) => v + (q[i] - v) * t);

	return {...a, position: lerp(a.position, b.position), uv: lerp(a.uv, b.uv), ...(a.normal && {normal: lerp(a.normal, b.normal)})};
}

const clip = <V extends WallVertex>(polygon: V[], side: (v: V) => number): V[] => cutAt(polygon, side, mix);

/**
 * The wall drawn without these windows: their places get the picture of the plain wall
 *
 * @param pieces convex polygons of one wall
 * @param plainOf the picture of the plain wall that goes with one with windows, undefined for any other picture
 */
export function paintOverWindows<V extends WallVertex>(
	pieces: V[][], windows: readonly OpeningRect[], line: WallLine, plainOf: (textureId: number) => number | undefined
): V[][] {
	const {along} = getAlong(line);

	return windows.reduce((result, {from, to, bottom, top}) => result.flatMap(piece => {
		// what a cut left of a piece may be nothing at all
		const plain = piece.length > 2 ? plainOf(piece[0].textureId) : undefined;

		if (plain === undefined) {
			return [piece];
		}

		const sides: ((v: V) => number)[] = [
			(v): number => along(v) - from, (v): number => to - along(v),
			(v): number => v.position[1] - bottom, (v): number => top - v.position[1]
		];
		const outside: V[][] = [];
		let inside = piece;

		for (const side of sides) {
			outside.push(clip(inside, v => -side(v)));
			inside = clip(inside, side);
		}

		return inside.length > 2 ? [...outside, inside.map(v => ({...v, textureId: plain}))].filter(p => p.length > 2) : [piece];
	}), pieces);
}

/** The polygons of one triangle of a wall with the taken windows gone, cut as little as can be: every cut costs triangles */
function clearTriangle<V extends WallVertex>(
	triangle: V[], taken: ReadonlySet<string>, line: WallLine, plainOf: (textureId: number) => number | undefined
): V[][] {
	const windows = findPaintedWindows(triangle, line, id => plainOf(id) !== undefined);
	const gone = windows.filter(w => taken.has(getKey(w)));

	if (gone.length === 0) {
		return [triangle];
	}

	const kept = windows.filter(w => !taken.has(getKey(w)));
	const plain = (polygon: V[]): V[] => polygon.map(v => ({...v, textureId: plainOf(v.textureId)}));

	// Nothing else to show: the whole triangle is plain wall
	if (kept.length === 0) {
		return [plain(triangle)];
	}

	// The taken ones are all below the others, or all above: one level cut between the two
	for (const up of [1, -1]) {
		const high = Math.max(...gone.map(w => up > 0 ? w.top : -w.bottom));
		const low = Math.min(...kept.map(w => up > 0 ? w.bottom : -w.top));

		if (high <= low) {
			const cut = (high + low) / 2;
			const beyond = (v: V): number => v.position[1] * up - cut;

			return [plain(clip(triangle, v => -beyond(v))), clip(triangle, beyond)].filter(p => p.length > 2);
		}
	}

	return paintOverWindows([triangle], gone, line, plainOf);
}

/**
 * One wall with every painted window gone that a door or shutter reaches into: the whole window, never a part of it
 *
 * @param vertices three for each triangle; triangles off the wall are left as they are
 * @param taken where the doors and shutters are
 * @returns the triangles, again three vertices each
 */
export function clearWindows<V extends WallVertex>(
	vertices: readonly V[], line: WallLine, taken: readonly OpeningRect[], plainOf: (textureId: number) => number | undefined
): V[] {
	const windows = new Set(findPaintedWindows(vertices, line, id => plainOf(id) !== undefined)
		.filter(window => taken.some(other => isOverlapping(window, other)))
		.map(getKey));

	if (windows.size === 0) {
		return [...vertices];
	}

	const {off} = getAlong(line);
	const result: V[] = [];

	for (let i = 0; i + 3 <= vertices.length; i += 3) {
		const triangle = vertices.slice(i, i + 3);
		const pieces = triangle.some(v => Math.abs(off(v)) > OffWall) ? [triangle] : clearTriangle(triangle, windows, line, plainOf);

		for (const polygon of pieces) {
			for (let k = 2; k < polygon.length; k++) {
				result.push(polygon[0], polygon[k - 1], polygon[k]);
			}
		}
	}

	return result;
}
