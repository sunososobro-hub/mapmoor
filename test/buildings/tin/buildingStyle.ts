import getStyle, {type TaiwanBuildingStyle} from '../../../src/tile3d/taiwan/buildingStyle.ts';
import {Colors} from './values.ts';

export * from '../../../src/tile3d/taiwan/buildingStyle.ts';

type Args = Parameters<typeof getStyle>;

export default (descriptor: Args[0], shape: Args[1], houseLevels?: Args[3]): TaiwanBuildingStyle => getStyle(descriptor, shape, Colors, houseLevels);
