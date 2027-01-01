import VectorNode from './VectorNode.ts';
import VectorPolyline from './VectorPolyline.ts';
import VectorArea from './VectorArea.ts';

export default interface VectorFeatureCollection {
	nodes: VectorNode[];
	polylines: VectorPolyline[];
	areas: VectorArea[];
	/**
	 * Breakwaters drawn as lines, groynes and sea walls (tin-apocalypse#1081). Apart from the lines and areas above:
	 * nothing that draws the ground sees them. Absent where there are none
	 */
	seaBarriers?: (VectorPolyline | VectorArea)[];
	/** The stretches that are bridges (tin-apocalypse#686); the road itself stays in `polylines`. Absent where there are none */
	bridges?: VectorPolyline[];
	/** What kind of wood grows where, see `readForestType` (src/forestTypes.ts). Only where a game asked for it and the tile says so */
	forestTypes?: Uint8Array | null;
}