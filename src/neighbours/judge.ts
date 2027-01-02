import type {VectorNode, VectorPolyline} from '../vector.js';
import type {BlockRule, Clue, Evidence, JudgedType, Judgement, NeighbourKind, NeighbourRule, Rule, ScrapRule} from '../neighbours.ts';
import {getCorner, getFar, getTiles, getUnitsPerMeter, isClose, type Land, type NearTile, type Place, Places, ramp, type Tile} from './places.ts';
import {getSquare, type Line, type Shapes, Units} from './surroundings.ts';

/** Lines are cut where they cross a grid of so many units, about 18 m: the grid is the same for all tiles, wherever a line was cut out */
const Step = 128;
/** Ends that lie so close are the same place: each tile rounds where it cuts. Units */
const Touch = 3;
/** Two loose ends beside a road and not further apart belong together: a pipe. Meters */
const PipeLength = 40;
/** Scores are whole numbers of this */
const Fine = 1000;

/** A stretch of a line within one square of the grid. Places are units from the corner of the tile that asks */
interface Piece {
	tile: Tile;
	line: Line;
	/** Of the first and the last point, along the line as the tile has it: the segment and how far into it */
	from: [number, number];
	to: [number, number];
	ends: [Place, Place];
	middle: Place;
	/** Units, whole */
	length: number;
	joined: [Joint[], Joint[]];
	/** The first and the last piece of the whole line, where it ends in this tile */
	isEnd: [boolean, boolean];
	score?: number;
	/** With what is up and down the line */
	smooth?: number;
}

interface Joint {
	piece: Piece;
	end: 0 | 1;
	length: number;
}

export const getReachOf = (rule: Rule): number => {
	if (rule.kind === 'block') {
		return rule.maxSpan;
	}

	// It goes by its own tile alone
	if (rule.kind === 'scrap') {
		return 0;
	}

	const far = (rule.evidence as readonly Evidence[]).reduce((most, one) => Math.max(most, getFar(one)), 0);

	return rule.kind === 'ground' ? Math.max(far + (rule.rough ?? 0), rule.beside.within) : far + rule.window + (rule.stub ?? 0);
};

/** x from and to, z from and to. Units */
export type Box = [number, number, number, number];

/** How far apart two boxes are at least */
export const getBoxGap = (a: Box, b: Box): number => Math.hypot(Math.max(a[0] - b[1], 0, b[0] - a[1]), Math.max(a[2] - b[3], 0, b[2] - a[3]));

const Boxes = new WeakMap<Int32Array, Box>();

function getBox(points: Int32Array): Box {
	let box = Boxes.get(points);

	if (!box) {
		box = [Infinity, -Infinity, Infinity, -Infinity];

		for (let i = 0; i < points.length; i += 2) {
			box = [Math.min(box[0], points[i]), Math.max(box[1], points[i]), Math.min(box[2], points[i + 1]), Math.max(box[3], points[i + 1])];
		}

		Boxes.set(points, box);
	}

	return box;
}

const moveBox = ([a, b, c, d]: Box, {x, z}: {x: number; z: number}): Box => [a + x, b + x, c + z, d + z];
const getSquareOf = ({x, z}: {x: number; z: number}): Box => [x, x + Units, z, z + Units];

/** Around everything of these kinds on a tile */
export const getBoxesOf = (kinds: readonly NeighbourKind[], {lines, areas}: Shapes): Box[] => [
	...lines.filter(({kind}) => kinds.includes(kind)).map(({points}) => getBox(points)),
	...areas.filter(({kind}) => kinds.includes(kind)).flatMap(({rings}) => rings.slice(0, 1).map(getBox))
];

/** Where a rule can have something to say: around what it needs on any of the tiles. Null for everywhere */
export const getNeeded = ({needs}: Exclude<Rule, ScrapRule>, tiles: readonly Tile[]): Box[] | null =>
	needs ? tiles.flatMap(tile => getBoxesOf(needs, tile.shapes).map(box => moveBox(box, tile))) : null;

/** What a tile has that makes a rule look at those around; null for everything */
export function getReasons({needs, hints = []}: Exclude<Rule, ScrapRule>, own: Shapes): Box[] | null {
	if (!needs) {
		return null;
	}

	const boxes = getBoxesOf(needs, own);

	return boxes.length > 0 ? boxes : getBoxesOf(hints, own);
}

const isAbout = (rule: NeighbourRule, {kind, name}: Line): boolean =>
	kind === rule.kind && name !== undefined && (rule.judged.includes(name) || name in (rule.tagged ?? {}));

const isJudged = (rule: NeighbourRule, line: Line): boolean =>
	line.kind === rule.kind && line.name !== undefined && rule.judged.includes(line.name) &&
	!(rule.isSurfaceTrusted && line.hasSurface) && line.width <= (rule.maxWidth ?? Infinity);

export function getAskedForLines(own: Shapes, tileY: number, rules: readonly NeighbourRule[]): [number, number][] {
	const asked: [number, number][] = [];
	const wanted = rules.map(rule => ({
		// the rows of tiles differ a little in how long a meter is
		reach: getReachOf(rule) * getUnitsPerMeter(tileY) * 1.01 + Touch, lines: own.lines.filter(line => isJudged(rule, line)), reasons: getReasons(rule, own)
	}));

	for (let dy = -1; dy <= 1; dy++) {
		for (let dx = -1; dx <= 1; dx++) {
			const corner = getCorner(dx, dy);

			if ((dx || dy) && wanted.some(({reach, lines, reasons}) => (!reasons || reasons.some(box => getBoxGap(box, getSquareOf(corner)) <= reach)) && lines.some(({points}) => {
				for (let i = 2; i < points.length; i += 2) {
					// The part of the segment that is on this tile, all of it when unsure
					const [x0, x1] = [points[i - 2], points[i]].map(v => Math.min(Units, Math.max(0, v))).sort((a, b) => a - b);
					const [z0, z1] = [points[i - 1], points[i + 1]].map(v => Math.min(Units, Math.max(0, v))).sort((a, b) => a - b);

					if (Math.hypot(Math.max(corner.x - x1, 0, x0 - corner.x - Units), Math.max(corner.z - z1, 0, z0 - corner.z - Units)) <= reach) {
						return true;
					}
				}

				return false;
			}))) {
				asked.push([dx, dy]);
			}
		}
	}

	return asked;
}

/** The stretches of a line within the square of its own tile */
function cut(tile: Tile, line: Line): Piece[] {
	const {points} = line;
	const pieces: Piece[] = [];
	let from: [number, number] = [0, 0];
	let start: Place = [points[0], points[1]];
	let length = 0;
	/** What the stretch is made of, to find its middle */
	let parts: [Place, Place, number][] = [];
	const isWithin = ([x, z]: Place): boolean => x >= 0 && z >= 0 && x <= Units && z <= Units;

	const end = (at: Place, to: [number, number]): void => {
		const whole = Math.round(length);

		if (whole > 0 && isWithin(start) && isWithin(at)) {
			let rest = length / 2;
			const [a, b, l] = parts.find(part => part[2] >= rest || (rest -= part[2], false)) ?? parts[parts.length - 1];
			const t = Math.min(1, rest / l);
			const move = ([x, z]: Place): Place => [x + tile.x, z + tile.z];

			pieces.push({
				tile, line, from, to, ends: [move(start), move(at)], length: whole, joined: [[], []],
				middle: move([a[0] + Math.round((b[0] - a[0]) * t), a[1] + Math.round((b[1] - a[1]) * t)]),
				isEnd: [from[0] === 0 && from[1] === 0, to[0] === points.length / 2 - 2 && to[1] === 1]
			});
		}

		[start, from, length, parts] = [at, to, 0, []];
	};

	for (let i = 0; i < points.length / 2 - 1; i++) {
		const [ax, az, bx, bz] = points.subarray(i * 2, i * 2 + 4);
		const [dx, dz] = [bx - ax, bz - az];
		const cuts: number[] = [];

		for (const [a, d] of [[ax, dx], [az, dz]]) {
			for (let line = Math.floor(Math.min(a, a + d) / Step) + 1; line * Step < Math.max(a, a + d); line++) {
				cuts.push((line * Step - a) / d);
			}
		}

		let last: Place = [ax, az];

		for (const t of [...cuts.sort((a, b) => a - b), 1]) {
			const at: Place = t === 1 ? [bx, bz] : [ax + Math.round(dx * t), az + Math.round(dz * t)];
			const step = Math.hypot(at[0] - last[0], at[1] - last[1]);

			if (step > 0) {
				parts.push([last, at, step]);
				length += step;
			}

			// a corner that lies on the grid is a cut too
			if (t < 1 || i === points.length / 2 - 2 || bx % Step === 0 || bz % Step === 0) {
				end(at, [i, t]);
			}

			last = at;
		}
	}

	return pieces;
}

/** Judges every place of the lines of one rule */
class Judge {
	private readonly pieces: Piece[];
	/** Where a line stops beside a road */
	private readonly pipes: {place: Place; piece: Piece; end: 0 | 1}[] = [];
	private readonly rule: NeighbourRule;
	private readonly places: Places;
	/** Those of the tile that asks */
	private readonly byLine: Map<Line, Piece[]> = new Map();

	/** @param needed where there is anything the rule is about */
	public constructor(rule: NeighbourRule, places: Places, needed: Box[] | null) {
		this.rule = rule;
		this.places = places;
		// Nothing further away has a say
		const reach = getReachOf(rule) * places.tiles[0].unitsPerMeter * 1.05 + Step * 2;
		const square = getSquareOf(places.tiles[0]);

		this.pieces = places.tiles.flatMap(tile => tile.shapes.lines.filter(line => {
			const box = isAbout(rule, line) && moveBox(getBox(line.points), tile);

			return box && getBoxGap(box, square) <= reach && (!needed || needed.some(other => getBoxGap(box, other) <= reach));
		}).flatMap(line => cut(tile, line)));

		for (const piece of this.pieces) {
			if (piece.tile === places.tiles[0]) {
				this.byLine.set(piece.line, [...this.byLine.get(piece.line) ?? [], piece]);
			}
		}

		this.join();
	}

	private join(): void {
		const cells = new Map<string, {piece: Piece; end: 0 | 1}[]>();
		const around = ([x, z]: Place): {piece: Piece; end: 0 | 1}[] => [-1, 0, 1].flatMap(i => [-1, 0, 1].flatMap(j =>
			cells.get(`${Math.floor(x / Step) + i}/${Math.floor(z / Step) + j}`) ?? []));

		for (const piece of this.pieces) {
			for (const end of [0, 1] as const) {
				const key = piece.ends[end].map(v => Math.floor(v / Step)).join('/');
				cells.set(key, [...cells.get(key) ?? [], {piece, end}]);
			}
		}

		const pipe = this.rule.evidence.flatMap((one): (Evidence | Clue)[] => 'all' in one ? [...one.all] : [one])
			.find((one): one is Extract<Evidence, {pipeUnder: NeighbourKind}> => 'pipeUnder' in one);

		for (const piece of this.pieces) {
			for (const end of [0, 1] as const) {
				const place = piece.ends[end];
				const others = around(place).filter(other => other.piece !== piece && isClose(other.piece.ends[other.end], place, Touch));

				piece.joined[end].push(...others.map(other => ({...other, length: 0})));

				if (pipe && others.length === 0 && piece.isEnd[end] && !this.isOnLine(place, piece) &&
					this.places.getNearest(pipe.pipeUnder, place, pipe.within, piece.tile.unitsPerMeter) <= pipe.within &&
					this.places.getNearest('water', place, 2, piece.tile.unitsPerMeter) > 2) {
					this.pipes.push({place, piece, end});
				}
			}
		}

		for (const pipe of this.pipes) {
			const reach = PipeLength * pipe.piece.tile.unitsPerMeter;

			for (const other of this.pipes) {
				if (other.piece !== pipe.piece && isClose(other.place, pipe.place, reach)) {
					pipe.piece.joined[pipe.end].push({
						piece: other.piece, end: other.end, length: Math.round(Math.hypot(other.place[0] - pipe.place[0], other.place[1] - pipe.place[1]))
					});
				}
			}
		}
	}

	/** It flows into another one between the ends of that */
	private isOnLine([x, z]: Place, own: Piece): boolean {
		return this.places.near(x, z, Touch).some(tile => tile.shapes.lines.some(line => {
			if (line === own.line || line.kind !== this.rule.kind) {
				return false;
			}

			const {points} = line;

			for (let i = 2; i < points.length; i += 2) {
				if (getSquare(x - tile.x, z - tile.z, points[i - 2], points[i - 1], points[i], points[i + 1]) <= Touch ** 2) {
					return true;
				}
			}

			return false;
		}));
	}

	/** 0 to 1 */
	private weigh(evidence: Evidence | Clue, piece: Piece): number {
		const {middle, tile, ends: [a, b]} = piece;

		if ('all' in evidence) {
			let least = 1;

			for (const one of evidence.all) {
				least = Math.min(least, this.weigh(one, piece));

				if (least === 0) {
					break;
				}
			}

			return least;
		}

		if ('called' in evidence) {
			return evidence.called.includes(piece.line.name!) ? 1 : 0;
		}

		if ('along' in evidence) {
			return this.places.weighAlong(evidence, middle, [b[0] - a[0], b[1] - a[1]], tile.unitsPerMeter);
		}

		if ('flat' in evidence) {
			return this.places.weighFlat(evidence, middle, tile.unitsPerMeter);
		}

		if ('straight' in evidence) {
			return ramp(this.getTurn(piece, evidence.within * tile.unitsPerMeter), evidence.full, evidence.none);
		}

		if (!('pipeUnder' in evidence)) {
			return this.places.weigh(evidence, middle, tile.unitsPerMeter);
		}

		const nearest = this.pipes.reduce((least, {place}) => Math.min(least, Math.hypot(place[0] - middle[0], place[1] - middle[1])), Infinity);

		return Math.max(0, 1 - nearest / tile.unitsPerMeter / evidence.none);
	}

	/** How many degrees the line runs off its way at this piece, on the average of so many units up and down it, up to where it forks */
	private getTurn(piece: Piece, within: number): number {
		const getWay = ({ends: [a, b]}: Piece): number => Math.atan2(b[1] - a[1], b[0] - a[0]);
		const toDegrees = 180 / Math.PI;
		// One that winds within a piece is longer than the way between its ends
		const getWinding = ({ends: [a, b], length}: Piece): number => Math.acos(Math.min(1, Math.hypot(b[0] - a[0], b[1] - a[1]) / length)) * toDegrees;
		const own = getWay(piece);
		let length = piece.length, sum = getWinding(piece) * length;

		for (const side of [0, 1] as const) {
			let at = piece, end: 0 | 1 = side, way = 0;
			const seen = new Set([piece]);

			while (way < within && at.joined[end].length === 1 && !seen.has(at.joined[end][0].piece)) {
				const {piece: next, end: entry} = at.joined[end][0];
				// Whichever way round each of them is drawn
				const off = Math.abs(getWay(next) - own) % Math.PI;

				seen.add(next);
				sum += Math.max(Math.min(off, Math.PI - off) * toDegrees, getWinding(next)) * next.length;
				length += next.length;
				way += next.length;
				[at, end] = [next, entry === 0 ? 1 : 0];
			}
		}

		return sum / length;
	}

	/** By what lies around this place alone */
	private getScore(piece: Piece): number {
		const tag = this.rule.tagged?.[piece.line.name!];

		return piece.score ??= tag !== undefined ? tag * Fine :
			Math.round(Math.min(1, Math.max(0, this.rule.evidence.reduce((sum, one) => sum + one.weight * this.weigh(one, piece), 0))) * Fine);
	}

	/** With what is said up and down the line, over its ends to the lines it is joined to; 0 to 1 */
	private getSmoothScore(piece: Piece): number {
		return piece.smooth ??= this.getSmooth(piece);
	}

	private getSmooth(piece: Piece): number {
		const window = Math.round(this.rule.window * piece.tile.unitsPerMeter);
		/** Twice the way from the middle of the piece to the middle of each other: whole numbers, in any order the same sum */
		const ways = new Map<Piece, number>([[piece, 0]]);
		const open: [Piece, 0 | 1, number][] = [[piece, 0, piece.length], [piece, 1, piece.length]];

		while (open.length > 0) {
			open.sort((a, b) => b[2] - a[2]);
			const [at, end, way] = open.pop()!;

			for (const {piece: next, end: entry, length} of at.joined[end]) {
				const middle = way + length * 2 + next.length;

				if (middle < window * 2 && middle < (ways.get(next) ?? Infinity)) {
					ways.set(next, middle);
					open.push([next, entry === 0 ? 1 : 0, middle + next.length]);
				}
			}
		}

		let sum = 0, weights = 0;

		for (const [other, way] of ways) {
			const weight = (window * 2 - way) * other.length;
			sum += weight * this.getScore(other);
			weights += weight;
		}

		return sum / weights / Fine;
	}

	/** A line that only runs along the outside of the tile is drawn with half its width on it: it is what the next tile says of it. Null where that is unknown */
	public getTypeOutside({points}: Line): Run | null {
		const near = this.pieces.filter(({tile, middle: [x, z]}) => {
			if (tile === this.places.tiles[0]) {
				return false;
			}

			for (let i = 2; i < points.length; i += 2) {
				if (getSquare(x, z, points[i - 2], points[i - 1], points[i], points[i + 1]) <= Touch ** 2) {
					return true;
				}
			}

			return false;
		});

		if (near.length === 0) {
			return null;
		}

		const length = near.reduce((sum, piece) => sum + piece.length, 0);
		const score = near.reduce((sum, piece) => sum + this.getSmoothScore(piece) * piece.length, 0) / length;

		return {...this.getType(score), sure: this.getSureness(score) * length, length, from: [0, 0], to: [points.length / 2 - 2, 1]};
	}

	private getType(score: number): {type: JudgedType} {
		return {type: score >= this.rule.threshold ? this.rule.first : this.rule.second};
	}

	private getSureness(score: number): number {
		const {threshold} = this.rule;

		return score >= threshold ? (score - threshold) / (1 - threshold) : (threshold - score) / threshold;
	}

	private isFirst(piece: Piece): boolean {
		return this.getSmoothScore(piece) >= this.rule.threshold;
	}

	/** Of the second type, but all there is of it between two stretches of the first, or one of them and a loose end */
	private isStub(piece: Piece): boolean {
		const most = (this.rule.stub ?? 0) * piece.tile.unitsPerMeter;
		let length = piece.length;

		/** What it ends at on that side */
		const getEnd = (side: 0 | 1): 'first' | 'loose' | null => {
			let at = piece, end = side;

			while (length <= most && at.joined[end].length === 1) {
				const {piece: next, end: entry, length: pipe} = at.joined[end][0];

				if (this.isFirst(next)) {
					return 'first';
				}

				// What comes out of the pipe is another stretch
				if (pipe > 0) {
					return 'loose';
				}

				length += next.length;
				[at, end] = [next, entry === 0 ? 1 : 0];
			}

			return at.joined[end].length === 0 && at.isEnd[end] ? 'loose' : null;
		};

		if (length > most) {
			return false;
		}

		const ends = [getEnd(0), getEnd(1)];

		return length <= most && ends.includes('first') && !ends.includes(null);
	}

	/** Runs of the same type along each line of the tile that asks */
	public getRuns(line: Line): Run[] {
		const runs: Run[] = [];

		for (const piece of this.byLine.get(line) ?? []) {
			const smooth = this.getSmoothScore(piece);
			const score = smooth < this.rule.threshold && this.isStub(piece) ? this.rule.threshold : smooth;
			const {type} = this.getType(score);
			const sure = this.getSureness(score) * piece.length;
			const last = runs[runs.length - 1];

			if (last?.type === type) {
				last.to = piece.to;
				last.sure += sure;
				last.length += piece.length;
			} else {
				runs.push({type, from: piece.from, to: piece.to, sure, length: piece.length});
			}
		}

		return runs;
	}
}

interface Run {
	type: JudgedType;
	from: [number, number];
	to: [number, number];
	sure: number;
	length: number;
}

function toLine(line: VectorPolyline, {type, sure, length}: Run, rule: string, nodes: VectorNode[]): VectorPolyline {
	if (type.isAsMapped) {
		return {...line, nodes};
	}

	const judged: Judgement = {...type, rule, confidence: Math.round(sure / length * 100) / 100};
	const {width, material} = type;

	return {
		...line, nodes, descriptor: {
			...line.descriptor, judged, ...(width !== undefined && !line.descriptor.hasMappedWidth && {width}), ...(material && {material})
		}
	};
}

/** The line in as many parts as it has runs. What sticks out of the tile goes with the run beside it */
function split(line: VectorPolyline, runs: Run[], rule: string): VectorPolyline[] {
	const {nodes} = line;

	return runs.map((run, i) => {
		const at = ([segment, t]: [number, number]): VectorNode => {
			const [a, b] = [nodes[segment], nodes[segment + 1]];
			return t === 0 ? a : t === 1 ? b : {...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t};
		};
		// Where the one before ends, also when the line was out of the tile in between
		const start: [number, number] = i === 0 ? [0, 0] : runs[i - 1].to;
		const stop: [number, number] = i === runs.length - 1 ? [nodes.length - 2, 1] : run.to;
		const part = [{...at(start)}, ...nodes.slice(start[0] + 1, stop[0] + 1), {...at(stop)}];

		return toLine(line, run, rule, part.filter((node, k) => k === 0 || node.x !== part[k - 1].x || node.y !== part[k - 1].y));
	});
}

export function judge(
	polylines: VectorPolyline[], own: Shapes, tileY: number, around: readonly NearTile[], rules: readonly NeighbourRule[], isChosen: (line: VectorPolyline) => boolean,
	blocks: readonly BlockRule[] = [], land?: Land
): VectorPolyline[] {
	const about = rules.map(rule => ({rule, lines: own.lines.filter(line => isJudged(rule, line) && !isChosen(polylines[line.index]))})).filter(({lines}) => lines.length > 0);

	if (about.length === 0) {
		return polylines;
	}

	const places = new Places(getTiles(own, tileY, around), blocks, land);
	const parts = new Map<number, VectorPolyline[]>();

	for (const {rule, lines} of about) {
		const needed = getNeeded(rule, places.tiles);

		if (needed?.length === 0) {
			continue;
		}

		const judge = new Judge(rule, places, needed);

		for (const line of lines) {
			if (parts.has(line.index)) {
				continue;
			}

			const runs = judge.getRuns(line);
			const outside = runs.length === 0 && rule.second.isAsMapped ? judge.getTypeOutside(line) : null;

			if (outside) {
				runs.push(outside);
			}

			// a line that only touches the tile is the next one's
			if (runs.some(({type}) => !type.isAsMapped)) {
				parts.set(line.index, split(polylines[line.index], runs, rule.name));
			}
		}
	}

	return parts.size === 0 ? polylines : polylines.flatMap((line, i) => parts.get(i) ?? [line]);
}
