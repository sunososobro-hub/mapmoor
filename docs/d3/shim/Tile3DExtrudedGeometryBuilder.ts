// Stands in for the file of the same name in Tin (docs/d3/baseline.mjs --here): takes Tin's picture numbers, hands material names to src/
import Builder from '../../../src/tile3d/builders/Tile3DExtrudedGeometryBuilder.ts';
import {materialNumbers, toMaterial} from './numbers.ts';

export {RoofType} from '../../../src/tile3d/builders/Tile3DExtrudedGeometryBuilder.ts';

export default class extends Builder {
	public constructor(osmReference: any, multipolygon: any, smoothNormalsAngle?: number) {
		super(osmReference, multipolygon, materialNumbers, smoothNormalsAngle);
	}

	public override addWalls({textureIdWindow, textureIdWall, ...params}: any): void {
		super.addWalls({...params, windowMaterial: toMaterial(textureIdWindow), wallMaterial: toMaterial(textureIdWall)});
	}

	public override addRoof({textureId, ...params}: any): any {
		return super.addRoof({...params, material: toMaterial(textureId)});
	}

	public override addPanel({textureId, ...params}: any): void {
		super.addPanel({...params, material: toMaterial(textureId)});
	}
}
