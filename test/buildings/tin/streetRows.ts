import createOwn, {getParkedScooters as getOwnScooters, type StreetRows} from '../../../src/tile3d/taiwan/streetRows.ts';
import {AlwaysBusy, House} from './values.ts';

export * from '../../../src/tile3d/taiwan/streetRows.ts';

type Args = Parameters<typeof createOwn>;

export const getParkedScooters = (id: number): ReturnType<typeof getOwnScooters> => getOwnScooters(id, House.width);

export default (areas: Args[0], polylines: Args[1], tileX: number, tileY: number, scale: number): StreetRows =>
	createOwn(areas, polylines, tileX, tileY, scale, {house: House, alwaysBusy: AlwaysBusy});
