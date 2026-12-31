import {VectorAreaDescriptor} from '../../vector/qualifiers/descriptors.ts';

// A made-up steel-sheet factory: one tall storey under a low gable roof. Meters
const WallHeight = 6;
const RoofHeight = 1.6;

export const FactoryKinds = ['industrial', 'factory', 'warehouse', 'manufacture'];

export default function getFactoryStyle(
	descriptor: VectorAreaDescriptor,
	wallRandom: number,
	wallColors: readonly number[],
	roofColor: number
): VectorAreaDescriptor {
	return {
		...descriptor,
		buildingLevels: 1,
		buildingHeight: WallHeight + RoofHeight,
		buildingRoofHeight: RoofHeight,
		buildingRoofType: 'gabled',
		buildingRoofOrientation: 'along',
		buildingRoofMaterial: 'metal',
		buildingRoofColor: roofColor,
		buildingFacadeMaterial: 'plaster',
		buildingFacadeColor: wallColors[Math.floor(wallRandom * wallColors.length)],
		buildingWindows: false
	};
}

// A big low block the map says nothing about: a market, a workshop, a shop hall under steel sheets
const HallMaxArea = 4000;
const HallMinRectangularity = 0.75;
const HallShare = 0.8;
const HallWallHeight: [number, number] = [4, 5];
const HallRoofHeight = 1.4;

/** `minArea`: up to here it is a house. The walls keep their own material and windows, so shops can move in */
export function getHallStyle(
	descriptor: VectorAreaDescriptor,
	{area, rectangularity, minArea, random, roofColor}: {
		area: number; rectangularity: number; minArea: number; random: number; roofColor: number;
	}
): VectorAreaDescriptor {
	if (area <= minArea || area > HallMaxArea || rectangularity < HallMinRectangularity || random >= HallShare) {
		return descriptor;
	}

	const walls = HallWallHeight[0] + random / HallShare * (HallWallHeight[1] - HallWallHeight[0]);

	return {
		...descriptor,
		buildingHeight: walls + HallRoofHeight,
		buildingRoofHeight: HallRoofHeight,
		buildingRoofType: 'gabled',
		buildingRoofOrientation: 'along',
		buildingRoofMaterial: 'metal',
		buildingRoofColor: roofColor
	};
}
