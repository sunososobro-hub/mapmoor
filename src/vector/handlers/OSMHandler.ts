import {VectorFeature} from '../features/VectorFeature.ts';

export default interface OSMHandler {
	getFeatures(): VectorFeature[];
	getStructuralFeature(): VectorFeature;
	preventFeatureOutput(): void;
	markAsBuildingPartInRelation(): void;
}