import Handler, {RequestedHeightParams} from '../handlers/Handler.ts';
import Tile3DFeature from '../features/Tile3DFeature.ts';
import Tile3DInstance from '../features/Tile3DInstance.ts';
import VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import {ZIndexMap} from '../features/Tile3DProjectedGeometry.ts';
import Tile3DProjectedGeometryBuilder from '../builders/Tile3DProjectedGeometryBuilder.ts';
import {Tile3DRingType} from '../builders/Tile3DRing.ts';
import WireGroupBuilder from '../builders/WireGroupBuilder.ts';
import {type FinerMaterial, getOwnMaterial, GroundMaterial, GroundSettings, isPartOfGround, PavementSize, SlabSize} from '../groundMaterials.ts';
import {getOccupant} from '../../placement.ts';
import type {Settlement, SettlementMap} from '../../settlement.ts';
import {NodeType} from '../../powerline-graph/PowerlineNode.ts';
import Vec2 from '../../math/Vec2.ts';
import SeededRandom from '../../math/SeededRandom.ts';
import Grid from './Grid.ts';
import {getBayPad} from './bayPad.ts';
import getForecourtRule from './forecourts.ts';
import {isInsidePolygon} from './geometry.ts';
import {
	type Cover, type DrainCoverRules, type DrainRun, getCovers, getDrainRuns, getHeightPlaces, getLowPlaces, getParkingMouths, getPlace, getStretches, layCells
} from './drainCovers.ts';
import {getGutterPieces, getGutters, getManholes, GutterPiece, GutterWidth, ManholeSize} from './gutters.ts';
import getHarbourScooters from './harbourScooters.ts';
import {getFlowerPots} from './pots.ts';
import {getTakenGround, isCrossingBar, Paint} from './junctionPaint.ts';
import getRedLines, {layBeside} from './redLines.ts';
import {getEdgeLine, leaveOut, Outlines, RedLineGap, RedLineWidth} from './roadEdge.ts';
import {RoadShape} from './roadShape.ts';
import type {EdgePaint} from './RoadSurfaceHandler.ts';
import type {PaintKind} from './edgePaint.ts';
import getRoadside, {RoadsideType} from './roadside.ts';
import RoadSpace from './roadSpace.ts';
import getPaving, {Paving} from './sidewalks.ts';
import StreetPlan, {DefaultVillage, getLuck, type VillageRules} from './streetPlan.ts';
import {getParkedScooters} from './streetRows.ts';
import {getStreetTreeInstance, getStreetTrees} from './streetTrees.ts';
import {getBuildingTest, getDensityMap, TownClasses} from './townDensity.ts';
import getTrafficLights, {hidesTrafficLight} from './trafficLights.ts';
import {getWeeds} from './weeds.ts';

// What a town has along its roads: poles and wires, sidewalks and concrete, red lines, drains, traffic lights, trees, pots, weeds and
// parked scooters. The houses themselves are not made here. The rules are explained in docs/map-rules.md of tin-apocalypse.
// All sizes are in meters

const TileSize = 611.4962158203125;

/** Between empty land and a full town (townDensity.ts): a main road through land with this many roads has a sidewalk */
const UrbanDensity = 0.4;
const RoadClearance = 0.35;
const RailwayClearance = 4;
const CornerClearance = 5;
/** Roads with a sidewalk or concrete along them, sidewalks.ts */
const PavedClasses = [...TownClasses, 'trunk', 'service'];
/** Between a road and a house these stay what they are */
const OpenLand = ['water', 'grass', 'manicuredGrass', 'garden', 'farmland', 'forest', 'shrubbery', 'pitch', 'sand', 'rock'];
/** Utility poles along one side of town roads: their spacing, how far off the edge of the road, and from walls (arcades stay clear) */
const PoleSpacing = 30;
const PoleOffset = 0.45;
const PoleWallClearance = 1.2;
const PoleMappedClearance = 25;
/** Wires, only in the test area: between neighbors on the same road, not over a gap where a pole is missing */
const WireMaxSpan = PoleSpacing * 1.5;
/** Where the wires hang on a pole of the usual size (WireGroupBuilder) */
const WireHeight = 9.01;
/**
 * Scooters parked at the roadside: a place every so often, up to a few side by side, each square to the road in a
 * painted bay. Half their width and length, the size of a bay, and how near a building has to be
 */
const ScooterHalfWidth = 0.32;
const ScooterHalfLength = 0.87;
const BayWidth = 0.8;
const BayDepth = 2;
const BayLineWidth = 0.1;
/** From the edge of the road, the facade or a wall to the middle of the line of a bay */
const BayGap = 0.1;
/** How much a scooter stands crooked (radians) and off the middle of its bay: never over the lines */
const ScooterTurn = 0.05;
const ScooterShift = 0.04;
const ScooterSpot = 9;
const ScooterProbability = 0.6;
const ScooterGroup = 3;
const ScooterHouseReach = 5;
/** Pieces of a red line or of the covers of a drain that are shorter than this are left out */
const MinEdgePiece = 0.5;
/** Between a red line and white paint across the road: less than stop lines leave (`ClearInset`). And the white line beside it */
const PaintGap = 0.02;
const EdgeLineGap = 0.01;
/** What may be missing of the asphalt between covers and a red line: outlines are kept in whole millimeters, corners a centimeter wider */
const EdgeTolerance = 0.015;
/** From the middle of a drain to the white bars of a crossing beside it */
const CrossingReach = 1;
/** So near to a mapped line along the edge of the road none is guessed */
const BorderReach = 1;
/** No two this close share a color */
const ScooterColorReach = 6;
/** The same for scooters side by side before the shops of a street, where many more stand */
const ScooterRowColorReach = 1.7;

interface Path {
	points: [number, number][];
	halfWidth: number;
	clearance: number;
	roadClass: string | null;
	id: number;
	oneway?: number;
	isFootway: boolean;
	/** For cars, of any class */
	isRoadway: boolean;
	pathClass?: string;
	/** What the map itself says: it has a sidewalk */
	hasSidewalk?: boolean;
}

function getSegmentDistance(x: number, z: number, [ax, az]: [number, number], [bx, bz]: [number, number]): number {
	const [dx, dz] = [bx - ax, bz - az];
	const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

	return Math.hypot(ax + dx * t - x, az + dz * t - z);
}

/** How far from the outline of a closed ring */
function getOutlineDistance(x: number, z: number, polygon: [number, number][]): number {
	return Math.min(...polygon.slice(1).map((b, i) => getSegmentDistance(x, z, polygon[i], b)));
}

type ShoreOutlines = {points: [number, number][]}[][];

/** The shore on one tile, in the units of the tile: closed outlines, holes among them */
export interface HarbourShore {
	water: ShoreOutlines;
	basins: ShoreOutlines;
	ports: ShoreOutlines;
}

/** A house along a street: the middle of its front, and the way that faces. Meters */
export interface StreetLot {
	x: number;
	z: number;
	fx: number;
	fz: number;
	/** Between the front and the road, in a row of shops: scooters stand there */
	strip?: number;
}

export interface StreetSettings {
	ground: GroundSettings;
	/** How many paints the scooters of the game have: `scooter0`, `scooter1` and so on */
	scooterColors: number;
	/** Of one lot. Meters */
	houseWidth: number;
	/** In the units of the tile: on a steep face that was cut behind a house nothing stands (#120) */
	isFace?: ((x: number, z: number) => boolean) | null;
	/** In the units of the tile: what belongs to the street stays out of them, and no concrete runs through them to a house (#173) */
	parks?: {outlines: [number, number][][]; isInside(x: number, z: number): boolean} | null;
	/** What kind of place this is (#162). Left out: all of it is a town, as it always was */
	settlement?: SettlementMap | null;
	village?: Partial<VillageRules>;
	/** Concrete plates with a grate now and then on the drains (#196), and not grates all along. Null: as it always was */
	drainCovers?: DrainCoverRules | null;
}

/** One of the plain poles of a village: a few have a transformer, half of them lean the other way, and no two are quite as high */
export function getPlainPole(x: number, z: number, {transformers, poleSize}: VillageRules, rotation: number): {
	type: 'plainPole' | 'plainPoleTransformer'; rotation: number; scale: number;
} {
	return {
		type: getLuck(x, z, 2) < transformers ? 'plainPoleTransformer' : 'plainPole',
		rotation: rotation + (getLuck(x, z, 3) < 0.5 ? Math.PI : 0),
		scale: 1 + (getLuck(x, z, 4) * 2 - 1) * poleSize
	};
}

/** Of what stands on the sidewalks of a town so much is left. What people leave lying about is everywhere */
function getRoadsideShare(type: RoadsideType, settlement: Settlement, {lamps}: VillageRules): number {
	return settlement === 'town' ? 1 : type === 'transformerBox' || type === 'mailboxPair' ? 0 :
		type === 'streetLamp' ? settlement === 'village' ? lamps : 0 : 1;
}

const toWorld = ({x, z, fx, fz}: StreetLot, localX: number, localZ: number): [number, number] =>
	[x + fz * localX + fx * localZ, z - fx * localX + fz * localZ];

export default class StreetHandler implements Handler {
	private readonly colors: number[];
	private mercatorScale: number = 1;
	private poles: {x: number; z: number; rotation: number; y: number; type?: 'plainPole' | 'plainPoleTransformer' | 'flowerPot' | 'tree' | 'shrubbery' | 'trafficLight' | RoadsideType; scale?: number}[] = [];

	private wires: [StreetHandler['poles'][number], StreetHandler['poles'][number]][] = [];

	private scooters: {x: number; z: number; rotation: number; y: number; color: number}[] = [];

	public constructor(
		private readonly collection: VectorFeatureCollection,
		private readonly tileX: number,
		private readonly tileY: number,
		private readonly settings: StreetSettings,
		/** Houses along a street, with their front to it */
		private readonly lots: StreetLot[] = [],
		/** Nothing stands on it */
		private readonly roadShape: Pick<RoadShape, 'getDepth'> = null,
		private readonly getKerbLines: () => [number, number][][] = (): [number, number][][] => [],
		/** Water and harbours, for the scooters along them (harbourScooters.ts) */
		private readonly shore: HarbourShore = null,
		/** Draws the paint across the road back from what lies along its edge, and tells what is painted (RoadSurfaceHandler) */
		private readonly clearEdges: (isTaken: (outline: [number, number][]) => boolean) => Paint[] = (): Paint[] => [],
		/** Tells the surface of the roads where a kerb belongs (RoadSurfaceHandler) */
		private readonly keepKerbs: (isWanted: (x: number, z: number) => boolean) => void = (): void => {},
		/** Red and yellow lines the map has itself (#175); null where it has nothing to say about them */
		private readonly getEdgePaint: () => EdgePaint | null = (): EdgePaint | null => null
	) {
		this.colors = Array.from({length: settings.scooterColors}, (_, c) => c);
	}

	/** Null: no place is asked for what it is */
	private plan: StreetPlan | null = null;
	private village: VillageRules = DefaultVillage;

	private isTown(x: number, z: number): boolean {
		return this.plan === null || this.plan.getAt(x, z) === 'town';
	}

	private isOnFace(x: number, z: number): boolean {
		return this.settings.isFace?.(x * this.mercatorScale, z * this.mercatorScale) ?? false;
	}

	private isInPark({x, z}: {x: number; z: number}): boolean {
		return this.settings.parks?.isInside(x * this.mercatorScale, z * this.mercatorScale) ?? false;
	}

	public setRoadGraph(): void {

	}

	public setMercatorScale(scale: number): void {
		this.mercatorScale = scale;
	}

	/** Drain covers and manholes, laid on the road and following the ground with it */
	private drains: {
		line: [number, number][]; width: number; repeat: number; material: GroundMaterial | FinerMaterial; u?: [number, number]; v?: number; piece?: GutterPiece;
	}[] = [];
	/** With `drainCovers`: what the covers are laid on as soon as the heights are known */
	private runs: {run: DrainRun; crossings: [number, number][]; isParking: [boolean, boolean]; places: [number, number][]; heights: Float64Array | null}[] = [];

	private createDrains(paths: Path[], isNearBuilding: (x: number, z: number) => boolean, size: number): StreetHandler['drains'] {
		const isWanted = (x: number, z: number): boolean => x >= 0 && z >= 0 && x <= size && z <= size &&
			isNearBuilding(x, z);
		// Not across the open mouth of a side street, where the edge of the road goes round the corner
		const isAtEdge = (x: number, z: number): boolean => isWanted(x, z) && this.isTown(x, z) &&
			!(this.roadShape?.getDepth(x, z) > GutterWidth * 1.5);

		return [
			...this.settings.drainCovers ?
				getGutterPieces(paths, isAtEdge, size).map(piece => ({line: piece.line, width: GutterWidth, repeat: 1, material: <const>'drain_grate', piece})) :
				getGutters(paths, isAtEdge).map(line => ({line, width: GutterWidth, repeat: 1, material: <const>'drain_grate'})),
			...getManholes(paths, isWanted).map(line => ({line, width: ManholeSize, repeat: ManholeSize, material: <const>'manhole'}))
		];
	}

	private createDrain({line, width, repeat, material, u = [0, 1], v = 0}: StreetHandler['drains'][number]): Tile3DFeature {
		const builder = new Tile3DProjectedGeometryBuilder(this.settings.ground.materialNumbers);

		builder.setZIndex(getOccupant(material) === 'drainGrate' ? ZIndexMap.DrainCover : ZIndexMap.Drain);
		builder.addRing(Tile3DRingType.Outer, line.map(([x, z]) => new Vec2(x * this.mercatorScale, z * this.mercatorScale)));
		builder.addPath({
			width: width * this.mercatorScale,
			uvFollowRoad: true,
			uvScaleY: repeat * this.mercatorScale,
			uvMinX: u[0],
			uvMaxX: u[1],
			uvStartY: v,
			material
		});

		return builder.getGeometry();
	}

	private paving: Paving = {walks: [], yards: [], tiled: [], medians: []};
	/** Under the parked scooters, see bayPad.ts */
	private bayPads: [number, number][][] = [];

	/** Sidewalks and the concrete before the houses, see sidewalks.ts */
	private createPaving(): Tile3DFeature[] {
		const features: Tile3DFeature[] = [];
		const {mercatorScale: scale} = this;
		const toNodes = (points: [number, number][]): Vec2[] => points.map(([x, z]) => new Vec2(x * scale, z * scale));

		for (const [outlines, material, zIndex, uvScale] of <const>[
			[this.paving.yards, 'concrete', ZIndexMap.Construction, SlabSize * scale],
			// Lies where the concrete would, under whatever the map draws itself
			[this.paving.tiled, 'paving_stones', ZIndexMap.Construction, PavementSize * scale],
			[this.paving.walks, 'paving_stones', ZIndexMap.FootwayArea, PavementSize * scale],
			// In the layers of the roads: asphalt among the concrete would be one more draw of the ground
			[this.bayPads, 'asphalt', ZIndexMap.AsphaltArea, 20]
		]) {
			for (const outline of outlines) {
				const builder = new Tile3DProjectedGeometryBuilder(this.settings.ground.materialNumbers);

				builder.setZIndex(zIndex);
				builder.addRing(Tile3DRingType.Outer, toNodes(outline));
				// The bricks lie along the road
				builder.addPolygon({height: 0, material, uvScale, addUsageMask: true, isOriented: material === 'paving_stones'});
				features.push(builder.getGeometry(), builder.getTerrainMaskGeometry());
			}
		}

		return features;
	}

	/** Yellow ones among them: painted in the same way */
	private redLines: {line: [number, number][]; kind: PaintKind}[] = [];

	/**
	 * Covers, red lines and white paint share the edge of the road (#153): the white stop lines end before the other two, a red line stops at
	 * white paint, and covers that do not run along the kerb end before they reach a red line
	 */
	private layEdges(): void {
		const isCover = ({material}: StreetHandler['drains'][number]): boolean => material === 'drain_grate';
		const lines = this.findRedLines();
		const edge = new Outlines();

		this.drains.filter(isCover).forEach(({line, width}) => edge.addStrip(line, width));
		lines.forEach(({line}) => edge.addStrip(line, RedLineWidth));

		const white = new Outlines();
		const paint = this.clearEdges(outline => edge.isCrossed(outline));

		for (const piece of paint) {
			if (piece.width === null) {
				white.add(piece.points);
			} else {
				const {line, width} = getTakenGround(piece);

				white.addStrip(line, width);
			}
		}

		this.drains.filter(({material}) => material === 'road_paint').forEach(({line, width}) => white.addStrip(line, width));

		const edgeLines = this.getEdgeLines();

		this.redLines = lines.flatMap(({line, kind}) => leaveOut(line, (a, b) => {
			const tests = [
				white.getTest(a, b, RedLineWidth / 2 + PaintGap), edgeLines.getTest(a, b, RedLineWidth / 2 + EdgeLineGap)
			].filter(Boolean);

			return tests.length === 0 ? null : (x, z): boolean => tests.some(isTaken => isTaken(x, z));
		}, MinEdgePiece).map(part => ({line: part, kind})));

		const red = new Outlines();

		this.redLines.forEach(({line}) => red.addStrip(line, RedLineWidth));
		this.drains = this.drains.flatMap(drain => isCover(drain) ?
			leaveOut(drain.line, (a, b) => red.getTest(a, b, drain.width / 2 + RedLineGap - EdgeTolerance), MinEdgePiece).map(line => ({...drain, line})) :
			[drain]);

		if (this.settings.drainCovers) {
			this.findRuns(paint);
		}
	}

	private findRuns(paint: Paint[]): void {
		const pieces: GutterPiece[] = [];

		this.drains = this.drains.filter(({line, piece}) => {
			if (piece) {
				// What a red line cut off is shorter than the piece was
				const [from, to] = line.map(([x, z]) => piece.from + Math.hypot(x - piece.line[0][0], z - piece.line[0][1]));

				pieces.push({...piece, line: <GutterPiece['line']>[line[0], line[line.length - 1]], from, to});
			}

			return !piece;
		});

		const bars = new Outlines();

		paint.filter(isCrossingBar).forEach(piece => {
			const {line, width} = getTakenGround(piece);

			bars.addStrip(line, width);
		});

		const size = TileSize / this.mercatorScale;
		const mouths = this.getParkingMouths();
		const runs = getDrainRuns(pieces, size, (x, z) => this.roadShape === null || this.roadShape.getDepth(x, z) > GutterWidth * 1.5);

		this.runs = runs.map(run => ({
			run,
			crossings: getStretches(run, (a, b) => bars.getTest(a, b, CrossingReach)),
			isParking: <[boolean, boolean]>[0, run.length].map((at, i) => {
				const {point: [x, z]} = getPlace(run, at);

				return run.ends[i] === 'open' && mouths.some(({point, reach}) => Math.hypot(point[0] - x, point[1] - z) < reach);
			}),
			places: getHeightPlaces(run),
			heights: null
		}));
	}

	/** Where a driveway to a car park leaves the edge of a street */
	private getParkingMouths(): ReturnType<typeof getParkingMouths> {
		const toPoints = (nodes: {x: number; y: number}[]): [number, number][] => nodes.map(n => [n.x / this.mercatorScale, n.y / this.mercatorScale]);
		const paths = this.getPaths();
		const streets = new Grid<{a: [number, number]; b: [number, number]; half: number}>();
		const lots = new Grid<[number, number][]>();

		paths.filter(({roadClass}) => roadClass !== null).forEach(({points, halfWidth: half}) =>
			points.slice(1).forEach((b, i) => streets.addAround({a: points[i], b, half}, [points[i], b], half)));
		this.collection.areas.filter(({descriptor}) => descriptor.type === 'asphalt').forEach(({rings}) => {
			const outline = toPoints(rings[0].nodes);

			lots.addAround(outline, outline, 0);
		});

		return getParkingMouths(
			paths.filter(({pathClass, isRoadway}) => isRoadway && pathClass === 'service'),
			(x, z) => Array.from(streets.find(x, z, x, z)).some(({a, b, half}) => getSegmentDistance(x, z, a, b) < half),
			(x, z) => Array.from(lots.find(x, z, x, z)).some(outline => isInsidePolygon(x, z, outline))
		);
	}

	private layCovers(): void {
		const rules = this.settings.drainCovers;
		const {sheet: {plate, plates}} = rules;
		const materials: Record<Cover['kind'], StreetHandler['drains'][number]['material']> = {cover: 'drain_cover', inlet: 'drain_inlet', row: 'drain_grate'};

		for (const {run, crossings, isParking, heights} of this.runs) {
			const low = heights ? getLowPlaces(heights, run.length, rules) : [];

			for (const {line, kind, u, v} of getCovers(run, layCells(run, crossings, low, isParking, rules), rules)) {
				this.drains.push({line, width: GutterWidth, repeat: plate * plates, material: materials[kind], u, v});
			}
		}

		this.runs = [];
	}

	/** The white lines along the edges of the roads: inside of the red line, but not where lanes are narrow or two roads lie over each other */
	private getEdgeLines(): Outlines {
		const lines = new Outlines();

		for (const {descriptor, nodes} of this.collection.polylines) {
			if (descriptor.pathType !== 'roadway' || !descriptor.isRoadwayMarked || isPartOfGround(descriptor)) {
				continue;
			}

			const roadWidth = descriptor.width || 2;
			const {inset, width} = getEdgeLine(roadWidth, (descriptor.lanesForward ?? 1) + (descriptor.lanesBackward ?? 1));

			for (let i = 1; i < nodes.length; i++) {
				const [[ax, az], [bx, bz]] = [nodes[i - 1], nodes[i]].map(({x, y}) => [x / this.mercatorScale, y / this.mercatorScale]);
				const offset = (roadWidth / 2 - inset) / (Math.hypot(bx - ax, bz - az) || 1);
				const [nx, nz] = [(bz - az) * offset, -(bx - ax) * offset];

				lines.addStrip([[ax + nx, az + nz], [bx + nx, bz + nz]], width);
				lines.addStrip([[ax - nx, az - nz], [bx - nx, bz - nz]], width);
			}
		}

		return lines;
	}

	/**
	 * Those the map has (edgePaint.ts), and where it does not know: along kerbs with paving behind them, generated, or a footway or paved
	 * area of the map (redLines.ts)
	 */
	private findRedLines(): StreetHandler['redLines'] {
		const {mercatorScale: scale} = this;
		const toPoints = (nodes: {x: number; y: number}[]): [number, number][] => nodes.map(n => [n.x / scale, n.y / scale]);
		const paved = new Grid<[number, number][]>();
		const footways = new Grid<{a: [number, number]; b: [number, number]; half: number}>();

		for (const polygon of [
			...this.paving.walks, ...this.paving.yards, ...this.paving.tiled,
			...this.collection.areas.filter(({descriptor}) => descriptor.type === 'pavement')
				.flatMap(({rings}) => rings.map(({nodes}) => toPoints(nodes)))
		]) {
			const xs = polygon.map(p => p[0]);
			const zs = polygon.map(p => p[1]);

			paved.add(polygon, Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
		}

		for (const {descriptor, nodes} of this.collection.polylines) {
			if (descriptor.type === 'path' && descriptor.pathType === 'footway') {
				const half = (descriptor.width || 2) / 2;
				const points = toPoints(nodes);

				points.slice(1).forEach((b, i) => footways.addAround({a: points[i], b, half}, [points[i], b], half));
			}
		}

		const isPaved = (x: number, z: number): boolean =>
			Array.from(paved.find(x, z, x, z)).some(polygon => isInsidePolygon(x, z, polygon)) ||
			Array.from(footways.find(x, z, x, z)).some(({a, b, half}) => {
				const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
				const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));

				return Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) < half;
			});

		const isGuessed = (x: number, z: number): boolean => isPaved(x, z) && this.isTown(x, z);
		const mapped = this.getEdgePaint();

		if (!mapped) {
			return getRedLines(this.getKerbLines(), isGuessed).map(line => ({line, kind: 'red'}));
		}

		// Over the border of a city its lines may go on for a bit: no second one beside them
		const edges = new Outlines();

		[...mapped.onRoad, ...mapped.onKerb].forEach(({edge}) => edges.addStrip(edge, BorderReach * 2));

		const isUnknown = (x: number, z: number): boolean =>
			!mapped.isKnown(x, z) && !edges.getTest([x, z], [x, z], 0)?.(x, z) && isGuessed(x, z);

		return [
			...mapped.onRoad.map(({edge, kind}) => ({line: layBeside(edge), kind})),
			...getRedLines(this.getKerbLines(), isUnknown).map((line): StreetHandler['redLines'][number] => ({line, kind: 'red'}))
		];
	}

	private createRedLines(): Tile3DFeature[] {
		const {mercatorScale: scale} = this;

		return this.redLines.map(({line, kind}) => {
			const builder = new Tile3DProjectedGeometryBuilder(this.settings.ground.materialNumbers);

			builder.setZIndex(ZIndexMap.RoadPaint);
			builder.addRing(Tile3DRingType.Outer, line.map(([x, z]) => new Vec2(x * scale, z * scale)));
			builder.addPath({width: RedLineWidth * scale, uvFollowRoad: true, material: kind === 'yellow' ? 'yellow_paint' : 'red_paint'});

			return builder.getGeometry();
		}).filter(({positionBuffer}) => positionBuffer.length > 0);
	}

	/** Which forecourts get paving stones instead of concrete (#465), see forecourts.ts */
	private getForecourtRule(paths: Path[]): ReturnType<typeof getForecourtRule> {
		const {mercatorScale: scale} = this;
		const toPoints = (nodes: {x: number; y: number}[]): [number, number][] => nodes.map(n => [n.x / scale, n.y / scale]);
		// In the same order as the outlines given to `getPaving`
		const buildings = this.collection.areas
			.filter(({descriptor}) => descriptor.type === 'building')
			.flatMap(({rings, descriptor, osmReference}) => {
				const ground = getOwnMaterial(osmReference ?? null, this.settings.ground.choices);
				const own = ground === 'paving_stones' || ground === 'concrete' ? ground : undefined;

				return rings.map(({nodes}) => ({outline: toPoints(nodes), kind: descriptor.buildingKind, own}));
			});
		// The sidewalk a road is tagged with runs over the same points as the road: not a path of its own
		const getKey = ({points}: Path): string => [points[0], points[points.length - 1]].flat().map(Math.round).join();
		const roads = new Set(paths.filter(path => path.isRoadway).map(getKey));

		return getForecourtRule(
			buildings,
			paths.filter(path => path.isFootway && path.pathClass !== 'cycleway' && !roads.has(getKey(path))).map(path => path.points),
			this.collection.areas.filter(({descriptor}) => descriptor.type === 'pavement')
				.flatMap(({rings}) => rings.map(({nodes}) => toPoints(nodes))),
			({x, z}) => !this.isTown(x, z)
		);
	}

	public getRequestedHeightPositions(): RequestedHeightParams {
		this.createStreets();
		this.parkBeforeShops();
		this.parkAtHarbour();
		this.layEdges();

		const places = this.runs.flatMap(run => run.places.map(([x, z]) => ({x, z})));

		if (this.poles.length === 0 && this.scooters.length === 0 && places.length === 0) {
			return null;
		}

		return {
			positions: new Float64Array([...this.poles, ...this.scooters, ...places].flatMap(({x, z}) => [x * this.mercatorScale, z * this.mercatorScale])),
			callback: (heights: Float64Array): void => {
				this.poles.forEach((pole, i) => pole.y = heights[i]);
				this.scooters.forEach((scooter, i) => scooter.y = heights[this.poles.length + i]);

				let next = this.poles.length + this.scooters.length;

				for (const run of this.runs) {
					run.heights = heights.slice(next, next += run.places.length);
				}
			}
		};
	}

	public getFeatures(): Tile3DFeature[] {
		const features: Tile3DFeature[] = [...this.createPaving(), ...this.createRedLines()];

		if (this.settings.drainCovers) {
			this.layCovers();
		}

		features.push(...this.drains.map(drain => this.createDrain(drain)));

		features.push(...this.poles.map(pole => pole.type === 'tree' ? getStreetTreeInstance(pole, this.mercatorScale) : (<Tile3DInstance>{
			type: 'instance',
			instanceType: pole.type ?? 'utilityPole',
			x: pole.x * this.mercatorScale,
			y: pole.y * this.mercatorScale,
			z: pole.z * this.mercatorScale,
			scale: (pole.scale ?? 1) * this.mercatorScale,
			rotation: pole.rotation
		})));

		for (const ends of this.wires) {
			const [start, end] = ends.map(pole => ({
				position: new Vec2(pole.x * this.mercatorScale, pole.z * this.mercatorScale),
				type: NodeType.Pole,
				rotation: pole.rotation
			}));

			features.push(...new WireGroupBuilder().build(
				{start, end}, ...<[number, number]>ends.map(({y, scale = 1}) => (y + WireHeight * (scale - 1)) * this.mercatorScale), this.mercatorScale
			));
		}

		features.push(...this.scooters.map(scooter => (<Tile3DInstance>{
			type: 'instance',
			instanceType: `scooter${scooter.color}`,
			x: scooter.x * this.mercatorScale,
			y: scooter.y * this.mercatorScale,
			z: scooter.z * this.mercatorScale,
			scale: this.mercatorScale,
			rotation: scooter.rotation
		})));

		return features;
	}

	/** Scooters side by side in front of the arcades, across the strip, their back to the road */
	private parkBeforeShops(): void {
		for (const lot of this.lots) {
			if (lot.strip === undefined) {
				continue;
			}

			let lastOffset = -Infinity;

			for (const {offset, turn} of getParkedScooters(Math.floor(Math.abs(lot.x * 131 + lot.z * 17)), this.settings.houseWidth)) {
				const middle = BayGap + BayDepth / 2;
				const ends = [middle - ScooterHalfLength, middle, middle + ScooterHalfLength].map(d => toWorld(lot, offset, d));
				const [x, z] = ends[1];

				if (this.isInPark({x, z}) || ends.some(([ex, ez]) => this.isOnFace(ex, ez)) || this.poles.some(pole => ends.some(([ex, ez]) => Math.hypot(pole.x - ex, pole.z - ez) < ScooterHalfWidth + 0.4))) {
					continue;
				}

				const near = this.scooters.filter(other => Math.hypot(other.x - x, other.z - z) < ScooterRowColorReach).map(o => o.color);
				const free = this.colors.filter(c => !near.includes(c));
				const pick = Math.floor(Math.abs(x * 7 + z * 13));

				this.paintBay(
					(across, along) => toWorld(lot, offset + across, middle + along),
					offset - lastOffset < BayWidth + 0.01
				);
				lastOffset = offset;
				this.scooters.push({
					x, z, y: 0,
					rotation: Math.atan2(-lot.fx, -lot.fz) + turn,
					color: free.length > 0 ? free[pick % free.length] : pick % this.colors.length
				});
			}
		}
	}

	/** Rows of scooters along the streets of a harbour (#905) */
	private parkAtHarbour(): void {
		if (!this.shore || this.shore.basins.length + this.shore.ports.length === 0) {
			return;
		}

		const {mercatorScale: scale} = this;
		const toPoints = (points: {x: number; y: number}[]): [number, number][] => points.map(n => [n.x / scale, n.y / scale]);
		const toOutlines = (outlines: HarbourShore['water']): [number, number][][] => outlines.flat()
			.map(({points}) => points.map(([x, z]): [number, number] => [x / scale, z / scale]));
		const rows = getHarbourScooters({
			roads: this.collection.polylines
				.filter(({descriptor}) => descriptor.type === 'path' && descriptor.pathType === 'roadway')
				.map(({descriptor, nodes}) => (
					{points: toPoints(nodes), halfWidth: (descriptor.width || 6) / 2, roadClass: isPartOfGround(descriptor) ? null : descriptor.roadClass}
				)),
			harbours: toOutlines([...this.shore.basins, ...this.shore.ports]),
			water: toOutlines(this.shore.water),
			walls: this.collection.areas.filter(({descriptor}) => descriptor.type === 'building')
				.flatMap(({rings}) => rings.map(({nodes}) => toPoints(nodes))),
			taken: [...this.scooters, ...this.poles],
			size: TileSize / scale
		});

		for (const {x, z, rotation, across: [ax, az], along: [dx, dz], isShared} of rows) {
			if (this.isOnFace(x, z) || this.isInPark({x, z})) {
				continue;
			}

			const pick = Math.floor(Math.abs(x * 7 + z * 13));
			const near = this.scooters.filter(other => Math.hypot(other.x - x, other.z - z) < ScooterRowColorReach).map(o => o.color);
			const free = this.colors.filter(c => !near.includes(c));

			this.paintBay((across, along) => [x + ax * across + dx * along, z + az * across + dz * along], isShared);
			this.scooters.push({x, z, y: 0, rotation, color: free.length > 0 ? free[pick % free.length] : pick % this.colors.length});
		}
	}

	/**
	 * The white lines around one scooter. `at` gives the place `across` to the side of the middle of the bay and `along`
	 * its depth. A bay next to the one painted before leaves out the line they share
	 */
	private paintBay(at: (across: number, along: number) => number[], isShared: boolean): void {
		const [w, d] = [BayWidth / 2, BayDepth / 2];
		const lines: [number, number, number, number][] = [[-w, -d, w, -d], [-w, d, w, d], [w, -d, w, d]];

		if (!isShared) {
			lines.push([-w, -d, -w, d]);
		}

		this.bayPads.push(getBayPad(at, BayWidth, BayDepth, BayGap));

		for (const [a, b, c, e] of lines) {
			this.drains.push({
				line: <[number, number][]>[at(a, b), at(c, e)],
				width: BayLineWidth, repeat: 1, material: 'road_paint'
			});
		}
	}

	/** Poles beside roads where buildings are, never on any road or path, in water or against a wall */
	private createPoles(paths: Path[], isNearBuilding: (x: number, z: number) => boolean, size: number): StreetHandler['poles'] {
		const roadSpace = new RoadSpace(paths);
		const blocked = new Grid<[number, number][]>();
		const poleGrid = new Grid<[number, number, number]>();
		const poles: StreetHandler['poles'] = [];
		const maxWidths = new Map<string, number>();
		const getKey = ({points}: Path): string => [points[0], points[points.length - 1]].flat().map(Math.round).join();
		const addPole = (x: number, z: number, radius: number): void => poleGrid.add([x, z, radius], x, z, x, z);

		for (const path of paths) {
			maxWidths.set(getKey(path), Math.max(maxWidths.get(getKey(path)) ?? 0, path.halfWidth));
		}

		for (const {descriptor, rings} of this.collection.areas) {
			if (!['building', 'buildingPart', 'water'].includes(descriptor.type)) {
				continue;
			}

			for (const {nodes} of rings) {
				const polygon = nodes.map(node => <[number, number]>[node.x / this.mercatorScale, node.y / this.mercatorScale]);
				const xs = polygon.map(p => p[0]);
				const zs = polygon.map(p => p[1]);
				const d = PoleWallClearance;

				blocked.add(polygon, Math.min(...xs) - d, Math.min(...zs) - d, Math.max(...xs) + d, Math.max(...zs) + d);
			}
		}

		// Poles that are on the map are drawn already
		for (const {descriptor, x, y} of this.collection.nodes) {
			if (descriptor.type === 'utilityPole') {
				addPole(x / this.mercatorScale, y / this.mercatorScale, PoleMappedClearance);
			}
		}

		const fits = (x: number, z: number): boolean => {
			if (x < 0 || z < 0 || x >= size || z >= size || !isNearBuilding(x, z) || this.isOnFace(x, z)) {
				return false;
			}

			for (const [px, pz, radius] of poleGrid.find(x - PoleMappedClearance, z - PoleMappedClearance, x + PoleMappedClearance, z + PoleMappedClearance)) {
				if (Math.hypot(px - x, pz - z) < radius) {
					return false;
				}
			}

			if (roadSpace.gap(x, z) < RoadClearance) {
				return false;
			}

			for (const polygon of blocked.find(x, z, x, z)) {
				if (isInsidePolygon(x, z, polygon) ||
					polygon.some((a, i) => i > 0 && getSegmentDistance(x, z, polygon[i - 1], a) < PoleWallClearance)) {
					return false;
				}
			}

			return true;
		};

		const roads = paths.filter(path => path.roadClass !== null)
			.sort((a, b) => b.halfWidth - a.halfWidth || a.id - b.id);

		for (const road of roads) {
			const offset = (maxWidths.get(getKey(road)) ?? road.halfWidth) + PoleOffset;
			const side = road.id % 2 === 0 ? 1 : -1;
			// Distance along the road to the next pole, carried over its bends
			let position = CornerClearance;
			let previous: StreetHandler['poles'][number] = null;

			for (let i = 0; i < road.points.length - 1; i++) {
				const [ax, az] = road.points[i];
				const [bx, bz] = road.points[i + 1];
				const length = Math.hypot(bx - ax, bz - az);
				const dx = (bx - ax) / length;
				const dz = (bz - az) / length;

				for (let next = 0; position < length; position += next) {
					const x = ax + dx * position - dz * side * offset;
					const z = az + dz * position + dx * side * offset;
					const isTown = this.isTown(x, z);

					next = isTown ? PoleSpacing : this.village.poleSpacing * (1 + (getLuck(x, z, 1) * 2 - 1) * this.village.poleJitter);

					if (fits(x, z)) {
						const pole = {x, z, rotation: Math.atan2(dx, dz), y: 0, ...(!isTown && getPlainPole(x, z, this.village, Math.atan2(dx, dz)))};

						if (previous && this.canStringWire(previous, pole, blocked)) {
							this.wires.push([previous, pole]);
						}

						poles.push(pole);
						previous = pole;
						addPole(x, z, PoleSpacing / 2);
					}
				}

				position -= length;
			}
		}

		return poles;
	}

	/** Utility poles stand along the outer sides of a divided road, never in its middle */
	private clearMedians(): void {
		const medians = new Grid<[number, number]>();
		const reach = PoleOffset + 2;

		this.paving.medians.forEach(([x, z]) => medians.add([x, z], x, z, x, z));

		const isClear = ({x, z, type}: StreetHandler['poles'][number]): boolean => type !== undefined && !type.startsWith('plainPole') ||
			!Array.from(medians.find(x - reach, z - reach, x + reach, z + reach)).some(([mx, mz]) => Math.hypot(mx - x, mz - z) < reach);

		this.poles = this.poles.filter(isClear);
		this.wires = this.wires.filter(ends => ends.every(isClear));
	}

	/** Close enough, and not through a building */
	private canStringWire(
		a: {x: number; z: number}, b: {x: number; z: number}, blocked: Grid<[number, number][]>
	): boolean {
		const length = Math.hypot(b.x - a.x, b.z - a.z);

		if (length > WireMaxSpan) {
			return false;
		}

		for (let i = 1; i < length; i++) {
			const x = a.x + (b.x - a.x) * i / length;
			const z = a.z + (b.z - a.z) * i / length;

			if (Array.from(blocked.find(x, z, x, z)).some(polygon => isInsidePolygon(x, z, polygon))) {
				return false;
			}
		}

		return true;
	}

	/** Scooters along the road in front of buildings: never on any road or path, in water, in an arcade or in a pole */
	private createScooters(paths: Path[]): StreetHandler['scooters'] {
		const roadSpace = new RoadSpace(paths);
		const walls = new Grid<{polygon: [number, number][]; isHouse: boolean}>();
		const scooters: StreetHandler['scooters'] = [];
		const parked = new Grid<StreetHandler['scooters'][number]>();
		const standing = new Grid<{x: number; z: number}>();
		this.poles.forEach(pole => standing.add(pole, pole.x, pole.z, pole.x, pole.z));
		const maxWidths = new Map<string, number>();
		const getKey = ({points}: Path): string => [points[0], points[points.length - 1]].flat().map(Math.round).join();
		const size = TileSize / this.mercatorScale;

		for (const path of paths) {
			maxWidths.set(getKey(path), Math.max(maxWidths.get(getKey(path)) ?? 0, path.halfWidth));
		}

		for (const {descriptor, rings} of this.collection.areas) {
			if (!['building', 'buildingPart', 'water'].includes(descriptor.type)) {
				continue;
			}

			for (const {nodes} of rings) {
				const polygon = nodes.map(node => <[number, number]>[node.x / this.mercatorScale, node.y / this.mercatorScale]);
				const xs = polygon.map(p => p[0]);
				const zs = polygon.map(p => p[1]);
				const d = ScooterHouseReach;

				walls.add(
					{polygon, isHouse: descriptor.type !== 'water'},
					Math.min(...xs) - d, Math.min(...zs) - d, Math.max(...xs) + d, Math.max(...zs) + d
				);
			}
		}

		const isFree = (x: number, z: number): boolean => {
			if (x < 0 || z < 0 || x >= size || z >= size || this.isOnFace(x, z) || this.isInPark({x, z})) {
				return false;
			}

			if (roadSpace.gap(x, z) < BayGap / 2) {
				return false;
			}

			for (const {polygon} of walls.find(x, z, x, z)) {
				if (isInsidePolygon(x, z, polygon) || getOutlineDistance(x, z, polygon) < BayGap / 2) {
					return false;
				}
			}

			const gap = ScooterHalfWidth + 0.4;

			return !Array.from(standing.find(x - gap, z - gap, x + gap, z + gap))
				.some(pole => Math.hypot(pole.x - x, pole.z - z) < gap);
		};
		const isByHouse = (x: number, z: number): boolean => Array.from(walls.find(x, z, x, z))
			.some(({polygon, isHouse}) => isHouse && getOutlineDistance(x, z, polygon) < ScooterHouseReach);

		const roads = paths.filter(path => path.roadClass !== null)
			.sort((a, b) => b.halfWidth - a.halfWidth || a.id - b.id);

		for (const road of roads) {
			const offset = (maxWidths.get(getKey(road)) ?? road.halfWidth) + BayGap + BayDepth / 2;
			const rnd = new SeededRandom(Math.floor((road.id % 1e6) * 13 + road.points[0][0] * 3 + road.points[0][1] * 7));

			for (let i = 0; i < road.points.length - 1; i++) {
				const [ax, az] = road.points[i];
				const [bx, bz] = road.points[i + 1];
				const length = Math.hypot(bx - ax, bz - az);
				const dx = (bx - ax) / length;
				const dz = (bz - az) / length;

				for (let spot = CornerClearance; spot < length - CornerClearance; spot += ScooterSpot) {
					for (const side of [1, -1]) {
						if (rnd.generate() > ScooterProbability) {
							continue;
						}

						const count = 1 + Math.floor(rnd.generate() * ScooterGroup);

						// The bay before this one along the road, to share its line
						let last = -Infinity;

						for (let k = 0; k < count; k++) {
							const position = spot + k * BayWidth;
							const x = ax + dx * position - dz * side * offset;
							const z = az + dz * position + dx * side * offset;
							const [nx, nz] = [-dz * side, dx * side];
							const at = (across: number, along: number): number[] => [x + dx * across + nx * along, z + dz * across + nz * along];
							const outline = [-1, 0, 1].flatMap(s => [-1, 0, 1].map(t => at(s * BayWidth / 2, t * BayDepth / 2)));
							const isTaken = Array.from(parked.find(x - BayDepth, z - BayDepth, x + BayDepth, z + BayDepth))
								.some(other => Math.hypot(other.x - x, other.z - z) < BayWidth - 0.01);

							if (position > length - CornerClearance || isTaken || !isByHouse(x, z) || !outline.every(([ex, ez]) => isFree(ex, ez))) {
								continue;
							}

							const reach = ScooterColorReach;
							const taken = new Set(Array.from(parked.find(x - reach, z - reach, x + reach, z + reach))
								.filter(other => Math.hypot(other.x - x, other.z - z) < ScooterColorReach)
								.map(other => other.color));
							const free = this.colors.filter(c => !taken.has(c));

							if (free.length === 0) {
								continue;
							}

							this.paintBay(at, position - last < BayWidth + 0.01);
							last = position;

							// Nose away from the road, never quite straight
							const [sx, sz] = at((rnd.generate() - 0.5) * 2 * ScooterShift, (rnd.generate() - 0.5) * 2 * ScooterShift);

							scooters.push({
								x: sx, z: sz, y: 0,
								rotation: Math.atan2(nx, nz) + (rnd.generate() - 0.5) * 2 * ScooterTurn,
								color: free[Math.floor(rnd.generate() * free.length)]
							});
							parked.add(scooters[scooters.length - 1], sx, sz, sx, sz);
						}
					}
				}
			}
		}

		return scooters;
	}

	private getPaths(): Path[] {
		const paths: Path[] = [];

		for (const {descriptor, nodes, osmReference} of this.collection.polylines) {
			if ((descriptor.type !== 'path' && descriptor.type !== 'waterway') || nodes.length < 2) {
				continue;
			}

			const isRailway = descriptor.pathType === 'railway';
			// Nothing stands or is painted along a way over a quay; it is still kept clear
			const isRoad = descriptor.pathType === 'roadway' && TownClasses.includes(descriptor.roadClass) && !isPartOfGround(descriptor);

			paths.push({
				points: nodes.map(node => [node.x / this.mercatorScale, node.y / this.mercatorScale]),
				halfWidth: (descriptor.width || 2) / 2,
				clearance: isRailway ? RailwayClearance : RoadClearance,
				roadClass: isRoad ? descriptor.roadClass : null,
				id: osmReference?.id || 0,
				isFootway: descriptor.pathType === 'footway' || descriptor.pathType === 'cycleway',
				isRoadway: descriptor.pathType === 'roadway',
				pathClass: isPartOfGround(descriptor) ? undefined : descriptor.roadClass,
				hasSidewalk: !!descriptor.side && descriptor.pathType === 'footway',
				oneway: descriptor.pathType !== 'roadway' ? 0 : descriptor.lanesBackward === 0 ? 1 : descriptor.lanesForward === 0 ? -1 : 0
			});
		}

		return paths;
	}

	private getPlan(paths: Path[], size: number): StreetPlan {
		// The sidewalk of a road comes as a wider path over the same points
		const getKey = ({points}: Path): string => [points[0], points[points.length - 1]].flat().map(Math.round).join();
		const withSidewalk = new Set(paths.filter(({hasSidewalk}) => hasSidewalk).map(getKey));

		return new StreetPlan(
			paths.filter(({isRoadway}) => isRoadway).map(path => ({...path, hint: {sidewalk: withSidewalk.has(getKey(path)) || null}})),
			this.settings.settlement, this.mercatorScale, size, this.village
		);
	}

	/** Everything but the scooters of shops and harbours, which come after */
	private createStreets(): void {
		const size = TileSize / this.mercatorScale;
		const paths = this.getPaths();
		const roads = paths.filter(path => path.roadClass !== null);
		const roadDensity = getDensityMap(roads, size);
		const isNearBuilding = getBuildingTest(this.collection.areas, this.mercatorScale);

		if (this.settings.settlement) {
			this.village = {...DefaultVillage, ...this.settings.village};
			this.plan = this.getPlan(paths, size);
			this.keepKerbs((x, z) => this.isTown(x, z));
		}

		this.drains = this.createDrains(paths, isNearBuilding, size);

		this.poles = this.createPoles(paths, isNearBuilding, size);
		const outlines = this.collection.areas
			.filter(({descriptor}) => descriptor.type === 'building')
			.flatMap(({rings}) => rings.map(({nodes}) => nodes.map(node => <[number, number]>[
				node.x / this.mercatorScale, node.y / this.mercatorScale
			])));
		this.poles.push(...getFlowerPots(outlines, paths, size).filter(pot => !this.isInPark(pot)).map(pot => ({...pot, y: 0, type: <const>'flowerPot'})));
		const blocked = this.collection.areas
			.filter(({descriptor}) => ['building', 'buildingPart', 'water'].includes(descriptor.type))
			.flatMap(({rings}) => rings.map(({nodes}) => nodes.map(node => <[number, number]>[
				node.x / this.mercatorScale, node.y / this.mercatorScale
			])));
		this.paving = getPaving(
			paths.map(path => ({...path, roadClass: path.isRoadway && PavedClasses.includes(path.pathClass) ? path.pathClass : null})), outlines,
			this.collection.areas.filter(({descriptor}) => OpenLand.includes(descriptor.type))
				.flatMap(({rings}) => rings.map(({nodes}) => nodes.map(node => <[number, number]>[
					node.x / this.mercatorScale, node.y / this.mercatorScale
				]))).concat((this.settings.parks?.outlines ?? []).map(outline => outline.map(([x, z]): [number, number] => [x / this.mercatorScale, z / this.mercatorScale]))),
			size,
			(x, z) => isNearBuilding(x, z) && roadDensity(x, z) > UrbanDensity,
			this.getForecourtRule(paths),
			this.settings.isFace ? (x, z): boolean => this.isOnFace(x, z) : null,
			this.plan && {isTown: (x, z) => this.isTown(x, z), isVillage: (x, z) => this.plan.getAt(x, z) === 'village', ...this.village},
			this.settings.parks ? (x, z): boolean => this.isInPark({x, z}) : null
		);
		this.clearMedians();
		// Before the trees and scooters: those make room for them
		const signals = this.collection.nodes.filter(({descriptor}) => descriptor.type === 'trafficSignals')
			.map(({x, y}) => <[number, number]>[x / this.mercatorScale, y / this.mercatorScale]);
		const standing = this.poles.slice();
		const lights = getTrafficLights(signals, paths, (x, z) =>
			standing.some(pole => Math.hypot(pole.x - x, pole.z - z) < 1.5) ||
			// Behind the kerb, which goes round the corner
			this.roadShape?.getDepth(x, z) > -RoadClearance ||
			blocked.some(polygon => isInsidePolygon(x, z, polygon)), size);
		this.poles.push(...lights.map(light => ({...light, y: 0, type: <const>'trafficLight'})));
		// The scooters come later and keep clear of these
		this.poles.push(...getRoadside(paths, [...this.paving.walks, ...this.paving.yards, ...this.paving.tiled], blocked, this.poles, size,
			this.plan && ((type, x, z): number => getRoadsideShare(type, this.plan.getAt(x, z), this.village)))
			.filter(thing => !this.isInPark(thing))
			.map(thing => ({...thing, y: 0})));
		this.poles.push(...getStreetTrees(paths, blocked, this.poles, size)
			// in town only, like the poles: a country road is not lined with them
			.filter(tree => isNearBuilding(tree.x, tree.z) && !hidesTrafficLight(tree, lights) && !this.isInPark(tree))
			.map(tree => ({...tree, y: 0, type: <const>'tree'})));
		this.scooters = this.createScooters(paths);
		const mapped = this.collection.areas.flatMap(({rings}) => rings.map(({nodes}) => nodes.map(node => <[number, number]>[
			node.x / this.mercatorScale, node.y / this.mercatorScale
		])));
		this.poles.push(...getWeeds(isNearBuilding, paths, [...mapped, ...this.paving.walks, ...this.paving.yards, ...this.paving.tiled, ...this.bayPads], [...this.poles, ...this.scooters], size, this.tileX * 65536 + this.tileY)
			.filter(weed => !this.isInPark(weed))
			.map(weed => ({...weed, y: 0, type: <const>'shrubbery'})));

		if (this.settings.isFace) {
			// The utility poles are off it already, wires and all
			this.poles = this.poles.filter(({x, z}) => !this.isOnFace(x, z));
		}

		if (this.roadShape) {
			const isClear = ({x, z}: {x: number; z: number}): boolean => this.roadShape.getDepth(x, z) < -RoadClearance;

			this.poles = this.poles.filter(pole => pole.type === 'trafficLight' || isClear(pole));
			this.scooters = this.scooters.filter(isClear);
			// A pole that is left out gets no height: its wires would lie at sea level, across the road
			this.wires = this.wires.filter(ends => ends.every(isClear));
		}
	}
}
