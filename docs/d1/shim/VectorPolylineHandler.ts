import {getGroundChoices} from '~/lib/tile-processing/tile3d/groundMaterials';
import Handler from '../../../src/tile3d/handlers/VectorPolylineHandler.ts';
import {materialNumbers} from './numbers.ts';

export default class VectorPolylineHandler extends Handler {
	public constructor(feature: ConstructorParameters<typeof Handler>[0]) { super(feature, {materialNumbers, choices: getGroundChoices()}); }
}
