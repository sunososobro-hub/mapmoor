import type {VectorAreaDescriptor} from '../vector/qualifiers/descriptors.ts';
import type VectorFeatureCollection from '../vector/features/VectorFeatureCollection.ts';
import type VectorArea from '../vector/features/VectorArea.ts';
import type VectorPolyline from '../vector/features/VectorPolyline.ts';
import {VectorAreaRingType} from '../vector/features/VectorArea.ts';
import RoadGraph from '../road-graph/RoadGraph.ts';
import type Intersection from '../road-graph/Intersection.ts';
import type Road from '../road-graph/Road.ts';
import Vec2 from '../math/Vec2.ts';
import type Tile3DInstance from './features/Tile3DInstance.ts';
import type Tile3DProjectedGeometry from './features/Tile3DProjectedGeometry.ts';
import type Tile3DTerrainMaskGeometry from './features/Tile3DTerrainMaskGeometry.ts';
import {RoadSide} from './builders/RoadBuilder.ts';
import {SurfaceBuilderOrientation} from './builders/SurfaceBuilder.ts';
import Tile3DMultipolygon, {OMBBResult} from './builders/Tile3DMultipolygon.ts';
import Tile3DProjectedGeometryBuilder from './builders/Tile3DProjectedGeometryBuilder.ts';
import Tile3DRing, {Tile3DRingType} from './builders/Tile3DRing.ts';
import openBarriersIn, {type BarrierGapRules} from './barrierGaps.ts';
import clearBarriersIn, {type BarrierRoom, type BarrierRoomReport, type BarrierRoomRules, DefaultBarrierRoom} from './barrierRoom.ts';
import type Tile3DFeature from './features/Tile3DFeature.ts';
import {ZIndexMap} from './features/Tile3DProjectedGeometry.ts';
import {isPartOfGround, type GroundMaterialNumbers, type GroundSettings, SlabSize} from './groundMaterials.ts';
import BankHandler from './handlers/BankHandler.ts';
import PowerlineHandler from './handlers/PowerlineHandler.ts';
import VectorNodeHandler from './handlers/VectorNodeHandler.ts';
import VectorPolylineHandler from './handlers/VectorPolylineHandler.ts';
import keep, {getClearance} from './taiwan/keepOffRoads.ts';
import {getHouseTest} from './taiwan/orchard.ts';
import RoadSpace, {Carriageway, Point} from './taiwan/roadSpace.ts';
import getLaneGraph, {LaneGraph} from './taiwan/laneGraph.ts';
import {type CrossingRules, getCrossingInput} from './taiwan/mappedCrossings.ts';
import {getRoadsAround, type TileAround} from './taiwan/motorwayView.ts';
import {getNetworkRoads, getSignals, TileSize} from './taiwan/networkRoads.ts';
import {isMotorway} from './taiwan/roadNetwork.ts';
import type {RoadShape} from './taiwan/roadShape.ts';
import getRoadWalls, {DefaultRoadWalls, type RoadWallOptions, type RoadWallRules, type RoadWalls} from './taiwan/roadWalls.ts';
import RoadSurfaceHandler, {type MappedPaintOptions} from './taiwan/RoadSurfaceHandler.ts';
import {type DrainCoverRules, getDrainCoverRules} from './taiwan/drainCovers.ts';
import {DefaultVillage, type VillageRules} from './taiwan/streetPlan.ts';
import StreetHandler, {getPlainPole, HarbourShore, StreetLot, StreetSettings} from './taiwan/StreetHandler.ts';
import type {SettlementMap} from '../settlement.ts';
import {join, type TilePart, withScale} from './tilePart.ts';

// How a game asks for the roads of a tile and what stands along them (roads.d.ts). Only plain objects and arrays go in and out:
// what works with Vec2 stays behind these functions

type Junction = VectorAreaDescriptor['intersectionMaterial'];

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
	map: Pick<VectorFeatureCollection, 'nodes' | 'polylines'> & Partial<Pick<VectorFeatureCollection, 'areas' | 'bridges'>>;
	scale: number;
	ground: GroundSettings;
	hasRoadSurface?: boolean;
	hasSeaWalls?: boolean;
	openBarriers?: boolean | Partial<BarrierGapRules>;
	clearBarriers?: boolean | Partial<BarrierRoomRules>;
	markMotorways?: boolean;
}

/** Whether more than half of the points along the line, some meters apart, are inside of the areas */
function isMostlyOn({nodes}: VectorPolyline, areas: VectorArea[]): boolean {
	const points = nodes.slice(1).flatMap((b, i) => {
		const a = nodes[i];
		const count = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 5) || 1;

		return Array.from({length: count}, (_, k): Point => [a.x + (b.x - a.x) * (k + 0.5) / count, a.y + (b.y - a.y) * (k + 0.5) / count]);
	});
	const isInside = ([x, y]: Point): boolean => areas.some(({rings}) => rings.reduce((isIn, ring) => ring.nodes.slice(1).reduce((is, b, i) => {
		const a = ring.nodes[i];

		return (a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x ? !is : is;
	}, isIn), false));

	return areas.length > 0 && points.filter(isInside).length * 2 > points.length;
}

export function createMapObjects({
	map: {nodes, polylines, areas = [], bridges = []}, scale, ground, hasRoadSurface = false, hasSeaWalls = false, openBarriers = false,
	clearBarriers = false, markMotorways = false
}: MapObjectsOptions): {
	points: TilePart;
	lines: TilePart;
	junctions: {material: Junction; points: Point[]}[];
	barrierRoom?: BarrierRoomReport;
} {
	const points = nodes.map(node => new VectorNodeHandler(node));
	const breakwaters = areas.filter(({descriptor}) => descriptor.isBreakwater);
	const openIn = (all: VectorPolyline[]): VectorPolyline[] => openBarriers ? openBarriersIn(all, bridges, scale, openBarriers === true ? {} : openBarriers) : all;
	const room = clearBarriers ? clearBarriersIn({polylines, areas, bridges, scale, rules: clearBarriers === true ? {} : clearBarriers, open: openIn}) : null;
	const open = room ? room.polylines : openIn(polylines);
	const lines = open.filter(({descriptor}) => !(hasSeaWalls && descriptor.isSeaWall)).map(line =>
		new VectorPolylineHandler(line, ground, isPartOfGround(line.descriptor) && isMostlyOn(line, breakwaters), markMotorways));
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

	const drawn = join(lines);

	if (!room) {
		return {points: join(points), lines: drawn, junctions};
	}

	return {
		points: join(points), junctions, barrierRoom: room.report,
		lines: {...drawn, getFeatures: () => [...drawn.getFeatures(), ...paveBesideBarriers(room.ground, scale, ground.materialNumbers)]}
	};
}

/** The same concrete as the shoulder of a street, over the fields and gardens of the map and under every road, path and sidewalk (#195) */
const BesideBarrier = ZIndexMap.ShrubberySoil + 0.5;

const paveBesideBarriers = (pieces: BarrierRoom['ground'], scale: number, materialNumbers: GroundMaterialNumbers): Tile3DFeature[] =>
	pieces.flatMap(({outer, holes}) => {
		const builder = new Tile3DProjectedGeometryBuilder(materialNumbers);
		const toRing = (points: Point[]): Vec2[] => [...points, points[0]].map(([x, z]) => new Vec2(x * scale, z * scale));

		builder.setZIndex(BesideBarrier);
		builder.addRing(Tile3DRingType.Outer, toRing(outer));
		holes.forEach(hole => builder.addRing(Tile3DRingType.Inner, toRing(hole)));
		builder.addPolygon({height: 0, material: 'concrete', uvScale: SlabSize * scale, addUsageMask: true});

		return [builder.getGeometry(), builder.getTerrainMaskGeometry()];
	});

export const getBarrierRoomDefaults = (): BarrierRoomRules => ({...DefaultBarrierRoom});

export const createPowerlines = ({map, scale, settlement = null, village}: {
	map: VectorFeatureCollection; scale: number; settlement?: SettlementMap | null; village?: Partial<VillageRules>;
}): TilePart => withScale(new PowerlineHandler(map, settlement && ((x, z): ReturnType<typeof getPlainPole> | null =>
	settlement.getAt(x, z) === 'town' ? null : getPlainPole(x / scale, z / scale, {...DefaultVillage, ...village, poleSize: 0}, 0)
)), scale);

export const getVillageDefaults = (): VillageRules => ({...DefaultVillage});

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

export const createRoadSurface = ({map, scale, materialNumbers, mappedCrossings = false, mappedPaint}: {
	map: VectorFeatureCollection; scale: number; materialNumbers: GroundMaterialNumbers; mappedCrossings?: boolean | Partial<CrossingRules>;
	mappedPaint?: MappedPaintOptions;
}): RoadSurfaceHandler => new RoadSurfaceHandler(map, scale, materialNumbers, mappedCrossings, mappedPaint);

export interface MotorwayLanes {
	/** The roads of the tiles that `getLaneTilesAround` asks for */
	around?: TileAround[];
	reach?: number;
	overlap?: number;
}

/** With the tiles around in sight, and without: then no more than what both sides of a border see */
const RampReach = {far: 250, near: 25};

export function createLaneGraph({map, scale, drivesLeft = false, motorways = false, mappedCrossings = false}: {
	map: Pick<VectorFeatureCollection, 'nodes' | 'polylines' | 'crossings'>; scale: number; drivesLeft?: boolean; motorways?: boolean | MotorwayLanes;
	mappedCrossings?: boolean | Partial<CrossingRules>;
}): LaneGraph {
	const size = TileSize / scale;
	const roads = getNetworkRoads(map, scale);
	const crossings = getCrossingInput(map, scale, mappedCrossings);

	if (!motorways || !roads.some(({roadClass}) => isMotorway(roadClass))) {
		return getLaneGraph({roads, signals: getSignals(map, scale), size, drivesLeft, crossings});
	}

	const {around = null, overlap = 0.5, reach = around ? RampReach.far : RampReach.near} = motorways === true ? {} : motorways;

	return getLaneGraph({...getRoadsAround(map, around ?? [], scale), size, drivesLeft, ramps: {reach, overlap}, crossings});
}

export interface StreetOptions {
	map: VectorFeatureCollection;
	x: number;
	y: number;
	scale: number;
	ground: GroundSettings;
	scooterColors: number;
	houseWidth: number;
	lots?: StreetLot[];
	roadSurface?: {shape: Pick<RoadShape, 'getDepth'>; getKerbLines(): Point[][]} & Partial<Pick<RoadSurfaceHandler, 'clearEdges' | 'keepKerbs' | 'getEdgePaint'>> | null;
	shore?: HarbourShore | null;
	isFace?: ((x: number, z: number) => boolean) | null;
	settlement?: SettlementMap | null;
	village?: Partial<VillageRules>;
	parks?: StreetSettings['parks'];
	drainCovers?: Parameters<typeof getDrainCoverRules>[0] | boolean | null;
}

export const createStreet = (
	{
		map, x, y, scale, ground, scooterColors, houseWidth, lots = [], roadSurface = null, shore = null, isFace = null, settlement = null, village, parks = null,
		drainCovers = null
	}: StreetOptions
): TilePart => withScale(new StreetHandler(
	map, x, y, {
		ground, scooterColors, houseWidth, isFace, settlement, village, parks,
		drainCovers: drainCovers ? getDrainCoverRules(drainCovers === true ? {} : drainCovers) : null
	}, lots, roadSurface?.shape ?? null, () => roadSurface?.getKerbLines() ?? [], shore,
	isTaken => roadSurface?.clearEdges?.(isTaken) ?? [], isWanted => roadSurface?.keepKerbs?.(isWanted),
	() => roadSurface?.getEdgePaint?.() ?? null
), scale);

export const createRoadWalls = ({steady = DefaultVillage.steady, ...options}: Omit<RoadWallOptions, 'steady'> & {steady?: number}): Promise<RoadWalls | null> =>
	getRoadWalls({...options, steady});

export const getDrainCoverDefaults = (): DrainCoverRules => getDrainCoverRules();

export const getRoadWallDefaults = (): RoadWallRules => ({...DefaultRoadWalls});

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
