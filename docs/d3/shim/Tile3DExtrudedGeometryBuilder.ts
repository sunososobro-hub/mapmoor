// Stands in for the file of the same name in Tin (docs/d3/baseline.mjs --here): takes Tin's picture numbers, hands material names to src/
import Builder from '../../../src/tile3d/builders/Tile3DExtrudedGeometryBuilder.ts';
import {BuildingMaterialNames, type BuildingMaterial, type BuildingMaterialNumbers} from '../../../src/tile3d/buildingMaterials.ts';
import {ExtrudedTextures} from '~/lib/tile-processing/tile3d/textures';

export {RoofType} from '../../../src/tile3d/builders/Tile3DExtrudedGeometryBuilder.ts';

/** roof_generic_1 -> RoofGeneric1 */
const inTin = (name: string): string => name.split('_').map(part => part[0].toUpperCase() + part.slice(1)).join('');
const numbers = Object.fromEntries(BuildingMaterialNames.map(name => [name, (ExtrudedTextures as Record<string, number>)[inTin(name)]])) as BuildingMaterialNumbers;
const names = new Map<number, BuildingMaterial>(BuildingMaterialNames.map(name => [numbers[name], name]));

// Both lists hold the same things, one number each
if (names.has(undefined) || names.size !== Object.keys(ExtrudedTextures).length) throw new Error('The materials are not the ExtrudedTextures of Tin');

const nameOf = (id: number): BuildingMaterial => {
	if (!names.has(id)) throw new Error(`No material for picture ${id}`);
	return names.get(id);
};

export default class extends Builder {
	public constructor(osmReference: any, multipolygon: any, smoothNormalsAngle?: number) {
		super(osmReference, multipolygon, numbers, smoothNormalsAngle);
	}

	public override addWalls({textureIdWindow, textureIdWall, ...params}: any): void {
		super.addWalls({...params, windowMaterial: nameOf(textureIdWindow), wallMaterial: nameOf(textureIdWall)});
	}

	public override addRoof({textureId, ...params}: any): any {
		return super.addRoof({...params, material: nameOf(textureId)});
	}

	public override addPanel({textureId, ...params}: any): void {
		super.addPanel({...params, material: nameOf(textureId)});
	}
}
