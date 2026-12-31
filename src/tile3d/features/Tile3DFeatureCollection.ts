import {EarthworksBuffers} from '../../earthworks/Earthworks.ts';
import Tile3DExtrudedGeometry from './Tile3DExtrudedGeometry.ts';
import Tile3DProjectedGeometry from './Tile3DProjectedGeometry.ts';
import Tile3DInstance from './Tile3DInstance.ts';
import Tile3DHuggingGeometry from './Tile3DHuggingGeometry.ts';
import Tile3DLabel from './Tile3DLabel.ts';
import Tile3DTerrainMaskGeometry from './Tile3DTerrainMaskGeometry.ts';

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
