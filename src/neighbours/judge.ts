import type {VectorNode, VectorPolyline} from '../vector.js';
import type {Evidence, JudgedType, Judgement, NeighbourKind, NeighbourRule} from '../neighbours.ts';
import {getDistance, getSquare, type Line, type Shapes, TileIndex, TileSize, Units} from './surroundings.ts';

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
}

interface Joint {
	piece: Piece;
	end: 0 | 1;
	length: number;
}

type Place = [number, number];

interface Tile {
	dx: number;
	dy: number;
	/** Where its corner lies, units */
	x: number;
	z: number;
	unitsPerMeter: number;
	index: TileIndex;
	shapes: Shapes;
}

/** Of zoom 16, in the middle of the tile */
function getUnitsPerMeter(tileY: number): number {
	return Units / TileSize * Math.cosh(Math.PI * (1 - (tileY + 0.5) / 32768));
}

const getFar = (evidence: Evidence): number =>
	'near' in evidence ? evidence.none : 'count' in evidence ? evidence.within : 'pipeUnder' in evidence ? evidence.none + evidence.within : 0;

export const getReachOf = ({window, evidence}: NeighbourRule): number =>
	window + evidence.reduce((far, one) => Math.max(far, getFar(one)), 0);

const isAbout = (rule: NeighbourRule, {kind, name}: Line): boolean =>
	kind === rule.kind && name !== undefined && (rule.judged.includes(name) || name in (rule.tagged ?? {}));

const isJudged = (rule: NeighbourRule, line: Line): boolean =>
	line.kind === rule.kind && line.name !== undefined && rule.judged.includes(line.name) &&
	!(rule.isSurfaceTrusted && line.hasSurface) && line.width <= (rule.maxWidth ?? Infinity);

/** Units from a place to the square of a tile, which is beside or around it */
const getGap = (x: number, z: number, tile: Pick<Tile, 'x' | 'z'>): number =>
	Math.hypot(Math.max(tile.x - x, 0, x - tile.x - Units), Math.max(tile.z - z, 0, z - tile.z - Units));

/** x is north: a tile further down the map lies at a smaller one */
const getCorner = (dx: number, dy: number): Pick<Tile, 'x' | 'z'> => ({x: -dy * Units, z: dx * Units});

export function getAsked({lines}: Shapes, tileY: number, rules: readonly NeighbourRule[]): [number, number][] {
	const asked: [number, number][] = [];
	const wanted = rules.map(rule => ({
		// the rows of tiles differ a little in how long a meter is
		reach: getReachOf(rule) * getUnitsPerMeter(tileY) * 1.01 + Touch, lines: lines.filter(line => isJudged(rule, line))
	}));

	for (let dy = -1; dy <= 1; dy++) {
		for (let dx = -1; dx <= 1; dx++) {
			const corner = getCorner(dx, dy);

			if ((dx || dy) && wanted.some(({reach, lines}) => lines.some(({points}) => {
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

const isClose = (a: Place, b: Place, reach: number): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= reach;

/** Judges every place of the lines of one rule */
class Judge {
	private readonly pieces: Piece[];
	/** Where a line stops beside a road */
	private readonly pipes: {place: Place; piece: Piece; end: 0 | 1}[] = [];
	private readonly rule: NeighbourRule;
	/** The first is the one that asks */
	private readonly tiles: Tile[];

	public constructor(rule: NeighbourRule, tiles: Tile[]) {
		this.rule = rule;
		this.tiles = tiles;
		this.pieces = tiles.flatMap(tile => tile.shapes.lines.filter(line => isAbout(rule, line)).flatMap(line => cut(tile, line)));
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

		const pipe = this.rule.evidence.find((one): one is Extract<Evidence, {pipeUnder: NeighbourKind}> => 'pipeUnder' in one);

		for (const piece of this.pieces) {
			for (const end of [0, 1] as const) {
				const place = piece.ends[end];
				const others = around(place).filter(other => other.piece !== piece && isClose(other.piece.ends[other.end], place, Touch));

				piece.joined[end].push(...others.map(other => ({...other, length: 0})));

				if (pipe && others.length === 0 && piece.isEnd[end] && !this.isOnLine(place, piece) &&
					this.getNearest(pipe.pipeUnder, place, pipe.within, piece.tile) <= pipe.within &&
					this.getNearest('water', place, 2, piece.tile) > 2) {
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
		return this.near(x, z, Touch).some(tile => tile.shapes.lines.some(line => {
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

	/** Tiles with something within reach. Not one more: the next tile would not have it, and may round what both have otherwise */
	private near(x: number, z: number, reach: number): Tile[] {
		return this.tiles.filter(tile => getGap(x, z, tile) <= reach);
	}

	/** Meters to the edge of the nearest one, Infinity if none is within `reach` meters */
	private getNearest(kind: NeighbourKind, [x, z]: Place, reach: number, {unitsPerMeter}: Tile): number {
		// a wide road is closer than its middle
		const units = (reach + (kind === 'roadway' || kind === 'waterway' ? 15 : 0)) * unitsPerMeter;
		let nearest = Infinity;

		for (const tile of this.near(x, z, reach * unitsPerMeter)) {
			for (const thing of tile.index.find(kind, x - tile.x, z - tile.z, units)) {
				nearest = Math.min(nearest, Math.max(0, getDistance(x - tile.x, z - tile.z, thing) / unitsPerMeter - thing.half));
			}
		}

		return nearest <= reach ? nearest : Infinity;
	}

	private weigh(evidence: Evidence, {middle, tile}: Piece): number {
		const ramp = (distance: number, full: number, none: number): number => Math.min(1, Math.max(0, (none - distance) / (none - full)));

		if ('near' in evidence) {
			return ramp(this.getNearest(evidence.near, middle, evidence.none, tile), evidence.full, evidence.none);
		}

		if ('count' in evidence) {
			const [x, z] = middle, reach = evidence.within * tile.unitsPerMeter;
			const ids = new Set<string>();

			for (const other of this.near(x, z, reach)) {
				for (const thing of other.index.find(evidence.count, x - other.x, z - other.z, reach)) {
					if (!ids.has(thing.id) && getDistance(x - other.x, z - other.z, thing) <= reach) {
						ids.add(thing.id);
					}
				}
			}

			return Math.min(1, ids.size / evidence.full);
		}

		if ('inside' in evidence) {
			return this.getNearest(evidence.inside, middle, 0, tile) === 0 ? 1 : 0;
		}

		const nearest = this.pipes.reduce((least, {place}) => Math.min(least, Math.hypot(place[0] - middle[0], place[1] - middle[1])), Infinity);

		return ramp(nearest / tile.unitsPerMeter, 0, evidence.none);
	}

	/** By what lies around this place alone */
	private getScore(piece: Piece): number {
		const tag = this.rule.tagged?.[piece.line.name!];

		return piece.score ??= tag !== undefined ? tag * Fine :
			Math.round(Math.min(1, Math.max(0, this.rule.evidence.reduce((sum, one) => sum + one.weight * this.weigh(one, piece), 0))) * Fine);
	}

	/** With what is said up and down the line, over its ends to the lines it is joined to; 0 to 1 */
	private getSmoothScore(piece: Piece): number {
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

	/** Runs of the same type along each line of the tile that asks */
	public getRuns(line: Line): Run[] {
		const {threshold, first, second} = this.rule;
		const runs: Run[] = [];

		for (const piece of this.pieces) {
			if (piece.line !== line || piece.tile !== this.tiles[0]) {
				continue;
			}

			const score = this.getSmoothScore(piece);
			const type = score >= threshold ? first : second;
			const sure = (score >= threshold ? (score - threshold) / (1 - threshold) : (threshold - score) / threshold) * piece.length;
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
	polylines: VectorPolyline[], own: Shapes, tileY: number, around: {dx: number; dy: number; shapes: Shapes}[], rules: readonly NeighbourRule[]
): VectorPolyline[] {
	const about = rules.map(rule => ({rule, lines: own.lines.filter(line => isJudged(rule, line))})).filter(({lines}) => lines.length > 0);

	if (about.length === 0) {
		return polylines;
	}

	const tiles = [{dx: 0, dy: 0, shapes: own}, ...around].map(({dx, dy, shapes}): Tile => ({
		dx, dy, shapes, ...getCorner(dx, dy), unitsPerMeter: getUnitsPerMeter(tileY + dy), index: new TileIndex(shapes)
	}));
	const parts = new Map<number, VectorPolyline[]>();

	for (const {rule, lines} of about) {
		const judge = new Judge(rule, tiles);

		for (const line of lines) {
			const runs = judge.getRuns(line);

			// a line that only touches the tile is the next one's
			if (runs.length > 0) {
				parts.set(line.index, split(polylines[line.index], runs, rule.name));
			}
		}
	}

	return polylines.flatMap((line, i) => parts.get(i) ?? [line]);
}
