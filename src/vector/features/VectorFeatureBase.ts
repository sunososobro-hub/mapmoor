import OSMReference from './OSMReference.ts';

export default interface VectorFeatureBase {
	type: string;
	osmReference: OSMReference;
}