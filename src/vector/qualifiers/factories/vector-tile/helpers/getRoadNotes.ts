import {SidewalkSaid, VectorPolylineDescriptor} from '../../../descriptors.ts';
import {VectorTile} from '../../../../providers/pbf/VectorTile.ts';

const Said: Record<string, SidewalkSaid> = {yes: 'yes', no: 'no', none: 'no', separate: 'separate'};
/** `sidewalk` names the sides that have one, so the other has none. `yes` does not say which side */
const Sides: Record<string, [SidewalkSaid, SidewalkSaid]> = {
	both: ['yes', 'yes'], left: ['yes', 'no'], right: ['no', 'yes'], no: ['no', 'no'], none: ['no', 'no'], separate: ['separate', 'separate']
};

const pick = <T>(from: Record<string, T>, value: unknown): T | undefined =>
	Object.prototype.hasOwnProperty.call(from, String(value)) ? from[String(value)] : undefined;

/** What the map says of a road beside its shape: name, number, and its sidewalks where somebody looked. Only what is said */
export default function getRoadNotes(tags: VectorTile.FeatureTags): Pick<VectorPolylineDescriptor, 'name' | 'ref' | 'sidewalkLeft' | 'sidewalkRight'> {
	const both = pick(Said, tags['sidewalk:both']);
	const [left, right] = pick(Sides, tags.sidewalk) ?? [];
	const sidewalkLeft = pick(Said, tags['sidewalk:left']) ?? both ?? left;
	const sidewalkRight = pick(Said, tags['sidewalk:right']) ?? both ?? right;

	return {
		...(tags.name !== undefined && {name: <string>tags.name}),
		...(tags.ref !== undefined && {ref: <string>tags.ref}),
		...(sidewalkLeft && {sidewalkLeft}),
		...(sidewalkRight && {sidewalkRight})
	};
}
