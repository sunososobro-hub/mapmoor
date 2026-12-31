export interface FeatureProvider<T> {
	getCollection(tile: {x: number; y: number; zoom: number}): Promise<T>;
}

/** Four corners of the oriented bounding box, in the order the map tiles give them */
export type OMBBResult = [Point, Point, Point, Point];
export interface Point {x: number; y: number}
