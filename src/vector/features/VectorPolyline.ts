import VectorNode from './VectorNode.ts';
import OSMReference from './OSMReference.ts';
import VectorFeatureBase from './VectorFeatureBase.ts';
import {VectorPolylineDescriptor} from '../qualifiers/descriptors.ts';

export default interface VectorPolyline extends VectorFeatureBase {
	type: 'polyline';
	osmReference: OSMReference;
	descriptor: VectorPolylineDescriptor;
	nodes: VectorNode[];
}