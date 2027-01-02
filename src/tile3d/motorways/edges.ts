import {PieceFlags, type BridgeSegment, type DeckIndex} from '../bridges/decks.ts';
import {Head, Joined, MotorwayFlags, PerPoint} from './pieces.ts';
import {getMotorwayRules, type MotorwayRules} from './rules.ts';

// The edges of all motorways around (#169): how wide the pavement is with its shoulders, where the white lines go, and where barriers stand.
// The same for every place: the edges of a carriageway are those of its pavement, and where another carriageway comes so near that the two
// pavements meet there is one barrier between them, or none where a ramp leaves or joins

/** A line on the map at the height of the road */
export type EdgePoint = [number, number, number];

export interface Barrier {
	/** In the middle of a motorway on the ground, at an outer edge on the ground, or on a bridge */
	kind: 'median' | 'outer' | 'bridge';
	/** On a bridge too: between the two ways of a motorway */
	isMedian: boolean;
	/** There is a roadway on both sides of it: it stands for both */
	isShared: boolean;
	/** Which side of it the traffic is on, along its points: 1 on the right, -1 on the left. Of a shared one the road it was found from */
	traffic: 1 | -1;
	/** x, height and z */
	points: EdgePoint[];
}

export interface Shoulder {
	kind: 'outer' | 'inner';
	isBridge: boolean;
	/** Which side of the roadway it is on, in the direction of its points, which is that of the traffic: 1 right, -1 left */
	side: 1 | -1;
	/** Point by point across the road: where the road ends that is drawn already, the middle of the white line, and the edge of the pavement, which on a bridge is below the barrier */
	road: EdgePoint[];
	line: EdgePoint[];
	edge: EdgePoint[];
}

export interface MotorwayEdges {
	barriers: Barrier[];
	shoulders: Shoulder[];
	/** The decks as they came, those of motorways with their shoulders */
	decks: BridgeSegment[];
}

interface Piece {
	flags: number; half: number; layer: number; isOneWay: boolean; lanes: number; points: {x: number; z: number; rooms: [number, number]}[];
}

/** What a carriageway is at one place. Of two numbers the first is that of its right side */
interface Place {
	x: number; z: number; y: number;
	/** Along the strand */
	at: number;
	/** The way it goes, and the way across it to the right, longer where it bends */
	ux: number; uz: number; ox: number; oz: number;
	half: number;
	layer: number; isBridge: boolean; isLink: boolean; isOneWay: boolean;
	rooms: [number, number];
	/** From the middle of the road: to the white line, and to the edge of the pavement */
	lines: [number, number];
	paved: [number, number];
	sides: [Side, Side];
	/** The roadway beside it is so near because a ramp leaves or joins */
	isNose: [boolean, boolean];
}

interface Side {
	/** What goes on here: a barrier of its own, one for both, the other carriageway makes it, or none */
	state: 'own' | 'shared' | 'other' | 'open';
	isMedian: boolean;
	/** From the middle of the road to the barrier */
	out: number;
}

interface Strand {places: Place[]; id: number}
/** `seen`: the last place that looked at it. `x`, `z` and `size`: its middle, and how far it reaches from there */
interface Stretch {strand: Strand; i: number; seen: number; x: number; z: number; size: number}

const Cell = 48;
const getCell = (i: number, j: number): number => i * 0x4000000 + j;
/** Map units: ends of pieces this near are one place */
const Weld = 1;
/** Cosine: two carriageways go the same way, or against each other */
const Parallel = 0.85;
/** Meters past the end of a stretch that still count as beside it: at a bend no place falls between two */
const Overhang = 2;
/** Nearer than this, in meters, and as much the same way, two roads are one */
const Twin = 1;
const Twins = 0.98;
/** Steps to find out where a barrier begins, each half of the one before */
const Halvings = 6;
/** Of `level`: this much where one crosses the other in another layer of the map. Less, and it comes down to it */
const Across = 0.3;
/** Two barriers begin to come together where they are this many times further apart than where they are one */
const Together = 1.15;
/** Meters: two barriers nearer to each other than this are one */
const LeastApart = 0.6;
/** Places done between two steps: about a millisecond */
const Many = 150;
const Sides: [1, -1] = [1, -1];

/** A carriageway as long as it goes on: at a fork the one that is most like it */
function getStrands(pieces: Piece[]): Piece[][] {
	const ends = new Map<number, number[]>();
	const key = (v: number): number => Math.floor(v / Weld);

	pieces.forEach(({points: [{x, z}]}, i) => {
		const k = getCell(key(x), key(z));

		ends.set(k, (ends.get(k) ?? []).concat(i));
	});

	const getWay = ({points}: Piece, isEnd: boolean): [number, number] => {
		const [a, b] = isEnd ? [points[points.length - 2], points[points.length - 1]] : [points[0], points[1]];
		const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;

		return [(b.x - a.x) / length, (b.z - a.z) / length];
	};
	const pairs: {from: number; to: number; score: number}[] = [];

	pieces.forEach((piece, from) => {
		const {x, z} = piece.points[piece.points.length - 1];
		const [ux, uz] = getWay(piece, true);

		for (let i = key(x) - 1; i <= key(x) + 1; i++) {
			for (let j = key(z) - 1; j <= key(z) + 1; j++) {
				for (const to of ends.get(getCell(i, j)) ?? []) {
					const next = pieces[to];
					const [vx, vz] = getWay(next, false);
					const along = ux * vx + uz * vz;

					if (to !== from && along > 0.5 && Math.hypot(next.points[0].x - x, next.points[0].z - z) < Weld) {
						const isAlike = ((piece.flags ^ next.flags) & MotorwayFlags.Link) === 0;

						pairs.push({from, to, score: along + (isAlike ? 1 : 0) - Math.abs(piece.half - next.half) / 100});
					}
				}
			}
		}
	});
	pairs.sort((a, b) => b.score - a.score || a.from - b.from || a.to - b.to);

	const next = new Map<number, number>();
	const before = new Map<number, number>();

	for (const {from, to} of pairs) {
		if (!next.has(from) && !before.has(to)) {
			next.set(from, to);
			before.set(to, from);
		}
	}

	const strands: Piece[][] = [];
	const seen = new Set<number>();
	const follow = (start: number): void => {
		const strand: Piece[] = [];

		for (let i: number | undefined = start; i !== undefined && !seen.has(i); i = next.get(i)) {
			seen.add(i);
			strand.push(pieces[i]);
		}

		if (strand.length) {
			strands.push(strand);
		}
	};

	pieces.forEach((_, i) => before.has(i) || follow(i));
	// those that go round
	pieces.forEach((_, i) => follow(i));

	return strands;
}

/** No step to the side where the road gets wider or narrower: never less than what is asked for here */
function spread(places: Place[], get: (place: Place) => [number, number], taper: number): void {
	for (const side of [0, 1]) {
		for (let i = 1; i < places.length; i++) {
			const least = get(places[i - 1])[side] - (places[i].at - places[i - 1].at) / taper;

			get(places[i])[side] = Math.max(get(places[i])[side], least);
		}

		for (let i = places.length - 2; i >= 0; i--) {
			const least = get(places[i + 1])[side] - (places[i + 1].at - places[i].at) / taper;

			get(places[i])[side] = Math.max(get(places[i])[side], least);
		}
	}
}

/** The same the other way: never more than what there is room for here */
function narrow(places: Place[], values: [number, number][], taper: number): void {
	for (const side of [0, 1]) {
		for (let i = 1; i < places.length; i++) {
			values[i][side] = Math.min(values[i][side], Math.max(0, values[i - 1][side]) + (places[i].at - places[i - 1].at) / taper);
		}

		for (let i = places.length - 2; i >= 0; i--) {
			values[i][side] = Math.min(values[i][side], Math.max(0, values[i + 1][side]) + (places[i + 1].at - places[i].at) / taper);
		}
	}
}

/**
 * @param tiles pieces of `getMotorwayPieces` with the corner of their tile
 * @param getGround null where the height is not known yet: nothing is said of that place
 * @param decks all decks of roads, as high as they are drawn
 */
export default function *getMotorwayEdges(
	tiles: {x: number; z: number; pieces: Float32Array}[], getGround: (x: number, z: number) => number | null, index: DeckIndex, scale: number,
	options?: MotorwayRules
): Generator<void, MotorwayEdges> {
	const rules = getMotorwayRules(options);
	const pieces: Piece[] = [];

	for (const {x, z, pieces: data} of tiles) {
		for (let at = 0; at < data.length; at += Head + data[at + 5] * PerPoint) {
			const [flags, half, forward, backward, layer] = data.subarray(at, at + Head);

			pieces.push({
				flags, half, layer, isOneWay: !backward, lanes: forward + backward,
				points: Array.from({length: data[at + 5]}, (_, i) => {
					const [px, pz, right, left] = data.subarray(at + Head + i * PerPoint, at + Head + (i + 1) * PerPoint);

					return {x: x + px, z: z + pz, rooms: [right, left] as [number, number]};
				})
			});
		}
	}

	// whatever order the tiles came in
	pieces.sort((a, b) => a.points[0].x - b.points[0].x || a.points[0].z - b.points[0].z || a.points[1].x - b.points[1].x || a.points[1].z - b.points[1].z);

	yield;

	const outer = rules.drivesLeft ? 1 : 0;
	const [wide, slim] = [rules.outerShoulder * scale, rules.innerShoulder * scale];
	const nobody = (): Side => ({state: 'open', isMedian: false, out: 0});
	const strands: Strand[] = [];
	let done = 0;

	for (const strand of getStrands(pieces)) {
		const places: Place[] = [];

		for (const {flags, half, layer, isOneWay, lanes, points} of strand) {
			const spare = Math.max(0, half * 2 - lanes * rules.laneWidth * scale);

			points.forEach(({x, z, rooms}, i) => {
				const last = places[places.length - 1];

				// the same place, of the next piece
				if (i === 0 && last) {
					last.rooms = [Math.min(last.rooms[0], rooms[0]), Math.min(last.rooms[1], rooms[1])];
					// a bridge begins and ends on the ground, whichever way the road goes
					last.isBridge &&= (flags & MotorwayFlags.Bridge) > 0;
					last.layer = Math.min(last.layer, layer);

					return;
				}

				if (last && Math.hypot(x - last.x, z - last.z) < 0.01) {
					return;
				}

				const wanted = [0, 1].map(side => isOneWay && side !== outer ? slim : wide);
				const more = Math.max(0, wanted[0] + wanted[1] - spare);
				const share = more / (wanted[0] + wanted[1] || 1);
				// what the road is wider than its lanes is shared out as the shoulders are
				const lines = wanted.map(w => half - w * (1 - share)) as [number, number];

				places.push({
					x, z, y: null, at: last ? last.at + Math.hypot(x - last.x, z - last.z) : 0, ux: 0, uz: 0, ox: 0, oz: 0, half, layer, isOneWay, rooms: [...rooms],
					isBridge: (flags & MotorwayFlags.Bridge) > 0, isLink: (flags & MotorwayFlags.Link) > 0,
					lines, paved: wanted.map((w, side) => lines[side] + w) as [number, number], sides: [nobody(), nobody()], isNose: [false, false]
				});
			});
		}

		if (places.length < 2) {
			continue;
		}

		places.forEach((place, i) => {
			const [a, b] = [places[i - 1] ?? place, places[i + 1] ?? place];
			const [la, lb] = [Math.hypot(place.x - a.x, place.z - a.z) || 1, Math.hypot(b.x - place.x, b.z - place.z) || 1];
			const [ax, az, bx, bz] = [(place.x - a.x) / la, (place.z - a.z) / la, (b.x - place.x) / lb, (b.z - place.z) / lb];
			const size = Math.hypot(ax + bx, az + bz) || 1;

			[place.ux, place.uz] = [(ax + bx) / size, (az + bz) / size];

			// x is north and z east: to the right of north is east. Further out at a bend, so that both stretches keep their width
			const more = i && i < places.length - 1 ? Math.min(1.5, 1 / Math.max(0.1, Math.sqrt(Math.max(0, (1 + ax * bx + az * bz) / 2)))) : 1;

			[place.ox, place.oz] = [-place.uz * more, place.ux * more];
			const deck = place.isBridge ? index.getAlong(place.x, place.z, Math.atan2(place.ux, place.uz)) : null;

			place.y = deck ?? getGround(place.x, place.z);
		});
		spread(places, ({lines}) => lines, rules.taper);
		spread(places, ({paved}) => paved, rules.taper);
		strands.push({places, id: strands.length});
		done += places.length;

		if (done > Many) {
			done = 0;
			yield;
		}
	}

	const cells = new Map<number, Stretch[]>();

	for (const strand of strands) {
		strand.places.slice(1).forEach((b, i) => {
			const a = strand.places[i];

			if (a.y === null || b.y === null) {
				return;
			}

			const stretch = {strand, i, seen: 0, x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, size: Math.hypot(b.x - a.x, b.z - a.z) / 2};

			for (let k = Math.floor(Math.min(a.x, b.x) / Cell); k <= Math.floor(Math.max(a.x, b.x) / Cell); k++) {
				for (let j = Math.floor(Math.min(a.z, b.z) / Cell); j <= Math.floor(Math.max(a.z, b.z) / Cell); j++) {
					const key = getCell(k, j);

					if (cells.has(key)) {
						cells.get(key).push(stretch);
					} else {
						cells.set(key, [stretch]);
					}
				}
			}
		});
	}

	const reach = (rules.medianReach + rules.outerShoulder * 2) * scale;
	const between = (a: number, b: number, t: number): number => a + (b - a) * t;

	/** Another carriageway beside a place, at its height: how far its roadway is, and all that is said of it there */
	interface Near {gap: number; isAgainst: boolean; strand: Strand; i: number; t: number; side: number; half: number; isLink: boolean}
	let looks = 0;
	let around: {x: number; z: number; found: Stretch[]} = {x: Infinity, z: Infinity, found: []};
	/** All that lies within `reach` of a place. The next place along the road is mostly so near that the same will do */
	const getAround = ({x, z}: Place): Stretch[] => {
		if (Math.abs(x - around.x) + Math.abs(z - around.z) < Cell / 2) {
			return around.found;
		}

		const far = reach + Cell / 2;

		around = {x, z, found: []};
		looks++;

		for (let k = Math.floor((x - far) / Cell); k <= Math.floor((x + far) / Cell); k++) {
			for (let j = Math.floor((z - far) / Cell); j <= Math.floor((z + far) / Cell); j++) {
				for (const stretch of cells.get(getCell(k, j)) ?? []) {
					if (stretch.seen !== looks && (stretch.x - x) ** 2 + (stretch.z - z) ** 2 < (far + stretch.size) ** 2) {
						stretch.seen = looks;
						around.found.push(stretch);
					}
				}
			}
		}

		return around.found;
	};
	const findNear = (own: Strand, place: Place, found: [Near | null, Near | null]): boolean[] => {
		const isCovered = [false, false];

		for (const stretch of getAround(place)) {
			const {strand, i} = stretch;
			const a = strand.places[i];
			const b = strand.places[i + 1];

			// its own line is not beside it, unless it comes back to itself
			if (strand === own && Math.abs(a.at - place.at) < reach * 4) {
				continue;
			}

			const [dx, dz] = [b.x - a.x, b.z - a.z];
			const length = stretch.size * 2;
			const t = ((place.x - a.x) * dx + (place.z - a.z) * dz) / (length * length);
			const isPast = Math.max(-t, t - 1) * length > Overhang * scale;

			// most are ahead or behind, further than any edge reaches
			if (isPast && Math.max(-t, t - 1) * length > place.half * 1.5) {
				continue;
			}

			const s = Math.min(1, Math.max(0, t));
			const [px, pz] = [a.x + dx * s - place.x, a.z + dz * s - place.z];

			const along = (dx * place.ux + dz * place.uz) / length;
			// two roads on the ground are on one level, however steep it is between them. A bridge low across a road is none with it
			const isSame = a.layer === place.layer;
			const level = isSame && !place.layer ? Infinity : rules.level * (isSame || Math.abs(along) > Parallel ? 1 : Across) * scale;

			if (Math.abs(between(a.y, b.y, s) - place.y) > level) {
				continue;
			}

			const half = between(a.half, b.half, s);

			// the map has the same road twice, or a ramp has come to the middle of the one it joins: the wider one stands for both
			if (along > Twins && px * px + pz * pz < (Twin * scale) ** 2) {
				if ((half - place.half || own.id - strand.id) > 0) {
					return [true, true];
				}

				continue;
			}

			// the two ways of a motorway stay apart, also where the map has them so near that they touch
			for (const side of along < -Parallel ? [] : [0, 1]) {
				const [ex, ez] = [place.ox * Sides[side] * place.half, place.oz * Sides[side] * place.half];
				const r = Math.min(1, Math.max(0, ((place.x + ex - a.x) * dx + (place.z + ez - a.z) * dz) / (length * length)));

				isCovered[side] ||= Math.hypot(a.x + dx * r - place.x - ex, a.z + dz * r - place.z - ez) < between(a.half, b.half, r);
			}

			if (isPast || Math.abs(along) < Parallel) {
				continue;
			}

			const right = px * place.ox + pz * place.oz;
			const side = right > 0 ? 0 : 1;
			const gap = Math.hypot(px, pz) - place.half - half;

			// one that lies on this roadway is not beside it
			if (gap > (along < 0 ? -place.half : -0.05 * scale) && (!found[side] || gap < found[side].gap)) {
				const there = along > 0 === (side === 0) ? 1 : 0;

				found[side] = {gap, isAgainst: along < 0, strand, i, t: s, side: there, half, isLink: a.isLink};
			}
		}

		return isCovered;
	};

	// First how wide each pavement may be, and then, knowing that of the others too, who has which barrier
	const all: {strand: Strand; place: Place; found: [Near | null, Near | null]; isCovered: boolean[]}[] = [];
	const at = new Map<Place, typeof all[number]>();
	const look = (strand: Strand, place: Place): typeof all[number] => {
		const found: [Near | null, Near | null] = [null, null];

		return {strand, place, found, isCovered: place.y === null ? [true, true] : findNear(strand, place, found)};
	};

	for (const strand of strands) {
		for (const place of strand.places) {
			const one = look(strand, place);

			all.push(one);
			at.set(place, one);

			if (all.length % Many === 0) {
				yield;
			}
		}
	}

	const barrier = rules.barrierOut * scale;

	for (const {places} of strands) {
		done += places.length;

		if (done > Many) {
			done = 0;
			yield;
		}

		for (const side of [0, 1]) {
			const isOver = places.map(place => place.y !== null && at.get(place).isCovered[side]);
			const isNear = places.map((place, i) => {
				const near = at.get(place).found[side];

				return !isOver[i] && near && !near.isAgainst && near.gap < rules.nose * scale;
			});

			// from where the two roadways run into each other, both ways along
			for (const way of Sides) {
				let isFork = false;

				for (let i = way > 0 ? 0 : places.length - 1; places[i]; i += way) {
					isFork = isOver[i] || isFork && isNear[i];
					places[i].isNose[side] ||= isFork;
				}
			}
		}

		const rooms = places.map((place): [number, number] => {
			const {found, isCovered} = at.get(place);

			return [0, 1].map(side => {
				const near = found[side];
				const own = place.rooms[side] === Joined ? 0 : place.rooms[side] - rules.room * scale;

				return Math.max(0, Math.min(own, isCovered[side] ? 0 : near ? Math.max(0, near.gap / 2 - (near.gap > rules.nose * scale || near.isAgainst ? barrier : 0)) : Infinity));
			}) as [number, number];
		});

		narrow(places, rooms, rules.taper);
		places.forEach((place, i) => {
			place.paved = place.paved.map((p, side) => Math.min(p, Math.max(place.half, place.lines[side]) + rooms[i][side])) as [number, number];
			place.lines = place.lines.map((l, side) => Math.min(l, place.paved[side])) as [number, number];
		});
	}

	yield;

	const decide = ({strand, place, found, isCovered}: typeof all[number]): void => {
		for (const side of [0, 1]) {
			const near = found[side];
			const isInner = place.isOneWay && side !== outer;
			const isMiddle = near?.isAgainst && !near.isLink && !place.isLink && isInner && near.gap < rules.medianReach * scale;
			const own = place.paved[side] + barrier;
			let state: Side['state'] = 'own';
			let out = own;

			if (place.y === null || isCovered[side] || place.rooms[side] === Joined) {
				state = 'open';
			} else if (near) {
				const [a, b] = [near.strand.places[near.i], near.strand.places[near.i + 1]];
				const there = between(a.paved[near.side], b.paved[near.side], near.t) - near.half;
				const free = near.gap - (place.paved[side] - place.half) - there;
				const limit = (place.isBridge || (near.t < 0.5 ? a : b).isBridge ? rules.oneOnBridge : near.isAgainst ? rules.oneMedian : rules.oneBetween) * scale;
				// where the two come together their barriers do too: how far apart they still are
				const share = Math.min(1, Math.max(0, (free - limit) / (limit * (Together - 1))));
				const apart = (free - barrier * 2) * share;

				if (place.isNose[side]) {
					state = 'open';
				} else if (apart < LeastApart * scale) {
					state = strand.id < near.strand.id || strand === near.strand && place.at < a.at ? 'shared' : 'other';
					// in the middle of what is free between them
					out = place.paved[side] + free / 2;
				} else {
					out = place.paved[side] + (free - apart) / 2;
				}
			}

			place.sides[side] = {state, isMedian: !!isMiddle, out};
		}
	};

	for (let i = 0; i < all.length; i++) {
		decide(all[i]);

		if (i % Many === Many - 1) {
			yield;
		}
	}

	const mix = (a: Place, b: Place, t: number): Place => {
		const pair = (p: [number, number], q: [number, number]): [number, number] => [between(p[0], q[0], t), between(p[1], q[1], t)];

		return {
			...(t < 0.5 ? a : b), x: between(a.x, b.x, t), z: between(a.z, b.z, t), y: between(a.y, b.y, t), at: between(a.at, b.at, t),
			ux: between(a.ux, b.ux, t), uz: between(a.uz, b.uz, t), ox: between(a.ox, b.ox, t), oz: between(a.oz, b.oz, t),
			half: between(a.half, b.half, t), lines: pair(a.lines, b.lines), paved: pair(a.paved, b.paved),
			rooms: [0, 1].map(s => a.rooms[s] === Joined || b.rooms[s] === Joined ? (t < 0.5 ? a : b).rooms[s] : between(a.rooms[s], b.rooms[s], t)) as [number, number],
			sides: [nobody(), nobody()], isNose: [a.isNose[0] || b.isNose[0], a.isNose[1] || b.isNose[1]]
		};
	};
	const getKind = (place: Place, side: number): string => {
		const {state, isMedian} = place.sides[side];

		return state === 'open' || state === 'other' ? '' : `${state} ${place.isBridge ? 'bridge' : isMedian ? 'median' : 'outer'} ${isMedian}`;
	};
	const toPoint = ({x, y, z, ox, oz, isBridge}: Place, side: number, out: number): EdgePoint => {
		const [px, pz] = [x + ox * Sides[side] * out, z + oz * Sides[side] * out];

		return [px, isBridge ? y : getGround(px, pz) ?? y, pz];
	};
	/**
	 * From the middle of the road to where its pavement ends. On a bridge the barrier stands on it, as there is nothing beside it, and two decks with
	 * one barrier meet below that
	 */
	const getEdge = ({isBridge, paved, sides}: Place, side: number): number => {
		const {state, out} = sides[side];

		return !isBridge || state === 'open' ? paved[side] : Math.max(paved[side], state === 'own' ? out + barrier : out);
	};
	const barriers: Barrier[] = [];
	const shoulders: Shoulder[] = [];

	for (const strand of strands) {
		yield;

		for (const side of [0, 1]) {
			let run: EdgePoint[] = [];
			let kind = '';
			const close = (): void => {
				const length = run.slice(1).reduce((sum, [x, , z], i) => sum + Math.hypot(x - run[i][0], z - run[i][2]), 0);

				if (kind && length >= rules.leastPiece * scale) {
					const [state, name, isMedian] = kind.split(' ');

					barriers.push({
						kind: name as Barrier['kind'], isMedian: isMedian === 'true', isShared: state === 'shared', traffic: side === 0 ? -1 : 1, points: run
					});
				}

				run = [];
			};
			const put = (place: Place): void => {
				run.push(toPoint(place, side, place.sides[side].out));
			};

			for (const [i, b] of strand.places.entries()) {
				const a = strand.places[i - 1];
				const next = getKind(b, side);

				if (a && next !== kind) {
					// where between the two it changes
					let [low, high] = [a, b];

					for (let k = 0; k < Halvings; k++) {
						const middle = mix(low, high, 0.5);

						decide(look(strand, middle));

						if (getKind(middle, side) === kind) {
							low = middle;
						} else {
							high = middle;
						}
					}

					// it may change twice on the way, and only the last counts
					const there = getKind(high, side) === next ? high : b;
					const [from, to] = [low.sides[side].state, there.sides[side].state];
					const isJoining = from === 'own' && (to === 'shared' || to === 'other');
					const isParting = to === 'own' && (from === 'shared' || from === 'other');

					// two become one without a gap between them, and without a corner: slantwise from the place before
					if (isJoining) {
						put(there);
					} else if (kind && low !== a) {
						put(low);
					}

					const end = run[run.length - 1];

					close();
					kind = next;

					if (isParting) {
						put(low);
					} else if (kind) {
						// only what it stands on is another
						if (end && from === to) {
							run.push(end);
						}

						if (there !== b) {
							put(there);
						}
					}
				} else if (!a) {
					kind = next;
				}

				if (kind) {
					put(b);
				}

				if (i % Many === Many - 1) {
					yield;
				}
			}
			close();

			let shoulder: Shoulder | null = null;
			const end = (): void => {
				if (shoulder?.road.length > 1) {
					shoulders.push(shoulder);
				}

				shoulder = null;
			};

			for (const place of strand.places) {
				const {y, half, lines, isBridge, isOneWay} = place;
				const paved = getEdge(place, side);
				const has = y !== null && paved - Math.min(half, lines[side]) > 0.05 * scale;
				const type = isOneWay && side !== outer ? 'inner' : 'outer';
				const points = has ? [toPoint(place, side, half), toPoint(place, side, lines[side]), toPoint(place, side, paved)] : [];
				const addTo = (to: Shoulder): void => {
					to.road.push(points[0]);
					to.line.push(points[1]);
					to.edge.push(points[2]);
				};

				if (shoulder && (!has || shoulder.isBridge !== isBridge || shoulder.kind !== type)) {
					// the two parts share the place between them
					if (has) {
						addTo(shoulder);
					}

					end();
				}

				if (has) {
					shoulder ??= {kind: type, isBridge, side: Sides[side], road: [], line: [], edge: []};
					addTo(shoulder);
				}
			}

			end();
		}
	}

	yield;

	// The decks get as wide as their pavement
	const getPaved = (x: number, z: number, y: number, ux: number, uz: number, half: number): [number, number] | null => {
		let [best, paved]: [number, [number, number] | null] = [Weld * 2, null];

		for (const {strand, i} of cells.get(getCell(Math.floor(x / Cell), Math.floor(z / Cell))) ?? []) {
			const [a, b] = [strand.places[i], strand.places[i + 1]];
			const [dx, dz] = [b.x - a.x, b.z - a.z];
			const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
			const away = Math.hypot(a.x + dx * t - x, a.z + dz * t - z) + Math.abs(between(a.y, b.y, t) - y) + Math.abs(between(a.half, b.half, t) - half) / 10;

			if ((a.isBridge || b.isBridge) && dx * ux + dz * uz > 0 && away < best) {
				best = away;
				paved = [0, 1].map(side => Math.max(0, between(getEdge(a, side), getEdge(b, side), t) - half)) as [number, number];
			}
		}

		return paved;
	};
	const widen = (segment: BridgeSegment): BridgeSegment => {
		const {ax, ay, az, bx, by, bz, half, flags} = segment;

		if (!(flags & (PieceFlags.Motorway | PieceFlags.MotorwayLink))) {
			return segment;
		}

		const [a, b] = [getPaved(ax, az, ay, bx - ax, bz - az, half), getPaved(bx, bz, by, bx - ax, bz - az, half)];

		return a && b ? {...segment, shoulderRight: [a[0], b[0]], shoulderLeft: [a[1], b[1]]} : segment;
	};
	const decks: BridgeSegment[] = [];

	for (const segment of index.segments) {
		decks.push(widen(segment));

		if (decks.length % Many === 0) {
			yield;
		}
	}

	return {barriers, shoulders, decks};
}
