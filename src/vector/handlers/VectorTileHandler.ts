import {VectorFeature} from '../features/VectorFeature.ts';

export default interface VectorTileHandler {
	getFeatures(): VectorFeature[];
}