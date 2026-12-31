import {VectorTile} from '../providers/pbf/VectorTile.ts';
import VectorTileHandler from './VectorTileHandler.ts';
import OSMReference from '../features/OSMReference.ts';
import {getOSMReferenceFromVectorTileFeatureTags} from '../utils.ts';
import {VectorFeature} from '../features/VectorFeature.ts';
import VectorTilePolylineQualifierFactory
	from '../qualifiers/factories/vector-tile/VectorTilePolylineQualifierFactory.ts';
import {QualifierType} from '../qualifiers/Qualifier.ts';
import {VectorPolylineDescriptor} from '../qualifiers/descriptors.ts';
import VectorNode from '../features/VectorNode.ts';
import VectorPolyline from '../features/VectorPolyline.ts';
import {ModifierType} from '../qualifiers/modifiers.ts';
import Ring from './Ring.ts';
import {VectorAreaRingType} from '../features/VectorArea.ts';

export default class VectorTileLineStringHandler implements VectorTileHandler {
	private readonly tags: VectorTile.FeatureTags;
	private readonly osmReference: OSMReference;
	private readonly geometry: VectorTile.LineStringGeometry;

	public constructor(feature: VectorTile.LineStringFeature) {
		this.tags = feature.tags;
		this.osmReference = getOSMReferenceFromVectorTileFeatureTags(this.tags);
		this.geometry = feature.geometry;
	}

	public getFeatures(): VectorFeature[] {
		const features: VectorFeature[] = [];
		const qualifiers = new VectorTilePolylineQualifierFactory().fromTags(this.tags);

		if (!qualifiers) {
			return features;
		}

		for (const qualifier of qualifiers) {
			if (qualifier.type === QualifierType.Descriptor) {
				for (let i = 0; i < this.geometry.length; i++) {
					features.push(this.getVectorPolylineFromGeometry(i, qualifier.data));
				}
			} else if (qualifier.type === QualifierType.Modifier) {
				const modifier = qualifier.data;

				if (modifier.type === ModifierType.NodeRow) {
					for (let i = 0; i < this.geometry.length; i++) {
						const ring = new Ring(
							this.getVectorNodesFromGeometry(i),
							VectorAreaRingType.Outer
						);

						const nodes = ring.distributeNodes(modifier.spacing, modifier.randomness, modifier.descriptor);

						features.push(...nodes);
					}
				} else {
					console.error(`Unexpected modifier ${modifier.type}`);
				}
				break;
			}
		}

		return features;
	}

	private getVectorPolylineFromGeometry(
		geometryIndex: number,
		descriptor: VectorPolylineDescriptor
	): VectorPolyline {
		const nodes = this.getVectorNodesFromGeometry(geometryIndex);

		return {
			type: 'polyline',
			osmReference: this.osmReference,
			descriptor: {...descriptor, surface: <string>this.tags.surface},
			nodes: nodes
		};
	}

	private getVectorNodesFromGeometry(geometryIndex: number): VectorNode[] {
		const points = this.geometry[geometryIndex];

		return points.map(([x, y]) => {
			return {
				type: 'node',
				x,
				y,
				rotation: 0,
				osmReference: null,
				descriptor: null
			};
		});
	}
}