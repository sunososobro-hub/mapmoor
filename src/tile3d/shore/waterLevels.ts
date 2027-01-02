import type {Point} from './shores.ts';

// How high the water of a canal stands (#214): level from bank to bank, and never higher than upstream. The land is known too coarsely to show a canal,
// so the water is a given drop below the lower of its banks, and stays as low as it once was: where the land rises again the walls are higher.
// A height depends on the water within `reach` upstream only, and that lies in the tiles around: two tiles agree where they meet.
// Nothing here knows what kind of water it is. Lengths are meters, places map units in the tile

export interface LevelLine {
	/** Downstream */
	points: Point[];
	halfWidth: number;
}

export interface LevelRules {
	/** From the lower bank down to the water */
	drop: number;
	/** So far below the lower bank at most: behind a hump of the land longer than `level` the water does rise again */
	most: number;
	/** The bank is measured so far beyond the edge of the water */
	beside: number;
	/** A height every so many meters */
	step: number;
	/** Up to here upstream all water counts in full, then less and less until `reach` */
	level: number;
	reach: number;
	/** Where one runs into another it comes down to that one's height, by so much for each meter */
	ease: number;
}

export const DefaultLevelRules: LevelRules = {drop: 1.3, most: 3, beside: 0.5, step: 10, level: 300, reach: 540, ease: 0.05};

/** Ends nearer than this to a line meet it. Map units: pieces of one line in two tiles may be a grid step apart */
const Meets = 0.6;
/** Counts as so much higher at `reach`: more than any canal is deep */
const Faded = 5;
/** Heights are worked out so far beyond the edge of the tile, for what runs into something there. And so far beside the water one may ask. Map units */
const Margin = 90;
const Around = 4;
const Squares = 16;

interface Sample {
	at: Point;
	/** Beside the line, on either side */
	banks: [Point, Point];
	line: number;
	upstream: {from: number; length: number}[];
}

interface Segment {
	a: number;
	b: number;
}

type GetHeights = (positions: Float64Array) => Promise<Float64Array>;

/** Nearest place on a stretch: 0 to 1 along it, and how far off */
function findNearest([x, z]: Point, a: Point, b: Point): [t: number, distance: number] {
	const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
	const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));

	return [t, Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z)];
}

const getLength = (a: Point, b: Point): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

export default class WaterLevels {
	private readonly squares: Map<number, Segment[]> = new Map();

	private constructor(
		private readonly samples: Sample[], private readonly heights: Map<number, number>, private readonly lines: LevelLine[], private readonly size: number
	) {
		samples.forEach(({line, at}, b) => {
			const a = b - 1;

			if (samples[a]?.line !== line || !heights.has(a) || !heights.has(b)) {
				return;
			}

			const margin = lines[line].halfWidth + Around;
			const [from, to] = [Math.min, Math.max].map((pick, i) => [0, 1].map(k => this.toSquare(pick(samples[a].at[k], at[k]) + (i * 2 - 1) * margin)));

			for (let i = from[0]; i <= to[0]; i++) {
				for (let j = from[1]; j <= to[1]; j++) {
					const key = i * 1000 + j;
					const own = this.squares.get(key);

					own ? own.push({a, b}) : this.squares.set(key, [{a, b}]);
				}
			}
		});
	}

	private toSquare(v: number): number {
		return Math.floor(v / this.size * Squares) + Squares;
	}

	/**
	 * @param lines of this tile and the ones around it, each piece as its tile has it
	 * @param getHeights of the land as it is without roads and houses, which each tile knows for itself only. Meters
	 * @param size of the tile @param scale map units in a meter
	 */
	public static async create(lines: LevelLine[], getHeights: GetHeights, size: number, scale: number, rules: LevelRules): Promise<WaterLevels | null> {
		const samples = getSamples(lines, rules.step * scale, rules.beside * scale);
		const isNear = ({at}: Sample): boolean => at.every(v => v > -Margin && v < size + Margin);
		const wanted = samples.map((_, i) => i).filter(i => isNear(samples[i]));

		if (!wanted.some(i => samples[i].at.every(v => v >= 0 && v <= size))) {
			return null;
		}

		const joins = connect(samples, lines);
		const reach = Math.min(rules.reach * scale, size * 0.98), full = Math.min(rules.level * scale, reach * 0.6);
		const above = new Map(wanted.map(i => [i, lookUpstream(samples, i, reach)]));
		const asked = [...new Set([...above.values()].flatMap(found => [...found.keys()]))];
		const known = await getHeights(Float64Array.from(asked.flatMap(i => samples[i].banks.flat())));
		const banks = new Map(asked.map((i, k) => [i, Math.min(known[k * 2], known[k * 2 + 1])]));
		const heights = new Map<number, number>();

		for (const [i, found] of above) {
			let lowest = Infinity;

			for (const [from, length] of found) {
				lowest = Math.min(lowest, banks.get(from) + Faded * (Math.max(0, length - full) / (reach - full)) ** 2);
			}

			heights.set(i, Math.max(lowest - rules.drop, banks.get(i) - rules.most));
		}

		ease(samples, lines, heights, joins, rules.ease / scale);

		return new WaterLevels(samples, heights, lines, size);
	}

	/** Meters, as the heights it was made from. Null away from the water */
	public getAt(x: number, z: number): number | null {
		let [nearest, height]: [number, number | null] = [Infinity, null];

		for (const {a, b} of this.squares.get(this.toSquare(x) * 1000 + this.toSquare(z)) ?? []) {
			const [t, distance] = findNearest([x, z], this.samples[a].at, this.samples[b].at);
			const off = distance - this.lines[this.samples[a].line].halfWidth;

			if (off < Around && distance < nearest) {
				nearest = distance;
				height = this.heights.get(a) * (1 - t) + this.heights.get(b) * t;
			}
		}

		return height;
	}
}

function getSamples(lines: LevelLine[], step: number, beside: number): Sample[] {
	return lines.flatMap(({points, halfWidth}, line) => {
		const places: Point[] = [points[0]];

		points.slice(1).forEach((b, i) => {
			const a = points[i], length = getLength(a, b), count = Math.ceil(length / step);

			for (let k = 1; k <= count && length > 1e-6; k++) {
				places.push([a[0] + (b[0] - a[0]) * k / count, a[1] + (b[1] - a[1]) * k / count]);
			}
		});

		return places.length < 2 ? [] : places.map((at, i): Sample => {
			const [a, b] = [places[Math.max(0, i - 1)], places[Math.min(places.length - 1, i + 1)]];
			const length = getLength(a, b) || 1, off = halfWidth + beside;
			const [nx, nz] = [-(b[1] - a[1]) / length * off, (b[0] - a[0]) / length * off];

			return {
				at, line, banks: [[at[0] + nx, at[1] + nz], [at[0] - nx, at[1] - nz]],
				upstream: i > 0 ? [{from: -1, length: getLength(places[i - 1], at)}] : []
			};
		});
	}).map((sample, i) => ({...sample, upstream: sample.upstream.map(({length}) => ({from: i - 1, length}))}));
}

/** A line that ends at another */
interface Join {
	end: number;
	a: number;
	b: number;
	t: number;
}

/** Where a line begins or ends at another the water goes on */
function connect(samples: Sample[], lines: LevelLine[]): Join[] {
	const joins: Join[] = [];

	samples.forEach((sample, i) => {
		const isFirst = samples[i - 1]?.line !== sample.line, isLast = samples[i + 1]?.line !== sample.line;

		if (!isFirst && !isLast) {
			return;
		}

		const nearest = new Map<number, {a: number; t: number; distance: number}>();

		for (let a = 0; a + 1 < samples.length; a++) {
			if (samples[a].line === samples[a + 1].line && samples[a].line !== sample.line) {
				const [t, distance] = findNearest(sample.at, samples[a].at, samples[a + 1].at);

				if (distance < Meets && distance < (nearest.get(samples[a].line)?.distance ?? Infinity)) {
					nearest.set(samples[a].line, {a, t, distance});
				}
			}
		}

		for (const {a, t} of nearest.values()) {
			const b = a + 1, length = getLength(samples[a].at, samples[b].at);

			if (isLast) {
				const isAtStart = t * length < Meets;

				samples[isAtStart ? a : b].upstream.push({from: i, length: isAtStart ? 0 : (1 - t) * length});
				joins.push({end: i, a, b, t});
			} else {
				const isAtEnd = (1 - t) * length < Meets;

				sample.upstream.push({from: isAtEnd ? b : a, length: isAtEnd ? 0 : t * length});
			}
		}
	});

	return joins;
}

/** All there is upstream, and how far */
function lookUpstream(samples: Sample[], start: number, reach: number): Map<number, number> {
	const found = new Map([[start, 0]]);
	const todo = [start];

	while (todo.length > 0) {
		const i = todo.shift();

		for (const {from, length} of samples[i].upstream) {
			const away = found.get(i) + length;

			if (away <= reach && away < (found.get(from) ?? Infinity) - 1e-9) {
				found.set(from, away);
				todo.push(from);
			}
		}
	}

	return found;
}

/** No step where one runs into another */
function ease(samples: Sample[], lines: LevelLine[], heights: Map<number, number>, joins: Join[], slope: number): void {
	for (const {end, a, b, t} of joins) {
		if (!heights.has(a) || !heights.has(b)) {
			continue;
		}

		const height = heights.get(a) * (1 - t) + heights.get(b) * t, half = lines[samples[a].line].halfWidth;
		let away = 0;

		for (let i = end; samples[i]?.line === samples[end].line && heights.has(i); i--) {
			const most = height + Math.max(0, away - half) * slope;

			if (heights.get(i) <= most) {
				break;
			}

			heights.set(i, most);
			away += i > 0 ? getLength(samples[i].at, samples[i - 1].at) : 0;
		}
	}
}
