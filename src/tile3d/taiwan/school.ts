import {VectorAreaDescriptor} from '../../vector/qualifiers/descriptors.ts';

// A made-up school building: four storeys of tile under a flat roof. Meters
const Levels = 4;
const LevelHeight = 3.6;

export default function getSchoolStyle(
	descriptor: VectorAreaDescriptor,
	wallRandom: number,
	wallColors: readonly number[]
): VectorAreaDescriptor {
	return {
		...descriptor,
		buildingLevels: Levels,
		buildingHeight: Levels * LevelHeight,
		buildingFacadeMaterial: 'tile',
		buildingFacadeColor: wallColors[Math.floor(wallRandom * wallColors.length)]
	};
}
