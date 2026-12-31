import {VectorAreaDescriptor} from '../../../descriptors.ts';

export default function getRoofOrientation(str: string): VectorAreaDescriptor['buildingRoofOrientation'] {
	if (str === 'along' || str === 'across') {
		return str;
	}

	return null;
}