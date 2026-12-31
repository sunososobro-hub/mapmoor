// The values tin-apocalypse hands over. The files beside this one stand in for those of the same name there: same names, same
// arguments, these values filled in. The tests here ask them, and so does docs/d3/baseline.mjs --here
import type {BuildingColors, PartHouseSize, ShopSignShape} from '../../../src/tile3d/taiwan/gameValues.ts';
import type {LandBox} from '../../../src/tile3d/taiwan/streetRows.ts';

export const Colors: BuildingColors = {
	// Blue, green, brick red, bare zinc
	iron: [0x4F7FA8, 0x5B8F78, 0xA65A4A, 0xB9C0C4],
	// Off-white, beige, pinkish, grey, pale yellow, tan, terracotta, pale green, then light blue and brown
	tile: [0xE9E4DA, 0xD8C8AE, 0xDDBFB2, 0xBFC1BE, 0xE6DBB4, 0xC9B7A0, 0xB98D78, 0xCFD6D2, 0xB7C9D3, 0xA98F7A],
	brick: [0xB5533C, 0xA34A36, 0xC0664A],
	cement: [0xB4B3AF, 0xA5A5A2, 0xC2C0BA],
	factoryWall: [0xB9C0C4, 0xC2C0BA, 0x9FB3BF, 0xD6D2C4],
	schoolWall: [0xE9E4DA, 0xD8C8AE, 0xB98D78],
	shutter: [0x9DA3A6, 0xC9C7BF, 0x6F8F7C, 0x5C7794, 0x8C6A55],
	templeWall: 0xA8362C,
	templeRoof: 0xE08A1E,
	// Tin tells these three apart when it opens a house (openBuilding): the values have to stay
	templeRidge: 0xC8452F,
	courtyardWall: 0xA34A36,
	courtyardRoof: 0xB5452F,
	arcadePillar: 0xCFC9BD,
	arcadeCeiling: 0xCFC9BC
};
export const House: PartHouseSize = {width: 4.5, depth: 12, arcadeDepth: 3.2};
/** Upper floors of the twelve recipes */
export const HouseFloors = [1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3];
export const Signs: ShopSignShape = {count: 16, boardBottom: 2.72, boardTop: 3.56};
/** The first street of the game, styled whether it passes for busy or not */
export const AlwaysBusy: LandBox[] = [{south: 25.0785, north: 25.0825, west: 121.4775, east: 121.4830}];
