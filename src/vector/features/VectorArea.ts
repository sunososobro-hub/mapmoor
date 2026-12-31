import VectorNode from './VectorNode.ts';
import OSMReference from './OSMReference.ts';
import VectorFeatureBase from './VectorFeatureBase.ts';
import {VectorAreaDescriptor} from '../qualifiers/descriptors.ts';

export enum VectorAreaRingType {
	Inner,
	Outer
}

export interface VectorAreaRing {
	nodes: VectorNode[];
	type: VectorAreaRingType;
}

export default interface VectorArea extends VectorFeatureBase {
	type: 'area';
	osmReference: OSMReference;
	descriptor: VectorAreaDescriptor;
	rings: VectorAreaRing[];
	isBuildingPartInRelation?: boolean;
}