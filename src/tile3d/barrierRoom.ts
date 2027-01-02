import type VectorArea from '../vector/features/VectorArea.ts';
import type VectorPolyline from '../vector/features/VectorPolyline.ts';
import {DefaultBarrierGaps, getGaps, getMeeting, getSpan, getStretches, Index, isBarrier, unite, type Interval, type Point, type Stretch} from './barrierGaps.ts';
import getChains, {type Chain, getLength, getWay} from './barriers/chains.ts';
import getOffsets, {type Pin, type Sample} from './barriers/offsets.ts';
import Surroundings from './barriers/surroundings.ts';
import {getArea, getPieces, intersect, unite as uniteAreas} from './taiwan/polygons.ts';
import {straighten as simplify} from './taiwan/sidewalks.ts';
import {TileSize} from './tileGrid.ts';

// Walls, fences and hedges keep off the roads beside them (#195). On the map both are lines, and how wide a road is was mostly guessed from
// its class: so many a wall stood at the very edge of the asphalt, or on it. Here the line goes aside, away from the road, before anything is
// built of it. Where a way goes through a barrier is not asked: that is a gate (`barrierGaps.ts`). The rules: docs/geometry.md. Meters

export interface BarrierRoomRules {
	/** From the edge of the asphalt to the face of the barrier */
	room: number;
	/** A barrier goes no farther aside than this */
	most: number;
	/** Meters aside for each meter along, where it leaves its line and comes back to it */
	bend: number;
	/** A wall with too little room even so gets thinner, down to this */
	thinnest: number;
	/** What is left of a barrier that stays on a road in places, and is shorter than this, is not built */
	leastPiece: number;
	/** Degrees between both. A road within this runs along the barrier, any other only meets it */
	sameWay: number;
	/** Degrees. A bend of the barrier sharper than this is a corner: each side of it goes aside on its own, and they meet in a new corner */
	corner: number;
	/** What is paved at the corners of junctions on top of the roads (`shape.corners` of the road surface): closed outlines, meters */
	roadCorners: Point[][];
	/** Of the ways that are bridges on the map (`bridges`), those that lie on the ground all the same */
	isLowBridge: (line: VectorPolyline) => boolean;
	/** False for a barrier that has to stay where it is */
	isMovable: (line: VectorPolyline) => boolean;
}

export const DefaultBarrierRoom: BarrierRoomRules = {
	room: 1, most: 4.5, bend: 0.1, thinnest: 0.2, leastPiece: 1, sameWay: 45, corner: 30, roadCorners: [], isLowBridge: () => false, isMovable: () => true
};

export interface BarrierRoomReport {
	/** Meters of barrier on this tile that went aside, that got thinner, and that are not built since they would stand on a road */
	moved: number;
	thinned: number;
	gone: number;
	/** Stretches that would have to go farther aside than `most`: the OSM way, how long, how far, and where they begin, all in meters */
	over: {way: number | null; length: number; wanted: number; at: Point}[];
	/** All barriers of the map as they stand now, for what else has to keep clear of them. Map units */
	barriers: VectorPolyline[];
}

export interface BarrierRoom {
	polylines: VectorPolyline[];
	/** Between the road and a barrier that went aside: outlines with their holes, meters */
	ground: {outer: Point[]; holes: Point[][]}[];
	report: BarrierRoomReport;
}

/** How often a barrier asks what is beside it */
const Step = 1;
/**
 * Both tiles see what is within 8.8 m of the edge between them. What a barrier does where it goes over that edge is settled by no more than
 * this to both sides along it
 */
const Shared = 7;
/** Half of a fence, which is drawn as a sheet */
const HalfFence = 0.05;
const UsualWall = 0.8;
/** Points may go that are no farther than this from the line without them */
const Flat = 0.02;
/** Less aside than this is none */
const Least = 0.005;
/** The ground beside the road goes on for so much below it */
const UnderRoad = 0.3;
/** A wall gets thinner only where it misses more than this */
const LeastMissing = 0.05;
/** Between two thin stretches of a wall it does not get thick again for less than this */
const ThinJoint = 10;
/** A corner at a junction is cut off this far from the round edge of the road at least, and by no more than `MostCut` along both sides */
const CornerRoom = 0.3;
const MostCut = 8;
const FineStep = 0.5;

/** One place along a barrier, on its line as mapped */
interface Place extends Sample {
	p: Point;
	u: Point;
	/** To the left of u; offsets count along it */
	n: Point;
	half: number;
	isFence: boolean;
	piece: number;
	isVertex: boolean;
	isPinned: boolean;
	offset: number;
	width: number;
}

/** A point of a barrier after it went aside. Owner and width are those of the piece that starts here */
interface Spot {
	p: Point;
	piece: number;
	/** Null: as before */
	width: number | null;
	isKept: boolean;
}

const add = ([x, z]: Point, [dx, dz]: Point, by: number): Point => [x + dx * by, z + dz * by];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1];
const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const mix = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const getStarts = (points: Point[]): number[] => points.reduce<number[]>((all, p, i) => [...all, i === 0 ? 0 : all[i - 1] + getLength(points[i - 1], p)], []);

/** The place so far along the points, and the number of the piece it is on */
function walk(points: Point[], starts: number[], place: number): {p: Point; piece: number} {
	const after = starts.findIndex((start, i) => i > 0 && start >= place);
	const i = after < 0 ? points.length - 1 : after;

	return {piece: i - 1, p: mix(points[i - 1], points[i], Math.min(1, (place - starts[i - 1]) / (starts[i] - starts[i - 1] || 1)))};
}

/** Where two lines meet that went aside from one point, by a along m and by b along n */
function getCorner(p: Point, m: Point, a: number, n: Point, b: number): Point | null {
	const cross = m[0] * n[1] - m[1] * n[0];

	return Math.abs(cross) < 0.2 ? null : [p[0] + (a * n[1] - b * m[1]) / cross, p[1] + (b * m[0] - a * n[0]) / cross];
}

/** Without the points that a straight line may do without; those that are kept stay */
function straighten(spots: Spot[]): Spot[] {
	const out: Spot[] = [];
	const cut = (from: number, to: number): void => {
		const [a, b] = [spots[from].p, spots[to].p];
		const length = getLength(a, b) || 1;
		let [far, at] = [Flat, -1];

		for (let i = from + 1; i < to; i++) {
			const off = Math.abs((spots[i].p[0] - a[0]) * (b[1] - a[1]) - (spots[i].p[1] - a[1]) * (b[0] - a[0])) / length;

			if (spots[i].isKept || off > far) {
				[far, at] = [spots[i].isKept ? Infinity : off, i];
			}
		}

		if (at > 0) {
			cut(from, at);
			cut(at, to);
		} else {
			out.push(spots[from]);
		}
	};

	if (spots.length < 3) {
		return spots;
	}

	cut(0, spots.length - 1);

	return [...out, spots[spots.length - 1]];
}

/** What a tile knows while its barriers go aside */
class Mover {
	private readonly reach: number;
	private readonly ground: Point[][] = [];
	private readonly report: BarrierRoomReport = {moved: 0, thinned: 0, gone: 0, over: [], barriers: []};

	public constructor(
		private readonly lines: VectorPolyline[], private readonly rules: BarrierRoomRules, private readonly around: Surroundings,
		private readonly ways: Index, private readonly size: number
	) {
		this.reach = rules.most + rules.room + 1;
	}

	private getHalf(piece: Chain['owners'][0]): {half: number; isFence: boolean} {
		const {descriptor} = this.lines[piece.line];
		const isFence = descriptor.type === 'fence';

		return {isFence, half: isFence ? HalfFence : (descriptor.width ?? UsualWall) / 2};
	}

	private isInTile([x, z]: Point): boolean {
		return x >= 0 && z >= 0 && x <= this.size && z <= this.size;
	}

	/** What roads, houses and water say at each of the places, which are in order along one barrier */
	private ask(places: Place[], meetings: {way: number; at: number}[]): void {
		const {room, sameWay} = this.rules;
		const most = Math.sin(sameWay * Math.PI / 180);
		// A road goes along a barrier on one side of it, even where the lines of the map sway over each other
		const tracks: {way: number; last: number; span: Interval; sum: number; spans: [number, Interval][]}[] = [];

		places.forEach((place, i) => {
			const {p, u, n, half} = place;
			const ways = new Map<number, Interval[]>();

			for (const {way, span} of this.around.getRoads(p, u, n, {reach: this.reach, room: room + half, most})) {
				ways.set(way, [...ways.get(way) ?? [], span]);
			}

			for (const [way, spans] of ways) {
				for (const span of unite(spans)) {
					const before = tracks.find(({way: own, last, span: [from, to]}) => own === way && last === i - 1 && from < span[1] && to > span[0]);
					const isSame = before && !meetings.some(({way: own, at}) => own === way && at > places[i - 1].at && at <= place.at);
					const track = isSame ? before : {way, last: i, span, sum: 0, spans: []};

					if (!isSame) {
						tracks.push(track);
					}

					Object.assign(track, {last: i, span, sum: track.sum + span[0] + span[1]});
					track.spans.push([i, span]);
				}
			}
		});

		for (const {sum, spans} of tracks) {
			for (const [i, [from, to]] of spans) {
				const {wanted} = places[i];

				if (sum > 0) {
					wanted[1] = Math.min(wanted[1], from);
				} else {
					wanted[0] = Math.max(wanted[0], to);
				}
			}
		}

		// What holds it back matters only where something moves it
		if (places.some(({isFree, wanted: [low, high]}) => !isFree && (low > 0 || high < 0))) {
			for (const place of places) {
				place.limits = this.around.getLimits(place.p, place.u, place.n, {reach: this.reach, half: place.half});
			}
		}
	}

	/** The chain after it went aside; null where it stays as it is */
	private move(chain: Chain): Spot[] | null {
		const {points, owners} = this.turn(chain);
		const starts = getStarts(points);
		const total = starts[starts.length - 1];
		const ways = points.slice(1).map((p, i) => getWay(points[i], p));
		const gaps = getGaps(points, starts, this.ways, chain.isClosed, {...DefaultBarrierGaps, room: 0});
		const meetings = this.getMeetings(points, starts);
		const isCorner = (i: number): boolean => dot(ways[i - 1], ways[i]) < Math.cos(this.rules.corner * Math.PI / 180);
		const at = (place: number, piece: number, isVertex = false): Place => {
			const u = ways[piece];

			return {
				at: place, piece, isVertex, isPinned: false, p: add(points[piece], u, place - starts[piece]), u, n: [-u[1], u[0]], ...this.getHalf(owners[piece]),
				isFree: gaps.some(([from, to]) => place > from && place < to), wanted: [-Infinity, Infinity], limits: [-Infinity, Infinity], offset: 0, width: 0
			};
		};
		const runs: {from: number; to: number}[] = [];

		for (let i = 1, from = 0; i < points.length; i++) {
			if (i === points.length - 1 || isCorner(i)) {
				runs.push({from, to: i});
				from = i;
			}
		}

		const isLoop = chain.isClosed && runs.length === 1 && !(dot(ways[ways.length - 1], ways[0]) < Math.cos(this.rules.corner * Math.PI / 180));
		const settled = runs.map(({from, to}) => {
			const pins = this.getPins(from, to, points, starts, ways, at, meetings);
			const places = this.getPlaces(from, to, starts, at, pins);

			this.ask(places, meetings);
			this.settle(places, pins, isLoop ? total : null);

			return places;
		});

		settled.flat().forEach((place, i, all) => this.note(place, all[i + 1], owners));

		if (settled.every(places => places.every(({offset, width, half}) => Math.abs(offset) < Least && width === half * 2))) {
			return null;
		}

		settled.forEach(places => this.pave(places));

		return this.join(settled, chain.isClosed, isLoop);
	}

	/** A closed barrier begins at a corner, if it has one */
	private turn({points, owners, isClosed}: Chain): Pick<Chain, 'points' | 'owners'> {
		if (isClosed) {
			const ways = points.slice(1).map((p, i) => getWay(points[i], p));
			const from = ways.findIndex((way, i) => dot(ways[(i || ways.length) - 1], way) < Math.cos(this.rules.corner * Math.PI / 180));

			if (from > 0) {
				return {points: [...points.slice(from), ...points.slice(1, from + 1)], owners: [...owners.slice(from), ...owners.slice(0, from)]};
			}
		}

		return {points, owners};
	}

	private getMeetings(points: Point[], starts: number[]): {way: number; at: number}[] {
		const least = Math.sin(DefaultBarrierGaps.leastCrossing * Math.PI / 180);

		return points.slice(1).flatMap((b, i) => Array.from(this.ways.find(points[i], b)).flatMap(stretch => {
			const at = getMeeting(points[i], b, starts[i + 1] - starts[i], stretch, least);

			return at === null ? [] : [{way: stretch.way, at: starts[i] + at}];
		}));
	}

	/** Where the barrier goes over the edge of the tile, with an offset that the tile next door finds as well */
	private getPins(
		from: number, to: number, points: Point[], starts: number[], ways: Point[], at: (place: number, piece: number) => Place, meetings: {way: number; at: number}[]
	): Pin[] {
		const pins: Pin[] = [];
		const getPiece = (place: number): number => {
			const i = starts.findIndex((start, k) => k > from && start >= place);

			return Math.min(to, i < 0 ? to : i) - 1;
		};

		for (let i = from; i < to; i++) {
			for (const [k, edge] of [[0, 0], [0, this.size], [1, 0], [1, this.size]]) {
				const [a, b] = [points[i][k] - edge, points[i + 1][k] - edge];

				if (a * b > 0 || a === b || b === 0 && i < to - 1) {
					continue;
				}

				const middle = starts[i] + (starts[i + 1] - starts[i]) * a / (a - b);

				if (!this.isInTile(mix(points[i], points[i + 1], a / (a - b)).map((v, j) => j === k ? edge : v) as Point)) {
					continue;
				}

				const places = Array.from({length: 2 * Shared + 1}, (_, j) => middle + (j - Shared))
					.filter(place => place === middle || place >= starts[from] && place <= starts[to])
					.map(place => at(place, place === middle ? i : getPiece(place)));

				this.ask(places, meetings);

				const steep = this.rules.most / Shared;
				const offset = getOffsets(places, {most: this.rules.most, bend: steep, yieldBend: steep})[places.findIndex(({at: place}) => place === middle)];
				// Aside it meets the edge a little farther on
				const along = ways[i][k] === 0 ? 0 : -offset * [-ways[i][1], ways[i][0]][k] / ways[i][k];
				const met = Math.min(starts[to], Math.max(starts[from], middle + Math.min(Shared, Math.max(-Shared, along))));

				pins.push({from: Math.min(middle, met), to: Math.max(middle, met), offset});
			}
		}

		return pins;
	}

	private getPlaces(from: number, to: number, starts: number[], at: (place: number, piece: number, isVertex?: boolean) => Place, pins: Pin[]): Place[] {
		const places: Place[] = [];

		for (let i = from; i < to; i++) {
			const [start, end] = [starts[i], starts[i + 1]];
			const count = Math.ceil((end - start) / Step);
			const own = [
				...Array.from({length: count - 1}, (_, k) => start + (end - start) * (k + 1) / count),
				...pins.flatMap(({from: first, to: last}) => [first, last]).filter(place => place > start && place < end)
			].sort((a, b) => a - b);

			places.push(at(start, i, true), ...own.map(place => at(place, i)), at(end, i, true));
		}

		for (const place of places) {
			place.isPinned = pins.some(pin => place.at >= pin.from && place.at <= pin.to);
		}

		return places;
	}

	private settle(places: Place[], pins: Pin[], loop: number | null): void {
		const {most, bend, thinnest} = this.rules;
		const offsets = getOffsets(places, {most, bend, yieldBend: most / Shared}, pins, loop);

		places.forEach((place, i) => {
			const {wanted: [low, high], half, isFence, isFree} = place;
			const offset = Math.abs(offsets[i]) < Least ? 0 : offsets[i];
			// What is missing of the room on either side
			const [left, right] = isFree ? [0, 0] : [Math.max(0, low - offset), Math.max(0, offset - high)];
			const missing = left + right;

			place.offset = offset;
			place.width = half * 2;

			if (!isFence && missing > LeastMissing && half * 2 > thinnest) {
				place.width = Math.max(thinnest, half * 2 - missing);
				// Its back stays where it is, and the face goes away from the road
				place.offset += (half * 2 - place.width) / 2 * (left - right) / missing;
			}
		});

		// One thickness for each stretch
		for (let i = 0; i < places.length; i++) {
			let end = i;

			if (places[i].width === places[i].half * 2) {
				continue;
			}

			for (let k = i + 1; k < places.length && places[k].half === places[i].half && places[k].at - places[end].at < ThinJoint; k++) {
				end = places[k].width < places[k].half * 2 ? k : end;
			}

			const width = Math.min(...places.slice(i, end + 1).map(place => place.width));

			places.slice(i, end + 1).forEach(place => place.width = width);
			i = end;
		}
	}

	private note({offset, width, half, at, p, piece, isFree, wanted: [low, high]}: Place, next: Place | undefined, owners: Chain['owners']): void {
		if (!next || next.piece !== piece || !this.isInTile(p)) {
			return;
		}

		const length = next.at - at;
		const wanted = isFree || low > high ? 0 : Math.max(0, low, -high);
		const way = this.lines[owners[piece].line].osmReference?.id ?? null;
		const {report} = this;
		const last = report.over[report.over.length - 1];

		report.moved += Math.abs(offset) >= Least ? length : 0;
		report.thinned += width < half * 2 ? length : 0;

		if (wanted > this.rules.most) {
			if (last?.way === way && getLength(last.at, p) < last.length + 2) {
				Object.assign(last, {length: last.length + length, wanted: Math.max(last.wanted, wanted)});
			} else {
				report.over.push({way, length, wanted, at: p});
			}
		}
	}

	/** The ground between the road and what went aside */
	private pave(places: Place[]): void {
		const {room} = this.rules;
		const strip: [Point, Point][] = [];

		for (const {offset, wanted: [low, high], p, n, half} of [...places, {...places[0], offset: 0}]) {
			const edge = offset > 0 ? low - room - half - UnderRoad : high + room + half + UnderRoad;

			if (Math.abs(offset) >= Least && Number.isFinite(edge) && (offset - edge) * offset > 0) {
				strip.push([add(p, n, edge), add(p, n, offset)]);
				continue;
			}

			if (strip.length > 1) {
				this.ground.push([...simplify(strip.map(([edge]) => edge), Flat), ...simplify(strip.map(([, line]) => line), Flat).reverse()]);
			}

			strip.length = 0;
		}
	}

	/** The same between the edges of two roads that meet at a corner of the barrier, and its new corner */
	private paveCorner(before: Place, after: Place, corner: Point): void {
		const {room} = this.rules;
		const [a, b] = [before, after].map(({offset, wanted: [low, high], half}) => offset === 0 ? NaN :
			offset > 0 ? low - room - half - UnderRoad : high + room + half + UnderRoad);
		const outer = Number.isFinite(a) && Number.isFinite(b) ? getCorner(before.p, before.n, a, after.n, b) : null;

		if (outer && getLength(outer, before.p) < this.reach * 2) {
			this.ground.push([corner, add(before.p, before.n, a), outer, add(after.p, after.n, b)]);
		}
	}

	private join(runs: Place[][], isClosed: boolean, isLoop: boolean): Spot[] {
		const toSpot = ({p, n, offset, piece, width, half, isVertex, isPinned}: Place): Spot => ({
			p: add(p, n, offset), piece, width: width < half * 2 ? width : null, isKept: isPinned || isVertex && Math.abs(offset) < Least
		});
		const parts = runs.map(places => places.flatMap((place, i): Spot[] => {
			const next = places[i + 1];
			const before = places[i - 1];

			// The bends within a stretch are there twice, once for each side
			if (next?.isVertex && place.isVertex && next.piece !== place.piece) {
				const both: Point = [place.n[0] + next.n[0], place.n[1] + next.n[1]];

				return [{...toSpot(next), p: add(place.p, both, (place.offset + next.offset) / 2 / (1 + dot(place.n, next.n)))}];
			}

			return before?.isVertex && place.isVertex && before.piece !== place.piece ? [] : [toSpot(place)];
		}));
		const meet = (i: number, k: number): void => {
			const [before, after] = [runs[i][runs[i].length - 1], runs[k][0]];
			const corner = getCorner(before.p, before.n, before.offset, after.n, after.offset);

			if (corner && getLength(corner, before.p) < 3 * this.rules.most) {
				// What lies beyond the new corner goes
				while (parts[i].length > 1 && dot(minus(parts[i][parts[i].length - 1].p, corner), before.u) > -Flat) {
					parts[i].pop();
				}

				while (parts[k].length > 1 && dot(minus(parts[k][0].p, corner), after.u) < Flat) {
					parts[k].shift();
				}

				parts[i].push({...toSpot(before), p: corner, isKept: true});
				parts[k].unshift({...toSpot(after), p: corner, isKept: true});
				this.paveCorner(before, after, corner);
			}
		};

		for (let i = 1; i < parts.length; i++) {
			meet(i - 1, i);
		}

		if (isClosed && !isLoop && parts.length > 1) {
			meet(parts.length - 1, 0);
		}

		const spots = parts.flat();

		spots.forEach((spot, i) => spot.isKept ||= i === 0 || i === spots.length - 1 || spot.piece !== spots[i - 1].piece || spot.width !== spots[i - 1].width);

		return straighten(spots);
	}

	/** Where the edge of the road goes round the corner of a junction, the corner of a wall behind it is cut off */
	private cutCorners(spots: Spot[], halves: number[]): Spot[] {
		const points = spots.map(({p}) => p);
		const starts = getStarts(points);
		const total = starts[starts.length - 1];
		const out: Spot[] = [];
		let done = 0;

		for (let i = 1; i < points.length - 1; i++) {
			const half = halves[spots[i].piece];

			if (starts[i] <= done || this.around.getCornerDistance(points[i], 2) >= half) {
				continue;
			}

			for (let by = 0.5; by <= MostCut && starts[i] - by > done && starts[i] + by < total; by += 0.5) {
				const [from, to] = [-by, by].map(aside => walk(points, starts, starts[i] + aside));
				const isClear = Array.from({length: 9}, (_, k) => mix(from.p, to.p, k / 8))
					.every(p => this.around.getCornerDistance(p, 2) >= half + CornerRoom - 0.01);

				if (isClear) {
					if (!this.around.isThroughHouse(from.p, to.p)) {
						out.push(...spots.slice(out.length === 0 ? 0 : spots.findIndex((_, k) => starts[k] > done)).filter((_, k, rest) =>
							starts[spots.length - rest.length + k] < starts[i] - by), {...spots[from.piece], p: from.p, isKept: true}, {...spots[to.piece], p: to.p, isKept: true});
						this.ground.push([from.p, points[i], to.p]);
						done = starts[i] + by;
					}

					break;
				}
			}
		}

		return out.length === 0 ? spots : [...out, ...spots.filter((_, i) => starts[i] > done)];
	}

	/** An end that stood against another barrier goes on to where that is now, or ends there */
	private attach(spots: Spot[], isLast: boolean, host: Spot[]): void {
		const order = isLast ? spots : spots.reverse();
		const [end, before] = [order[order.length - 1].p, order[order.length - 2].p];
		const u = getWay(before, end);
		let best: {along: number; p: Point} | null = null;

		for (let i = 1; i < host.length; i++) {
			const [a, b] = [host[i - 1].p, host[i].p];
			const [dx, dz] = minus(b, a);
			const cross = u[0] * dz - u[1] * dx;

			if (Math.abs(cross) > 0.2 * Math.hypot(dx, dz)) {
				const along = ((a[0] - end[0]) * dz - (a[1] - end[1]) * dx) / cross;
				const share = ((a[0] - end[0]) * u[1] - (a[1] - end[1]) * u[0]) / cross;

				if (share > -0.01 && share < 1.01 && Math.abs(along) < 2 * this.rules.most && (!best || Math.abs(along) < Math.abs(best.along))) {
					best = {along, p: add(end, u, along)};
				}
			}
		}

		if (best && Math.abs(best.along) > Flat) {
			while (order.length > 2 && dot(minus(order[order.length - 2].p, best.p), u) > -Flat) {
				order.splice(-2, 1);
			}

			if (dot(minus(order[order.length - 2].p, best.p), u) < 0) {
				order[order.length - 1] = {...order[order.length - 1], p: best.p};
			}
		}

		if (!isLast) {
			spots.reverse();
		}
	}

	public run(chains: Chain[]): {lines: Map<number, {points: Point[]; width: number | null}[]>; ground: BarrierRoom['ground']; report: BarrierRoomReport} {
		const moved = chains.map(chain => {
			const own = this.turn(chain);
			const before = own.points.map((p, i): Spot => ({p, piece: Math.min(i, own.owners.length - 1), width: null, isKept: true}));
			const aside = this.move(chain) ?? before;
			const spots = this.cutCorners(aside, own.owners.map(piece => this.getHalf(piece).half));

			return {spots, own, isClosed: chain.isClosed, isChanged: spots !== before};
		});

		// Ends against the side of another one
		for (const chain of moved.filter(({isClosed}) => !isClosed)) {
			const {points} = chain.own;

			for (const isLast of [false, true]) {
				const end = isLast ? points[points.length - 1] : points[0];
				const host = moved.find(({isChanged, own}) => isChanged && own.points.slice(1).some((b, i) => {
					const a = own.points[i];
					const t = Math.min(1, Math.max(0, dot(minus(end, a), minus(b, a)) / getLength(a, b) ** 2));

					return !(own === chain.own && (i === 0 || i === own.owners.length - 1)) && getLength(mix(a, b, t), end) < 0.3;
				}));

				if (host) {
					const was = chain.spots.map(({p}) => p);

					chain.spots = [...chain.spots];
					this.attach(chain.spots, isLast, host === chain ? [...chain.spots] : host.spots);
					chain.isChanged ||= chain.spots.length !== was.length || chain.spots.some(({p}, i) => p !== was[i]);
				}
			}
		}

		const lines = new Map<number, {points: Point[]; width: number | null}[]>();

		for (const {spots, own: {owners}} of moved.filter(({isChanged}) => isChanged)) {
			for (let i = 0; i < spots.length - 1;) {
				const {line, isBack} = owners[spots[i].piece];
				let end = i + 1;

				while (end < spots.length - 1 && owners[spots[end].piece].line === line && spots[end].width === spots[i].width) {
					end++;
				}

				const points = spots.slice(i, end + 1).map(({p}) => p).filter((p, k, all) => k === 0 || getLength(p, all[k - 1]) > 0.001);

				if (points.length > 1) {
					lines.set(line, [...lines.get(line) ?? [], {points: isBack ? points.reverse() : points, width: spots[i].width}]);
				} else if (!lines.has(line)) {
					lines.set(line, []);
				}

				i = end;
			}
		}

		const {size} = this;
		const ground = this.ground.length === 0 ? [] : getPieces(intersect(uniteAreas(...this.ground.map(outline => getArea([outline]))), getArea([[[0, 0], [size, 0], [size, size], [0, size]]])));

		return {lines, ground, report: this.report};
	}

	/** What may stand of a barrier that has its gaps already: not on a road, and only on this tile, since the next one goes on from its edge */
	public trim(line: VectorPolyline, scale: number): VectorPolyline[] {
		const half = line.descriptor.type === 'fence' ? 0 : (line.descriptor.width ?? UsualWall) / 2 - 0.002;
		const points = line.nodes.map(({x, y}): Point => [x / scale, y / scale]);
		const starts = getStarts(points);
		const total = starts[starts.length - 1];
		const at = (place: number): Point => walk(points, starts, place).p;
		const isOn = (place: number): boolean => this.around.isOnRoad(at(place), half);
		const isNear = points.slice(1).map((b, i) => this.around.hasRoadAt(points[i], b, half));
		const find = (off: number, on: number): number => {
			for (let i = 0; i < 7; i++) {
				const middle = (off + on) / 2;

				[off, on] = isOn(middle) ? [off, middle] : [middle, on];
			}

			return off;
		};
		const count = Math.max(1, Math.ceil(total / FineStep));
		const places = Array.from({length: count + 1}, (_, i) => total * i / count);
		const on = places.map(place => isNear[walk(points, starts, place).piece] && isOn(place));
		const kept: Interval[] = [];
		let from = on[0] ? null : 0;

		for (let i = 1; i <= count; i++) {
			if (on[i] && from !== null) {
				kept.push([from, find(places[i - 1], places[i])]);
				from = null;
			} else if (!on[i] && from === null) {
				from = find(places[i], places[i - 1]);
			}
		}

		if (from !== null) {
			kept.push([from, total]);
		}

		const isWhole = kept.length === 1 && kept[0][0] === 0 && kept[0][1] === total;
		const pieces = isWhole ? kept : kept.filter(([a, b]) => b - a >= this.rules.leastPiece);

		if (!isWhole) {
			const stays = places.map(place => pieces.some(([a, b]) => place >= a && place <= b));

			this.report.gone += places.filter((place, i) => !stays[i] && this.isInTile(at(place))).length * total / count;
		}

		const inside = pieces.flatMap(([a, b]) => this.getInside(points, starts, a, b));

		if (isWhole && inside.length === 1 && inside[0][0] === 0 && inside[0][1] === total) {
			return [line];
		}

		return inside.map(([a, b]) => ({
			...line, nodes: toNodes(line, [at(a), ...points.filter((_, i) => starts[i] > a + 0.001 && starts[i] < b - 0.001), at(b)], scale)
		}));
	}

	/** The parts between two places that lie on the tile */
	private getInside(points: Point[], starts: number[], from: number, to: number): Interval[] {
		const all: Interval[] = [];

		for (let i = 1; i < points.length; i++) {
			const [a, b] = [points[i - 1], points[i]];
			const length = starts[i] - starts[i - 1];
			let [low, high] = [Math.max(0, from - starts[i - 1]) / length, Math.min(length, to - starts[i - 1]) / length];

			for (const k of [0, 1]) {
				const d = b[k] - a[k];

				if (Math.abs(d) < 1e-9) {
					[low, high] = a[k] < 0 || a[k] > this.size ? [1, 0] : [low, high];
				} else {
					const ends = [-a[k] / d, (this.size - a[k]) / d].sort((s, t) => s - t);

					[low, high] = [Math.max(low, ends[0]), Math.min(high, ends[1])];
				}
			}

			if (low < high) {
				all.push([low <= 0 ? starts[i - 1] : starts[i - 1] + low * length, high >= 1 ? starts[i] : starts[i - 1] + high * length]);
			}
		}

		return unite(all);
	}
}

const toNodes = ({nodes}: VectorPolyline, points: Point[], scale: number): VectorPolyline['nodes'] =>
	points.map(([x, z]) => ({...nodes[0], x: x * scale, y: z * scale}));

/**
 * The lines with the barriers among them moved off the roads beside them: same order, and the same objects where nothing changes
 * @param open cuts them open where a way goes through (`openBarriers`), which has to be after they moved and before what is left on a road goes
 */
export default function clearBarriers({polylines, areas = [], bridges = [], scale, rules = {}, open = (lines): VectorPolyline[] => lines}: {
	polylines: VectorPolyline[]; areas?: VectorArea[]; bridges?: VectorPolyline[]; scale: number; rules?: Partial<BarrierRoomRules>;
	open?: (polylines: VectorPolyline[]) => VectorPolyline[];
}): BarrierRoom {
	const all = {...DefaultBarrierRoom, ...rules};
	const isMoving = polylines.map(line => isBarrier(line) && all.isMovable(line));

	if (!isMoving.includes(true)) {
		return {polylines: open(polylines), ground: [], report: {moved: 0, thinned: 0, gone: 0, over: [], barriers: polylines.filter(isBarrier)}};
	}

	const raised = new Set(bridges.map(({osmReference}) => osmReference?.id).filter(id => id !== undefined));
	const isRaised = (line: VectorPolyline): boolean => raised.has(line.osmReference?.id) && !all.isLowBridge(line);
	const around = new Surroundings({polylines, areas, isRaised, corners: all.roadCorners, scale});
	const toMeters = ({nodes}: VectorPolyline): Point[] => nodes.map(({x, y}): Point => [x / scale, y / scale]);
	// Where gates are is asked in meters
	const inMeters = polylines.filter(line => line.descriptor.type === 'path' && !isRaised(line)).map(line => ({...line, nodes: toNodes(line, toMeters(line), 1)}));
	const ways: Stretch[] = getStretches(inMeters, [], 1, {...DefaultBarrierGaps, room: 0});
	const mover = new Mover(polylines, all, around, new Index(ways), TileSize / scale);
	const {lines, ground, report} = mover.run(getChains(polylines.map((line, i) => isMoving[i] ? toMeters(line) : null)));
	// What a line is made of goes with every piece of it, so that is how those are known that may be cut
	const own = new Set<VectorPolyline['descriptor']>();
	const moved = polylines.flatMap((line, i): VectorPolyline[] => {
		const pieces = lines.get(i)?.map(({points, width}) => ({
			...line, nodes: toNodes(line, points, scale), descriptor: width === null ? line.descriptor : {...line.descriptor, width}
		})) ?? [line];

		if (isMoving[i]) {
			pieces.forEach(({descriptor}) => own.add(descriptor));
		}

		return pieces;
	});

	const stands = open(moved).flatMap(line => own.has(line.descriptor) ? mover.trim(line, scale) : [line]);

	return {polylines: stands, ground, report: {...report, barriers: stands.filter(isBarrier)}};
}
