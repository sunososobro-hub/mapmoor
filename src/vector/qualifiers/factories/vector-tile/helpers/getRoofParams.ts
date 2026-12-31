import {VectorAreaDescriptor} from '../../../descriptors.ts';
import {VectorTile} from '../../../../providers/pbf/VectorTile.ts';
import getRoofType from './getRoofType.ts';
import isBuildingSupportsDefaultRoof
	from './isBuildingSupportsDefaultRoof.ts';
import getRoofMaterial from './getRoofMaterial.ts';

export default function getRoofParams(tags: VectorTile.FeatureTags): {
	type: VectorAreaDescriptor['buildingRoofType'];
	material: VectorAreaDescriptor['buildingRoofMaterial'];
	color: number;
} {
	const type = getRoofType(<string>tags.roofType, 'flat');
	const noDefault = !isBuildingSupportsDefaultRoof(tags) || type !== 'flat';

	const materialTagValue = <string>tags.roofMaterial;
	const colorTagValue = <number>tags.roofColor;

	let material = getRoofMaterial(materialTagValue, 'default');
	let color = colorTagValue ?? null;

	if ((color !== null || noDefault) && material === 'default') {
		material = 'concrete';
	}

	if (color === null) {
		switch (material) {
			case 'concrete': {
				color = 0xBBBBBB;
				break;
			}
			case 'metal': {
				color = materialTagValue === 'copper' ? 0xA3CABD : 0xC3D2DD;
				break;
			}
			case 'tiles': {
				color = materialTagValue === 'slate' ? 0x8C8C97 : 0xCB7D64;
				break;
			}
			default: {
				color = 0xffffff;
			}
		}
	}

	return {
		type: type,
		material: material,
		color: color
	};
}