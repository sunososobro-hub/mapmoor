// Nothing runs here: the types of roads.d.ts are written by hand, and this does not compile when the code behind them has others
import type * as Public from '../../src/roads.d.ts';
import type {GroundMaterial as InCode} from '../../src/tile3d/groundMaterials.ts';
import * as parts from '../../src/tile3d/roadParts.ts';
import {cutInCell, isCellChanged} from '../../src/earthworks/earthworksCutter.ts';
import isInTaiwan from '../../src/tile3d/taiwan/region.ts';
import * as laneData from '../../src/tile3d/taiwan/laneData.ts';
import layoutParkingLot from '../../src/tile3d/taiwan/parkingLot.ts';
import * as polygons from '../../src/tile3d/taiwan/polygons.ts';

type Same<A, B> = [A] extends [B] ? [B] extends [A] ? true : false : false;
export const names: Same<InCode, Public.GroundMaterial> = true;

/** What goes in is what the code takes; `map` is that of vector.d.ts. What comes out is told in fewer words: the kinds of features are not in the types behind */
type Takes<Name extends keyof typeof parts> = Omit<Parameters<(typeof Public)[Name]>[0], 'map'> extends Omit<Parameters<(typeof parts)[Name]>[0], 'map'> ? true : false;
export const takes: {[Name in Exclude<keyof typeof parts, 'keepOffRoads' | 'getVillageDefaults' | 'getRoadWallDefaults' | 'getBarrierRoomDefaults' | 'getDrainCoverDefaults'>]: Takes<Name>} = {
	createMapObjects: true, createPowerlines: true, createBanks: true, createRoadSurface: true, createStreet: true, createRoadSpace: true, createMapRoadSpace: true,
	movePolesOffRoads: true, createGroundBuilder: true, createLaneGraph: true, createRoadWalls: true
};
export const gives: Pick<typeof Public, 'createGroundBuilder' | 'createRoadSpace' | 'createMapRoadSpace' | 'cutInCell' | 'isCellChanged' | 'isInTaiwan' |
	'createLaneGraph' | 'packLaneGraph' | 'unpackLaneGraph' | 'joinLaneGraphs' | 'layoutParkingLot' |
	'getVillageDefaults' | 'getRoadWallDefaults' | 'getBarrierRoomDefaults' | 'getDrainCoverDefaults'> =
	{...parts, ...laneData, layoutParkingLot, cutInCell, isCellChanged, isInTaiwan};
export const tools: Public.PolygonTools = polygons;
