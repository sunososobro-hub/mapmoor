import {Tags} from './providers/OverpassDataObject.ts';
import {VectorFeature} from './features/VectorFeature.ts';
import VectorFeatureCollection from './features/VectorFeatureCollection.ts';
import VectorTileHandler from './handlers/VectorTileHandler.ts';
import {VectorTile} from './providers/pbf/VectorTile.ts';
import {getExtraName} from './extraLayers.ts';
import OSMReference, {OSMReferenceType} from './features/OSMReference.ts';

export function assertTags(tags?: Tags): Tags {
	return tags ?? {};
}

export function cleanupTags(tags?: Tags): Tags {
	tags = assertTags(tags);

	for (const [key, value] of Object.entries(tags)) {
		tags[key] = value.trim();
	}

	return tags;
}


export function getCollectionFromVectorFeatures(features: VectorFeature[]): VectorFeatureCollection {
	const collection: VectorFeatureCollection = {
		nodes: [],
		polylines: [],
		areas: [],
	};

	for (const feature of features) {
		if (feature.type !== 'node' && feature.descriptor.type === 'seaBarrier') {
			(collection.seaBarriers ??= []).push(feature);
			continue;
		}

		if (feature.type === 'polyline' && feature.descriptor.type === 'bridge') {
			(collection.bridges ??= []).push(feature);
			continue;
		}

		const extra = getExtraName(feature.descriptor?.type);

		if (extra) {
			(<VectorFeature[]><unknown>(collection[extra] ??= [])).push(feature);
			continue;
		}

		switch (feature.type) {
			case "node":
				collection.nodes.push(feature);
				break;
			case "polyline":
				collection.polylines.push(feature);
				break;
			case "area":
				collection.areas.push(feature);
				break;
		}
	}

	return collection;
}

export function getOSMReferenceFromVectorTileFeatureTags(tags: VectorTile.FeatureTags): OSMReference {
	const ref: OSMReference = {
		type: OSMReferenceType.None,
		id: 0
	};

	switch (tags.osmType) {
		case 0:
			ref.type = OSMReferenceType.Node;
			break;
		case 1:
			ref.type = OSMReferenceType.Way;
			break;
		case 2:
			ref.type = OSMReferenceType.Relation;
			break;
	}

	if (tags.osmId !== undefined) {
		ref.id = <number>tags.osmId;
	}

	return ref;
}