// Straight skeletons, for hipped roofs, come from a function the game hands over: `SkeletonBuilder.buildFromPolygon` of the
// package straight-skeleton, once its `init()` is done. The package is a megabyte of WebAssembly made from CGAL, whose
// straight skeletons are GPL, so it is not bundled here (docs/geometry.md)

export interface Skeleton {
	/** x, y and time */
	vertices: [number, number, number][];
	/** Indices into `vertices` */
	polygons: number[][];
}
/** Rings are closed: the first point again at the end. The outer one comes first. Null when it cannot be built */
export type BuildSkeleton = (rings: [number, number][][]) => Skeleton | null;

let build: BuildSkeleton = null;

/** Once for the page and once for every worker that builds roofs */
export function setSkeletonBuilder(builder: BuildSkeleton | null): void {
	build = builder;
}

export function buildSkeleton(rings: [number, number][][]): Skeleton | null {
	if (!build) {
		throw new Error('No skeleton builder was handed over');
	}

	return build(rings);
}
