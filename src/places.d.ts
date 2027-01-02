// Types of what a tile makes of the places of worship and the parks on the map (#173, docs/temples-and-parks.md). Tiles are of zoom 16. Places
// in a tile are as in roads.d.ts: Mercator meters, x to the north and z to the east, in nodes `y` is what is z here. Sizes are meters
import type {VectorArea, VectorAreaRing, VectorFeatureCollection, VectorNode} from './vector.js';

/** What the map says of the place. Tiles have no `name` of one yet: until they do, that of the building is asked */
interface Said {
	religion?: string;
	name?: string;
}
/** `worship` of the reader (`extras`), its nodes moved as all others */
export type Worship = Pick<VectorNode, 'type' | 'osmReference' | 'x' | 'y'> & {descriptor: Said} |
	{type: 'area'; osmReference: VectorArea['osmReference']; rings: VectorAreaRing[]; descriptor: Said};
export interface TempleMap {
	/** Those of the buildings are enough */
	areas: VectorArea[];
	worship?: Worship[];
}
export interface TempleRules {
	/** Values of `religion` whose places of worship look like a temple. One that names any other as well is none */
	religions: readonly string[];
	/** Where the map names no religion: a name with one of these is that of a temple, unless one of `otherFaiths` is in it too */
	names: readonly string[];
	/** In the name of a building or a place of worship: never a temple, whatever else is said */
	otherFaiths: readonly string[];
	/** Values of `building` that say little enough to be a temple; undefined where the tag has no value */
	kinds: readonly (string | undefined)[];
	/** A point beside a building belongs to it up to this far from its wall (6), */
	reach: number;
	/** if the next building is further off than that one by at least this (2), */
	lead: number;
	/** and the building is no larger than this, square meters (400) */
	mostBeside: number;
	/** A larger building is none, square meters (2000) */
	mostArea: number;
	/** Nor one with more levels, where the map says how many (5) */
	mostLevels: number;
}
/** A copy of those that count where nothing else is said */
export declare function getTempleRules(): TempleRules;
/**
 * The areas of a tile, where the buildings that are temples by the places of worship on the map have `buildingKind: 'temple'`, as those that are
 * mapped as one. To be called before anything is done to them (`planTown`). The same list where there are none; `map` is not changed
 */
export declare function markTemples(options: {
	map: TempleMap;
	/** Of the tile */
	y: number;
	/** The tiles of `getTempleTilesToAsk`, as they are on the map: `dx` to the east, `dy` to the south. Without them a building on the edge may be a temple on one tile only */
	around?: readonly {dx: number; dy: number; map: TempleMap}[];
	rules?: Partial<TempleRules>;
}): VectorArea[];
/** The tiles beside this one that have a say in it, [dx, dy] each */
export declare function getTempleTilesToAsk(options: {map: TempleMap; y: number; rules?: Partial<TempleRules>}): [number, number][];
/** What to read of those: for `getFeaturesOfTypes` */
export declare function getTempleTileTypes(): string[];
