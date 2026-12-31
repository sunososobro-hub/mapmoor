import Tile3DFeature from './Tile3DFeature.ts';

export default interface Tile3DTerrainMaskGeometry extends Tile3DFeature {
	type: 'mask';
	positionBuffer: Float32Array;
}
