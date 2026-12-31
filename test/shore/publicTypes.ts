// Nothing runs here: the types of shore.d.ts are written by hand, and this does not compile when the code behind them has others
import type * as Public from '../../src/shore.d.ts';
import stampArmour, {ArmourFootprint} from '../../src/tile3d/shore/armourMap.ts';
import stackArmour, {ArmourInput, ArmourPiece, ArmourRules} from '../../src/tile3d/shore/breakwaterArmour.ts';
import getCoast, {getShoreOnTile, moveShore} from '../../src/tile3d/shore/coastSource.ts';
import WaterFlow, {WaterOnTile} from '../../src/tile3d/shore/flow.ts';
import type {ShoreMaterialNumbers} from '../../src/tile3d/shore/materials.ts';
import {readWallWater, readWaterMap} from '../../src/tile3d/shore/waterMap.ts';

type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
export const same: [
	Same<Public.ArmourInput, ArmourInput>, Same<Public.ArmourRules, ArmourRules>, Same<Public.ArmourPiece, ArmourPiece>, Same<Public.ArmourFootprint, ArmourFootprint>,
	Same<Public.ShoreOnTile, ReturnType<typeof getShoreOnTile>>, Same<Public.WaterOnTile, WaterOnTile>, Same<keyof Public.ShoreMaterialNumbers, keyof ShoreMaterialNumbers>,
	Same<ReturnType<typeof Public.createTileCoast> extends {isWater: infer A} ? A : never, ReturnType<typeof getCoast> extends {isWater: infer A} ? A : never>
] = [true, true, true, true, true, true, true, true];
export const gives: Pick<typeof Public, 'moveShore' | 'readWaterMap' | 'readWallWater' | 'stackArmour' | 'stampArmour'> = {stackArmour, stampArmour, moveShore, readWaterMap, readWallWater};
export const toPublic = (flow: WaterFlow): Public.WaterFlow => flow;
