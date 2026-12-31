import Handler from '../../../src/tile3d/taiwan/RoadSurfaceHandler.ts';
import {materialNumbers} from './numbers.ts';

export default class RoadSurfaceHandler extends Handler {
	public constructor(collection: ConstructorParameters<typeof Handler>[0], scale: number) { super(collection, scale, materialNumbers); }
}
