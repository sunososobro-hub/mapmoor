import VectorNode from './VectorNode.ts';
import VectorPolyline from './VectorPolyline.ts';
import VectorArea from './VectorArea.ts';
import type {MappedPaint} from '../../kerbPaint.ts';
import type {
	CrossingDescriptor, GateDescriptor, LandUseDescriptor, LodgingDescriptor, ParkDescriptor, RetainingWallDescriptor, VectorExtra, WorshipDescriptor
} from './extras.ts';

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
	/** Red and yellow lines a city has mapped (src/kerbPaint.ts). Only where a game asked for them and the tile has them */
	kerbPaint?: MappedPaint | null;
	/** What the reader was asked for in `extras`, each only where the tile has any (#155). Apart from the lists above: nothing that draws sees them */
	landUses?: VectorExtra<VectorArea, LandUseDescriptor>[];
	parks?: VectorExtra<VectorArea, ParkDescriptor>[];
	worship?: VectorExtra<VectorNode | VectorArea, WorshipDescriptor>[];
	/** In the tiles of zoom 14 */
	lodgings?: VectorExtra<VectorNode, LodgingDescriptor>[];
	crossings?: VectorExtra<VectorNode, CrossingDescriptor>[];
	gates?: VectorExtra<VectorNode, GateDescriptor>[];
	retainingWalls?: VectorExtra<VectorPolyline, RetainingWallDescriptor>[];
}