import type {VectorArea, VectorFeatureCollection} from '../vector.js';
import type {BlockEvidence, BlockRule, Judgement, NeighbourKind, Rule} from '../neighbours.ts';
import {getPieces, getStrip, grow, intersect, subtract, toArea, unite, type Area} from '../tile3d/taiwan/polygons.ts';
import {getCorner, type Tile} from './places.ts';
import {getSquare, isStreet, type Shapes, TileSize, Units} from './surroundings.ts';

// Ground in blocks (#87): the land is cut along the water, walls, streets, houses and all the map draws, and what is left in one piece is the
// same ground from edge to edge. Each tile is painted in squares from what it has itself, so every tile that looks at it sees the same squares;
// a block counts only where all of it can be seen, which is the same for every tile it lies on. What is larger is left to the other rules

/** Squares a side of a tile: 2.2 m in Taiwan */
const Side = 256;
const Cell = Units / Side;
/** A line with no width still takes the squares it runs through. Of a square, from its middle */
const Thin = 0.8;
/** So far from its squares a block goes on to what is really at its edge. Of a square */
const Margin = 1.6;
/** Squares around the tile that are laid too, as the map has things a little beyond its edge */
const Rim = 4;
const WalkWidth = 2;
const StreetWidth = 6;

/**
 * What can lie on a square. The later ones are painted over the earlier. 0 is bare ground, `port` is ground as well, and so is `roadway` unless
 * the rule cuts there: here it is a service road or a track, and only where it runs over such ground
 */
const Painted = ['port', 'roadway', 'grass', 'sand', 'paved', 'park', 'farmland', 'forest', 'breakwater', 'water', 'basin', 'building', 'path', 'street', 'wall'] as const satisfies readonly NeighbourKind[];
const Port = Painted.indexOf('port') + 1;
const Lane = Painted.indexOf('roadway') + 1;
/** Beyond what can be seen */
const Unknown = 255;
const isGround = (code: number, rule: BlockRule): boolean => code === 0 || code === Port || code === Lane && !rule.isCutByLanes;

const Squares = new WeakMap<Shapes, Uint8Array>();

/** What lies on each square of a tile, by what the tile itself has */
function paint(shapes: Shapes, unitsPerMeter: number): Uint8Array {
	const known = Squares.get(shapes);

	if (known) {
		return known;
	}

	const squares = new Uint8Array(Side * Side);

	Painted.filter(kind => kind !== 'roadway').forEach(kind => {
		const i = Painted.indexOf(kind);

		for (const area of shapes.areas) {
			// The kind of ground a tag gives a port is not for a rule to change
			if (area.kind === kind) {
				fill(squares, area.rings, kind === 'port' && area.hasSurface ? Painted.indexOf('paved') + 1 : i + 1);
			}
		}

		for (const line of shapes.lines) {
			if (kind === 'street' ? line.kind === 'roadway' && isStreet(line.name) : line.kind === kind && (kind === 'path' || kind === 'wall')) {
				const width = kind === 'wall' ? 0 : line.width || (kind === 'street' ? StreetWidth : WalkWidth);

				draw(squares, line.points, Math.max(Thin * Cell, width / 2 * unitsPerMeter), i + 1);
			}
		}
	});

	for (const line of shapes.lines) {
		if (line.kind === 'roadway' && !isStreet(line.name)) {
			draw(squares, line.points, Math.max(Thin * Cell, (line.width || StreetWidth) / 2 * unitsPerMeter), Lane, true);
		}
	}

	// A tile without anything is out on the sea
	if (shapes.areas.length === 0 && shapes.lines.length === 0) {
		squares.fill(Painted.indexOf('water') + 1);
	}

	Squares.set(shapes, squares);

	return squares;
}

/** The squares with their middle inside, row by row */
function fill(squares: Uint8Array, rings: Int32Array[], code: number): void {
	const rows = new Map<number, number[]>();

	for (const ring of rings) {
		for (let k = 2; k < ring.length; k += 2) {
			const [ax, az, bx, bz] = [ring[k - 2], ring[k - 1], ring[k], ring[k + 1]];
			const low = Math.max(0, Math.ceil(Math.min(ax, bx) / Cell - 0.5)), high = Math.min(Side, Math.ceil(Math.max(ax, bx) / Cell - 0.5));

			for (let i = low; i < high; i++) {
				const at = az + (bz - az) * ((i + 0.5) * Cell - ax) / (bx - ax);
				const row = rows.get(i);

				row ? row.push(at) : rows.set(i, [at]);
			}
		}
	}

	for (const [i, row] of rows) {
		row.sort((a, b) => a - b);

		for (let k = 1; k < row.length; k += 2) {
			const from = Math.max(0, Math.ceil(row[k - 1] / Cell - 0.5)), to = Math.min(Side, Math.ceil(row[k] / Cell - 0.5));

			if (from < to) {
				squares.fill(code, i * Side + from, i * Side + to);
			}
		}
	}
}

function draw(squares: Uint8Array, points: Int32Array, reach: number, code: number, isOnGround: boolean = false): void {
	const clamp = (v: number): number => Math.min(Side - 1, Math.max(0, Math.floor(v / Cell)));

	for (let k = 2; k < points.length; k += 2) {
		const [ax, az, bx, bz] = [points[k - 2], points[k - 1], points[k], points[k + 1]];

		for (let i = clamp(Math.min(ax, bx) - reach); i <= clamp(Math.max(ax, bx) + reach); i++) {
			for (let j = clamp(Math.min(az, bz) - reach); j <= clamp(Math.max(az, bz) + reach); j++) {
				if ((!isOnGround || squares[i * Side + j] <= Port) && getSquare((i + 0.5) * Cell, (j + 0.5) * Cell, ax, az, bx, bz) <= reach * reach) {
					squares[i * Side + j] = code;
				}
			}
		}
	}
}

/** Whether a tile has anything that makes it ask about a rule. The water of a harbour may go on from the next tile; a pond does not */
function isMinding({needs, hints = []}: BlockRule, {areas, lines}: Shapes): boolean {
	return areas.some(({kind, rings}) => needs.includes(kind) ||
		hints.includes(kind) && rings.some(ring => ring.some(v => v <= 0 || v >= Units))) || lines.some(({kind}) => needs.includes(kind));
}

interface Block {
	isWhole: boolean;
	sum: number;
	/** Squares of three tiles by three, by row */
	squares: number[];
}

/** From the south west of the nine tiles */
const Wide = Side * 3;

/** The blocks that lie on the tile in the middle, and what a rule says of them */
class Blocks {
	private readonly codes: (Uint8Array | null)[] = Array.from({length: 9}, () => null);
	private readonly labels: Int32Array = new Int32Array(Wide * Wide);
	private readonly found: Block[] = [];
	private readonly maxSpan: number;
	private readonly maxCount: number;
	private readonly rule: BlockRule;

	public constructor(rule: BlockRule, tiles: readonly Pick<Tile, 'x' | 'z' | 'shapes' | 'unitsPerMeter'>[]) {
		const meters = Cell / tiles[0].unitsPerMeter;

		this.rule = rule;
		this.maxSpan = rule.maxSpan / meters;
		this.maxCount = rule.maxSize / meters ** 2;

		for (const {x, z, shapes, unitsPerMeter} of tiles) {
			if (isMinding(rule, shapes) || shapes.areas.length === 0 && shapes.lines.length === 0) {
				this.codes[(x / Units + 1) * 3 + z / Units + 1] = paint(shapes, unitsPerMeter);
			}
		}
	}

	private getCode(i: number, j: number): number {
		return i < 0 || j < 0 || i >= Wide || j >= Wide ? Unknown :
			this.codes[Math.floor(i / Side) * 3 + Math.floor(j / Side)]?.[i % Side * Side + j % Side] ?? Unknown;
	}

	/** The block with this square; null where that is no ground */
	public getAt(i: number, j: number): Block | null {
		if (!isGround(this.getCode(i, j), this.rule)) {
			return null;
		}

		const known = this.labels[i * Wide + j];

		return known > 0 ? this.found[known - 1] : this.grow(i, j);
	}

	private grow(i: number, j: number): Block {
		const label = this.found.length + 1;
		const block: Block = {isWhole: true, sum: 0, squares: [i * Wide + j]};
		const edges = new Map<number, number>();
		let [low, high, left, right, sides, ports] = [i, i, j, j, 0, 0];

		this.found.push(block);
		this.labels[i * Wide + j] = label;

		for (let k = 0; k < block.squares.length && block.isWhole; k++) {
			const at = block.squares[k], m = Math.floor(at / Wide), n = at % Wide;

			[low, high, left, right] = [Math.min(low, m), Math.max(high, m), Math.min(left, n), Math.max(right, n)];
			ports += this.getCode(m, n) === Port ? 1 : 0;

			if (high - low >= this.maxSpan || right - left >= this.maxSpan || block.squares.length > this.maxCount) {
				block.isWhole = false;
			}

			for (const [di, dj] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
				const code = this.getCode(m + di, n + dj), next = (m + di) * Wide + n + dj;

				if (code === Unknown) {
					block.isWhole = false;
				} else if (!isGround(code, this.rule)) {
					sides++;
					edges.set(code, (edges.get(code) ?? 0) + 1);
				} else if (this.labels[next] === 0) {
					this.labels[next] = label;
					block.squares.push(next);
				} else if (this.labels[next] !== label) {
					// It ran into one that was given up
					block.isWhole = false;
				}
			}
		}

		if (block.isWhole) {
			const weigh = (one: BlockEvidence): number => Math.min(1, ('edge' in one ?
				(edges.get(Painted.indexOf(one.edge as typeof Painted[number]) + 1) ?? 0) / (sides || 1) : ports / block.squares.length) / one.full);

			block.sum = this.rule.evidence.reduce((sum, one) => sum + one.weight * weigh(one), 0);
		}

		return block;
	}

	public isJudged(block: Block | null): block is Block {
		return block !== null && block.isWhole && block.sum >= this.rule.threshold;
	}
}

const isForBlocks = (rule: Rule): rule is BlockRule => rule.kind === 'block';

/** The same blocks are asked for by the ground and by the lines on it */
const Last = new WeakMap<Shapes, {rule: BlockRule; around: readonly Shapes[]; blocks: Blocks}[]>();

function getBlocks(rule: BlockRule, tiles: readonly Pick<Tile, 'x' | 'z' | 'shapes' | 'unitsPerMeter'>[]): Blocks {
	const [{shapes}] = tiles, known = Last.get(shapes) ?? [];
	const same = known.find(one => one.rule === rule && one.around.length === tiles.length && one.around.every((other, i) => other === tiles[i].shapes));

	if (same) {
		return same.blocks;
	}

	const blocks = new Blocks(rule, tiles);

	Last.set(shapes, [...known.filter(one => one.rule !== rule), {rule, around: tiles.map(tile => tile.shapes), blocks}]);

	return blocks;
}

/** So many squares from the middle of a road there is ground beside it */
const Beside = 5;

/** How much of a place, units from the corner of the tile that asks, is in a block the rule says yes to: 0 to 1. On a road that cuts them it is what lies around */
export function getBlockShare(rule: BlockRule, tiles: readonly Tile[], [x, z]: readonly [number, number]): number {
	if (!isMinding(rule, tiles[0].shapes)) {
		return 0;
	}

	const blocks = getBlocks(rule, tiles), [i, j] = [Math.floor(x / Cell) + Side, Math.floor(z / Cell) + Side], own = blocks.getAt(i, j);

	if (own) {
		return blocks.isJudged(own) ? 1 : 0;
	}

	let yes = 0, no = 0;

	for (const [di, dj] of [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]]) {
		for (let k = 1; k <= Beside; k++) {
			const block = blocks.getAt(i + di * k, j + dj * k);

			if (block) {
				blocks.isJudged(block) ? yes++ : no++;
				break;
			}
		}
	}

	return yes / (yes + no || 1);
}

/** The tiles a block that lies on this one can reach without being too wide */
export function getAskedForBlocks(rule: BlockRule, own: Shapes, unitsPerMeter: number): [number, number][] {
	if (!isMinding(rule, own)) {
		return [];
	}

	const squares = paint(own, unitsPerMeter), seen = new Uint8Array(Side * Side), asked = new Set<string>();
	const span = Math.ceil(rule.maxSpan * unitsPerMeter / Cell) + 1;

	for (let edge = 0; edge < Side * 4; edge++) {
		const k = edge % Side, start = [k, (Side - 1) * Side + k, k * Side, k * Side + Side - 1][Math.floor(edge / Side)];

		if (seen[start] || !isGround(squares[start], rule)) {
			continue;
		}

		const open = [start];
		let [low, high, left, right] = [Side, 0, Side, 0];

		seen[start] = 1;

		while (open.length > 0) {
			const at = open.pop()!, i = Math.floor(at / Side), j = at % Side;

			[low, high, left, right] = [Math.min(low, i), Math.max(high, i), Math.min(left, j), Math.max(right, j)];

			for (const next of [i > 0 ? at - Side : -1, i < Side - 1 ? at + Side : -1, j > 0 ? at - 1 : -1, j < Side - 1 ? at + 1 : -1]) {
				if (next >= 0 && !seen[next] && isGround(squares[next], rule)) {
					seen[next] = 1;
					open.push(next);
				}
			}
		}

		if (high - low >= span || right - left >= span) {
			continue;
		}

		for (const dx of [-1, 0, 1]) {
			for (const dy of [-1, 0, 1]) {
				const {x, z} = getCorner(dx, dy);

				if ((dx || dy) && (x === 0 || (x > 0 ? low + span > Side : high - span < 0)) && (z === 0 || (z > 0 ? left + span > Side : right - span < 0))) {
					asked.add(`${dx}/${dy}`);
				}
			}
		}
	}

	return [-1, 0, 1].flatMap(dy => [-1, 0, 1].map((dx): [number, number] => [dx, dy])).filter(([dx, dy]) => asked.has(`${dx}/${dy}`));
}

/** The ground of the blocks on a tile, meters. What cuts them is taken away as the map draws it, so the edges are as straight as that */
export function layBlocks(
	rules: readonly Rule[], tiles: readonly Tile[], {areas, polylines}: Pick<VectorFeatureCollection, 'areas' | 'polylines'>, scale: number
): {ground: Area; rule: BlockRule; judgement: Judgement}[] {
	return rules.filter(isForBlocks).flatMap(rule => {
		if (!isMinding(rule, tiles[0].shapes)) {
			return [];
		}

		const blocks = getBlocks(rule, tiles), size = Cell * TileSize / Units / scale;
		const strips: [number, number][][] = [];
		let sum = 0, count = 0;

		for (let i = Side - Rim; i < Side * 2 + Rim; i++) {
			let from = -1;

			for (let j = Side - Rim; j <= Side * 2 + Rim; j++) {
				const block = j < Side * 2 + Rim ? blocks.getAt(i, j) : null, isIn = blocks.isJudged(block);

				if (isIn) {
					sum += block.sum;
					count++;
				}

				if (isIn && from < 0) {
					from = j;
				} else if (!isIn && from >= 0) {
					const [x, z0, z1] = [(i - Side) * size, (from - Side) * size, (j - Side) * size];

					strips.push([[x, z0], [x + size, z0], [x + size, z1], [x, z1]]);
					from = -1;
				}
			}
		}

		if (count === 0) {
			return [];
		}

		const squares = unite(toArea(strips, true));
		const toMeters = (nodes: {x: number; y: number}[]): [number, number][] => nodes.map(n => [n.x / scale, n.y / scale]);
		const mapped = areas.filter(({descriptor: {type, harbourKind, harbourType, surface}}) =>
			type !== 'building' && type !== 'buildingPart' && (type !== 'harbour' || harbourKind === 'basin' || harbourType === 'breakwater' || surface !== undefined));
		const edges = [
			...mapped.map((area: VectorArea) => subtract(
				unite(...area.rings.filter(({type}) => type !== 0).map(({nodes}) => toArea([toMeters(nodes)], true))),
				unite(...area.rings.filter(({type}) => type === 0).map(({nodes}) => toArea([toMeters(nodes)], true)))
			)),
			...polylines.filter(({descriptor: {type, pathType, roadClass, side}, nodes}) => nodes.length > 1 && !side && (type === 'wall' ||
				type === 'path' && (pathType === 'roadway' ? isStreet(roadClass) : pathType === 'footway' || pathType === 'cycleway')))
				.map(({descriptor, nodes}) => getStrip(toMeters(nodes), descriptor.type === 'wall' ? 0.1 :
					descriptor.width || (descriptor.pathType === 'roadway' ? StreetWidth : WalkWidth)))
		];
		// Across a wall lies another block
		const ground = getPieces(subtract(grow(squares, Margin * size, false), unite(...edges)))
			.map(({outer, holes}) => subtract(toArea([outer], true), toArea(holes, true)))
			.filter(piece => intersect(piece, squares).length > 0);
		const mean = sum / count;

		return [{
			ground: unite(...ground), rule, judgement: {
				...rule.first, rule: rule.name, confidence: Math.round(Math.min(1, Math.max(0, (mean - rule.threshold) / (1 - rule.threshold))) * 100) / 100
			}
		}];
	});
}
