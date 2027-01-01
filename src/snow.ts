// Where snow lies, from nothing but the shape of the land (mapmoor#107): how high, how steep, facing where, hollow or ridge.
// No noise, no names of mountains, no seasons: the line comes from the caller. How snow looks is not decided here either.

/** Meters are meters on the ground. What the map stretches (Mercator) comes in with the scales */
export interface SnowRules {
	/** Snow begins here on open, flat ground: meters above the sea. Left out or null: there is none, and nothing is worked out */
	line?: number | null;
	/** That many meters above the line the ground is covered */
	edge: number;
	/** Where the sun stands at noon, degrees clockwise from north: 180 north of the tropics, 0 south of them */
	sun: number;
	/** Meters a wall would have its line higher on the side of the sun, and lower on the other. A slope has its share of that */
	aspect?: number;
	/** Meters the line is lower in a deep gully and higher on a sharp ridge */
	hollow?: number;
	/** Share the wind takes from a sharp ridge, however high it is. 0 to 1 */
	blown?: number;
	/** Meters around a place that tell a gully from a ridge */
	reach?: number;
	/** Rise per meter at which snow begins to slide off, and at which none is left */
	steep?: readonly [number, number];
}

/** What is used where the rules say nothing */
export const SnowDefaults = {aspect: 250, hollow: 250, blown: 0.5, reach: 90, steep: [0.9, 1.6]} as const;

/** `SnowDefaults`, for a game that got this code at run time */
export function getSnowDefaults(): typeof SnowDefaults {
	return SnowDefaults;
}

/** The two kinds of meters, both asked for so that they cannot be mixed up unnoticed */
export interface LandScales {
	/** Map units in a meter on the ground: `1 / cos(latitude)` on a Mercator map */
	scale: number;
	/** What a meter is in the heights: 1 as surveys and height tiles have them, `scale` where they are stretched along with the map */
	heightScale: number;
	/** Map units from one height to the next. Slopes are measured over that, so a place and a picture agree only with the same spacing */
	spacing: number;
}

export interface LandPlace extends LandScales {
	/** To the north */
	x: number;
	/** To the east */
	z: number;
	/** null or NaN where it is not known */
	getHeight: (x: number, z: number) => number | null;
}

export interface LandTile extends LandScales {
	/** Heights along a side of the tile */
	size: number;
	/**
	 * Its heights (0, 0) and those of the tiles around it, as many to the east and to the south; rows from north to south, each
	 * from west to east. null: not there, and the edge on that side is a guess until it is
	 */
	getTile: (east: number, south: number) => ArrayLike<number> | null;
	/** Pixels of the neighbors to have around the picture, so that it can be read smoothly up to the edge. 0 when left out */
	border?: number;
}

export interface SnowMap {
	/** Pixels along a side, the border included */
	size: number;
	/** How much of the ground is covered, 0 to 255, in the order of the heights */
	amount: Uint8Array;
}

export interface LandForm {
	/** Rise per meter */
	slope: number;
	/** 1 in a deep gully, -1 on a sharp ridge, 0 on a slope without either */
	hollow: number;
}

export interface LandFormMap {
	size: number;
	/** Two numbers a pixel: the slope, 255 for `MostSlope` and more, and the hollow, 128 for 0 and 1 to 255 for -1 to 1 */
	form: Uint8Array;
}

/** What 255 stands for in the slopes of `LandFormMap`. Rise per meter */
export const MostSlope = 2.55;
/** A hollow that deep, in meters for each meter of reach, counts as a whole one */
const Deep = 0.3;
/** A gully keeps that share of the snow that would slide off an open slope */
const Kept = 0.4;
/** Opposite each other, one pair after the other: a slope without gullies is no hollow */
const Around: readonly (readonly [number, number])[] = [
	[0, 1], [0, -1], [1, 0], [-1, 0], [Math.SQRT1_2, Math.SQRT1_2], [-Math.SQRT1_2, -Math.SQRT1_2],
	[Math.SQRT1_2, -Math.SQRT1_2], [-Math.SQRT1_2, Math.SQRT1_2]
];

/** Height so many samples to the east and to the south. NaN where it is not known */
type Sample = (east: number, south: number) => number;

/** One of the eight places around: between two samples, so that nothing jumps when the latitude changes by a little */
interface Spoke {
	near: readonly [number, number];
	far: readonly [number, number];
	/** Of the far one */
	share: number;
}

interface Lay {
	spokes: readonly Spoke[];
	/** Samples the farthest one is away */
	margin: number;
	/** Meters over which the slope is measured */
	run: number;
	/** From the meters a place lies below those around it to its hollow */
	perDepth: number;
}

type Rules = Required<Omit<SnowRules, 'line'>> & {line: number; sunNorth: number; sunEast: number; least: number};

const clamp = (value: number, low: number, high: number): number => value < low ? low : value > high ? high : value;

function smoothstep(from: number, to: number, value: number): number {
	const share = clamp((value - from) / (to - from), 0, 1);

	return share * share * (3 - 2 * share);
}

function getLay({scale, heightScale, spacing}: LandScales, reach: number): Lay {
	for (const [name, value] of Object.entries({scale, heightScale, spacing, reach})) {
		if (!(value > 0 && value < Infinity)) {
			throw new Error(`Snow: ${name} has to be above 0, not ${value}`);
		}
	}

	const step = spacing / scale;
	// Heights farther apart than the reach still tell something
	const away = Math.max(1, reach / step);
	const spokes = Around.map(([east, south]): Spoke => {
		const along = away * Math.max(Math.abs(east), Math.abs(south));
		// A whole number that came out a hair too small stays one
		const near = Math.floor(along + 1e-9);
		const at = (samples: number): [number, number] => [Math.sign(east) * samples, Math.sign(south) * samples];

		return {near: at(near), far: at(near + 1), share: Math.max(0, along - near)};
	});

	return {spokes, margin: Math.floor(away + 1e-9) + 1, run: 2 * step, perDepth: 1 / (away * step * Deep)};
}

/** null without a line */
function getRules(rules: SnowRules): Rules | null {
	if (rules.line === undefined || rules.line === null) {
		return null;
	}

	const {line, edge, sun} = rules;
	const {aspect = SnowDefaults.aspect, hollow = SnowDefaults.hollow, blown = SnowDefaults.blown} = rules;
	const {reach = SnowDefaults.reach, steep = SnowDefaults.steep} = rules;

	if (![line, edge, sun, aspect, hollow, blown, ...steep].every(Number.isFinite) || edge <= 0 || steep[1] <= steep[0]) {
		throw new Error('Snow: line, edge and sun have to be numbers, edge above 0, and steep from a gentle to a steep slope');
	}

	return {
		line, edge, sun, aspect, hollow, blown, reach, steep,
		sunNorth: Math.cos(sun * Math.PI / 180), sunEast: Math.sin(sun * Math.PI / 180),
		least: line - Math.abs(aspect) - Math.abs(hollow)
	};
}

/**
 * The one formula, for a place and for a picture.
 * @param height meters
 * @param north rise per meter that way
 * @param east rise per meter that way
 */
function getCover(rules: Rules, height: number, north: number, east: number, hollow: number): number {
	const slope = Math.sqrt(north * north + east * east);
	// The ground faces down the slope: 0 where it is flat, 1 for a wall on the side of the sun
	const sunny = -(north * rules.sunNorth + east * rules.sunEast) / Math.sqrt(1 + slope * slope);
	const line = rules.line + rules.aspect * sunny - rules.hollow * hollow;
	const fallen = smoothstep(0, 1, (height - line) / rules.edge);

	if (fallen === 0) {
		return 0;
	}

	const slid = smoothstep(rules.steep[0], rules.steep[1], slope) * (1 - Kept * Math.max(0, hollow));

	return clamp(fallen * (1 - slid) * (1 - rules.blown * Math.max(0, -hollow)), 0, 1);
}

/** Rise per meter from both sides, or from the one that is known */
function getRise(ahead: number, here: number, behind: number, run: number): number {
	if (Number.isNaN(ahead)) {
		return Number.isNaN(behind) ? 0 : (here - behind) / run * 2;
	}

	return Number.isNaN(behind) ? (ahead - here) / run * 2 : (ahead - behind) / run;
}

/** Around a place some of whose neighbors may be unknown */
function getShape(sample: Sample, here: number, {spokes, run, perDepth}: Lay): {north: number; east: number; hollow: number} {
	let depth = 0;
	let count = 0;

	for (let i = 0; i < spokes.length; i += 2) {
		const [one, other] = [spokes[i], spokes[i + 1]].map(({near, far, share}) =>
			sample(...near) * (1 - share) + (share > 0 ? sample(...far) * share : 0));

		if (!Number.isNaN(one + other)) {
			depth += one + other - 2 * here;
			count += 2;
		}
	}

	return {
		north: getRise(sample(0, -1), here, sample(0, 1), run),
		east: getRise(sample(1, 0), here, sample(-1, 0), run),
		hollow: count ? clamp(depth / count * perDepth, -1, 1) : 0
	};
}

function getSample({x, z, spacing, heightScale, getHeight}: LandPlace): Sample {
	return (east, south) => {
		const height = getHeight(x - south * spacing, z + east * spacing);

		return height === null ? NaN : height / heightScale;
	};
}

/** How much of the ground there is covered, 0 to 1. Where the height is not known: 0 */
export function getSnowAmount(place: LandPlace, rules: SnowRules): number {
	const all = getRules(rules);

	if (!all) {
		return 0;
	}

	const lay = getLay(place, all.reach);
	const sample = getSample(place);
	const here = sample(0, 0);

	// Most places are far below it, and ask for one height only
	if (!(here > all.least)) {
		return 0;
	}

	const {north, east, hollow} = getShape(sample, here, lay);

	return getCover(all, here, north, east, hollow);
}

/** The shape of the land that the snow goes by, for what else depends on it, as bare rock. null where the height is not known */
export function getLandForm(place: LandPlace, reach: number = SnowDefaults.reach): LandForm | null {
	const lay = getLay(place, reach);
	const sample = getSample(place);
	const here = sample(0, 0);

	if (Number.isNaN(here)) {
		return null;
	}

	const {north, east, hollow} = getShape(sample, here, lay);

	return {slope: Math.hypot(north, east), hollow};
}

/** The heights of a tile in meters, with as much of its neighbors around it as the sums need */
function gather({size, getTile, heightScale}: LandTile, margin: number): Float64Array {
	if (margin > size) {
		throw new Error(`Snow: ${margin} heights beyond the edge are needed, and a tile has ${size}. Less reach, or larger tiles`);
	}

	const side = size + 2 * margin;
	const heights = new Float64Array(side * side).fill(NaN);

	for (let south = -1; south <= 1; south++) {
		for (let east = -1; east <= 1; east++) {
			const tile = getTile(east, south);

			if (!tile) {
				continue;
			}

			if (tile.length !== size * size) {
				throw new Error(`Snow: a tile of ${size} x ${size} heights was announced, and ${tile.length} came`);
			}

			const firstColumn = Math.max(0, -margin - east * size);
			const lastColumn = Math.min(size, size + margin - east * size);
			const lastRow = Math.min(size, size + margin - south * size);

			for (let row = Math.max(0, -margin - south * size); row < lastRow; row++) {
				const to = (row + south * size + margin) * side + east * size + margin;

				for (let column = firstColumn; column < lastColumn; column++) {
					heights[to + column] = tile[row * size + column] / heightScale;
				}
			}
		}
	}

	return heights;
}

/** Asks `visit` about every pixel that is higher than `least` */
function walk(
	tile: LandTile, lay: Lay, least: number, visit: (pixel: number, height: number, north: number, east: number, hollow: number) => void
): void {
	const {size, border = 0} = tile;
	const margin = lay.margin + border;
	const heights = gather(tile, margin);
	const side = size + 2 * margin;
	const {run, perDepth} = lay;
	// The eight places have two distances, straight and across, so there are four groups of four with one weight each. Written out,
	// because this is where the time goes
	const [straight, across] = [lay.spokes[0], lay.spokes[4]];
	const [s, sFar] = [straight.near[1], straight.far[1]];
	const [a, aFar] = [across.near[1], across.far[1]];
	const [up, upFar] = [a * (side + 1), aFar * (side + 1)];
	const [down, downFar] = [a * (side - 1), aFar * (side - 1)];
	const [sFarShare, aFarShare] = [straight.share / 8, across.share / 8];
	const [sShare, aShare] = [1 / 8 - sFarShare, 1 / 8 - aFarShare];
	let pixel = 0;

	for (let row = lay.margin; row < side - lay.margin; row++) {
		for (let column = lay.margin; column < side - lay.margin; column++, pixel++) {
			const at = row * side + column;
			const here = heights[at];

			if (!(here > least)) {
				continue;
			}

			const mean = (heights[at + s] + heights[at - s] + heights[at + s * side] + heights[at - s * side]) * sShare
				+ (heights[at + sFar] + heights[at - sFar] + heights[at + sFar * side] + heights[at - sFar * side]) * sFarShare
				+ (heights[at + up] + heights[at - up] + heights[at + down] + heights[at - down]) * aShare
				+ (heights[at + upFar] + heights[at - upFar] + heights[at + downFar] + heights[at - downFar]) * aFarShare;
			const north = (heights[at - side] - heights[at + side]) / run;
			const east = (heights[at + 1] - heights[at - 1]) / run;

			if (Number.isNaN(mean + north + east)) {
				const shape = getShape((toEast, toSouth) => heights[at + toSouth * side + toEast], here, lay);

				visit(pixel, here, shape.north, shape.east, shape.hollow);
			} else {
				visit(pixel, here, north, east, clamp((mean - here) * perDepth, -1, 1));
			}
		}
	}
}

/** Nothing is known of a neighbor that is not there: its part of the border goes on as the edge beside it */
function extend(data: Uint8Array, {size, border = 0, getTile}: LandTile, channels: number): void {
	const side = size + 2 * border;
	const isThere = [-1, 0, 1].map(south => [-1, 0, 1].map(east => border === 0 || getTile(east, south) !== null));

	if (isThere.flat().every(Boolean)) {
		return;
	}

	const getSide = (at: number): number => at < border ? 0 : at < border + size ? 1 : 2;

	for (let row = 0; row < side; row++) {
		for (let column = 0; column < side; column++) {
			if (!isThere[getSide(row)][getSide(column)]) {
				const from = clamp(row, border, border + size - 1) * side + clamp(column, border, border + size - 1);

				data.copyWithin((row * side + column) * channels, from * channels, (from + 1) * channels);
			}
		}
	}
}

/** Whether anything of the tile or the border around it can be that high */
function isHigher({size, heightScale, border, getTile}: LandTile, least: number): boolean {
	const own = getTile(0, 0);

	if (!own) {
		return false;
	}

	// The border belongs to the neighbors. They are looked at in `walk`
	if (border) {
		return true;
	}

	for (let i = 0; i < size * size; i++) {
		if (own[i] / heightScale > least) {
			return true;
		}
	}

	return false;
}

/**
 * The same as `getSnowAmount` at every height of a tile, as a picture for a shader.
 * null: no line, or no snow anywhere on it, which most tiles find out by looking at their own heights once
 */
export function createSnowMap(tile: LandTile, rules: SnowRules): SnowMap | null {
	const all = getRules(rules);

	if (!all) {
		return null;
	}

	const lay = getLay(tile, all.reach);

	if (!isHigher(tile, all.least)) {
		return null;
	}

	const size = tile.size + 2 * (tile.border ?? 0);
	const amount = new Uint8Array(size * size);
	let isSnowy = false;

	walk(tile, lay, all.least, (pixel, height, north, east, hollow) => {
		const cover = Math.round(getCover(all, height, north, east, hollow) * 255);

		if (cover > 0) {
			amount[pixel] = cover;
			isSnowy = true;
		}
	});

	if (!isSnowy) {
		return null;
	}

	extend(amount, tile, 1);

	return {size, amount};
}

/** The same as `getLandForm` at every height of a tile. Where the height is not known it is flat. null without the tile itself */
export function createLandFormMap(tile: LandTile, reach: number = SnowDefaults.reach): LandFormMap | null {
	const lay = getLay(tile, reach);

	if (!tile.getTile(0, 0)) {
		return null;
	}

	const size = tile.size + 2 * (tile.border ?? 0);
	const form = new Uint8Array(size * size * 2);

	for (let i = 1; i < form.length; i += 2) {
		form[i] = 128;
	}

	walk(tile, lay, -Infinity, (pixel, _, north, east, hollow) => {
		form[pixel * 2] = Math.min(255, Math.round(Math.sqrt(north * north + east * east) / MostSlope * 255));
		form[pixel * 2 + 1] = 128 + Math.round(hollow * 127);
	});

	extend(form, tile, 2);

	return {size, form};
}
