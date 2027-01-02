import {classifyGround, type ChoiceName, type GroundChoices} from '../materials.ts';
import OSMReference, {OSMReferenceType} from '../vector/features/OSMReference.ts';
import {VectorAreaDescriptor, VectorPolylineDescriptor} from '../vector/qualifiers/descriptors.ts';
import type {GroundSource} from './features/Tile3DProjectedGeometry.ts';

/**
 * What lies on the ground, or stands on it as a fence, a hedge or a wall. Which picture that is stays with the game.
 * Names are only ever added, never renamed or removed. Where `MaterialNames` has the same thing it has the same name
 */
export const GroundMaterialNames = [
	'water', 'paving_stones', 'asphalt', 'cobblestone', 'football_pitch', 'basketball_pitch', 'tennis_court', 'manicured_grass',
	'cycleway', 'railway', 'rock', 'sand', 'hedge', 'wood_fence', 'concrete_fence',
	/** With its lanes: U tells how many there are, see `getRoadUV` */
	'asphalt_road', 'asphalt_unmarked_road', 'concrete_road', 'concrete_unmarked_road',
	'concrete_intersection', 'wood_road', 'helipad', 'garden', 'soil', 'grass', 'forest_floor', 'chain_link_fence', 'metal_fence',
	'stone_wall', 'concrete_wall', 'farmland_1', 'farmland_2', 'farmland_3', 'gravel', 'dirt_road', 'sand_road',
	/** Over the bed of the rails: what lies between them, and the rails */
	'railway_top', 'rail',
	'generic_pitch', 'concrete', 'drain_grate', 'manhole', 'road_paint', 'red_paint',
	/** Water whose U is the distance to the bank in meters */
	'shore'
] as const;
export type GroundMaterial = typeof GroundMaterialNames[number];

/**
 * What a game may tell apart: the material each is drawn as by a game that gives it no number of its own. Concrete (#119), that in front of
 * houses stays `concrete`, and yellow lines (#175)
 */
export const FinerMaterials = {
	/** On a quay and on the land of a harbour, with the ways that run on it, and the wall down to the water */
	quay_concrete: 'concrete',
	/** On top of a breakwater; `layQuays` keeps it apart when it is asked to */
	breakwater_concrete: 'concrete',
	/** A wall against the sea, see `createSeaWalls` */
	sea_wall: 'concrete_wall',
	/** Lines along the edge of a road where stopping for a moment is allowed. Only from `kerbPaint` of the map */
	yellow_paint: 'red_paint',
	/** On the drains along a street (#196): concrete plates, and a grate between them. A row of grates stays `drain_grate` */
	drain_cover: 'drain_grate',
	drain_inlet: 'drain_grate'
} as const satisfies Record<string, GroundMaterial>;
export type FinerMaterial = keyof typeof FinerMaterials;

/** The game's table: the number each material gets in `textureIdBuffer`, 0 to 127; one without a fringe may have up to 255 */
export type GroundMaterialNumbers = Readonly<Record<GroundMaterial, number> & Partial<Record<FinerMaterial, number>>>;

/**
 * Throws if the game has none: it would become 0 in the buffer and be drawn as another material without a word. Only a material
 * that is used is asked for, so a game keeps running with a table from before a name was added
 */
export function getMaterialNumber<Name extends string>(numbers: Readonly<Partial<Record<Name, number>>>, material: Name): number {
	const number = numbers[material] ?? numbers[<Name><string>FinerMaterials[<FinerMaterial><string>material]];

	if (!(Number.isInteger(number) && number >= 0 && number <= 255)) {
		throw new Error(`The game's table has no number from 0 to 255 for ${material}`);
	}

	return number;
}

/** Added to the number of an area in its ragged edge, see `addFringe` */
export const FringeFlag = 128;

/** What a game says about the ground */
export interface GroundSettings {
	materialNumbers: GroundMaterialNumbers;
	/** "way/123" -> the material of this very object; as `parseGroundChoices` gives it */
	choices?: GroundChoices;
}

/** One repeat of the pavement: eight bricks of 20 cm. Meters */
export const PavementSize = 1.6;
/** One repeat of the slabs of concrete. Meters */
export const SlabSize = 3;

export interface ChosenGround {
	material: GroundMaterial;
	/** Of one repeat of the picture, for `addPolygon` and `addPath` */
	uvScale: number;
}

const Repeats: Record<ChoiceName, {meters?: number; units?: number}> = {
	paving_stones: {meters: PavementSize},
	concrete: {meters: SlabSize},
	// these repeat in map units, as the areas that have them always did
	asphalt: {units: 20},
	cobblestone: {units: 6},
	grass: {units: 25},
	soil: {units: 25},
	sand: {units: 12},
	rock: {units: 32}
};

const Types: Partial<Record<OSMReferenceType, string>> = {
	[OSMReferenceType.Way]: 'way',
	[OSMReferenceType.Relation]: 'relation'
};

const getObject = (reference: OSMReference | null): string | null =>
	reference && Types[reference.type] ? `${Types[reference.type]}/${reference.id}` : null;

/** What a line or an area is and says, as its descriptor has it */
export interface Ground {
	kind: VectorAreaDescriptor['type'] | VectorPolylineDescriptor['pathType'];
	surface?: string;
	pathMaterial?: VectorPolylineDescriptor['pathMaterial'];
	/** What its neighbours say it is made of (`typeLines`): counts where neither the game nor a tag says */
	judged?: string;
	intersectionMaterial?: VectorAreaDescriptor['intersectionMaterial'];
}

/** By its neighbours it is no way of its own (`JudgedType.partOf`) */
export const isPartOfGround = ({judged}: VectorPolylineDescriptor): boolean => judged?.partOf !== undefined;

/** `chosen` takes the place of the usual material of this ground; null leaves it as it is */
export function chooseGround(
	reference: OSMReference | null, {kind, surface, pathMaterial, judged, intersectionMaterial}: Ground, mercatorScale: number, choices: GroundChoices = {}
): {chosen: ChosenGround | null; source: GroundSource} {
	const object = getObject(reference);
	const {material: own, basis} = classifyGround({
		// a sea barrier is no ground and never comes here: it is kept apart from the lines and areas
		kind: <Exclude<Ground['kind'], 'seaBarrier'>>kind, tags: {surface}, object, choices, pathMaterial: pathMaterial ?? null, intersectionMaterial
	});
	const isJudged = basis === 'default' && judged !== undefined;
	const material = isJudged ? judged : own;
	// A road of asphalt or concrete has its own material already, with the lanes
	const isChosen = isJudged || basis === 'object' || basis === 'surface' && (kind !== 'roadway' || material === 'paving_stones');
	const repeat = Repeats[<ChoiceName>material];

	return {
		chosen: isChosen && repeat ? {material: <ChoiceName>material, uvScale: repeat.units ?? repeat.meters * mercatorScale} : null,
		// water and rails take no material of their own, but it can be told when the list has one for them
		source: {object, choice: choices[object] ? 'object' : basis}
	};
}

/** The material the list gives this very object, or null */
export function getOwnMaterial(reference: OSMReference | null, choices: GroundChoices = {}): ChoiceName | null {
	return choices[getObject(reference)] ?? null;
}
