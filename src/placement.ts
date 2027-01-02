/**
 * What may be put on a surface (mapmoor#82): grass, plants, stones and clumps of weeds ask here. What the surface is comes from the
 * materials and the map; how thick and how large something grows stays with the game.
 */
export * from './ditches.ts';
export * from './occupied.ts';

/** What lies on a spot, as far as what may be put there goes. The numbers can only be added to */
export const Surfaces = {
	/** Nothing drawn, or grass and scrub */
	open: 0,
	road: 1,
	/** Houses */
	built: 2,
	/** Water, fields, yards, pitches, paths, rails: nothing grows by itself */
	taken: 3
} as const;

export type Surface = typeof Surfaces[keyof typeof Surfaces];

/**
 * The surface of a picture on the ground. Null: what lies under it counts.
 * @param material what the ground is there, or null for a picture with none
 * @param use what the picture is for: `road`, `paint`, `fixture` (a thing let into the ground, as a drain cover) or another
 */
export function getSurface(material: string | null | undefined, use?: string | null): Surface | null {
	// So does the paint on a road, and what is let into it: what may be put on that is asked of `OccupantRules`
	if (use === 'paint' || use === 'fixture') {
		return null;
	}

	if (use === 'road') {
		return Surfaces.road;
	}

	// Forest floor is what scrub stands on
	return material === 'grass' || material === 'forest_floor' ? Surfaces.open : Surfaces.taken;
}

/**
 * `grass`, `bankPlant`, `weedClump`, `woodPlant` (what grows under and beside the trees of a wood) stand upright and reach to the sides;
 * `litter`: things that were dropped; `mark`: what lies flat, as fallen leaves, stains and the weeds of cracks; `spawn`: where somebody appears
 */
export type PlacedKind = 'grass' | 'bankPlant' | 'bankStone' | 'weedClump' | 'woodPlant' | 'litter' | 'mark' | 'spawn';

export interface PlacementRule {
	/** The surfaces it may stand on. Null: it stands where the map puts it */
	on: readonly Surface[] | null;
	/** Meters it keeps from a ditch, on top of what it reaches itself */
	ditch: number;
}

export const PlacementRules: Readonly<Record<PlacedKind, PlacementRule>> = {
	// On `taken` only as the weeds of paving and on lawns: which picture grows how much is the game's
	grass: {on: [Surfaces.open, Surfaces.taken], ditch: 0},
	// On `road` it only leans over the edge: how far is the game's
	bankPlant: {on: [Surfaces.open, Surfaces.road], ditch: 0.6},
	bankStone: {on: [Surfaces.open], ditch: 0.6},
	// Beside the rim of the ditch, measured from the side of its water
	weedClump: {on: null, ditch: 0.3},
	// Where is known from the grid of the wood (`forestRoom`), which keeps off ditches by itself
	woodPlant: {on: null, ditch: 0},
	// Whoever puts these asks for no surface yet
	litter: {on: null, ditch: 0},
	mark: {on: null, ditch: 0},
	spawn: {on: null, ditch: 0}
};

/** What takes up room on the ground. Names can only be added to */
export type Occupant = 'ditch' | 'drainGrate' | 'manhole' | 'paint' | 'kerb' | 'wall' | 'floor';

/**
 * For each kind the meters that stay free between what it reaches and the footprint of the occupant.
 * Null: it may lie on it or reach over it, and that is meant so, not forgotten
 */
export type OccupantRule = Readonly<Record<PlacedKind, number | null>>;

const Free: OccupantRule = {
	grass: null, bankPlant: null, bankStone: null, weedClump: null, woodPlant: null, litter: null, mark: null, spawn: null
};
/** Nothing grows or reaches over it. Leaves and litter do lie on it, and one can stand there */
const KeptClear: OccupantRule = {...Free, grass: 0, bankPlant: 0, bankStone: 0, weedClump: 0, woodPlant: 0};

/** A new fixture of the ground is one more line here, and one in `OccupantMaterials` when it is a material of the ground */
export const OccupantRules: Readonly<Record<Occupant, OccupantRule>> = {
	// People walk through its bed, and rubbish collects there
	ditch: {
		...Free,
		grass: PlacementRules.grass.ditch, bankPlant: PlacementRules.bankPlant.ditch, bankStone: PlacementRules.bankStone.ditch,
		weedClump: PlacementRules.weedClump.ditch, woodPlant: PlacementRules.woodPlant.ditch
	},
	drainGrate: KeptClear,
	manhole: KeptClear,
	// Nothing stands on a road anyway (`Surfaces.road`); the weeds of the kerb may lean over the line beside it
	paint: Free,
	// Weeds thrive along both on purpose
	kerb: Free,
	wall: Free,
	// Inside of a house or a shop
	floor: KeptClear
};

/** The materials of the ground (`GroundMaterial`) that are an occupant and no ground */
const OccupantMaterials: Readonly<Record<string, Occupant>> = {
	drain_grate: 'drainGrate', drain_cover: 'drainGrate', drain_inlet: 'drainGrate', manhole: 'manhole', road_paint: 'paint', red_paint: 'paint'
};

/** `OccupantRules`, for a game that got this code at run time */
export function getOccupantRules(): Readonly<Record<Occupant, OccupantRule>> {
	return OccupantRules;
}

/** Null for a material that is ground */
export function getOccupant(material: string | null | undefined): Occupant | null {
	return OccupantMaterials[material ?? ''] ?? null;
}

/** `PlacementRules`, for a game that got this code at run time */
export function getPlacementRules(): Readonly<Record<PlacedKind, PlacementRule>> {
	return PlacementRules;
}

export function mayStand(kind: PlacedKind, surface: Surface): boolean {
	return PlacementRules[kind].on?.includes(surface) ?? true;
}
