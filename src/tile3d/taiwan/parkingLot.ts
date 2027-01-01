import {isInsidePolygon} from './geometry.ts';

/**
 * Bays on a parking lot (mapmoor#112): rows along its longest side or across, an aisle before every row, ways between the aisles, and a way
 * in from each gate. The plan of strips follows citygen (https://github.com/hxtnv/citygen, MIT, (c) hxtnv); no code of it is here.
 * Nothing leaves the outline, and every bay can be driven to from a gate. All sizes are in meters.
 */

type Point = [number, number];
/** Convex, in order */
type Quad = Point[];

export interface ParkingOptions {
	/** Any shape, in either direction, closed or not */
	outline: Point[];
	/** What stands on the lot */
	holes?: Point[][];
	/** Where cars come in, on the outline. Without any the bays are only connected with each other */
	gates?: Point[];
	kind?: 'car' | 'scooter';
	bayWidth?: number;
	bayDepth?: number;
	/** Degrees between a bay and its aisle, 30 to 90 */
	angle?: number;
	aisleWidth?: number;
	/** Length of the islands at the ends of the rows; 0 for none */
	islandLength?: number;
}

export interface ParkingBay {
	/** The middle of it */
	x: number;
	z: number;
	/** Unit direction of a vehicle that drove in nose first */
	dx: number;
	dz: number;
}

export interface ParkingLot {
	bays: ParkingBay[];
	bayWidth: number;
	bayDepth: number;
	/** The middle lines of where one drives, for both directions. They meet at their ends or on the way; the first ones start at the gates */
	aisles: {points: Point[]; width: number}[];
	/** Closed outlines */
	islands: Point[][];
}

interface Aisle {
	/** Across the lot, and along it */
	v0: number;
	v1: number;
	u0: number;
	u1: number;
	strip: number;
}

interface Link {
	/** Indices of aisles */
	from: number;
	to: number;
	u: number;
}

interface Way {
	points: Point[];
	quads: Quad[];
	aisle: number;
}

interface Row {
	/** The edge at the aisle */
	front: number;
	/** 1: the bays lie further across the lot than the aisle, -1: before it */
	sense: 1 | -1;
	strip: number;
}

/**
 * A car: building code of Taiwan (建築技術規則建築設計施工編), article 60 (2.5 x 5.5 m) and 61 (6 m before bays at more than 60 degrees,
 * 5.5 m for two directions). A scooter: guidelines of Taipei (臺北市建築物附設停車空間設計指導原則), 0.9 x 2.2 m; they ask for 1.2 m to drive,
 * the 2 m to get out of a bay are an estimate, as are the islands
 */
const Defaults = {
	car: {bayWidth: 2.5, bayDepth: 5.5, aisle: 6, slantedAisle: 5.5, islandLength: 1.2},
	scooter: {bayWidth: 0.9, bayDepth: 2.2, aisle: 2, slantedAisle: 2, islandLength: 0}
};
const MinAngle = 30;
/** From the outline to the first row */
const Margin = 0.2;
/** An island stays this far from the aisles on both sides */
const IslandInset = 0.3;
/** Places tried along a row, and where a way in may turn */
const Step = 0.25;
const MaxDetour = 20;
const Hair = 0.01;

/** Of the boxes around them, which is quick to tell */
function areApart(a: Point[], b: Point[]): boolean {
	for (const axis of [0, 1]) {
		let [lowA, highA, lowB, highB] = [Infinity, -Infinity, Infinity, -Infinity];

		for (const point of a) {
			lowA = Math.min(lowA, point[axis]);
			highA = Math.max(highA, point[axis]);
		}

		for (const point of b) {
			lowB = Math.min(lowB, point[axis]);
			highB = Math.max(highB, point[axis]);
		}

		if (highA < lowB || highB < lowA) {
			return true;
		}
	}

	return false;
}

/** Is any of the segment inside, by more than a hair? */
function cutsQuad([ax, az]: Point, [bx, bz]: Point, quad: Quad): boolean {
	let [from, to] = [0, 1];
	const turn = Math.sign((quad[1][0] - quad[0][0]) * (quad[2][1] - quad[1][1]) - (quad[1][1] - quad[0][1]) * (quad[2][0] - quad[1][0]));

	for (let i = 0; i < quad.length; i++) {
		const [[px, pz], [qx, qz]] = [quad[i], quad[(i + 1) % quad.length]];
		const length = Math.hypot(qx - px, qz - pz);
		const getDepth = (x: number, z: number): number => ((qx - px) * (z - pz) - (qz - pz) * (x - px)) / length * turn - Hair;
		const [a, b] = [getDepth(ax, az), getDepth(bx, bz)];

		if (a <= 0 && b <= 0) {
			return false;
		}

		if (a < 0) {
			from = Math.max(from, a / (a - b));
		} else if (b < 0) {
			to = Math.min(to, a / (a - b));
		}
	}

	return from < to;
}

function doOverlap(a: Quad, b: Quad): boolean {
	return !areApart(a, b) && [a, b].every(quad => quad.every((p, i) => {
		const q = quad[(i + 1) % quad.length];
		const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
		const [nx, nz] = [(q[1] - p[1]) / length, (p[0] - q[0]) / length];
		const [as, bs] = [a, b].map(list => list.map(([x, z]) => x * nx + z * nz));

		return Math.max(...as) > Math.min(...bs) + Hair && Math.max(...bs) > Math.min(...as) + Hair;
	}));
}

const getBox = (u0: number, v0: number, u1: number, v1: number): Quad => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

/** Along a line, half the width to each side */
function getStrip([ax, az]: Point, [bx, bz]: Point, width: number, more: number = 0): Quad {
	const length = Math.hypot(bx - ax, bz - az);
	const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
	const half = width / 2;

	return [
		[ax - dz * half, az + dx * half], [bx + dx * more - dz * half, bz + dz * more + dx * half],
		[bx + dx * more + dz * half, bz + dz * more - dx * half], [ax + dz * half, az - dx * half]
	];
}

function getOpen(points: Point[]): Point[] {
	return points.filter(([x, z], i) => {
		const [nextX, nextZ] = points[(i + 1) % points.length];

		return Math.hypot(nextX - x, nextZ - z) > Hair;
	});
}

export default function getParkingLot({outline, holes = [], gates = [], kind = 'car', angle = 90, ...sizes}: ParkingOptions): ParkingLot {
	const usual = Defaults[kind];
	const {
		bayWidth = usual.bayWidth, bayDepth = usual.bayDepth, islandLength = usual.islandLength,
		aisleWidth = angle > 60 ? usual.aisle : usual.slantedAisle
	} = sizes;

	if (!(angle >= MinAngle && angle <= 90 && bayWidth > 0.1 && bayDepth > 0.1 && aisleWidth > 0.1 && islandLength >= 0)) {
		throw new Error(`No parking lot has bays of ${bayWidth} x ${bayDepth} m at ${angle} degrees with aisles of ${aisleWidth} m`);
	}

	const rings = [outline, ...holes].map(getOpen).filter(({length}) => length > 2);
	let best: ParkingLot = {bays: [], bayWidth, bayDepth, aisles: [], islands: []};

	if (getOpen(outline).length < 3) {
		return best;
	}

	// Along the longest side, or square to it
	const sides = rings[0].map((a, i) => ({a, b: rings[0][(i + 1) % rings[0].length]}));
	const getLength = ({a, b}: {a: Point; b: Point}): number => Math.hypot(b[0] - a[0], b[1] - a[1]);
	const longest = sides.reduce((most, side) => getLength(side) > getLength(most) + Hair ? side : most);
	const [dx, dz] = [(longest.b[0] - longest.a[0]) / getLength(longest), (longest.b[1] - longest.a[1]) / getLength(longest)];

	for (const [ux, uz] of [[dx, dz], [-dz, dx]]) {
		const [ox, oz] = longest.a;
		const toLocal = ([x, z]: Point): Point => [(x - ox) * ux + (z - oz) * uz, (z - oz) * ux - (x - ox) * uz];
		const toWorld = ([u, v]: Point): Point => [ox + ux * u - uz * v, oz + uz * u + ux * v];
		const local = rings.map(ring => ring.map(toLocal));
		const across = local[0].map(([, v]) => v);
		const [low, high] = [Math.min(...across) + Margin, Math.max(...across) - Margin];

		for (const startsWithRow of [true, false]) {
			for (const share of [0.5, 0, 1]) {
				const plan = getPlan(local, gates.map(toLocal), low, high, startsWithRow, share);

				if (plan && plan.bays.length > best.bays.length) {
					best = {
						...best,
						bays: plan.bays.map(({at, direction: [du, dv]}) => {
							const [x, z] = toWorld(at);

							return {x, z, dx: ux * du - uz * dv, dz: uz * du + ux * dv};
						}),
						aisles: plan.lines.map(line => ({points: line.map(toWorld), width: aisleWidth})),
						islands: plan.islands.map(quad => [...quad, quad[0]].map(toWorld))
					};
				}
			}
		}
	}

	return best;

	/** `share`: of what is left over across the lot, how much lies before the first row */
	function getPlan(local: Point[][], ways: Point[], low: number, high: number, startsWithRow: boolean, share: number): {
		bays: {at: Point; direction: Point}[]; lines: Point[][]; islands: Quad[];
	} | null {
		const [sine, cosine] = [Math.sin(angle * Math.PI / 180), angle === 90 ? 0 : Math.cos(angle * Math.PI / 180)];
		const rowDepth = bayDepth * sine + bayWidth * cosine;
		const pitch = bayWidth / sine;
		/** Of a bay along its row */
		const reach = bayWidth * sine + bayDepth * cosine;
		const edges = local.flatMap(ring => ring.map((a, i): [Point, Point] => [a, ring[(i + 1) % ring.length]]));
		const isInside = ([u, v]: Point): boolean => local.filter(ring => isInsidePolygon(u, v, ring)).length === 1 && isInsidePolygon(u, v, local[0]);
		const isFree = (quad: Quad): boolean => isInside([quad.reduce((sum, [u]) => sum + u, 0) / quad.length, quad.reduce((sum, [, v]) => sum + v, 0) / quad.length]) &&
			!edges.some(edge => !areApart(edge, quad) && cutsQuad(edge[0], edge[1], quad));
		const bands: [number, number][] = [];
		const rows: Row[] = [];
		let v = low;

		// Row, aisle, row, and the next row back to back with that one
		for (let isFirst = true; ; isFirst = false) {
			const hasRow = !isFirst || startsWithRow;
			const start = v + (hasRow ? rowDepth : 0);

			if (start + aisleWidth > high + Hair) {
				break;
			}

			const strip = bands.length;

			if (hasRow) {
				rows.push({front: start, sense: -1, strip});
			}

			bands.push([start, start + aisleWidth]);
			v = start + aisleWidth;

			if (v + rowDepth > high + Hair) {
				break;
			}

			rows.push({front: v, sense: 1, strip});
			v += rowDepth;
		}

		const shift = Math.max(0, high - v) * share;

		bands.forEach(band => {
			band[0] += shift;
			band[1] += shift;
		});
		rows.forEach(row => {
			row.front += shift;
		});

		const aisles = bands.flatMap(([v0, v1], strip) => getSpans(v0, v1).map(([u0, u1]): Aisle => ({v0, v1, u0, u1, strip})));
		const links = bands.slice(1).flatMap(([, v1], i) => getSpans(bands[i][0], v1).flatMap(([u0, u1]): Link[] => {
			const find = (strip: number): number => aisles.findIndex(aisle => aisle.strip === strip && aisle.u0 < u0 + Hair && aisle.u1 > u1 - Hair);
			const [from, to] = [find(i), find(i + 1)];
			const first = {from, to, u: u0 + aisleWidth / 2};

			// Round both ends, where more than a few bays lie between
			return from < 0 || to < 0 ? [] : u1 - u0 > aisleWidth * 2 + pitch * 4 ? [first, {from, to, u: u1 - aisleWidth / 2}] : [first];
		}));
		const entries = ways.map(gate => getEntry(gate, aisles, links)).filter(way => way);
		const reached = getReached(aisles, links, entries.map(({aisle}) => aisle));

		if (ways.length > 0 && entries.length === 0) {
			return null;
		}

		const getCross = ({from, to, u}: Link, more: number): Quad =>
			getBox(u - aisleWidth / 2 - more, aisles[from].v1, u + aisleWidth / 2 + more, aisles[to].v0);
		const groups = reached.map(group => fill(group)).sort((a, b) => b.bays.length - a.bays.length);

		// Without a gate nobody gets from one part to the other
		return ways.length > 0 ? {bays: groups.flatMap(({bays}) => bays), lines: groups.flatMap(({lines}) => lines), islands: groups.flatMap(({islands}) => islands)} :
			groups[0] ?? null;

		/** Where a band across the lot is free, from end to end, if an aisle fits in */
		function getSpans(v0: number, v1: number): [number, number][] {
			const blocked = edges.flatMap(([[au, av], [bu, bv]]): [number, number][] => {
				const [from, to] = [v0 + Hair, v1 - Hair];

				if (Math.max(av, bv) <= from || Math.min(av, bv) >= to) {
					return [];
				}

				const at = (place: number): number => av === bv ? au : au + (bu - au) * Math.min(1, Math.max(0, (place - av) / (bv - av)));
				const ends = av === bv ? [au, bu] : [at(from), at(to)];

				return [[Math.min(...ends), Math.max(...ends)]];
			}).sort((a, b) => a[0] - b[0]);
			const spans: [number, number][] = [];
			let end = -Infinity;

			for (const [from, to] of blocked) {
				if (from - end >= aisleWidth && end > -Infinity && isInside([(from + end) / 2, (v0 + v1) / 2])) {
					spans.push([end, from]);
				}

				end = Math.max(end, to);
			}

			return spans;
		}

		/** From a gate straight in until it meets an aisle, or round one corner */
		function getEntry(gate: Point, all: Aisle[], between: Link[]): Way | null {
			const getFoot = ([[au, av], [bu, bv]]: [Point, Point]): Point => {
				const [du, dv] = [bu - au, bv - av];
				const t = Math.min(1, Math.max(0, ((gate[0] - au) * du + (gate[1] - av) * dv) / (du * du + dv * dv)));

				return [au + du * t, av + dv * t];
			};
			const getGap = (edge: [Point, Point]): number => Math.hypot(getFoot(edge)[0] - gate[0], getFoot(edge)[1] - gate[1]);
			const edge = edges.slice(0, local[0].length).reduce((near, other) => getGap(other) < getGap(near) ? other : near);
			const length = Math.hypot(edge[1][0] - edge[0][0], edge[1][1] - edge[0][1]);
			const [tu, tv] = [(edge[1][0] - edge[0][0]) / length, (edge[1][1] - edge[0][1]) / length];
			const foot = getFoot(edge);
			const inward: Point = isInside([foot[0] - tv * 0.05, foot[1] + tu * 0.05]) ? [-tv, tu] : [tv, -tu];
			const middles = [
				...all.map(({u0, u1, v0, v1}, aisle) => ({a: <Point>[u0, (v0 + v1) / 2], b: <Point>[u1, (v0 + v1) / 2], aisle})),
				...between.map(({from, to, u}) => ({a: <Point>[u, (all[from].v0 + all[from].v1) / 2], b: <Point>[u, (all[to].v0 + all[to].v1) / 2], aisle: from}))
			];
			/** To the first middle line that way */
			const meet = ([u, v]: Point, [du, dv]: Point): {point: Point; aisle: number} | null => middles.flatMap(({a, b, aisle}) => {
				const [eu, ev] = [b[0] - a[0], b[1] - a[1]];
				const slope = du * ev - dv * eu;
				const t = ((a[0] - u) * ev - (a[1] - v) * eu) / slope;
				const s = ((a[0] - u) * dv - (a[1] - v) * du) / slope;

				return Math.abs(slope) > 0.2 * Math.hypot(eu, ev) && t > Hair && s >= 0 && s <= 1 ? [{point: <Point>[u + du * t, v + dv * t], aisle, t}] : [];
			}).sort((p, q) => p.t - q.t)[0] ?? null;

			// A gate beside a corner: the way in lies a little further from it
			for (const aside of [0, 0.25, -0.25, 0.5, -0.5].map(part => part * aisleWidth)) {
				const start: Point = [foot[0] + tu * aside, foot[1] + tv * aside];
				const straight = meet(start, inward);

				if (straight && isFree(getStrip(start, straight.point, aisleWidth))) {
					return {points: [start, straight.point], quads: [getStrip(start, straight.point, aisleWidth)], aisle: straight.aisle};
				}

				for (let depth = aisleWidth / 2 + Margin; depth < MaxDetour; depth += Step) {
					const corner: Point = [start[0] + inward[0] * depth, start[1] + inward[1] * depth];
					const first = getStrip(start, corner, aisleWidth, aisleWidth / 2);

					if (!isFree(first)) {
						break;
					}

					for (const way of <Point[]>[[0, 1], [0, -1], [1, 0], [-1, 0]]) {
						const end = meet(corner, way);

						if (end && isFree(getStrip(corner, end.point, aisleWidth))) {
							return {points: [start, corner, end.point], quads: [first, getStrip(corner, end.point, aisleWidth)], aisle: end.aisle};
						}
					}
				}
			}

			return null;
		}

		/** Aisles that hang together. With gates, only those one can get to from one */
		function getReached(all: Aisle[], between: Link[], starts: number[]): number[][] {
			const seen = new Set<number>();
			const wanted = ways.length > 0 ? starts : all.map((_, i) => i);

			return wanted.flatMap(start => {
				if (seen.has(start)) {
					return [];
				}

				const group = new Set([start]);

				// Grows while it is read
				for (const aisle of group) {
					seen.add(aisle);
					between.forEach(({from, to}) => {
						if (from === aisle || to === aisle) {
							group.add(from === aisle ? to : from);
						}
					});
				}

				return [Array.from(group)];
			});
		}

		function fill(group: number[]): {bays: {at: Point; direction: Point}[]; lines: Point[][]; islands: Quad[]} {
			const bays: {at: Point; direction: Point; quad: Quad; strip: number}[] = [];
			const own = links.filter(({from}) => group.includes(from));
			const taken = [...own.map(link => getCross(link, islandLength)), ...entries.flatMap(({quads}) => quads)];

			for (const index of group) {
				const {u0, u1, strip} = aisles[index];
				// One drives up one aisle and down the next, and slanted bays lean the way one drives
				const lean = strip % 2 === 0 ? 1 : -1;

				for (const {front, sense} of rows.filter(row => row.strip === strip)) {
					const direction: Point = [cosine * lean, sine * sense];
					const getQuad = ([u, w]: Point): Quad => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]): Point => [
						u + direction[0] * a * bayDepth / 2 - direction[1] * b * bayWidth / 2, w + direction[1] * a * bayDepth / 2 + direction[0] * b * bayWidth / 2
					]);

					for (let u = u0; u + bayWidth * sine <= u1 + Hair;) {
						const at: Point = [u + reach / 2 - (lean < 0 ? reach - bayWidth * sine : 0), front + sense * rowDepth / 2];
						const quad = getQuad(at);

						if (isFree(quad) && !taken.some(other => doOverlap(other, quad))) {
							bays.push({at, direction, quad, strip});
							u += pitch;
						} else {
							u += Step;
						}
					}
				}
			}

			// Ways that lead nowhere are not built
			const kept = new Set(group);
			const getLinks = (aisle: number): Link[] => own.filter(({from, to}) => (from === aisle || to === aisle) && kept.has(from) && kept.has(to));
			const isIdle = (aisle: number): boolean => !bays.some(({strip, at: [u]}) => strip === aisles[aisle].strip && u > aisles[aisle].u0 - reach && u < aisles[aisle].u1 + reach) &&
				!entries.some(entry => entry.aisle === aisle) && new Set(getLinks(aisle).map(({from, to}) => from === aisle ? to : from)).size < 2;

			for (let idle = group.find(isIdle); idle !== undefined; idle = group.find(aisle => kept.has(aisle) && isIdle(aisle))) {
				kept.delete(idle);
			}

			const crossings = own.filter(({from, to}) => kept.has(from) && kept.has(to));
			const middle = ({v0, v1}: Aisle): number => (v0 + v1) / 2;
			const lines: Point[][] = [
				...entries.filter(({aisle}) => kept.has(aisle)).map(({points}) => points),
				...Array.from(kept).map((index): Point[] => {
					const aisle = aisles[index];
					// As far as somebody has to go
					const stops = [
						...bays.filter(({strip, at: [u]}) => strip === aisle.strip && u > aisle.u0 && u < aisle.u1).map(({at: [u]}) => u),
						...crossings.filter(({from, to}) => from === index || to === index).map(({u}) => u),
						...entries.map(({points}) => points[points.length - 1]).filter(([, w]) => Math.abs(w - middle(aisle)) < Hair).map(([u]) => u)
							.filter(u => u >= aisle.u0 && u <= aisle.u1)
					];

					return [[Math.min(...stops), middle(aisle)], [Math.max(...stops), middle(aisle)]];
				}).filter(([[a], [b]]) => b - a > Hair),
				...crossings.map(({from, to, u}): Point[] => [[u, middle(aisles[from])], [u, middle(aisles[to])]])
			];
			const islands = islandLength === 0 ? [] : crossings.flatMap(({from, to, u}) => [-1, 1].map(side => {
				const edge = u + side * aisleWidth / 2;

				return getBox(Math.min(edge, edge + side * islandLength), aisles[from].v1 + IslandInset, Math.max(edge, edge + side * islandLength), aisles[to].v0 - IslandInset);
			})).filter((quad, i, all) => isFree(quad) && !entries.some(({quads}) => quads.some(other => doOverlap(other, quad))) &&
				!all.slice(0, i).some(other => doOverlap(other, quad)) &&
				!crossings.some(link => doOverlap(getCross(link, 0), quad)) &&
				// At the end of a row, not alone somewhere
				bays.some(bay => doOverlap(bay.quad, quad.map(([p, q]): Point => [p + (p > (quad[0][0] + quad[1][0]) / 2 ? 1 : -1) * bayWidth, q]))));

			return {bays, lines, islands};
		}
	}
}
