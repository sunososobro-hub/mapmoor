import AbstractQualifierFactory from '../AbstractQualifierFactory.ts';
import {VectorPolylineDescriptor} from '../../descriptors.ts';
import {Qualifier, QualifierType} from '../../Qualifier.ts';
import {VectorTile} from '../../../providers/pbf/VectorTile.ts';
import {ModifierType} from '../../modifiers.ts';
import getPathParams from './helpers/getPathParams.ts';
import getPathLanes from './helpers/getPathLanes.ts';
import getPathWidth from './helpers/getPathWidth.ts';
import getTreeType from './helpers/getTreeType.ts';
import getWaterwayParams from './helpers/getWaterwayParams.ts';
import getRoadExtensionSide
	from './helpers/getRoadExtensionSide.ts';
import getWallParams from './helpers/getWallParams.ts';
import getFenceParams from './helpers/getFenceParams.ts';
import getRailwayParams from './helpers/getRailwayParams.ts';
import getSeaBarrier from './helpers/getSeaBarrier.ts';
<<<<<<< HEAD
import getRoadNotes from './helpers/getRoadNotes.ts';
import {getExtra} from '../../../extraLayers.ts';
=======
import getStairNotes from './helpers/getStairNotes.ts';
>>>>>>> origin/main
import getFeatureHeightAndMinHeight
	from './helpers/getHeightAndMinHeight.ts';

/** Two cars pass each other here without a line between them */
const NarrowClasses = ['unclassified', 'residential', 'living_street'];

export default class VectorTilePolylineQualifierFactory extends AbstractQualifierFactory<VectorPolylineDescriptor, VectorTile.FeatureTags> {
	public fromTags(tags: VectorTile.FeatureTags): Qualifier<VectorPolylineDescriptor>[] {
		if (tags.type === 'path') {
			switch (tags.pathType) {
				case 'runway':
				case 'taxiway': {
					const width = <number>tags.width ?? (tags.pathType === 'runway' ? 45 : 20);

					return [{
						type: QualifierType.Descriptor,
						data: {
							type: 'path',
							pathType: 'runway',
							width: width
						}
					}];
				}
			}

			const params = getPathParams(tags);

			if (!params) {
				return null;
			}

			switch (params.type) {
				case "roadway": {
					const qualifiers: Qualifier<VectorPolylineDescriptor>[] = [];
					const lanes = getPathLanes(tags, params.defaultLanes, params.defaultOnewayLanes);
					const roadwayWidth = getPathWidth(tags, lanes.forward, lanes.backward, params.defaultWidth);
					const isMarked = <boolean>tags.laneMarkings ?? params.defaultIsMarked;

					qualifiers.push({
						type: QualifierType.Descriptor,
						data: {
							type: 'path',
							pathType: 'roadway',
							roadClass: <string>tags.pathType,
							pathMaterial: params.material,
							lanesForward: lanes.forward,
							lanesBackward: lanes.backward,
							width: roadwayWidth,
							...(tags.width !== undefined && {hasMappedWidth: true}),
							isRoadwayMarked: isMarked,
							// Lanes between houses have none, unless the map says that it was counted
							hasCenterLine: !NarrowClasses.includes(<string>tags.pathType) || tags.lanes !== undefined || !!tags.laneMarkings,
							...getRoadNotes(tags)
						}
					});

					const sidewalkSide = getRoadExtensionSide(<number>tags.sidewalkSide);
					const cyclewaySide = getRoadExtensionSide(<number>tags.cyclewaySide);
					const cyclewayWidth = 2;
					const sidewalkWidth = 2;

					if (cyclewaySide) {
						qualifiers.push({
							type: QualifierType.Descriptor,
							data: {
								type: 'path',
								pathType: 'cycleway',
								width: roadwayWidth + cyclewayWidth * 2,
								side: cyclewaySide
							}
						});
					}

					if (sidewalkSide) {
						if (!cyclewaySide || cyclewaySide === 'both') {
							qualifiers.push({
								type: QualifierType.Descriptor,
								data: {
									type: 'path',
									pathType: 'footway',
									width: roadwayWidth + sidewalkWidth * 2 + (cyclewaySide === 'both' ? cyclewayWidth * 2 : 0),
									side: sidewalkSide
								}
							});
						} else {
							if (sidewalkSide === 'left' || sidewalkSide === 'both') {
								const multiplier = cyclewaySide === 'left' ? 1 : 0;
								const width = roadwayWidth + sidewalkWidth * 2 + multiplier * cyclewayWidth * 2;

								qualifiers.push({
									type: QualifierType.Descriptor,
									data: {
										type: 'path',
										pathType: 'footway',
										width: width,
										side: 'left'
									}
								});
							}

							if (sidewalkSide === 'right' || sidewalkSide === 'both') {
								const multiplier = cyclewaySide === 'right' ? 1 : 0;
								const width = roadwayWidth + sidewalkWidth * 2 + multiplier * cyclewayWidth * 2;

								qualifiers.push({
									type: QualifierType.Descriptor,
									data: {
										type: 'path',
										pathType: 'footway',
										width: width,
										side: 'right'
									}
								});
							}
						}
					}

					return qualifiers;
				}
				case 'footway': {
					return [{
						type: QualifierType.Descriptor,
						data: {
							type: 'path',
							pathType: 'footway',
							pathClass: <string>tags.pathType,
							width: <number>tags.width ?? params.defaultWidth ?? 2,
<<<<<<< HEAD
							...getRoadNotes(tags)
=======
							...(tags.pathType === 'steps' && getStairNotes(tags))
>>>>>>> origin/main
						}
					}];
				}
				case 'cycleway': {
					return [{
						type: QualifierType.Descriptor,
						data: {
							type: 'path',
							pathType: 'cycleway',
							width: <number>tags.width ?? params.defaultWidth ?? 3,
							...getRoadNotes(tags)
						}
					}];
				}
			}
		}

		if (tags.type === 'railway') {
			const {type, width} = getRailwayParams(tags);

			return [{
				type: QualifierType.Descriptor,
				data: {
					type: 'path',
					pathType: type,
					width: width
				}
			}];
		}

		if (tags.type === 'treeRow') {
			const [height, minHeight] = getFeatureHeightAndMinHeight(tags);

			return [{
				type: QualifierType.Modifier,
				data: {
					type: ModifierType.NodeRow,
					spacing: 10,
					randomness: 1,
					descriptor: {
						type: 'tree',
						height: height,
						minHeight: minHeight,
						treeType: getTreeType(tags)
					}
				}
			}];
		}

		if (tags.type === 'waterway') {
			const params = getWaterwayParams(tags);

			if (!params) {
				return null;
			}

			return [{
				type: QualifierType.Descriptor,
				data: {
					type: 'waterway',
					width: params.width,
					waterwayType: <string>tags.waterwayType,
					...(tags.width !== undefined && {hasMappedWidth: true})
				}
			}];
		}

		if (tags.type === 'wall') {
			const params = getWallParams(tags);

			return [{
				type: QualifierType.Descriptor,
				data: {
					type: 'wall',
					wallType: params.material,
					height: params.height,
					minHeight: params.minHeight,
					...(params.isSeaWall && {isSeaWall: true}),
					...(params.hasMappedHeight && {hasMappedHeight: true})
				}
			}];
		}

		if (tags.type === 'fence') {
			const params = getFenceParams(tags);

			return [{
				type: QualifierType.Descriptor,
				data: {
					type: 'fence',
					fenceMaterial: params.material,
					height: params.height,
					minHeight: params.minHeight
				}
			}];
		}

		const seaBarrier = getSeaBarrier(tags);

		if (seaBarrier) {
			return [{
				type: QualifierType.Descriptor,
				data: seaBarrier
			}];
		}

		// Layer `bridge` of the tiles: which stretches of the roads and rails are bridges (tin-apocalypse#686)
		if (tags.type === 'bridge') {
			return [{
				type: QualifierType.Descriptor,
				data: {
					type: 'bridge',
					bridgeLayer: Number(tags.layer ?? 0),
					...(tags['bridge:structure'] !== undefined ? {bridgeStructure: String(tags['bridge:structure'])} : {}),
					...(tags.width !== undefined ? {width: Number(tags.width)} : {})
				}
			}];
		}

		if (tags.type === 'powerLine') {
			return [{
				type: QualifierType.Descriptor,
				data: {
					type: 'powerLine'
				}
			}];
		}

		const extra = getExtra<VectorPolylineDescriptor>(tags);

		return extra && [{type: QualifierType.Descriptor, data: extra}];
	}
}
