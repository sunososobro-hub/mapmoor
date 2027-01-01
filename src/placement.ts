/**
 * What may be put on a surface (mapmoor#82): grass, plants, stones and clumps of weeds ask here. What the surface is comes from the
 * materials and the map; how thick and how large something grows stays with the game.
 */
export * from './ditches.ts';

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
 * @param use what the picture is for: `road`, `paint` or another
 */
export function getSurface(material: string | null | undefined, use?: string | null): Surface | null {
	// So does the paint on a road
	if (use === 'paint') {
		return null;
	}

	if (use === 'road') {
		return Surfaces.road;
	}

	// Forest floor is what scrub stands on
	return material === 'grass' || material === 'forest_floor' ? Surfaces.open : Surfaces.taken;
}

export type PlacedKind = 'grass' | 'bankPlant' | 'bankStone' | 'weedClump';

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
	weedClump: {on: null, ditch: 0.3}
};

/** The table above, for a game that got this code at run time */
export function getPlacementRules(): Readonly<Record<PlacedKind, PlacementRule>> {
	return PlacementRules;
}

export function mayStand(kind: PlacedKind, surface: Surface): boolean {
	return PlacementRules[kind].on?.includes(surface) ?? true;
}
