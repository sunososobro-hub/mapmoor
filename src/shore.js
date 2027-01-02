// What is built and drawn along the water: harbours, quays, banks, currents, the level sea. Moved from tin-apocalypse (see NOTICE, docs/ground.md).
// Plain JavaScript on purpose: its types are shore.d.ts, and the code behind it is checked by tile3d/tsconfig.json.
import DitchHandler, {DitchFlag, isDitchGround as isDitch} from './tile3d/handlers/DitchHandler.ts';
import ShoreHandler from './tile3d/handlers/ShoreHandler.ts';
import getCoast, {BarrierTypes, SeaWallTypes} from './tile3d/shore/coastSource.ts';
import Trench, {DefaultSizes, PipeDepth, TrenchFlag, TrenchMark} from './tile3d/shore/ditches.ts';
import WaterFlow from './tile3d/shore/flow.ts';
import buildFittings from './tile3d/shore/quayFittings.ts';
import lay from './tile3d/shore/quays.ts';
import buildWalls, {StripeMark} from './tile3d/shore/quayWalls.ts';
import buildSeaWalls from './tile3d/shore/seaWalls.ts';
import level, {reachWalls, SeaLevelFlag} from './tile3d/shore/seaSurface.ts';
import drawWater, {WaterCells} from './tile3d/shore/waterMap.ts';
import {getShoreNumber} from './tile3d/shore/materials.ts';
import {TileSize} from './tile3d/tileGrid.ts';

export {default as stampArmour} from './tile3d/shore/armourMap.ts';
export {default as stackArmour} from './tile3d/shore/breakwaterArmour.ts';
export {getShoreOnTile, moveShore} from './tile3d/shore/coastSource.ts';
export {readWallWater, readWaterMap} from './tile3d/shore/waterMap.ts';

const toCorner = ({x, y, z}) => ({x, y, z});
/** The boxes are plain objects outside of here. One with nothing in it must not become a point at the corner of the tile */
const toPlain = feature => {
	const {isEmpty, min, max} = feature.boundingBox;

	return {...feature, boundingBox: isEmpty ? null : {min: toCorner(min), max: toCorner(max)}};
};

export const getShoreMarks = () => ({seaLevel: SeaLevelFlag, stripe: StripeMark, waterCells: WaterCells, ditch: DitchFlag, trench: TrenchFlag, trenchWall: TrenchMark, pipe: PipeDepth});
export const getBarrierTypes = () => [...BarrierTypes];
export const getSeaWallTypes = () => [...SeaWallTypes];
export const layQuays = ({map, scale, breakwater, keepBreakwaters, rules}) => lay(map, scale, breakwater, keepBreakwaters, rules);
export const createTileCoast = ({map, own, around, getNatural, scale}) => getCoast(map, own, around, getNatural, scale);
export const createWaterFlow = ({own, loadAround, getHeights, scale}) => WaterFlow.create(own, loadAround, getHeights, TileSize, scale);

export function createShoreGround({map, flow = null, scale, materialNumbers, coast = null}) {
	const handler = new ShoreHandler(map, flow, materialNumbers, coast);

	handler.setMercatorScale(scale);

	return {getRequestedHeightPositions: () => null, getFeatures: () => handler.getFeatures().map(toPlain)};
}

export function createDitches({lines, flow = null, scale, materialNumbers}) {
	const handler = new DitchHandler(lines, flow, materialNumbers);

	handler.setMercatorScale(scale);

	return {getRequestedHeightPositions: () => null, getFeatures: () => handler.getFeatures().map(toPlain)};
}

// An error in here costs the ditches of the tile their trench and nothing else: the flat strips of `createDitches` stay (tin-apocalypse#1234).
// A number the game does not give is its own mistake and still throws
export function digDitches({lines, flow = null, scale, materialNumbers, sizes = {}, others = []}) {
	getShoreNumber(materialNumbers, 'shore');
	getShoreNumber(materialNumbers, 'concrete');

	const report = error => console.warn('mapmoor: ditches of a tile left flat', error);

	try {
		const trench = new Trench(lines, scale, flow, materialNumbers, {...DefaultSizes, ...sizes}, others);
		const ground = [trench.getWater()].filter(Boolean).map(toPlain), concrete = trench.getConcrete();
		const cutGround = projected => {
			try {
				return trench.cutGround(projected);
			} catch (error) {
				report(error);
				return projected;
			}
		};

		return {ground, concrete: concrete && toPlain(concrete), opening: trench.getOpening(), cutGround};
	} catch (error) {
		report(error);

		return {ground: [], concrete: null, opening: new Float32Array(), cutGround: projected => projected};
	}
}

export const isDitchGround = ({ground, materialNumbers}) => isDitch(ground, materialNumbers);

export function getQuayWalls({coast, roads = [], scale, materialNumbers}) {
	const walls = buildWalls(coast, TileSize, scale, roads, materialNumbers);

	return walls && toPlain(walls);
}

export function createSeaWalls({map, own, around, coast, scale, materialNumbers, sizes, facing, extend}) {
	const built = buildSeaWalls({polylines: map.polylines, own, around, coast, scale, materialNumbers, sizes, facing, extend});

	return built && {...built, walls: toPlain(built.walls)};
}

export const getQuayFittings = ({coast, getHeights, isClear, scale}) => buildFittings(coast, TileSize, scale, getHeights, isClear);
export const levelSea = ({projected, coast, materialNumbers}) => level(projected, coast, materialNumbers);
export const extendSeaToWalls = ({projected, coast, materialNumbers}) => reachWalls(projected, coast, materialNumbers);
export const getWaterMap = ({projected, isBelowWall = null, materialNumbers}) => drawWater(projected, isBelowWall, materialNumbers);
