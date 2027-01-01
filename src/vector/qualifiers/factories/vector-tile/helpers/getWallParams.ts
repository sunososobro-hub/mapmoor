import {VectorPolylineDescriptor} from '../../../descriptors.ts';
import {VectorTile} from '../../../../providers/pbf/VectorTile.ts';

const lookup: Record<string, {
	type: VectorPolylineDescriptor['wallType'];
	defaultHeight: number;
}> = {
	hedge: {
		type: 'hedge',
		defaultHeight: 1
	},
	dry_stone: {
		type: 'stone',
		defaultHeight: 3
	},
	stone: {
		type: 'stone',
		defaultHeight: 3
	},
	brick: {
		type: 'stone',
		defaultHeight: 3
	},
	concrete: {
		type: 'concrete',
		defaultHeight: 3
	},
	concrete_block: {
		type: 'concrete',
		defaultHeight: 3
	},
	// A low parapet: at the 3 m of a wall one can not see the sea from the quay (#655). A game that calls `createSeaWalls` gets
	// them by what they face instead (#119)
	seawall: {
		type: 'concrete',
		defaultHeight: 1
	},
};

export default function getWallParams(tags: VectorTile.FeatureTags): {
	material: VectorPolylineDescriptor['wallType'];
	height: number;
	minHeight: number;
	isSeaWall?: boolean;
	hasMappedHeight?: boolean;
} {
	const wallTagValue = <string>tags.wallType;
	const entry = lookup[wallTagValue] ?? lookup.concrete;

	return {
		material: entry.type,
		height: <number>tags.height ?? entry.defaultHeight,
		minHeight: <number>tags.minHeight,
		...(wallTagValue === 'seawall' && {isSeaWall: true, ...(tags.height !== undefined && {hasMappedHeight: true})})
	};
}
