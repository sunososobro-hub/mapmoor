// Tin's numbers of the pictures of buildings, under the names mapmoor has for what they show
import {ExtrudedTextures} from '~/lib/tile-processing/tile3d/textures';
import {type BuildingMaterial, BuildingMaterialNames, type BuildingMaterialNumbers} from '../../../src/tile3d/buildingMaterials.ts';

/** roof_generic_1 -> RoofGeneric1 */
const inTin = (name: string): string => name.split('_').map(part => part[0].toUpperCase() + part.slice(1)).join('');

export const materialNumbers = Object.fromEntries(BuildingMaterialNames.map(name => [name, (ExtrudedTextures as Record<string, number>)[inTin(name)]])) as BuildingMaterialNumbers;
const names = new Map<number, BuildingMaterial>(BuildingMaterialNames.map(name => [materialNumbers[name], name]));

// Both lists hold the same things, one number each
if (names.has(undefined) || names.size !== Object.keys(ExtrudedTextures).length) throw new Error('The materials are not the ExtrudedTextures of Tin');

export const toMaterial = (id: number): BuildingMaterial => {
	if (!names.has(id)) throw new Error(`No material for picture ${id}`);
	return names.get(id);
};
