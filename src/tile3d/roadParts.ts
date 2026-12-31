import type {VectorAreaDescriptor} from '../vector/qualifiers/descriptors.ts';
import type VectorFeatureCollection from '../vector/features/VectorFeatureCollection.ts';
import {VectorAreaRingType} from '../vector/features/VectorArea.ts';
import RoadGraph from '../road-graph/RoadGraph.ts';
import type Intersection from '../road-graph/Intersection.ts';
import type Road from '../road-graph/Road.ts';
import Vec2 from '../math/Vec2.ts';
import type Tile3DFeature from './features/Tile3DFeature.ts';
import type Tile3DInstance from './features/Tile3DInstance.ts';
import type Tile3DProjectedGeometry from './features/Tile3DProjectedGeometry.ts';
import type Tile3DTerrainMaskGeometry from './features/Tile3DTerrainMaskGeometry.ts';
import {RoadSide} from './builders/RoadBuilder.ts';
import {SurfaceBuilderOrientation} from './builders/SurfaceBuilder.ts';
import Tile3DMultipolygon, {OMBBResult} from './builders/Tile3DMultipolygon.ts';
import Tile3DProjectedGeometryBuilder from './builders/Tile3DProjectedGeometryBuilder.ts';
import Tile3DRing, {Tile3DRingType} from './builders/Tile3DRing.ts';
import type {GroundMaterialNumbers, GroundSettings} from './groundMaterials.ts';
import BankHandler from './handlers/BankHandler.ts';
import type Handler from './handlers/Handler.ts';
import type {RequestedHeightParams} from './handlers/Handler.ts';
import PowerlineHandler from './handlers/PowerlineHandler.ts';
import VectorNodeHandler from './handlers/VectorNodeHandler.ts';
import VectorPolylineHandler from './handlers/VectorPolylineHandler.ts';
import keep, {getClearance} from './taiwan/keepOffRoads.ts';
import {getHouseTest} from './taiwan/orchard.ts';
import RoadSpace, {Carriageway, Point} from './taiwan/roadSpace.ts';
import type {RoadShape} from './taiwan/roadShape.ts';
import RoadSurfaceHandler from './taiwan/RoadSurfaceHandler.ts';
import StreetHandler, {HarbourShore, StreetLot} from './taiwan/StreetHandler.ts';

// How a game asks for the roads of a tile and what stands along them (roads.d.ts). Only plain objects and arrays go in and out:
// what works with Vec2 stays behind these functions

/** A piece of a tile that is made in two steps: it asks for heights, then gives what there is */
export interface TilePart {
	getRequestedHeightPositions(): RequestedHeightParams | null;
	getFeatures(): Tile3DFeature[];
}

type Junction = VectorAreaDescriptor['intersectionMaterial'];

/** The heights of all handlers in one question */
function join(handlers: Handler[]): TilePart {
	return {
		getRequestedHeightPositions: (): RequestedHeightParams | null => {
			const asked = handlers.map(handler => handler.getRequestedHeightPositions()).filter(Boolean);

			if (asked.length === 0) {
				return null;
			}

			const positions = new Float64Array(asked.reduce((sum, one) => sum + one.positions.length, 0));
			let at = 0;

			for (const one of asked) {
				positions.set(one.positions, at);
				at += one.positions.length;
			}

			return {
				positions,
				callback: (heights): void => {
					let from = 0;

					for (const {positions: {length}, callback} of asked) {
						callback(heights.slice(from, from += length / 2));
					}
				}
			};
		},
		getFeatures: (): Tile3DFeature[] => handlers.flatMap(handler => handler.getFeatures())
	};
}

/** What most of the roads that meet are made of; null where that is not known of three */
function getJunctionMaterial({directions}: Intersection, materials: Map<Road, Junction>): Junction | null {
	const counts: Record<Junction, number> = {asphalt: 0, concrete: 0, cobblestone: 0};
	let total = 0;

	for (const {road} of directions) {
		const material = materials.get(road);

		if (material !== null) {
			counts[material]++;
			total++;
		}
	}

	return total < 3 ? null : <Junction>Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
}

export interface MapObjectsOptions {
	map: Pick<VectorFeatureCollection, 'nodes' | 'polylines'>;
	scale: number;
	ground: GroundSettings;
	hasRoadSurface?: boolean;
}

export function createMapObjects({map: {nodes, polylines}, scale, ground, hasRoadSurface = false}: MapObjectsOptions): {
	points: TilePart;
	lines: TilePart;
	junctions: {material: Junction; points: Point[]}[];
} {
	const points = nodes.map(node => new VectorNodeHandler(node));
	const lines = polylines.map(line => new VectorPolylineHandler(line, ground));
	const graph = new RoadGraph();
	const materials = new Map<Road, Junction>();
	const junctions: {material: Junction; points: Point[]}[] = [];

	for (const handler of [...points, ...lines]) {
		handler.setMercatorScale(scale);
		handler.setRoadGraph(graph);
	}

	for (const line of lines) {
		if (line.getGraphRoad() !== null) {
			materials.set(line.getGraphRoad(), line.getIntersectionMaterial());
		}
	}

	graph.initIntersections();
	// They look for the nearest road now, before the lines are drawn, so that the order of asking does not matter
	points.forEach(point => point.getFeatures());

	if (hasRoadSurface) {
		// It paves the junctions itself, and the roads run on below that
		graph.skipIntersections();
	} else {
		for (const {intersection, polygon} of graph.buildIntersectionPolygons(0)) {
			const material = getJunctionMaterial(intersection, materials);

			if (material === null) {
				intersection.userData.skip = true;
				continue;
			}

			junctions.push({material, points: [...polygon, polygon[0]].reverse().map(({x, y}): Point => [x, y])});
		}
	}

	return {points: join(points), lines: join(lines), junctions};
}

function withScale<T extends Handler>(handler: T, scale: number): T {
	handler.setMercatorScale(scale);

	return handler;
}

export const createPowerlines = ({map, scale}: {map: VectorFeatureCollection; scale: number}): TilePart => withScale(new PowerlineHandler(map), scale);

export function createBanks({map: {polylines, areas}, scale}: {map: Pick<VectorFeatureCollection, 'polylines' | 'areas'>; scale: number}): TilePart {
	const handler = withScale(new BankHandler(polylines), scale);

	if (polylines.some(({descriptor}) => descriptor.type === 'waterway')) {
		handler.keepClearOfHouses(getHouseTest(
			areas
				.filter(({descriptor}) => descriptor.type === 'building' || descriptor.type === 'buildingPart')
				.flatMap(({rings}) => rings.filter(({type}) => type === VectorAreaRingType.Outer))
				.map(({nodes}) => nodes.map(({x, y}) => new Vec2(x, y))),
			scale
		));
	}

	return handler;
}

export const createRoadSurface = ({map, scale, materialNumbers}: {
	map: VectorFeatureCollection; scale: number; materialNumbers: GroundMaterialNumbers;
}): RoadSurfaceHandler => new RoadSurfaceHandler(map, scale, materialNumbers);

export interface StreetOptions {
	map: VectorFeatureCollection;
	x: number;
	y: number;
	scale: number;
	ground: GroundSettings;
	scooterColors: number;
	houseWidth: number;
	lots?: StreetLot[];
	roadSurface?: {shape: Pick<RoadShape, 'getDepth'>; getKerbLines(): Point[][]} | null;
	shore?: HarbourShore | null;
}

export const createStreet = (
	{map, x, y, scale, ground, scooterColors, houseWidth, lots = [], roadSurface = null, shore = null}: StreetOptions
): TilePart => withScale(new StreetHandler(
	map, x, y, {ground, scooterColors, houseWidth}, lots, roadSurface?.shape ?? null, () => roadSurface?.getKerbLines() ?? [], shore
), scale);

export const createRoadSpace = ({roads, surfaces, walls}: {roads: Carriageway[]; surfaces?: Point[][]; walls?: Point[][]}): RoadSpace =>
	new RoadSpace(roads, surfaces, walls);

export function createMapRoadSpace({map: {polylines, areas}, scale, fills = []}: {
	map: Pick<VectorFeatureCollection, 'polylines' | 'areas'>; scale: number; fills?: Point[][];
}): RoadSpace {
	const toMeters = (nodes: {x: number; y: number}[]): Point[] => nodes.map(({x, y}): Point => [x / scale, y / scale]);
	const outlines = (...types: string[]): Point[][] => areas
		.filter(({descriptor}) => types.includes(descriptor.type))
		.flatMap(({rings}) => rings.map(({nodes}) => toMeters(nodes)));

	return new RoadSpace(
		polylines
			.filter(({descriptor}) => descriptor.type === 'path' && descriptor.pathType === 'roadway')
			.map(({descriptor, nodes}) => ({points: toMeters(nodes), halfWidth: (descriptor.width || 6) / 2})),
		outlines('roadway', 'roadwayIntersection').concat(fills),
		outlines('building', 'buildingPart', 'water')
	);
}

export function movePolesOffRoads({map, space, scale}: {map: Pick<VectorFeatureCollection, 'nodes' | 'polylines'>; space: Pick<RoadSpace, 'place'>; scale: number}): void {
	const lines = map.polylines.filter(({descriptor}) => descriptor.type === 'powerLine').flatMap(({nodes}) => nodes);

	map.nodes = map.nodes.filter(node => {
		const type = node.descriptor?.type;

		if (type !== 'utilityPole' && type !== 'transmissionTower') {
			return true;
		}

		const {x, y} = node;
		const to = space.place(x / scale, y / scale, getClearance(type));

		if (!to) {
			return false;
		}

		if (to[0] !== x / scale || to[1] !== y / scale) {
			for (const end of [node, ...lines.filter(end => end !== node && end.x === x && end.y === y)]) {
				end.x = to[0] * scale;
				end.y = to[1] * scale;
			}
		}

		return true;
	});
}

export const keepOffRoads = ({things, space, scale, getHeights}: {
	things: Tile3DInstance[]; space: RoadSpace; scale: number; getHeights: (positions: Float64Array) => Promise<Float64Array>;
}): Promise<Tile3DInstance[]> => keep(things, space, scale, getHeights);

type Of<K extends 'addPolygon' | 'addFringe' | 'addPath' | 'addFence' | 'addExtrudedPath'> = Parameters<Tile3DProjectedGeometryBuilder[K]>[0];
const Sides = {both: RoadSide.Both, left: RoadSide.Left, right: RoadSide.Right};
const toVec2 = (point?: Point | null): Vec2 | null => point ? new Vec2(point[0], point[1]) : null;

export interface GroundBuilderOptions {
	rings: {points: Point[]; isHole?: boolean}[];
	materialNumbers: GroundMaterialNumbers;
	zIndex?: number;
	/** The smallest box around it, for what is laid along it: where it is known already */
	ombb?: {x: number; y: number}[] | null;
}

export function createGroundBuilder({rings, materialNumbers, zIndex = 0, ombb = null}: GroundBuilderOptions): {
	addPolygon(params: Omit<Of<'addPolygon'>, 'orientation' | 'height'> & {isAcross?: boolean; height?: number}): void;
	addFringe(params: Of<'addFringe'>): void;
	addPath(params: Omit<Of<'addPath'>, 'side' | 'vertexAdjacentToStart' | 'vertexAdjacentToEnd'> & {side?: keyof typeof Sides; before?: Point | null; after?: Point | null}): void;
	addFence(params: Of<'addFence'>): void;
	addExtrudedPath(params: Of<'addExtrudedPath'>): void;
	getGeometry(): Tile3DProjectedGeometry;
	getTerrainMaskGeometry(): Tile3DTerrainMaskGeometry;
} {
	const multipolygon = new Tile3DMultipolygon();

	for (const {points, isHole} of rings) {
		multipolygon.addRing(new Tile3DRing(isHole ? Tile3DRingType.Inner : Tile3DRingType.Outer, points.map(toVec2)));
	}

	if (ombb) {
		multipolygon.setOMBB(<OMBBResult>ombb.map(({x, y}) => new Vec2(x, y)));
	}

	const builder = new Tile3DProjectedGeometryBuilder(materialNumbers, multipolygon);

	builder.setZIndex(zIndex);

	return {
		addPolygon: ({isAcross = false, height = 0, ...params}): void => builder.addPolygon({
			...params, height, orientation: isAcross ? SurfaceBuilderOrientation.Across : SurfaceBuilderOrientation.Along
		}),
		addFringe: (params): void => builder.addFringe(params),
		addPath: ({side = 'both', before, after, ...params}): void => builder.addPath({
			...params, side: Sides[side], vertexAdjacentToStart: toVec2(before), vertexAdjacentToEnd: toVec2(after)
		}),
		addFence: (params): void => builder.addFence(params),
		addExtrudedPath: (params): void => builder.addExtrudedPath(params),
		getGeometry: (): Tile3DProjectedGeometry => builder.getGeometry(),
		getTerrainMaskGeometry: (): Tile3DTerrainMaskGeometry => builder.getTerrainMaskGeometry()
	};
}
