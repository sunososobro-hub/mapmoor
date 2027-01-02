import MathUtils from '../math/MathUtils.ts';
import Tile3DExtrudedGeometry from './features/Tile3DExtrudedGeometry.ts';
import {VectorNodeDescriptor} from '../vector/qualifiers/descriptors.ts';

export function applyMercatorFactorToExtrudedFeatures(extruded: Tile3DExtrudedGeometry[], x: number, y: number, zoom: number): void {
	const scale = MathUtils.getMercatorScaleFactorForTile(x, y, zoom);

	for (const geometry of extruded) {
		scaleHeights(geometry, scale);
	}
}

export function scaleHeights({boundingBox, positionBuffer}: Tile3DExtrudedGeometry, scale: number): void {
	boundingBox.min.y *= scale;
	boundingBox.max.y *= scale;

	for (let i = 1; i < positionBuffer.length; i += 3) {
		positionBuffer[i] *= scale;
	}
}

/** What stands in the U of a motorway where other roads have their seed, see `getRoadUV` */
export const MotorwaySeed = -1;

/** The motorways and the ramps that lead on and off them, on the ground or on a bridge: kept like no other road */
export const isMotorway = ({roadClass}: {roadClass?: string}): boolean => roadClass === 'motorway' || roadClass === 'motorway_link';

/**
 * U range of the road texture for these lanes. The whole number in front carries the lanes and the seed
 * (3 * (forward + 9 * backward + 81 * seed) + 1, seed 0..7; times 3 because a wide road spans -0.5..1.5): the texture repeats, so the picture is the same,
 * and projected.frag reads from it where the edges of the road are. Streets without a line in the middle add 8 to the seed. A motorway has
 * `MotorwaySeed` in its place, and 1 less without that line. It is below 0 as a big U is no good: a float has fewer places left behind the
 * point, and the edges of the lines get ragged where one stands close to them.
 */
export function getRoadUV(
	lanesForward: number, lanesBackward: number, seed: number = 0, hasCenterLine: boolean = true, isMotorway: boolean = false
): {minX: number; maxX: number} {
	const texLanes = 8;
	const laneMarkWidth = 1 / texLanes * 0.05;
	const laneWidth = 1 / texLanes;

	lanesForward = Math.min(texLanes, lanesForward);
	lanesBackward = Math.min(texLanes, lanesBackward);

	const minLane = -lanesForward;
	const maxLane = lanesBackward;

	const min = minLane * laneWidth + 0.5;
	const max = maxLane * laneWidth + 0.5;

	const look = isMotorway ? MotorwaySeed - (hasCenterLine ? 0 : 1) : Math.abs(Math.floor(seed)) % 8 + (hasCenterLine ? 0 : 8);
	const code = 3 * (lanesForward + 9 * lanesBackward + 81 * look) + 1;

	return {
		minX: code + min + laneMarkWidth,
		maxX: code + max - laneMarkWidth
	};
}

export function getTreeTextureIdFromType(type: VectorNodeDescriptor['treeType']): number[] {
	const lookup: Record<VectorNodeDescriptor['treeType'], number[]> = {
		beech: [0],
		fir: [1],
		linden: [2],
		oak: [2],
		genericBroadleaved: [0, 0, 2, 2, 3],
		genericNeedleleaved: [1]
	};

	return lookup[type] ?? lookup.genericBroadleaved;
}

/** What grows in a mapped forest: the same, without the banyan (3), a temple tree with a red cloth around its trunk */
export function getForestTextureIdFromType(type: VectorNodeDescriptor['treeType']): number[] {
	return getTreeTextureIdFromType(type).filter(id => id !== 3);
}

export function getTreeHeightRangeFromTextureId(textureId: number): [number, number] {
	const lookup: Record<number, [number, number]> = {
		0: [9, 14],
		1: [15, 22],
		2: [8, 12],
		3: [9, 14]
	};

	return lookup[textureId];
}

export function getTreeTextureScaling(textureId: number): number {
	const lookup: Record<number, number> = {
		0: 1,
		1: 1,
		2: 1.175,
		3: 1
	};

	return lookup[textureId];
}
