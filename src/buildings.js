// The areas of a tile: buildings with their walls, roofs, arcades and shop fronts, houses made of the game's parts, building sites,
// fields, woods and all kinds of ground. Moved from tin-apocalypse (streets.gl, see NOTICE, docs/d3.md). Plain JavaScript on purpose:
// its types are buildings.d.ts, and the code behind it is checked by tile3d/tsconfig.json.
import {BuildingMaterialNames} from './tile3d/buildingMaterials.ts';

export {createAreas, createHouses, createJunctions, planTown} from './tile3d/buildingParts.ts';
export {getBuildingPads, getKeptGround} from './tile3d/buildingPads.ts';
export {setSkeletonBuilder} from './tile3d/builders/skeleton.ts';
export {clearWindows, findOpeningFaults, findPaintedWindows, fitOpenings, paintOverWindows} from './tile3d/openings.ts';
export {default as findWallPlaces} from './tile3d/wallPlaces.ts';

export const getBuildingMaterials = () => [...BuildingMaterialNames];
