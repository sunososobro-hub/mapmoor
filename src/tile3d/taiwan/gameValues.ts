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
	/**
	 * Optional: bare wall beside a shutter. When given, a shop front is one shop for each house width with one shutter at most,
	 * and the rest of it is wall of this color, so no painted window shows through. Not one of the other colors
	 */
	shutterWall?: number;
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
	/**
	 * Optional: the highest point of each model, above its foot, with all that stands over the board (a blade sign): one for each of `count`.
	 * When given, no sign ends higher than its wall: a shop takes the next one in the list that fits there, or none (#143)
	 */
	tops?: readonly number[];
}

/** Throws where `tops` is not one height for each sign: a sign without one would never hang anywhere, without a word */
export function checkSignShape(shape: ShopSignShape | undefined): void {
	const {count, boardTop, tops} = shape ?? <Partial<ShopSignShape>>{};

	if (tops && !(tops.length === count && Array.from(tops).every(top => top >= boardTop && top < Infinity))) {
		throw new Error(`The game's shop signs need ${count} tops, none under the board`);
	}
}

/**
 * The sign that hangs where `wanted` was to hang: that one, or the next in the list which ends under the top of the wall. Null where none does.
 * `room`: from the foot of the model to the top of the wall, in meters of the model
 */
export function fitSign({count, tops}: ShopSignShape, wanted: number, room: number): number | null {
	if (!tops) {
		return wanted;
	}

	for (let i = 0; i < count; i++) {
		const sign = (wanted + i) % count;

		if (tops[sign] <= room + 1e-6) {
			return sign;
		}
	}

	return null;
}

const isColor = (value: unknown): boolean => Number.isInteger(value) && <number>value >= 0 && <number>value <= 0xffffff;
const Lists: string[] = ['iron', 'tile', 'brick', 'cement', 'factoryWall', 'schoolWall', 'shutter'] satisfies (keyof BuildingColors)[];
const Singles: string[] = [
	'templeWall', 'templeRoof', 'templeRidge', 'courtyardWall', 'courtyardRoof', 'arcadePillar', 'arcadeCeiling'
] satisfies (keyof BuildingColors)[];

/**
 * Colors added after the first public release. Tables from before have none, so each needs an older one to stand in: the game that has not
 * heard of it keeps the look it had. Add the field to `BuildingColors` with a `?`, here and in buildings.d.ts
 */
const Added: Readonly<Record<string, string>> = {};

/**
 * The table with every color in it. Throws if one of the first release is missing, or any is no color: it would become black in the
 * buffers without a word
 */
export function completeBuildingColors(colors: BuildingColors, added: Readonly<Record<string, string>> = Added): BuildingColors {
	const all: Record<string, unknown> = {...colors};
	const kinds = new Map([...Lists.map((name): [string, boolean] => [name, true]), ...Singles.map((name): [string, boolean] => [name, false])]);

	for (const [name, older] of Object.entries(added)) {
		all[name] ??= all[older];
		kinds.set(name, kinds.get(older));
	}

	if (colors.shutterWall !== undefined) {
		kinds.set('shutterWall', false);
	}

	const wrong = [...kinds].filter(([name, isList]) => {
		const value = all[name];

		return isList ? !(Array.isArray(value) && value.length > 0 && Array.from(value).every(isColor)) : !isColor(value);
	});

	if (wrong.length > 0) {
		throw new Error(`The game's building colors lack ${wrong.map(([name]) => name).join(', ')}`);
	}

	return <BuildingColors><unknown>all;
}
