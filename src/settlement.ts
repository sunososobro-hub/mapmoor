// Whether a place is in a town, in a village or in the open land (#162). All that stands along a road asks this one answer, so that a village
// of forty houses along a mountain road does not get the sidewalks, red lines and drains of a city.
//
// Two tiles that share a road have to agree. So each tile only counts what is within its own square, on a grid all tiles share, nobody looks
// further than the next tile, and the tiles within that reach are asked for (`getSettlementTilesToAsk`). What others add only ever makes a
// place more of a town: where the own tile is enough, no other is asked, and the answer is the same.
import type {Surroundings} from './neighbours.ts';
import {getUnitsPerMeter} from './neighbours/places.ts';
import {TileSize, Units, type Shapes} from './neighbours/surroundings.ts';

/** 'town': streets with sidewalks. 'village': a group of houses along a road. 'none': no such group here */
export type Settlement = 'town' | 'village' | 'none';

/** What the map itself says of a road or a place. The first that answers counts, before anything is measured */
export interface SettlementHint {
	/** Of the road: true where the map has a sidewalk, false where it says that there is none. Left out: it does not say */
	sidewalk?: boolean | null;
	/** The `landuse` tag of the ground the place is on */
	landuse?: string | null;
}

/** All distances in meters */
export interface SettlementRules {
	/** What the map's own word means. What is left out (or null) is measured. `residential` is one of them: villages are tagged so too */
	sidewalk: {yes: Settlement | null; no: Settlement | null};
	landuse: Readonly<Record<string, Settlement | null>>;
	/** Roads and houses are counted this far around */
	reach: number;
	/** What is so near to such a place is town too: the last street before a river or a park. Together with `reach` no more than one tile */
	edge: number;
	/** Kilometers of street for each square kilometer, and the share of the ground with a building on it, that are a town beyond doubt */
	fullRoads: number;
	fullBuildings: number;
	/** A town from here on: 1 is both of the above, and either makes up for some of the other */
	town: number;
	/**
	 * A tile that is this much of a town all by itself is one from edge to edge and needs to ask nobody: in the middle of a city nothing more has
	 * to be read. Well above `town`, as a single village can fill a good part of a tile
	 */
	fullTile: number;
	/** A village: so many buildings within so many meters */
	villageReach: number;
	villageBuildings: number;
	/** By what kind of district the game says a place is in (`getRegion`): so much is added to `town`. It never decides alone */
	region: Readonly<Record<string, number>>;
}

const Defaults: SettlementRules = {
	sidewalk: {yes: 'town', no: 'village'},
	landuse: {commercial: 'town', retail: 'town', industrial: 'town'},
	reach: 400, edge: 150, fullRoads: 12, fullBuildings: 0.12, town: 0.65, fullTile: 0.95,
	villageReach: 150, villageBuildings: 5,
	region: {district: -0.05, city: -0.05, town: 0, township: 0.05}
};

export const getSettlementDefaults = (): SettlementRules => structuredClone(Defaults);

export interface SettlementOptions {
	/** What is left out stays as in `getSettlementDefaults` */
	rules?: Partial<SettlementRules>;
	/** The kind of district a place is in, a name in `rules.region`; map units of the tile (x north, z east). Has to be the same whichever tile asks */
	getRegion?: ((x: number, z: number) => string | null) | null;
}

export interface SettlementMap {
	/** Map units of the tile. With a hint, that comes first */
	getAt(x: number, z: number, hint?: SettlementHint | null): Settlement;
	/** How much of a town it is: `rules.town` and more is one */
	getScore(x: number, z: number): number;
}

/** Streets a town is made of. What leads through a field, a yard or past the town does not make one */
const Streets = ['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'];
/** Cells along one side of a tile, 70 m in Taiwan. The corners of the cells get the answers, and between them it goes over evenly */
const Cells = 8;
const CellUnits = Units / Cells;
/** Roads are counted in steps of so many units, about 5 m */
const RoadStep = 32;

interface Counts {
	/** Of each cell, x first: meters of street, square meters of buildings, and how many of those */
	roads: Float64Array;
	areas: Float64Array;
	buildings: Float64Array;
}

const Known = new WeakMap<object, Counts>();

/** The part of an outline within the square of the tile, as x and z in turn */
function clipToTile(points: ArrayLike<number>): ArrayLike<number> {
	let isInside = true;

	for (let i = 0; isInside && i < points.length; i++) {
		isInside = points[i] >= 0 && points[i] <= Units;
	}

	if (isInside) {
		return points;
	}

	let clipped = Array.from(points);

	for (const [axis, edge, sign] of [[0, 0, 1], [0, Units, -1], [1, 0, 1], [1, Units, -1]]) {
		const next: number[] = [];

		for (let i = 0; i < clipped.length; i += 2) {
			const j = (i + clipped.length - 2) % clipped.length;
			const [a, b] = [(clipped[j + axis] - edge) * sign, (clipped[i + axis] - edge) * sign];

			if (a * b < 0) {
				const t = a / (a - b);

				next.push(clipped[j] + (clipped[i] - clipped[j]) * t, clipped[j + 1] + (clipped[i + 1] - clipped[j + 1]) * t);
			}

			if (b >= 0) {
				next.push(clipped[i], clipped[i + 1]);
			}
		}

		clipped = next;
	}

	return clipped;
}

const toCell = (x: number, z: number): number =>
	Math.min(Cells - 1, Math.max(0, Math.floor(x / CellUnits))) * Cells + Math.min(Cells - 1, Math.max(0, Math.floor(z / CellUnits)));

/** What one tile has in its cells. In units, as the tile is drawn: meters come later, when it is known how far north it lies */
function count(surroundings: Surroundings): Counts {
	const known = Known.get(surroundings);

	if (known) {
		return known;
	}

	const {lines, areas} = surroundings.shapes as Shapes;
	const counts: Counts = {roads: new Float64Array(Cells ** 2), areas: new Float64Array(Cells ** 2), buildings: new Float64Array(Cells ** 2)};

	for (const {kind, name, points} of lines) {
		if (kind !== 'roadway' || !Streets.includes(name ?? '')) {
			continue;
		}

		for (let i = 2; i < points.length; i += 2) {
			const [ax, az, dx, dz] = [points[i - 2], points[i - 1], points[i] - points[i - 2], points[i + 1] - points[i - 1]];
			const length = Math.hypot(dx, dz);
			const steps = Math.ceil(length / RoadStep);

			for (let k = 0; k < steps; k++) {
				const [x, z] = [ax + dx * (k + 0.5) / steps, az + dz * (k + 0.5) / steps];

				if (x >= 0 && z >= 0 && x < Units && z < Units) {
					counts.roads[toCell(x, z)] += length / steps;
				}
			}
		}
	}

	for (const {kind, rings} of areas) {
		if (kind !== 'building' || rings.length === 0) {
			continue;
		}

		const outline = clipToTile(rings[0]);
		let [twice, x, z] = [0, 0, 0];

		for (let i = 0; i < outline.length; i += 2) {
			const j = (i + outline.length - 2) % outline.length;

			twice += outline[j] * outline[i + 1] - outline[i] * outline[j + 1];
			x += outline[i] * 2 / outline.length;
			z += outline[i + 1] * 2 / outline.length;
		}

		if (twice !== 0) {
			const cell = toCell(x, z);

			counts.areas[cell] += Math.abs(twice) / 2;
			counts.buildings[cell]++;
		}
	}

	Known.set(surroundings, counts);

	return counts;
}

interface NearTile {
	dx: number;
	dy: number;
	surroundings: Surroundings;
}

/** Three tiles each way, the own one in the middle */
const Side = 3 * Cells;

/** The cells around a corner of the grid, each with the share of it that is within `reach` cells */
function getDisc(reach: number): [at: number, share: number][] {
	const around = Math.ceil(reach + 1);
	const disc: [number, number][] = [];

	for (let i = -around; i < around; i++) {
		for (let j = -around; j < around; j++) {
			// No sudden end: a whole cell goes from in to out over its own width
			const share = Math.min(1, Math.max(0, reach - Math.hypot(i + 0.5, j + 0.5) + 0.5));

			if (share > 0) {
				disc.push([i * Side + j, share]);
			}
		}
	}

	return disc;
}

/** How things are measured at a row of corners. By where the row lies and not by the tile that asks: on the edge of two both have the same */
function getMeasures({reach, edge, villageReach}: SettlementRules, row: number): {
	metersPerUnit: number; disc: [number, number][]; ground: number; more: number; near: [number, number][]; far: number;
} {
	const metersPerUnit = 1 / getUnitsPerMeter(row - 0.5);
	const cell = CellUnits * metersPerUnit;
	// Half a cell more is needed beyond that
	const wide = Math.min(reach / cell, Cells - 1);
	const more = Math.min(edge / cell, Cells - 0.5 - wide);
	const disc = getDisc(wide);

	return {
		metersPerUnit, disc, more, near: getDisc(Math.min(villageReach / cell, Cells - 1)), far: wide + 0.5 + more,
		ground: disc.reduce((sum, [, share]) => sum + share, 0) * cell * cell
	};
}

/** The corners of the cells of a tile: how much of a town and how many buildings */
class Field implements SettlementMap {
	private readonly rules: SettlementRules;
	private readonly getRegion: SettlementOptions['getRegion'];
	private readonly town: Float64Array = new Float64Array((Cells + 1) ** 2);
	private readonly village: Float64Array = new Float64Array((Cells + 1) ** 2);
	/** In cells: what is further from a corner has no say */
	public far: number = 0;

	public constructor(own: Surroundings, around: readonly NearTile[], tileY: number, {rules, getRegion = null}: SettlementOptions) {
		this.rules = {...structuredClone(Defaults), ...rules};
		this.getRegion = getRegion;

		const counts: Counts = {roads: new Float64Array(Side ** 2), areas: new Float64Array(Side ** 2), buildings: new Float64Array(Side ** 2)};
		const whole = new Map<string, number>();

		for (const {dx, dy, surroundings} of [{dx: 0, dy: 0, surroundings: own}, ...around]) {
			const tile = count(surroundings);

			for (const what of ['roads', 'areas', 'buildings'] as const) {
				for (let i = 0; i < Cells; i++) {
					// x is north: a tile further down the map lies at a smaller one
					counts[what].set(tile[what].subarray(i * Cells, (i + 1) * Cells), ((1 - dy) * Cells + i) * Side + (dx + 1) * Cells);
				}
			}

			whole.set(`${dx},${dy}`, this.getTileScore(tile, tileY + dy));
		}

		// The row of corners i lies at tileY + 1 - i / Cells
		const rows = Array.from({length: Side + 1}, (_, k) => k < 4 || k > Side - 4 ? null : getMeasures(this.rules, tileY + 2 - k / Cells));
		const cores = new Map<number, number>();
		const getCore = (i: number, j: number): number => {
			const key = i * (Side + 1) + j;
			let core = cores.get(key);

			if (core === undefined) {
				const {metersPerUnit, disc, ground} = rows[i]!;
				let [roads, areas] = [0, 0];

				for (const [at, share] of disc) {
					roads += counts.roads[i * Side + j + at] * share;
					areas += counts.areas[i * Side + j + at] * share;
				}

				core = this.toScore(roads * metersPerUnit / ground, areas * metersPerUnit ** 2 / ground);
				cores.set(key, core);
			}

			return core;
		};

		for (let i = 0; i <= Cells; i++) {
			const {more, near, far} = rows[i + Cells]!;
			const margin = Math.floor(more);

			this.far = Math.max(this.far, far);

			for (let j = 0; j <= Cells; j++) {
				const at = i * (Cells + 1) + j;

				for (let m = -margin; m <= margin; m++) {
					for (let n = -margin; n <= margin; n++) {
						if (Math.hypot(m, n) <= more) {
							this.town[at] = Math.max(this.town[at], getCore(i + m + Cells, j + n + Cells));
						}
					}
				}

				// The tiles that have this corner
				for (const dy of i === 0 ? [0, 1] : i === Cells ? [0, -1] : [0]) {
					for (const dx of j === 0 ? [0, -1] : j === Cells ? [0, 1] : [0]) {
						const score = whole.get(`${dx},${dy}`) ?? 0;

						if (score >= this.rules.fullTile) {
							this.town[at] = Math.max(this.town[at], score);
						}
					}
				}

				this.village[at] = near.reduce((sum, [to, share]) => sum + counts.buildings[(i + Cells) * Side + j + Cells + to] * share, 0);
			}
		}
	}

	/** @param roads meters of street for each square meter */
	private toScore(roads: number, buildings: number): number {
		return Math.sqrt(Math.min(1, roads * 1000 / this.rules.fullRoads) * buildings / this.rules.fullBuildings);
	}

	private getTileScore({roads, areas}: Counts, tileY: number): number {
		const metersPerUnit = 1 / getUnitsPerMeter(tileY);
		const sum = (values: Float64Array): number => values.reduce((a, b) => a + b, 0);

		return this.toScore(sum(roads) / metersPerUnit / Units ** 2, sum(areas) / Units ** 2);
	}

	private read(field: Float64Array, x: number, z: number): number {
		const [u, v] = [x, z].map(value => Math.min(Cells, Math.max(0, value / TileSize * Cells)));
		const [i, j] = [u, v].map(value => Math.min(Cells - 1, Math.floor(value)));
		const at = (m: number, n: number): number => field[(i + m) * (Cells + 1) + j + n];
		const [s, t] = [u - i, v - j];

		return (at(0, 0) * (1 - t) + at(0, 1) * t) * (1 - s) + (at(1, 0) * (1 - t) + at(1, 1) * t) * s;
	}

	public getScore(x: number, z: number): number {
		return this.read(this.town, x, z);
	}

	/** A town whatever the district is, so also everywhere between two such corners */
	public isSurelyTown(x: number, z: number): boolean {
		const {town, region} = this.rules;

		return this.getScore(x, z) >= town + Math.max(0, ...(this.getRegion ? Object.values(region) : []));
	}

	public getAt(x: number, z: number, hint: SettlementHint | null = null): Settlement {
		const {rules} = this;
		const said = (typeof hint?.sidewalk === 'boolean' ? rules.sidewalk[hint.sidewalk ? 'yes' : 'no'] : null) ??
			(hint?.landuse ? rules.landuse[hint.landuse] : null);

		if (said) {
			return said;
		}

		const region = this.getRegion?.(x, z) ?? null;

		if (this.getScore(x, z) >= rules.town + (region === null ? 0 : rules.region[region] ?? 0)) {
			return 'town';
		}

		return this.read(this.village, x, z) >= rules.villageBuildings ? 'village' : 'none';
	}
}

/**
 * The tiles whose `getSurroundings` the answers of a tile depend on, each as [how many to the east, how many to the south]. A tile without a
 * street, or in the middle of a city, needs none
 */
export function getSettlementTilesToAsk(own: Surroundings, tileY: number, options: SettlementOptions = {}): [dx: number, dy: number][] {
	const field = new Field(own, [], tileY, options);
	const asked = new Set<string>();
	const open = new Set<number>();
	const cell = TileSize / Cells;

	// A road and what stands along it
	for (const {kind, points} of (own.shapes as Shapes).lines) {
		for (let i = 2; kind === 'roadway' && i < points.length; i += 2) {
			const [ax, az, dx, dz] = [points[i - 2], points[i - 1], points[i] - points[i - 2], points[i + 1] - points[i - 1]];
			const steps = Math.ceil(Math.hypot(dx, dz) / (CellUnits / 2)) || 1;

			for (let k = 0; k <= steps; k++) {
				const [x, z] = [ax + dx * k / steps, az + dz * k / steps];

				if (x > -CellUnits && z > -CellUnits && x < Units + CellUnits && z < Units + CellUnits) {
					open.add(toCell(x, z));
				}
			}
		}
	}

	for (const at of open) {
		const [i, j] = [Math.floor(at / Cells), at % Cells];
		const corners = [[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]];

		if (corners.every(([m, n]) => field.isSurelyTown(m * cell, n * cell))) {
			continue;
		}

		for (const [m, n] of corners) {
			for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]]) {
				// From the corner to the square of that tile, in cells
				const [x, z] = [-dy * Cells, dx * Cells];

				if (Math.hypot(Math.max(x - m, 0, m - x - Cells), Math.max(z - n, 0, n - z - Cells)) < field.far) {
					asked.add(`${dx},${dy}`);
				}
			}
		}
	}

	return Array.from(asked, key => key.split(',').map(Number) as [number, number]);
}

/**
 * What the places of a tile are. To be worked out from the tile as it was read, before houses are cut or quays laid: that is what the tiles
 * around see of it. `around`: the tiles `getSettlementTilesToAsk` named, those that could not be read left out
 */
export const getSettlement = ({own, around = [], tileY, ...options}: {
	own: Surroundings; around?: readonly NearTile[]; tileY: number;
} & SettlementOptions): SettlementMap => new Field(own, around, tileY, options);
