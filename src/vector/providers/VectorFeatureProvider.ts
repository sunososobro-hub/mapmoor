import type {FeatureProvider} from '../types.ts';
import VectorFeatureCollection from '../features/VectorFeatureCollection.ts';

export default abstract class VectorFeatureProvider implements FeatureProvider<VectorFeatureCollection>{
	public abstract getCollection(
		{
			x,
			y,
			zoom
		}: {
			x: number;
			y: number;
			zoom: number;
		}
	): Promise<VectorFeatureCollection>;
}