/** What the outside of a building is made of. Which picture that is stays with the game. Names are only ever added, never renamed or removed */
export const BuildingMaterialNames = [
	/** Whole flat roofs with the things that stand on them, stretched over the building */
	'roof_generic_1', 'roof_generic_2', 'roof_generic_3', 'roof_generic_4',
	'roof_tiles', 'roof_metal', 'roof_concrete', 'roof_thatch', 'roof_eternit', 'roof_grass', 'roof_glass', 'roof_tar',
	/** Wall and window in one */
	'facade_glass',
	'facade_brick_wall', 'facade_brick_window', 'facade_plaster_wall', 'facade_plaster_window',
	'facade_wood_wall', 'facade_wood_window', 'facade_block_wall', 'facade_block_window',
	'facade_tile_wall', 'facade_tile_window', 'facade_pebble_wall', 'facade_pebble_window',
	'facade_stone_wall', 'facade_stone_window'
] as const;
export type BuildingMaterial = typeof BuildingMaterialNames[number];

/** The game's table: the number (0 to 255) each material gets in `textureIdBuffer` */
export type BuildingMaterialNumbers = Readonly<Record<BuildingMaterial, number>>;

const checked = new WeakSet<BuildingMaterialNumbers>();

/** Throws if the table has a gap: that material would become 0 in the buffer and be drawn as another one without a word. Looks at each table once */
export function checkMaterialNumbers(numbers: BuildingMaterialNumbers): void {
	if (checked.has(numbers)) {
		return;
	}

	const wrong = BuildingMaterialNames.filter(name => !(Number.isInteger(numbers[name]) && numbers[name] >= 0 && numbers[name] <= 255));

	if (wrong.length > 0) {
		throw new Error(`The game's table has no number from 0 to 255 for ${wrong.join(', ')}`);
	}

	checked.add(numbers);
}
