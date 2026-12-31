import {VectorAreaDescriptor} from '../../vector/qualifiers/descriptors.ts';
import type {BuildingColors} from './gameValues.ts';

// A made-up temple, not a copy of any real one. Meters
const WallHeight = 4.2;
const RoofHeight = 2.2;

/** Plain walls under a tiled gable roof; the ridge with its swallowtails is added by the handler */
export default function getTempleStyle(
	descriptor: VectorAreaDescriptor,
	{templeWall, templeRoof}: Pick<BuildingColors, 'templeWall' | 'templeRoof'>
): VectorAreaDescriptor {
	return {
		...descriptor,
		buildingLevels: 1,
		buildingHeight: WallHeight + RoofHeight,
		buildingRoofHeight: RoofHeight,
		buildingRoofType: 'gabled',
		buildingRoofOrientation: 'along',
		buildingRoofMaterial: 'tiles',
		buildingRoofColor: templeRoof,
		buildingFacadeMaterial: 'plaster',
		buildingFacadeColor: templeWall,
		buildingWindows: false
	};
}
