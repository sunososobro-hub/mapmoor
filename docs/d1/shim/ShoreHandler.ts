import Handler from '../../../src/tile3d/handlers/ShoreHandler.ts';
import {materialNumbers} from './numbers.ts';

export default class ShoreHandler extends Handler {
	public constructor(collection: ConstructorParameters<typeof Handler>[0], flow: ConstructorParameters<typeof Handler>[1] = null) { super(collection, flow, materialNumbers); }
}
