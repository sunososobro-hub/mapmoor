import {VectorAreaDescriptor} from '../../../descriptors.ts';

export default function getRoofOrientationFromOSMOrientation(str: string): VectorAreaDescriptor['buildingRoofOrientation'] {
	if (str === 'along' || str === 'across') {
		return str;
	}

	return null;
}