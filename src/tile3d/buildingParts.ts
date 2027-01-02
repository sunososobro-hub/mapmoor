import Vec2 from '../math/Vec2.ts';
import type VectorArea from '../vector/features/VectorArea.ts';
import {VectorAreaRingType} from '../vector/features/VectorArea.ts';
import type VectorFeatureCollection from '../vector/features/VectorFeatureCollection.ts';
import type VectorPolyline from '../vector/features/VectorPolyline.ts';
import type {VectorAreaDescriptor} from '../vector/qualifiers/descriptors.ts';
import type Tile3DExtrudedGeometry from './features/Tile3DExtrudedGeometry.ts';
import type Tile3DFeature from './features/Tile3DFeature.ts';
import type {GroundSettings} from './groundMaterials.ts';
import VectorAreaHandler, {type AreaSettings} from './handlers/VectorAreaHandler.ts';
import {checkSignShape, completeBuildingColors, type PartHouseSize} from './taiwan/gameValues.ts';
import HouseHandler from './taiwan/HouseHandler.ts';
import replaceMappedHouses, {type MappedLot} from './taiwan/mappedHouses.ts';
import {getHouseTest} from './taiwan/orchard.ts';
import splitRowHouses, {CompoundReach, getCompoundOutlines, isInCompound} from './taiwan/rowHouses.ts';
import {isSanheyuan} from './taiwan/sanheyuan.ts';
import separateBuildings from './taiwan/separate.ts';
import {isTownKind, type Point} from './taiwan/shopFront.ts';
import keepBuildingsOffRoads from './taiwan/offRoads.ts';
import createStreetRows, {type LandBox} from './taiwan/streetRows.ts';
import {join, type TilePart, withScale} from './tilePart.ts';
import {scaleHeights} from './utils.ts';

// How a game asks for the areas of a tile, the buildings among them (buildings.d.ts). Only plain objects and arrays go in and out

/** A road further from a house than this has no say in which wall is its front. Meters */
const FrontRoadReach = 60;
/** Arcades are for streets of a town, not for lanes into a yard */
const ArcadeRoadClasses = ['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'];

const isBuilding = ({descriptor: {type}}: VectorArea): boolean => type === 'building' || type === 'buildingPart';
const isRoadway = ({descriptor}: VectorPolyline): boolean => descriptor.type === 'path' && descriptor.pathType === 'roadway';
const toPoints = (nodes: {x: number; y: number}[]): Point[] => nodes.map(({x, y}): Point => [x, y]);

export interface TownOptions {
	map: Pick<VectorFeatureCollection, 'areas' | 'polylines'>;
	x: number;
	y: number;
	scale: number;
	houseSize: PartHouseSize;
	alwaysBusy?: LandBox[];
	offRoads?: boolean;
}

export function planTown({map, x, y, scale, houseSize, alwaysBusy, offRoads = false}: TownOptions): {
	areas: VectorArea[]; polylines: VectorPolyline[]; drawnAreas: VectorArea[]; lots: MappedLot[];
} {
	// Before anything reads the outlines: no two houses share ground
	const street = createStreetRows(separateBuildings(map.areas, scale), map.polylines, x, y, scale, {house: houseSize, alwaysBusy});
	// After the streets have their widths, and before anything else reads the outlines: no house stands on a carriageway
	const cleared = offRoads ? keepBuildingsOffRoads(street.areas, street.polylines, scale) : null;
	const {polylines} = cleared ?? street;
	const standing = cleared ? street.areas.flatMap(area => {
		const now = cleared.replaced.has(area) ? cleared.replaced.get(area) : area;

		return now ? [now] : [];
	}) : street.areas;
	// A courtyard house stays in one piece
	const areas = splitRowHouses(standing, polylines, scale, ({rings}) => (
		rings.length === 1 && isSanheyuan(rings[0].nodes.slice(1).map(node => [node.x / scale, node.y / scale]))
	));
	const {areas: drawnAreas, lots} = replaceMappedHouses(areas, polylines, x, y, scale, houseSize);

	return {areas: areas.concat(street.lotAreas), polylines, drawnAreas, lots: lots.concat(street.lots)};
}

type Box = [minX: number, maxX: number, minZ: number, maxZ: number];

function getBox(points: Point[]): Box {
	const [xs, zs] = [0, 1].map(k => points.map(p => p[k]));

	return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
}

/** Shutter fronts, arcades and shop signs for the houses drawn on the map */
function addShopFronts(handlers: VectorAreaHandler[], {areas, polylines}: AreaOptions['map'], scale: number): void {
	const roadLines = polylines.filter(isRoadway);
	const roads = roadLines.map(({nodes}) => toPoints(nodes)).map(points => ({points, box: getBox(points)}));
	const arcadeRoads = roadLines.filter(({descriptor}) => ArcadeRoadClasses.includes(descriptor.roadClass)).map(({descriptor, nodes}) => {
		const points = toPoints(nodes);

		return {road: {points, halfWidth: (descriptor.width || 2) / 2}, box: getBox(points)};
	});
	const compounds = getCompoundOutlines(areas, scale);
	const reach = FrontRoadReach * scale;
	// Parts of one drawing can share their rings: the first one has the front
	const handlerOf = new Map([...handlers].reverse().map(handler => [handler.rings, handler]));

	for (const area of areas) {
		const nodes = area.rings[0]?.nodes;

		if (area.descriptor.type !== 'building' || !nodes?.length) {
			continue;
		}

		if (!isTownKind(area.descriptor.buildingKind) && isInCompound([nodes[0].x, nodes[0].y], compounds, roadLines, CompoundReach * scale)) {
			continue;
		}

		const [minX, maxX, minZ, maxZ] = getBox(toPoints(nodes));
		const isNear = ({box: [x0, x1, z0, z1]}: {box: Box}): boolean => (
			x1 > minX - reach && x0 < maxX + reach && z1 > minZ - reach && z0 < maxZ + reach
		);

		handlerOf.get(area.rings)?.addShopFront(
			roads.filter(isNear).map(({points}) => points), arcadeRoads.filter(isNear).map(({road}) => road)
		);
	}
}

/** The roads near each building and part of one: its ground floor is level with them (#69) */
function addFloorRoads(handlers: VectorAreaHandler[], drawnAreas: VectorArea[], {polylines}: AreaOptions['map'], scale: number): void {
	const roads = polylines.filter(isRoadway).map(({nodes}) => toPoints(nodes)).map(points => ({points, box: getBox(points)}));
	const reach = FrontRoadReach * scale;

	drawnAreas.forEach((area, i) => {
		const nodes = area.rings[0]?.nodes;

		if (!isBuilding(area) || !nodes?.length) {
			return;
		}

		const [minX, maxX, minZ, maxZ] = getBox(toPoints(nodes));

		handlers[i].setFloorRoads(roads.filter(({box: [x0, x1, z0, z1]}) => (
			x1 > minX - reach && x0 < maxX + reach && z1 > minZ - reach && z0 < maxZ + reach
		)).map(({points}) => points));
	});
}

/** Half-built high-rises, clear of the houses and roads around them */
function planConstructionSites(handlers: VectorAreaHandler[], {areas, polylines}: AreaOptions['map']): void {
	const buildings = areas
		.filter(area => isBuilding(area) || area.descriptor.type === 'buildingConstruction')
		.flatMap(({rings}) => rings.map(({nodes}) => toPoints(nodes)));
	const roads = polylines
		.filter(({descriptor}) => descriptor.type === 'path')
		.map(({descriptor, nodes}) => ({points: toPoints(nodes), halfWidth: (descriptor.width || 4) / 2}));

	// The buildings being built first: they are mapped where they stand. Each site stays off those before it
	for (const handler of [...handlers].sort((a, b) => Number(b.isBuildingConstruction()) - Number(a.isBuildingConstruction()))) {
		buildings.push(...handler.planConstruction(buildings, roads));
	}
}

export interface AreaOptions extends AreaSettings {
	map: Pick<VectorFeatureCollection, 'areas' | 'polylines'>;
	drawnAreas?: VectorArea[];
	scale: number;
	isTaiwan?: boolean;
}

export function createAreas({map, drawnAreas = map.areas, scale, ground, buildings, isTaiwan = false}: AreaOptions): TilePart {
	checkSignShape(buildings.signShape);

	const settings = {ground, buildings: {...buildings, colors: completeBuildingColors(buildings.colors)}};
	const handlers = drawnAreas.map(area => withScale(new VectorAreaHandler(area, settings), scale));

	if (isTaiwan) {
		handlers.forEach(handler => handler.applyTaiwanStyle());
	}

	addShopFronts(handlers, map, scale);

	if (buildings.floorToRoad) {
		addFloorRoads(handlers, drawnAreas, map, scale);
	}

	const isHouse = getHouseTest(
		map.areas.filter(isBuilding)
			.flatMap(({rings}) => rings.filter(({type}) => type === VectorAreaRingType.Outer))
			.map(({nodes}) => nodes.map(({x, y}) => new Vec2(x, y))),
		scale
	);

	handlers.forEach(handler => handler.keepClearOfHouses(isHouse));

	if (isTaiwan) {
		planConstructionSites(handlers, map);
	}

	const {getRequestedHeightPositions, getFeatures} = join(handlers);

	return {
		getRequestedHeightPositions,
		getFeatures: (): Tile3DFeature[] => {
			const features = getFeatures();

			// They are built in meters
			for (const feature of features) {
				if (feature.type === 'extruded') {
					scaleHeights(<Tile3DExtrudedGeometry>feature, scale);
				}
			}

			return features;
		}
	};
}

export interface JunctionOptions {
	junctions: {material: VectorAreaDescriptor['intersectionMaterial']; points: Point[]}[];
	ground: GroundSettings;
}

/** Their pictures repeat in map units, whatever the scale is */
export const createJunctions = ({junctions, ground}: JunctionOptions): TilePart => join(junctions.map(({material, points}) => new VectorAreaHandler({
	type: 'area',
	osmReference: null,
	descriptor: {type: 'roadwayIntersection', intersectionMaterial: material},
	rings: [{
		type: VectorAreaRingType.Outer,
		nodes: points.map(([x, y]) => ({type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0}))
	}]
}, {ground, buildings: null})));

export interface HouseOptions {
	map: VectorFeatureCollection;
	x: number;
	y: number;
	scale: number;
	ground: GroundSettings;
	size: PartHouseSize;
	floors: readonly number[];
	signs: number;
	lots?: MappedLot[];
	makeUpHouses?: boolean;
	floorToRoad?: boolean;
	isGroundCut?: boolean;
	mostUpperFloors?: number;
}

export const createHouses = ({map, x, y, scale, ground, size, floors, signs, lots = [], makeUpHouses = false, floorToRoad = false, isGroundCut = false, mostUpperFloors}: HouseOptions): TilePart =>
	withScale(new HouseHandler(map, x, y, {ground, size, floors, signs, floorToRoad, isGroundCut, mostUpperFloors}, lots, makeUpHouses), scale);
