import {VectorTile} from '../providers/pbf/VectorTile.ts';
import VectorTileHandler from './VectorTileHandler.ts';
import OSMReference from '../features/OSMReference.ts';
import {getOSMReferenceFromVectorTileFeatureTags} from '../utils.ts';
import {QualifierType} from '../qualifiers/Qualifier.ts';
import {VectorFeature} from '../features/VectorFeature.ts';
import VectorTileNodeQualifierFactory
	from '../qualifiers/factories/vector-tile/VectorTileNodeQualifierFactory.ts';

export default class VectorTilePointHandler implements VectorTileHandler {
	private readonly x: number;
	private readonly y: number;
	private readonly tags: VectorTile.FeatureTags;
	private readonly osmReference: OSMReference;

	public constructor(feature: VectorTile.PointFeature) {
		this.tags = feature.tags;
		this.osmReference = getOSMReferenceFromVectorTileFeatureTags(this.tags);

		// MultiPoint is not supported
		this.x = feature.geometry[0][0];
		this.y = feature.geometry[0][1];
	}

	public getFeatures(): VectorFeature[] {
		const features: VectorFeature[] = [];
		const qualifiers = new VectorTileNodeQualifierFactory().fromTags(this.tags);

		if (!qualifiers) {
			return [];
		}

		for (const qualifier of qualifiers) {
			if (qualifier.type === QualifierType.Descriptor) {
				features.push({
					type: 'node',
					x: this.x,
					y: this.y,
					rotation: 0,
					osmReference: this.osmReference,
					descriptor: qualifier.data
				});
			} else if (qualifier.type === QualifierType.Modifier) {

			}
		}

		return features;
	}
}