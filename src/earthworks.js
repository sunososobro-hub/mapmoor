// What is built into the land: roads cut into slopes, quays and shores. Moved from tin-apocalypse (see NOTICE, docs/ground.md).
// Plain JavaScript on purpose: its types are earthworks.d.ts, and the code behind it is checked by earthworks/tsconfig.json.
import Earthworks, {IndexSide, Reach} from './earthworks/Earthworks.ts';
import EarthworksMap from './earthworks/EarthworksMap.ts';
import Coast, {BedDepth, CoastShare, QuayTop, WallUnit} from './earthworks/coast.ts';
import FineLand from './earthworks/fineLand.ts';
import LandHeights from './earthworks/landHeights.ts';
import {BlockCorners, CellSize, LevelOffsets, LevelSquares, TileCells} from './earthworks/grid.ts';

export {default as createBumps} from './earthworks/bumps.ts';
export {default as getRoadStrips} from './earthworks/roadStrips.ts';
export {getFirstCell} from './earthworks/EarthworksMap.ts';
export {getCornerWeights} from './earthworks/grid.ts';

export const getGroundGrid = () => ({
	tileCells: TileCells, cellSize: CellSize, levelSquares: [...LevelSquares], levelOffsets: [...LevelOffsets], blockCorners: BlockCorners,
	indexSide: IndexSide, reach: Reach, wallUnit: WallUnit, quayTop: QuayTop, bedDepth: BedDepth, coastShare: CoastShare
});
export const createEarthworks = ({strips, getNatural, getBump = null, coast = null, getDetail = null, houses = null}) =>
	new Earthworks(strips, getNatural, getBump, coast, getDetail, houses);
export const createEarthworksMap = () => new EarthworksMap();
export const createCoast = source => Coast.create(source);
export const loadLandHeights = getHeights => LandHeights.load(getHeights);
export const loadFineLand = getHeights => FineLand.load(getHeights);
