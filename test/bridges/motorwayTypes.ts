// Nothing runs here, as in publicTypes.ts: the types of motorways.d.ts are written by hand
import type * as Public from '../../src/motorways.d.ts';
import type * as Bridges from '../../src/bridges.d.ts';
import {getOuterEdge, MotorwayDeckRules} from '../../src/tile3d/bridges/decks.ts';
import type {Barrier, EdgePoint, MotorwayEdges, Shoulder} from '../../src/tile3d/motorways/edges.ts';
import {getMotorwayRules, MotorwayRules} from '../../src/tile3d/motorways/rules.ts';

type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
export const same: [
	Same<Public.MotorwayRules, MotorwayRules>, Same<Public.Barrier, Barrier>, Same<Public.Shoulder, Shoulder>, Same<Public.MotorwayEdges, MotorwayEdges>,
	Same<Public.EdgePoint, EdgePoint>, Same<Bridges.MotorwayDeckRules, MotorwayDeckRules>, Same<keyof Bridges.MotorwayDeckRules, keyof MotorwayDeckRules>,
	Same<keyof Public.MotorwayRules, keyof MotorwayRules>
] = [true, true, true, true, true, true, true, true];
export const gives: Pick<typeof Public, 'getMotorwayRules'> & Pick<typeof Bridges, 'getDeckOuterEdge'> = {getMotorwayRules, getDeckOuterEdge: getOuterEdge};
