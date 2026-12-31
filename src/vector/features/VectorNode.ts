import OSMReference from './OSMReference.ts';
import VectorFeatureBase from './VectorFeatureBase.ts';
import {VectorNodeDescriptor} from '../qualifiers/descriptors.ts';

export default interface VectorNode extends VectorFeatureBase {
	type: 'node';
	osmReference: OSMReference;
	descriptor: VectorNodeDescriptor;
	x: number;
	y: number;
	rotation: number;
}