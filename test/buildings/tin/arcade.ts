import getOwn, {type Arcade} from '../../../src/tile3d/taiwan/arcade.ts';
import {Colors, House, Signs} from './values.ts';

export * from '../../../src/tile3d/taiwan/arcade.ts';

export const {arcadePillar: PillarColor, arcadeCeiling: RoomCeilingColor} = Colors;

export default (params: Omit<Parameters<typeof getOwn>[0], 'houseWidth' | 'signShape'>): Arcade | null =>
	getOwn({...params, houseWidth: House.width, signShape: Signs});
