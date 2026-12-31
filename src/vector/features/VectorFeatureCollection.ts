import VectorNode from './VectorNode.ts';
import VectorPolyline from './VectorPolyline.ts';
import VectorArea from './VectorArea.ts';

export default interface VectorFeatureCollection {
	nodes: VectorNode[];
	polylines: VectorPolyline[];
	areas: VectorArea[];
}