import type {BlockRule, Clue, Evidence, NeighbourKind, NeighbourRule, PlaceClue} from '../neighbours.ts';
import {getBlockShare} from './blocks.ts';
import {getSquare, type Shapes, type Stretch, type Thing, TileIndex, TileSize, Units} from './surroundings.ts';

// What lies around a place, asked of the tile it is on and those around: the same for lines and for bare ground

/** x to the north and z to the east, units from the corner of the tile that asks */
export type Place = [number, number];

export interface NearTile {
	dx: number;
	dy: number;
	shapes: Shapes;
}

export interface Tile extends NearTile {
	/** Where its corner lies, units */
	x: number;
	z: number;
	unitsPerMeter: number;
	index: TileIndex;
}

/** Of zoom 16, in the middle of the tile */
export function getUnitsPerMeter(tileY: number): number {
	return Units / TileSize * Math.cosh(Math.PI * (1 - (tileY + 0.5) / 32768));
}

/** How far a piece of evidence looks, meters */
export const getFar = (evidence: Evidence | Clue): number =>
	'all' in evidence ? evidence.all.reduce((most, one) => Math.max(most, getFar(one)), 0) :
	'near' in evidence || 'along' in evidence || 'between' in evidence ? evidence.none : 'count' in evidence || 'straight' in evidence ? evidence.within :
	'pipeUnder' in evidence ? evidence.none + evidence.within : 0;

/** Units from a place to the square of a tile, which is beside or around it */
export const getGap = (x: number, z: number, tile: Pick<Tile, 'x' | 'z'>): number =>
	Math.hypot(Math.max(tile.x - x, 0, x - tile.x - Units), Math.max(tile.z - z, 0, z - tile.z - Units));

/** x is north: a tile further down the map lies at a smaller one */
export const getCorner = (dx: number, dy: number): Pick<Tile, 'x' | 'z'> => ({x: -dy * Units, z: dx * Units});

export const isClose = (a: Place, b: Place, reach: number): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= reach;

/** Edges that near to each other are the same. Units */
const Beyond = 3;

/** A tile is asked about its ground and its lines, and by up to eight others */
const Indexes = new WeakMap<Shapes, TileIndex>();

function getIndex(shapes: Shapes): TileIndex {
	const index = Indexes.get(shapes) ?? new TileIndex(shapes);

	Indexes.set(shapes, index);

	return index;
}

/** The first is the one that asks */
export const getTiles = (own: Shapes, tileY: number, around: readonly NearTile[]): Tile[] => [{dx: 0, dy: 0, shapes: own}, ...around].map(({dx, dy, shapes}) => ({
	dx, dy, shapes, ...getCorner(dx, dy), unitsPerMeter: getUnitsPerMeter(tileY + dy), index: getIndex(shapes)
}));

/** Lines within this angle run the same way: its sine, squared */
const SameWay = Math.sin(25 * Math.PI / 180) ** 2;

/** The land is measured at the corners of a grid of so many units, about 35 m, the same for all tiles */
const LandStep = 256;
/** By the row and the column of the corner, counted from that of the tile that asks */
export type Land = Map<number, number>;
const toLandKey = (i: number, j: number): number => (i + 512) * 4096 + j + 512;

const getLandReach = (evidence: Evidence | Clue): number => 'all' in evidence ? Math.max(...evidence.all.map(getLandReach)) : 'flat' in evidence ? evidence.within : 0;

/** Null where no rule has to know of the land */
export async function getLandPlaces(
	own: Shapes, tileY: number, rules: readonly NeighbourRule[], getHeights: (positions: Float64Array) => Promise<ArrayLike<number>>
): Promise<Land | null> {
	const unitsPerMeter = getUnitsPerMeter(tileY), corners = new Map<number, [number, number]>();

	for (const rule of rules) {
		const far = Math.max(...rule.evidence.map(getLandReach));

		if (far === 0) {
			continue;
		}

		// What is up and down the line has a say, and looks as far again. A tile further south or north has another meter
		const reach = (far + rule.window) * unitsPerMeter * 1.01 + LandStep / 2;

		for (const {points} of own.lines.filter(({kind, name}) => kind === rule.kind && name !== undefined && rule.judged.includes(name))) {
			for (let i = 2; i < points.length; i += 2) {
				const [ax, az, bx, bz] = points.subarray(i - 2, i + 2);
				const count = Math.ceil(Math.hypot(bx - ax, bz - az) / LandStep) || 1;

				for (let k = 0; k <= count; k++) {
					const [x, z] = [ax + (bx - ax) * k / count, az + (bz - az) * k / count];

					for (let m = Math.ceil((x - reach) / LandStep); m <= (x + reach) / LandStep; m++) {
						for (let n = Math.ceil((z - reach) / LandStep); n <= (z + reach) / LandStep; n++) {
							corners.set(toLandKey(m, n), [m, n]);
						}
					}
				}
			}
		}
	}

	if (corners.size === 0) {
		return null;
	}

	const heights = await getHeights(Float64Array.from([...corners.values()].flat(), v => v * LandStep * TileSize / Units));

	return new Map([...corners.keys()].map((key, i) => [key, heights[i] ?? NaN]));
}

export const ramp = (distance: number, full: number, none: number): number => Math.min(1, Math.max(0, (none - distance) / (none - full)));

/** The way to the nearest point of a stretch; with `side`, only of what lies in the half plane away from it. Null if nothing does */
function getWay(px: number, pz: number, {ax, az, bx, bz}: Stretch, side?: Place): Place | null {
	const dx = bx - ax, dz = bz - az, ex = px - ax, ez = pz - az;
	let from = 0, to = 1;

	if (side) {
		const start = -ex * side[0] - ez * side[1], slope = dx * side[0] + dz * side[1];

		if (slope === 0) {
			if (start > 0) {
				return null;
			}
		} else if (slope > 0) {
			to = Math.min(1, -start / slope);
		} else {
			from = Math.max(0, -start / slope);
		}

		if (from > to) {
			return null;
		}
	}

	const t = Math.min(to, Math.max(from, (ex * dx + ez * dz) / (dx * dx + dz * dz || 1)));

	return [dx * t - ex, dz * t - ez];
}

export class Places {
	public readonly tiles: readonly Tile[];
	private readonly blocks: readonly BlockRule[];
	private readonly land?: Land;

	public constructor(tiles: readonly Tile[], blocks: readonly BlockRule[] = [], land?: Land) {
		this.tiles = tiles;
		this.blocks = blocks;
		this.land = land;
	}

	/** Tiles with something within reach. Not one more: the next tile would not have it, and may round what both have otherwise */
	public near(x: number, z: number, reach: number): Tile[] {
		return this.tiles.filter(tile => getGap(x, z, tile) <= reach);
	}

	/** Calls with every stretch within `reach` meters of its edge, and the meters to that; 0 for an area the place is in */
	private measure(kind: NeighbourKind, [x, z]: Place, reach: number, unitsPerMeter: number, call: (distance: number, thing: Thing, stretch?: Stretch) => void): void {
		// a wide road is closer than its middle
		const units = (reach + (['roadway', 'street', 'mainRoad', 'viaduct', 'waterway'].includes(kind) ? 15 : 0)) * unitsPerMeter;

		for (const tile of this.near(x, z, reach * unitsPerMeter)) {
			const [px, pz] = [x - tile.x, z - tile.z];

			tile.index.getAround(kind, px, pz).forEach(thing => call(0, thing));
			tile.index.visit(kind, px, pz, units, stretch => {
				const {thing, ax, az, bx, bz} = stretch;
				const distance = Math.max(0, Math.sqrt(getSquare(px, pz, ax, az, bx, bz)) / unitsPerMeter - thing.half);

				if (distance <= reach) {
					call(distance, thing, stretch);
				}
			});
		}
	}

	/** Meters to the edge of the nearest one, Infinity if none is within `reach` meters */
	public getNearest(kind: NeighbourKind, place: Place, reach: number, unitsPerMeter: number): number {
		let nearest = Infinity;

		this.measure(kind, place, reach, unitsPerMeter, distance => {
			nearest = Math.min(nearest, distance);
		});

		return nearest;
	}

	/** 0 to 1, of a line that runs this way there: as `near`, without those that run another way */
	public weighAlong({along, full, none}: Extract<Clue, {along: NeighbourKind}>, place: Place, [wx, wz]: Place, unitsPerMeter: number): number {
		let nearest = Infinity;

		this.measure(along, place, none, unitsPerMeter, (distance, _, stretch) => {
			if (stretch && distance < nearest) {
				const [dx, dz] = [stretch.bx - stretch.ax, stretch.bz - stretch.az];

				if ((dx * wz - dz * wx) ** 2 <= SameWay * (dx * dx + dz * dz) * (wx * wx + wz * wz)) {
					nearest = distance;
				}
			}
		});

		return ramp(nearest, full, none);
	}

	/** 0 to 1, by the highest and the lowest corner around. 0 where one of them is not known */
	public weighFlat({within, full, none}: Extract<Clue, {flat: 'land'}>, [x, z]: Place, unitsPerMeter: number): number {
		const reach = within * unitsPerMeter;
		let low = Infinity, high = -Infinity;

		for (let m = Math.ceil((x - reach) / LandStep); m <= (x + reach) / LandStep; m++) {
			for (let n = Math.ceil((z - reach) / LandStep); n <= (z + reach) / LandStep; n++) {
				if (isClose([m * LandStep, n * LandStep], [x, z], reach)) {
					const height = this.land?.get(toLandKey(m, n)) ?? NaN;

					// NaN stays
					[low, high] = [Math.min(low, height), Math.max(high, height)];
				}
			}
		}

		return high >= low ? ramp(high - low, full, none) : 0;
	}

	/** The way to the nearest one, units; none where the place is on it or nothing is within `reach` meters */
	public getWayTo(kind: NeighbourKind, [x, z]: Place, reach: number, unitsPerMeter: number, side?: Place): {way: Place | null; distance: number} {
		let way: Place | null = null, distance = Infinity;

		for (const tile of this.near(x, z, reach * unitsPerMeter)) {
			const [px, pz] = [x - tile.x, z - tile.z];

			if (tile.index.getAround(kind, px, pz).length > 0) {
				return {way: null, distance: 0};
			}

			tile.index.visit(kind, px, pz, reach * unitsPerMeter, stretch => {
				const next = getWay(px, pz, stretch, side);
				const length = next ? Math.hypot(next[0], next[1]) / unitsPerMeter : Infinity;

				// of two as near the same one, in whatever order they come
				if (length <= reach && (length < distance || length === distance && (next![0] - way![0] || next![1] - way![1]) < 0)) {
					[way, distance] = [next, length];
				}
			});
		}

		return {way, distance};
	}

	/** Whether the edge of one is within `reach` units, also from inside of it */
	public isNearEdge(kind: NeighbourKind, [x, z]: Place, reach: number): boolean {
		return this.near(x, z, reach).some(tile => {
			let isNear = false;

			tile.index.visit(kind, x - tile.x, z - tile.z, reach, ({ax, az, bx, bz}) => {
				isNear ||= getSquare(x - tile.x, z - tile.z, ax, az, bx, bz) <= reach * reach;
			});

			return isNear;
		});
	}

	/** Whether the straight way from a place goes over the middle of one of these lines, or the edge of one of these areas */
	public isCrossed(kind: NeighbourKind, [x, z]: Place, way: Place): boolean {
		// A little further, to go over an edge that is just there
		const length = Math.hypot(...way), reach = length + Beyond;
		const [wx, wz] = way.map(v => v * reach / (length || 1));

		return this.near(x, z, reach).some(tile => {
			const [px, pz] = [x - tile.x, z - tile.z];
			let isCrossed = false;

			tile.index.visit(kind, px, pz, reach, ({ax, az, bx, bz}) => {
				const side = (cx: number, cz: number): number => wx * (cz - pz) - wz * (cx - px);
				const along = (cx: number, cz: number): number => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);

				isCrossed ||= side(ax, az) > 0 !== side(bx, bz) > 0 && along(px, pz) > 0 !== along(px + wx, pz + wz) > 0;
			});

			return isCrossed;
		});
	}

	/** 0 to 1. Pipes are known to who follows the lines */
	public weigh(evidence: PlaceClue, place: Place, unitsPerMeter: number): number {
		if ('near' in evidence) {
			return ramp(this.getNearest(evidence.near, place, evidence.none, unitsPerMeter), evidence.full, evidence.none);
		}

		if ('count' in evidence) {
			const ids = new Set<string>();

			this.measure(evidence.count, place, evidence.within, unitsPerMeter, (_, {id}) => ids.add(id));

			return Math.min(1, ids.size / evidence.full);
		}

		if ('between' in evidence) {
			const {way, distance} = this.getWayTo(evidence.between, place, evidence.none, unitsPerMeter);

			if (!way) {
				return distance === 0 ? 1 : 0;
			}

			let most = 0;

			for (const kind of evidence.and) {
				most = Math.max(most, ramp(distance + this.getWayTo(kind, place, evidence.none - distance, unitsPerMeter, way).distance, evidence.full, evidence.none));

				if (most === 1) {
					break;
				}
			}

			return most;
		}

		if ('block' in evidence) {
			const rule = this.blocks.find(({name}) => name === evidence.block);

			return rule ? getBlockShare(rule, this.tiles, place) : 0;
		}

		return this.getNearest(evidence.inside, place, 0, unitsPerMeter) === 0 ? 1 : 0;
	}
}
