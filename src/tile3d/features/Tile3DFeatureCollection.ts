import Tile3DExtrudedGeometry from './Tile3DExtrudedGeometry.ts';
import Tile3DProjectedGeometry from './Tile3DProjectedGeometry.ts';
import Tile3DInstance from './Tile3DInstance.ts';
import Tile3DHuggingGeometry from './Tile3DHuggingGeometry.ts';
import Tile3DLabel from './Tile3DLabel.ts';
import Tile3DTerrainMaskGeometry from './Tile3DTerrainMaskGeometry.ts';

/** What lib/earthworks hands to whoever draws the land. Named here only until that code is in this repository (#6) */
export interface EarthworksBuffers {
	/** For each cell from one before the tile to one behind it: which block it is, or -1. x runs fastest */
	index: Int16Array;
	/** Meters up or down, and how much of the land is made ground (0..1): BlockCorners pairs for each block */
	blocks: Float32Array;
	/** As its `index`, for the cells with the wall of a quay in them */
	wallIndex?: Int16Array;
	/** For each corner how far the ground is drawn aside to the wall, x and z, and how far down */
	walls?: Int16Array;
}

export default interface Tile3DFeatureCollection {
	x: number;
	y: number;
	zoom: number;
	extruded: Tile3DExtrudedGeometry[];
	projected: Tile3DProjectedGeometry[];
	hugging: Tile3DHuggingGeometry[];
	terrainMask: Tile3DTerrainMaskGeometry[];
	labels: Tile3DLabel[];
	instances: Tile3DInstance[];
	/** What `packRoads` of the game made of the roads (hooks.ts) */
	roads?: Float32Array;
	/** How roads change the land; not there where they do not */
	earthworks?: EarthworksBuffers;
	/** Where the dense wood stands, see `forestRoom.ts`. Null without a wood, or when single trees stand for it */
	forestRoom?: Uint8Array;
	/** Where water is seen, see `waterMap.ts`. Null without any */
	water?: Uint8Array;
}
