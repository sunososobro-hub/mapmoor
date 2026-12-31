import replaceOwn from '../../../src/tile3d/taiwan/mappedHouses.ts';
import {House} from './values.ts';

export * from '../../../src/tile3d/taiwan/mappedHouses.ts';

type Args = Parameters<typeof replaceOwn>;

export default (areas: Args[0], polylines: Args[1], tileX: number, tileY: number, scale: number): ReturnType<typeof replaceOwn> =>
	replaceOwn(areas, polylines, tileX, tileY, scale, House);
