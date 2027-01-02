// Bridges of roads and paths: which ways have one, how high the deck is, and the height somebody stands at on it. Moved from tin-apocalypse
// (see NOTICE, docs/bridges.md). Plain JavaScript on purpose: its types are bridges.d.ts, and the code behind it is checked by tile3d/tsconfig.json.
import {buildDecks, buildDecksInSteps, DeckIndex, KerbHeight, PieceFlags} from './tile3d/bridges/decks.ts';
import chooseFootbridges from './tile3d/bridges/footbridges.ts';
import chooseRoadBridges from './tile3d/bridges/roadBridges.ts';

export {getEdge as getDeckEdge, getOuterEdge as getDeckOuterEdge, getParapetSpans, getPlacesBeyond as getBridgePlacesBeyond, getWalk as getDeckWalk} from './tile3d/bridges/decks.ts';
export {getRailSpan} from './tile3d/bridges/footbridges.ts';
export {default as getHungDecks} from './tile3d/bridges/hungDecks.ts';
export {getLanePaint, isInWater} from './tile3d/bridges/roadBridges.ts';

export const getRoadBridges = ({map, size, scale, rules, materialNumbers, markMotorways = false}) =>
	chooseRoadBridges(map.bridges ?? [], map.polylines, map.areas, size, scale, rules, materialNumbers, markMotorways);
export const getFootbridges = ({map, size, scale, rules}) => chooseFootbridges(map.bridges ?? [], map.polylines, map.areas, size, scale, rules);
export const buildBridgeDecks = ({tiles, getGround, rules, scale, isLoaded, foot, own}) => buildDecks(tiles, getGround, rules, scale, isLoaded, foot, own);
export const buildBridgeDecksInSteps = ({tiles, getGround, rules, scale, isLoaded, foot, own}) => buildDecksInSteps(tiles, getGround, rules, scale, isLoaded, foot, own);
export const createDeckIndex = ({segments = [], scale = 1} = {}) => new DeckIndex(segments, scale);
export const getBridgeMarks = () => ({
	kerbHeight: KerbHeight, foot: PieceFlags.Foot, wood: PieceFlags.Wood, overRoad: PieceFlags.OverRoad, overWater: PieceFlags.OverWater,
	landStart: PieceFlags.LandStart, landEnd: PieceFlags.LandEnd, beside: PieceFlags.Beside, hung: PieceFlags.Hung,
	motorway: PieceFlags.Motorway, motorwayLink: PieceFlags.MotorwayLink
});
