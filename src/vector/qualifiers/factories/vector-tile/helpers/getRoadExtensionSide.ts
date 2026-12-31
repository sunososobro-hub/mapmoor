import {VectorPolylineDescriptor} from '../../../descriptors.ts';

export default function getRoadExtensionSide(tagValue: number): VectorPolylineDescriptor['side'] {
	switch (tagValue) {
		case 0: return 'left';
		case 1: return 'right';
		case 2: return 'both';
	}

	return null;
}