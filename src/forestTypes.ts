// What kind of wood grows where (mapmoor#141): the type comes with the tiles, out of a survey of the forests (docs/forest-types.md).
// Which trees of a type stand at which height is worked out here; which model stands for a tree is the game's.

/** Of a wood, in the numbers of the grid. 0: nobody says, so a game does what it did before. Numbers are only ever added */
export const ForestTypes = {
	broadleaved: 1,
	/** Needle-leaved and not planted: pines, and high up cypresses, hemlocks and firs */
	conifer: 2,
	plantedConifer: 3,
	/** Broadleaved and needle-leaved trees side by side */
	mixed: 4,
	plantedMixed: 5,
	bamboo: 6,
	/** Bamboo among trees */
	mixedBamboo: 7,
	mangrove: 8,
	/** Planted broadleaved trees close to the sea */
	windbreak: 9
} as const;
export type ForestType = keyof typeof ForestTypes;

/** `ForestTypes`, for a game that got this code at run time */
export function getForestTypes(): typeof ForestTypes {
	return ForestTypes;
}

/** Cells along each side of a tile, some 9 m each. Rows go north, columns east */
const GridSize = 64;

export function getForestTypeGrid(): {size: number} {
	return {size: GridSize};
}

export interface ForestTypeShape {
	/** Name of a `ForestType`; others are passed over */
	kind: string;
	/** Rings of points, 0 to 1 from the north-west corner of the tile: to the east, to the south */
	rings: readonly (readonly (readonly [number, number])[])[];
}

/** One number of `ForestTypes` for every cell, by what its middle lies in. null where nothing is said about the tile */
export function createForestTypes(shapes: readonly ForestTypeShape[]): Uint8Array | null {
	let grid: Uint8Array | null = null;

	for (const {kind, rings} of shapes) {
		const type: number | undefined = kind in ForestTypes ? ForestTypes[kind as ForestType] : undefined;

		if (type === undefined) {
			continue;
		}

		grid ??= new Uint8Array(GridSize * GridSize);

		for (let row = 0; row < GridSize; row++) {
			const south = 1 - (row + 0.5) / GridSize;
			const crossings: number[] = [];

			for (const ring of rings) {
				for (let i = 0; i < ring.length; i++) {
					const [[ax, ay], [bx, by]] = [ring[i], ring[(i + 1) % ring.length]];

					if ((ay <= south) !== (by <= south)) {
						crossings.push((ax + (bx - ax) * (south - ay) / (by - ay)) * GridSize - 0.5);
					}
				}
			}

			crossings.sort((a, b) => a - b);

			for (let i = 0; i + 1 < crossings.length; i += 2) {
				const last = Math.min(GridSize - 1, Math.floor(crossings[i + 1]));

				for (let column = Math.max(0, Math.ceil(crossings[i])); column <= last; column++) {
					grid[row * GridSize + column] = type;
				}
			}
		}
	}

	return grid;
}

/** The number of `ForestTypes` at a place in the tile, from 0 to 1 towards the north and the east */
export function readForestType(grid: Uint8Array | null | undefined, north: number, east: number): number {
	const [row, column] = [north, east].map(v => Math.max(0, Math.min(GridSize - 1, Math.floor(v * GridSize))));

	return grid?.[row * GridSize + column] ?? 0;
}

/** The trees a wood is made of. Only ever added to */
export type ForestStand = 'broadleaved' | 'cedar' | 'pine' | 'cypress' | 'hemlock' | 'fir' | 'bamboo' | 'casuarina' | 'mangrove';
export type ForestStands = Partial<Record<ForestStand, number>>;

export interface ForestStandRules {
	/** From which height on what stands there, meters above the sea, from the lowest up. The first one also below */
	conifer: readonly (readonly [stand: ForestStand, from: number])[];
	plantedConifer: readonly (readonly [stand: ForestStand, from: number])[];
	/** So many meters it takes to go over from one to the next */
	blend: number;
	/** Share of the needle-leaved trees in a mixed wood, and of the bamboo where it stands among trees */
	mixed: number;
	mixedBamboo: number;
	/** Trees against the wind of the sea stand no higher than that. Meters */
	windbreak: number;
}

/**
 * The belts of the mountains of Taiwan. Cypresses stand in the clouds, hemlocks from about 2,500 m and firs from about 3,000 m on; the pines of
 * the dry slopes below. What was planted is mostly Japanese cedar, with pines low down and cypresses above it
 */
export const ForestStandDefaults: ForestStandRules = {
	conifer: [['pine', 0], ['cypress', 1800], ['hemlock', 2500], ['fir', 3050]],
	plantedConifer: [['pine', 0], ['cedar', 400], ['cypress', 1900], ['hemlock', 2600], ['fir', 3100]],
	blend: 250,
	mixed: 0.5,
	mixedBamboo: 0.6,
	windbreak: 40
};

export function getForestStandDefaults(): ForestStandRules {
	return ForestStandDefaults;
}

/** Share of each of the belts at a height; the shares make 1 */
function getBelts(belts: ForestStandRules['conifer'], height: number, blend: number): ForestStands {
	// How much of it all is this belt or one above it
	const from = belts.map(([, start], i) => i === 0 ? 1 : Math.max(0, Math.min(1, (height - start) / Math.max(1, blend) + 0.5)));
	const stands: ForestStands = {};

	belts.forEach(([stand], i) => {
		const share = from[i] - (from[i + 1] ?? 0);

		if (share > 0) {
			stands[stand] = (stands[stand] ?? 0) + share;
		}
	});

	return stands;
}

/**
 * Which trees stand in a wood of this type at this height, as shares that make 1
 * @param type a number of `ForestTypes`
 * @returns null where nobody says what wood it is: then it is up to the game
 */
export function getForestStands(type: number, height: number, rules: Partial<ForestStandRules> = {}): ForestStands | null {
	const all = {...ForestStandDefaults, ...rules};

	switch (type) {
		case ForestTypes.broadleaved:
			return {broadleaved: 1};
		case ForestTypes.conifer:
			return getBelts(all.conifer, height, all.blend);
		case ForestTypes.plantedConifer:
			return getBelts(all.plantedConifer, height, all.blend);
		case ForestTypes.mixed:
		case ForestTypes.plantedMixed: {
			const belts = getBelts(type === ForestTypes.mixed ? all.conifer : all.plantedConifer, height, all.blend);

			return {
				broadleaved: 1 - all.mixed,
				...Object.fromEntries(Object.entries(belts).map(([stand, share]) => [stand, share * all.mixed]))
			};
		}
		case ForestTypes.bamboo:
			return {bamboo: 1};
		case ForestTypes.mixedBamboo:
			return {bamboo: all.mixedBamboo, broadleaved: 1 - all.mixedBamboo};
		case ForestTypes.mangrove:
			return {mangrove: 1};
		case ForestTypes.windbreak:
			return height <= all.windbreak ? {casuarina: 1} : {broadleaved: 1};
	}

	return null;
}
