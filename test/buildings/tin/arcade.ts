import getOwn, {type Arcade} from '../../../src/tile3d/taiwan/arcade.ts';
import {House, Signs} from './values.ts';

export * from '../../../src/tile3d/taiwan/arcade.ts';

/** Not in src/ yet: what adds the pillars and the ceiling (VectorAreaHandler) is still Tin's */
export const PillarColor = 0xCFC9BD;
export const RoomCeilingColor = 0xCFC9BC;

export default (params: Omit<Parameters<typeof getOwn>[0], 'houseWidth' | 'signShape'>): Arcade | null =>
	getOwn({...params, houseWidth: House.width, signShape: Signs});
