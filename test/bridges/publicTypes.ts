// Nothing runs here: the types of bridges.d.ts are written by hand, and this does not compile when the code behind them has others
import type * as Public from '../../src/bridges.d.ts';
import {BridgeRules, BridgeSegment, DeckIndex, FootbridgeRules, getEdge, getPlacesBeyond, getWalk} from '../../src/tile3d/bridges/decks.ts';
import {getRailSpan} from '../../src/tile3d/bridges/footbridges.ts';
import getHungDecks, {HungDeck} from '../../src/tile3d/bridges/hungDecks.ts';
import type {DeckMaterialNumbers, RoadBridges} from '../../src/tile3d/bridges/roadBridges.ts';

type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
export const same: [
	Same<Public.BridgeRules, BridgeRules>, Same<Public.FootbridgeRules, FootbridgeRules>, Same<Public.BridgeSegment, BridgeSegment>, Same<Public.HungDeck, HungDeck>,
	Same<Parameters<typeof Public.getRoadBridges>[0]['materialNumbers'], DeckMaterialNumbers>, Same<keyof Public.RoadBridges, keyof RoadBridges>
] = [true, true, true, true, true, true];
export const gives: Pick<typeof Public, 'getDeckEdge' | 'getDeckWalk' | 'getBridgePlacesBeyond' | 'getRailSpan' | 'getHungDecks'> = {
	getDeckEdge: getEdge, getDeckWalk: getWalk, getBridgePlacesBeyond: getPlacesBeyond, getRailSpan, getHungDecks
};
export const toPublic = (index: DeckIndex): Public.DeckIndex => index;
