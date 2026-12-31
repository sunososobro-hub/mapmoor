import Tile3DFeature from './Tile3DFeature.ts';
import type {FarGeometry} from './Tile3DProjectedGeometry.ts';
import AABB3D from '../../math/AABB3D.ts';

export default interface Tile3DHuggingGeometry extends Tile3DFeature {
	type: 'hugging';
	boundingBox: AABB3D;
	positionBuffer: Float32Array;
	normalBuffer: Float32Array;
	uvBuffer: Float32Array;
	textureIdBuffer: Uint8Array;
	/** Only where it differs */
	far?: FarGeometry;
}
