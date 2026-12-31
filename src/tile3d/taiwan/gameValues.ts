/** What the buildings of a town ask from the game: colors, and the measures of its own models. Fields are only ever added, never renamed or removed */

/** 0xRRGGBB. A list is what buildings of that kind choose from, by their id: its order and length decide which one gets which */
export interface BuildingColors {
	/** Corrugated steel: iron roofs, factories, halls */
	iron: readonly number[];
	/** Walls the map says nothing about: small ceramic tiles and pebble dash, brick, trowelled cement */
	tile: readonly number[];
	brick: readonly number[];
	cement: readonly number[];
	factoryWall: readonly number[];
	schoolWall: readonly number[];
	/** Rolling shutters */
	shutter: readonly number[];
	templeWall: number;
	templeRoof: number;
	/** The ridge with its swallowtails */
	templeRidge: number;
	/** Old farmhouses around a yard (sanheyuan.ts) */
	courtyardWall: number;
	courtyardRoof: number;
	/** Under the upper floors of a house with an arcade: the pillars, and the ceiling of the room behind them */
	arcadePillar: number;
	arcadeCeiling: number;
}

/** One house made of the game's parts, in meters. Its front wall faces the road */
export interface PartHouseSize {
	width: number;
	depth: number;
	/** The open walkway in front of the ground floor */
	arcadeDepth: number;
}

/** The game's models of shop signs: all the same shape, their boards at the same height */
export interface ShopSignShape {
	/** How many different ones there are */
	count: number;
	/** Meters above the foot of the model */
	boardBottom: number;
	boardTop: number;
}

const isColor = (value: unknown): boolean => Number.isInteger(value) && <number>value >= 0 && <number>value <= 0xffffff;
const Lists = ['iron', 'tile', 'brick', 'cement', 'factoryWall', 'schoolWall', 'shutter'] as const;
const Singles = ['templeWall', 'templeRoof', 'templeRidge', 'courtyardWall', 'courtyardRoof', 'arcadePillar', 'arcadeCeiling'] as const;
const checked = new WeakSet<BuildingColors>();

/** Throws if a color is missing: it would become black in the buffers without a word. Looks at each table once */
export function checkBuildingColors(colors: BuildingColors): void {
	if (checked.has(colors)) {
		return;
	}

	const wrong = [
		...Lists.filter(name => !(colors[name]?.length > 0 && Array.from(colors[name]).every(isColor))),
		...Singles.filter(name => !isColor(colors[name]))
	];

	if (wrong.length > 0) {
		throw new Error(`The game's building colors lack ${wrong.join(', ')}`);
	}

	checked.add(colors);
}
