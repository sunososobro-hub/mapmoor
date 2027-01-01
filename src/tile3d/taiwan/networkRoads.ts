import type VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import {isPartOfGround} from '../groundMaterials.ts';
import type {NetworkRoad, Point} from './roadNetwork.ts';

/** Mercator meters, at zoom 16 */
export const TileSize = 611.4962158203125;
const HardMaterials = ['asphalt', 'concrete'];

/** The hard-paved roads of a tile, in meters: what is painted and what cars drive on */
export function getNetworkRoads({polylines}: Pick<VectorFeatureCollection, 'polylines'>, scale: number): NetworkRoad[] {
	return polylines
		.filter(({descriptor, nodes}) => descriptor.type === 'path' && descriptor.pathType === 'roadway' &&
			HardMaterials.includes(descriptor.pathMaterial) && nodes.length > 1 && !isPartOfGround(descriptor))
		.map(({descriptor, nodes}) => ({
			points: nodes.map(({x, y}): Point => [x / scale, y / scale]),
			halfWidth: (descriptor.width || 2) / 2,
			roadClass: descriptor.roadClass,
			lanesForward: descriptor.lanesForward ?? 1,
			lanesBackward: descriptor.lanesBackward ?? 1
		}));
}

export const getSignals = ({nodes}: Pick<VectorFeatureCollection, 'nodes'>, scale: number): Point[] => nodes
	.filter(({descriptor}) => descriptor.type === 'trafficSignals')
	.map(({x, y}): Point => [x / scale, y / scale]);
