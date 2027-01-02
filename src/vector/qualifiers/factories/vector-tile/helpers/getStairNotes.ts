import {VectorPolylineDescriptor} from '../../../descriptors.ts';
import {VectorTile} from '../../../../providers/pbf/VectorTile.ts';

const isSaid = (value: VectorTile.FeatureTags[string]): boolean => value !== undefined && value !== 'no' && value !== false;

/** What the map says of stairs, by the names of OpenStreetMap (#174). Today's tiles have the width only; what is missing stays away */
export default function getStairNotes(tags: VectorTile.FeatureTags): Partial<VectorPolylineDescriptor> {
	const stepCount = Number(tags.step_count);
	const isUnderground = isSaid(tags.tunnel) || isSaid(tags.indoor) || Number(tags.layer) < 0 || parseFloat(String(tags.level)) < 0;

	return {
		...(tags.width !== undefined && {hasMappedWidth: true}),
		...(stepCount > 0 && {stepCount}),
		...(isUnderground && {isUnderground})
	};
}
