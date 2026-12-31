import {VectorNodeDescriptor} from '../../../descriptors.ts';
import {VectorTile} from '../../../../providers/pbf/VectorTile.ts';

const treeTypeMap: Record<string, VectorNodeDescriptor['treeType']> = {
	beech: 'beech',
	fagus: 'beech',
	fir: 'fir',
	abies: 'fir',
	linden: 'linden',
	tilia: 'linden',
	linde: 'linden',
	oak: 'oak',
	quercus: 'oak'
};

export default function getTreeType(tags: VectorTile.FeatureTags): VectorNodeDescriptor['treeType'] {
	const genusTagValue = <string>tags.genus;
	const typeFromGenus = treeTypeMap[genusTagValue];

	if (typeFromGenus) {
		return typeFromGenus;
	}

	const leafTypeTagValue = <string>tags.leafType;

	if (leafTypeTagValue === 'needleleaved') {
		return 'genericNeedleleaved';
	}

	return 'genericBroadleaved';
}