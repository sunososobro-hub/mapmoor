import Tile3DMultipolygon from '../Tile3DMultipolygon.ts';
import Vec2 from '../../../math/Vec2.ts';

export interface RoofSkirtPoint {
	position: Vec2;
	height: number;
}
export type RoofSkirtPolyline = {
	points: RoofSkirtPoint[];
	hasWindows: boolean;
};
export type RoofSkirt = RoofSkirtPolyline[];

export interface RoofGeometry {
	addSkirt: boolean;
	skirt?: RoofSkirt;
	facadeHeightOverride?: number;
	position: number[];
	normal: number[];
	uv: number[];
	canExtendOutsideFootprint?: boolean;
}

export interface RoofParams {
	multipolygon: Tile3DMultipolygon;
	buildingHeight: number;
	minHeight: number;
	height: number;
	direction: number;
	angle: number;
	orientation: 'along' | 'across';
	flip: boolean;
	scaleX: number;
	scaleY: number;
	isStretched: boolean;
}

export default interface RoofBuilder {
	build(params: RoofParams): RoofGeometry;
}
