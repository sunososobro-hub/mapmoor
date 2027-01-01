import Tile3DFeature from './Tile3DFeature.ts';
import AABB3D from '../../math/AABB3D.ts';

export default interface Tile3DExtrudedGeometry extends Tile3DFeature {
	type: 'extruded';
	boundingBox: AABB3D;
	positionBuffer: Float32Array;
	uvBuffer: Float32Array;
	normalBuffer: Float32Array;
	textureIdBuffer: Uint8Array;
	colorBuffer: Uint8Array;
	idBuffer: Uint32Array;
	/** What `flagBuilding` of the game said (hooks.ts) */
	isFlagged?: boolean;
	/** With `floorToRoad`: the height of the ground floor, above the sea (#69) */
	floorHeight?: number;
}
