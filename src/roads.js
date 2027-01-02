// Roads and what stands along them: the ground of a tile, its road surface, streets, waterways and wires. Moved from tin-apocalypse
// (streets.gl, see NOTICE, docs/geometry.md). Plain JavaScript on purpose: its types are roads.d.ts, and the code behind it is
// checked by tile3d/tsconfig.json.
import {FinerMaterials, GroundMaterialNames} from './tile3d/groundMaterials.ts';
import {DefaultStairRules} from './tile3d/stairs/rules.ts';
import buildStairs from './tile3d/stairs/stairs.ts';
import {close, getArea, getDisc, getPieces, getRings, getStrip, grow, intersect, round, subtract, unite} from './tile3d/taiwan/polygons.ts';

export {
	createBanks, createGroundBuilder, createLaneGraph, createMapObjects, createMapRoadSpace, createPowerlines, createRoadSpace, createRoadSurface,
	createRoadWalls, createStreet, getBarrierRoomDefaults, getDrainCoverDefaults, getRoadWallDefaults, getVillageDefaults, keepOffRoads, movePolesOffRoads
} from './tile3d/roadParts.ts';
export {default as createStairFinder} from './tile3d/stairs/stairFinder.ts';
export {cutInCell, isCellChanged, useEarthworks} from './earthworks/earthworksCutter.ts';
export {joinLaneGraphs, packLaneGraph, unpackLaneGraph} from './tile3d/taiwan/laneData.ts';
export {getTilesAround as getLaneTilesAround} from './tile3d/taiwan/motorwayView.ts';
export {default as layoutParkingLot} from './tile3d/taiwan/parkingLot.ts';
export {default as isInTaiwan} from './tile3d/taiwan/region.ts';

export const getGroundMaterials = () => [...GroundMaterialNames];
export const getFinerMaterials = () => ({...FinerMaterials});
export const getPolygonTools = () => ({getArea, unite, subtract, intersect, grow, close, round, getStrip, getDisc, getRings, getPieces});
export const getStairDefaults = () => ({...DefaultStairRules});

/** A box is two places, without its methods */
const toPlainBox = ({min, max}) => ({min: {x: min.x, y: min.y, z: min.z}, max: {x: max.x, y: max.y, z: max.z}});

export async function createStairs(options) {
	const stairs = await buildStairs(options);

	return {...stairs, steps: stairs.steps && {...stairs.steps, boundingBox: toPlainBox(stairs.steps.boundingBox)}};
}
