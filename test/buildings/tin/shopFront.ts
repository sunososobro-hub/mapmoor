import getOwn, {getWallSigns as getOwnSigns, type ShutterPanel, type WallSign} from '../../../src/tile3d/taiwan/shopFront.ts';
import {Colors, House, Signs} from './values.ts';

export * from '../../../src/tile3d/taiwan/shopFront.ts';

export const getWallSigns = (params: Omit<Parameters<typeof getOwnSigns>[0], 'houseWidth' | 'signShape'>): WallSign[] =>
	getOwnSigns({...params, houseWidth: House.width, signShape: Signs});

export default (params: Omit<Parameters<typeof getOwn>[0], 'colors'>): ShutterPanel[] => getOwn({...params, colors: Colors});
