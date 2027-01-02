// What is built and drawn along the water: harbours, quays, banks, currents, the level sea. Moved from tin-apocalypse (see NOTICE, docs/ground.md).
// Plain JavaScript on purpose: its types are shore.d.ts, and the code behind it is checked by tile3d/tsconfig.json.
import DitchHandler, {DitchFlag, isDitchGround as isDitch} from './tile3d/handlers/DitchHandler.ts';
import ShoreHandler from './tile3d/handlers/ShoreHandler.ts';
import getCoast, {BarrierTypes, SeaWallTypes} from './tile3d/shore/coastSource.ts';
import Trench, {cutGround, DefaultSizes, EarthMark, PipeDepth, TrenchFlag, TrenchMark} from './tile3d/shore/ditches.ts';
import WaterFlow from './tile3d/shore/flow.ts';
import WaterLevels, {DefaultLevelRules} from './tile3d/shore/waterLevels.ts';
import buildFittings from './tile3d/shore/quayFittings.ts';
import lay from './tile3d/shore/quays.ts';
import buildWalls, {StripeMark} from './tile3d/shore/quayWalls.ts';
import buildBarriers from './tile3d/shore/roadBarriers.ts';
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

export const getShoreMarks = () => ({seaLevel: SeaLevelFlag, stripe: StripeMark, waterCells: WaterCells, ditch: DitchFlag, trench: TrenchFlag, trenchWall: TrenchMark, trenchEarth: EarthMark, pipe: PipeDepth});
export const getBarrierTypes = () => [...BarrierTypes];
export const getSeaWallTypes = () => [...SeaWallTypes];
export const layQuays = ({map, scale, breakwater, keepBreakwaters, rules}) => lay(map, scale, breakwater, keepBreakwaters, rules);
export const createTileCoast = ({map, own, around, getNatural, scale}) => getCoast(map, own, around, getNatural, scale);
export const createWaterFlow = ({own, loadAround, getHeights, scale}) => WaterFlow.create(own, loadAround, getHeights, TileSize, scale);

export const getWaterLevelDefaults = () => ({...DefaultLevelRules});
export const createWaterLevels = ({lines, getHeights, scale, rules = {}}) =>
	WaterLevels.create(lines.filter(({points}) => points.length > 1), getHeights, TileSize, scale, {...DefaultLevelRules, ...rules});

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

/** Of ditches of several kinds the deepest comes first: the others end at it */
function dig(lines, scale, flow, materialNumbers, sizes, others, profiles, covers, surface) {
	if (!profiles) {
		return [new Trench(lines, scale, flow, materialNumbers, {...DefaultSizes, ...sizes}, others, [], covers, surface)];
	}

	const kinds = Object.entries(profiles).map(([type, own]) => ({
		sizes: {...DefaultSizes, ...sizes, ...own}, lines: lines.filter(({descriptor}) => (descriptor.judged?.type ?? 'ditch') === type)
	})).filter(kind => kind.lines.length > 0).sort((a, b) => b.sizes.depth - a.sizes.depth);

	return kinds.map((kind, i) => new Trench(kind.lines, scale, flow, materialNumbers, kind.sizes, others, kinds.slice(0, i)
		.flatMap(larger => larger.lines.map(line => ({line, reach: line.descriptor.width / 2 + larger.sizes.rim}))), covers, kind.sizes.hasLevel ? surface : null));
}

/** One piece out of several: all of them are drawn with one material */
function joinConcrete(pieces) {
	if (pieces.length < 2) {
		return pieces[0] ?? null;
	}

	const join = (Type, name) => {
		const buffer = new Type(pieces.reduce((sum, piece) => sum + piece[name].length, 0));

		pieces.reduce((at, piece) => (buffer.set(piece[name], at), at + piece[name].length), 0);

		return buffer;
	};
	const [min, max] = [Math.min, Math.max].map((most, i) => Object.fromEntries(['x', 'y', 'z'].map(axis =>
		[axis, most(...pieces.map(({boundingBox}) => boundingBox[i ? 'max' : 'min'][axis]))])));

	return {
		...pieces[0], boundingBox: {min, max}, positionBuffer: join(Float32Array, 'positionBuffer'), normalBuffer: join(Float32Array, 'normalBuffer'),
		uvBuffer: join(Float32Array, 'uvBuffer'), textureIdBuffer: join(Uint8Array, 'textureIdBuffer')
	};
}

// An error in here costs the ditches of the tile their trench and nothing else: the flat strips of `createDitches` stay (tin-apocalypse#1234).
// A number the game does not give is its own mistake and still throws
export function digDitches({lines, flow = null, scale, materialNumbers, sizes = {}, others = [], profiles = null, covers = [], levels = null, getGround = null}) {
	getShoreNumber(materialNumbers, 'shore');
	getShoreNumber(materialNumbers, 'concrete');

	const report = error => console.warn('mapmoor: ditches of a tile left flat', error);

	try {
		const surface = levels && getGround && {getLevel: (x, z) => levels.getAt(x, z), getGround};
		const trenches = dig(lines, scale, flow, materialNumbers, sizes, others, profiles, covers, surface);
		const ground = trenches.map(trench => trench.getWater()).filter(Boolean).map(toPlain);
		const concrete = joinConcrete(trenches.map(trench => trench.getConcrete()).filter(Boolean).map(toPlain));
		const openings = trenches.map(trench => trench.getOpening()), depths = trenches.map(trench => trench.getDepths());
		const cutAway = projected => {
			try {
				return trenches.length > 0 ? cutGround(projected, trenches, scale, materialNumbers) : projected;
			} catch (error) {
				report(error);
				return projected;
			}
		};

		return {
			ground, concrete, opening: openings.length === 1 ? openings[0] : Float32Array.from(openings.flatMap(one => [...one])),
			depths: Float32Array.from(depths.flatMap(one => [...one])), cutGround: cutAway,
			...(surface && {beds: Float32Array.from(trenches.flatMap(trench => [...trench.getBeds()]))})
		};
	} catch (error) {
		report(error);

		return {ground: [], concrete: null, opening: new Float32Array(), depths: new Float32Array(), cutGround: projected => projected};
	}
}

export const createRoadBarriers = options => buildBarriers(options);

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
