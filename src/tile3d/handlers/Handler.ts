import Tile3DFeature from '../features/Tile3DFeature.ts';
import RoadGraph from '../../road-graph/RoadGraph.ts';

export interface RequestedHeightParams {
	positions: Float64Array;
	callback: (heights: Float64Array) => void;
}

export default interface Handler {
	setRoadGraph(graph: RoadGraph): void;
	setMercatorScale(scale: number): void;
	getFeatures(): Tile3DFeature[];
	getRequestedHeightPositions(): RequestedHeightParams;
}
