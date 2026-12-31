// Stands in for the file of the same name in Tin: what the game hands over is filled in
import {getGroundChoices} from '~/lib/tile-processing/tile3d/groundMaterials';
import Handler, {type BuildingSettings} from '../../../src/tile3d/handlers/VectorAreaHandler.ts';
import {Colors, House, Signs} from '../../../test/buildings/tin/values.ts';
import {materialNumbers as ground} from '../../d1/shim/numbers.ts';
import {materialNumbers} from './numbers.ts';

export default class VectorAreaHandler extends Handler {
	public constructor(feature: ConstructorParameters<typeof Handler>[0], smoothNormalsAngle?: number, flagBuilding?: BuildingSettings['flagBuilding']) {
		super(feature, {
			ground: {materialNumbers: ground, choices: getGroundChoices()},
			buildings: {materialNumbers, colors: Colors, houseWidth: House.width, signShape: Signs, smoothNormalsAngle, flagBuilding}
		});
	}

	public isFor(area: {rings: unknown}): boolean { return this.rings === area.rings; }
}
