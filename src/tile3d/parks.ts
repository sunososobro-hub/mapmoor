import SeededRandom from '../math/SeededRandom.ts';
import type VectorArea from '../vector/features/VectorArea.ts';
import {type VectorAreaRing, VectorAreaRingType} from '../vector/features/VectorArea.ts';
import type VectorFeatureCollection from '../vector/features/VectorFeatureCollection.ts';
import type {VectorAreaDescriptor} from '../vector/qualifiers/descriptors.ts';
import type Tile3DInstance from './features/Tile3DInstance.ts';
import Grid from './taiwan/Grid.ts';
import {isInsidePolygon} from './taiwan/geometry.ts';
import {type Area, getArea, getPieces, getStrip, grow, intersect, subtract, unite} from './taiwan/polygons.ts';
import {TileSize} from './tileGrid.ts';
import type {TilePart} from './tilePart.ts';
import {getTreeTextureScaling} from './utils.ts';

// The ground of parks, and the trees and benches of those the map draws none in (#173, docs/temples-and-parks.md). Whatever the map has in a
// park stays: pitches, water, paths, playgrounds and woods. All sizes are in meters

type Point = [number, number];

/** What a trunk keeps clear of, from its edge */
export interface ParkRoom {
	path: number;
	road: number;
	/** Pitches and playgrounds */
	play: number;
	water: number;
	building: number;
	/** What the map has as a point, and its walls and fences */
	thing: number;
	/** The outline of the park */
	edge: number;
}

export interface ParkRules {
	/** What lies where the map says nothing, and along the paths */
	material: string;
	pathside: string;
	/** So wide is the trodden strip on both sides of a path, and its edge breaks up over so much */
	pathsideWidth: number;
	pathsideFringe: number;
	/** One tree for so many square meters. 0: none */
	treeArea: number;
	treeHeights: readonly [number, number];
	/** Which trees, as the map's have them (`textureId`) */
	treeKinds: readonly number[];
	/** So many trees on the map are enough, and the park gets no others */
	leastMapped: number;
	/** So are woods over this share of it */
	leastWoods: number;
	/** One bench for so many meters each way, beside a path. 0: none */
	benchSpacing: number;
	/** From the edge of the path to the middle of a bench */
	benchOffset: number;
	room: ParkRoom;
}

export const ParkDefaults: ParkRules = {
	material: 'grass', pathside: 'soil', pathsideWidth: 0.6, pathsideFringe: 0.8,
	treeArea: 180, treeHeights: [6, 10], treeKinds: [0, 2], leastMapped: 1, leastWoods: 0.1,
	benchSpacing: 55, benchOffset: 0.6,
	room: {path: 1.5, road: 2, play: 3, water: 2, building: 3, thing: 1.5, edge: 1.5}
};

/** What the map draws is laid over the grass; these have no ground of their own there, or one in the same place */
const Kept: VectorAreaDescriptor['type'][] = ['water', 'forest', 'shrubbery', 'farmland', 'quay', 'ground'];
/** What no tree and no bench is put on, and how much room that gets. What is not named here may have them: lawns */
const Taken: Partial<Record<VectorAreaDescriptor['type'], keyof ParkRoom | null>> = {
	building: 'building', buildingPart: 'building', buildingConstruction: 'building', construction: 'building', water: 'water', pitch: 'play',
	pavement: 'path', asphalt: 'path', roadwayArea: 'road', helipad: 'play', quay: 'path',
	forest: null, shrubbery: null, garden: null, farmland: null, sand: null, rock: null
};
/** Smaller pieces of ground are left out, square meters */
const LeastPiece = 1;
/** A place in its square of the tile is moved by no more than this share of it: trees of two tiles never stand side by side */
const Shift = 0.35;
/** Another place is tried where something is in the way */
const Tries = 3;
/** Half of a bench with the legs of who sits there */
const BenchRoom = 1;

export interface ParkMap extends Pick<VectorFeatureCollection, 'areas' | 'polylines' | 'nodes'> {
	parks?: {osmReference: VectorArea['osmReference']; rings: VectorAreaRing[]}[];
}

export interface ParkOptions {
	map: ParkMap;
	/** Of the tile */
	x: number;
	y: number;
	scale: number;
	rules?: Partial<Omit<ParkRules, 'room'>> & {room?: Partial<ParkRoom>};
}

export interface Parks {
	ground: VectorArea[];
	outlines: Point[][];
	isInside(x: number, z: number): boolean;
	things: TilePart;
}

interface Thing {
	x: number;
	z: number;
	rotation: number;
	height: number;
	tree?: {kind: number; size: number; seed: number};
}

interface Way {
	a: Point;
	b: Point;
	half: number;
	room: number;
	isPath: boolean;
}

interface Obstacle {
	outline: Point[];
	holes: Point[][];
	room: number;
}

function getClosest([x, z]: Point, [ax, az]: Point, [bx, bz]: Point): Point {
	const [dx, dz] = [bx - ax, bz - az];
	const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

	return [ax + dx * t, az + dz * t];
}

const getGap = (p: Point, a: Point, b: Point): number => {
	const [x, z] = getClosest(p, a, b);

	return Math.hypot(x - p[0], z - p[1]);
};
const isNearLine = (p: Point, line: Point[], distance: number): boolean => line.some((b, i) => i > 0 && getGap(p, line[i - 1], b) < distance);

const split = (rings: VectorAreaRing[], scale: number): {outers: Point[][]; holes: Point[][]} => {
	const get = (isHole: boolean): Point[][] => rings.filter(({type}) => type === VectorAreaRingType.Inner === isHole)
		.map(({nodes}) => nodes.map(({x, y}): Point => [x / scale, y / scale]));

	return {outers: get(false), holes: get(true)};
};
const toArea = ({rings}: {rings: VectorAreaRing[]}, scale: number): Area => {
	const {outers, holes} = split(rings, scale);

	return subtract(getArea(outers), getArea(holes));
};
const getSize = (area: Area): number => getPieces(area).reduce((sum, {outer, holes}) => sum + getRingSize(outer) - holes.reduce((s, hole) => s + getRingSize(hole), 0), 0);
const getRingSize = (points: Point[]): number => Math.abs(points.reduce((sum, [x, z], i) => {
	const [nx, nz] = points[(i + 1) % points.length];

	return sum + x * nz - nx * z;
}, 0)) / 2;

/** What is in the way of a tree or a bench */
class ParkSpace {
	private readonly ways = new Grid<Way>();
	private readonly obstacles = new Grid<Obstacle>();
	private readonly things = new Grid<{at: Point; room: number}>();

	public constructor(ways: Way[], obstacles: Obstacle[], things: {at: Point; room: number}[]) {
		ways.forEach(way => this.ways.addAround(way, [way.a, way.b], way.half + way.room));
		obstacles.forEach(obstacle => this.obstacles.addAround(obstacle, obstacle.outline, obstacle.room));
		things.forEach(thing => this.addThing(thing.at, thing.room));
	}

	public addThing(at: Point, room: number): void {
		this.things.addAround({at, room}, [at], room);
	}

	/** `beside`: a bench stands at the edge of this path */
	public isFree(at: Point, beside: Way | null = null): boolean {
		const box: [number, number, number, number] = [at[0], at[1], at[0], at[1]];

		for (const {a, b, half, room, isPath} of this.ways.find(...box)) {
			if (getGap(at, a, b) < half + (beside && isPath ? beside.room : room)) {
				return false;
			}
		}

		for (const {at: [x, z], room} of this.things.find(...box)) {
			if (Math.hypot(x - at[0], z - at[1]) < room) {
				return false;
			}
		}

		for (const {outline, holes, room} of this.obstacles.find(...box)) {
			if (isInsidePolygon(...at, outline) && !holes.some(hole => isInsidePolygon(...at, hole)) || room > 0 && [outline, ...holes].some(line => isNearLine(at, line, room))) {
				return false;
			}
		}

		return true;
	}
}

function toVectorAreas(area: Area, descriptor: VectorAreaDescriptor, scale: number): VectorArea[] {
	const toRing = (points: Point[], type: VectorAreaRingType): VectorAreaRing => ({
		type, nodes: [...points, points[0]].map(([x, z]) => ({type: 'node', osmReference: null, descriptor: null, x: x * scale, y: z * scale, rotation: 0}))
	});

	return getPieces(area, LeastPiece).map(({outer, holes}) => ({
		type: 'area', osmReference: null, descriptor: {...descriptor},
		rings: [toRing(outer, VectorAreaRingType.Outer), ...holes.map(hole => toRing(hole, VectorAreaRingType.Inner))]
	}));
}

/** The paths of the map, without the sidewalks made from a road: those run over the same points as it */
function getWays({polylines}: Pick<ParkMap, 'polylines'>, scale: number, room: ParkRoom): {lines: {points: Point[]; width: number}[]; ways: Way[]} {
	const getKey = (nodes: {x: number; y: number}[]): string => [nodes[0], nodes[nodes.length - 1]].flatMap(({x, y}) => [x, y]).map(Math.round).join();
	const roads = new Set(polylines.filter(({descriptor}) => descriptor.pathType === 'roadway').map(({nodes}) => getKey(nodes)));
	const lines: {points: Point[]; width: number}[] = [];
	const ways: Way[] = [];

	for (const {descriptor: {type, pathType, width, pathClass}, nodes} of polylines) {
		if (nodes.length < 2 || !['path', 'waterway', 'wall', 'fence'].includes(type)) {
			continue;
		}

		const points = nodes.map(({x, y}): Point => [x / scale, y / scale]);
		const isPath = type === 'path' && (pathType === 'footway' || pathType === 'cycleway') && !roads.has(getKey(nodes));
		const half = type === 'path' || type === 'waterway' ? (width || 2) / 2 : 0;
		const own = type === 'waterway' ? room.water : type !== 'path' ? room.thing : isPath ? room.path : room.road;

		if (isPath) {
			lines.push({points, width: half * 2});
		}

		points.slice(1).forEach((b, i) => ways.push({a: points[i], b, half, room: own, isPath: isPath && pathClass !== 'steps'}));
	}

	return {lines, ways};
}

/**
 * What the parks of a tile have that the map does not draw. Null where there are none. To be called with the houses and roads as they will be
 * drawn, after `planTown`
 */
export function createParks({map, x: tileX, y: tileY, scale, rules: own = {}}: ParkOptions): Parks | null {
	if (!map.parks?.length) {
		return null;
	}

	const rules: ParkRules = {...ParkDefaults, ...own, room: {...ParkDefaults.room, ...own.room}};
	const {room} = rules;
	const side = TileSize / scale;
	const parks = map.parks.map(park => ({...split(park.rings, scale), area: toArea(park, scale)}));
	const all = unite(...parks.map(({area}) => area));
	const {lines, ways} = getWays(map, scale, room);
	const near = (type: VectorAreaDescriptor['type'][]): Area => unite(...map.areas.filter(({descriptor}) => type.includes(descriptor.type)).map(area => toArea(area, scale)));
	const bare = subtract(all, near(Kept));
	const strips = intersect(unite(...lines.map(({points, width}) => getStrip(points, width + rules.pathsideWidth * 2))), bare);
	const isInPark = ([x, z]: Point, {outers, holes}: {outers: Point[][]; holes: Point[][]}): boolean =>
		outers.some(outer => isInsidePolygon(x, z, outer)) && !holes.some(hole => isInsidePolygon(x, z, hole));
	const toPoint = ({x, y}: {x: number; y: number}): Point => [x / scale, y / scale];
	const nodes = map.nodes.map(node => ({at: toPoint(node), type: node.descriptor?.type}));

	const obstacles = map.areas.flatMap(({descriptor, rings}): Obstacle[] => {
		const takes = Taken[descriptor.type];

		if (takes === undefined) {
			return [];
		}

		const {outers, holes} = split(rings, scale);

		return outers.map(outline => ({outline, holes, room: takes ? room[takes] : 0}));
	});
	const space = new ParkSpace(ways, obstacles, nodes.map(({at}) => ({at, room: room.thing})));
	const things: Thing[] = [];
	// Where trees may stand: not at the edge, where the next street or wall is
	const inner = getPieces(grow(all, -room.edge)).map(({outer, holes}) => ({outers: [outer], holes}));
	const woods = near(['forest']);
	const open = parks.map(park => {
		const isMapped = (...types: string[]): number => nodes.filter(({at, type}) => types.includes(type) && isInPark(at, park)).length;

		return {
			...park,
			needsTrees: rules.treeArea > 0 && isMapped('tree') < rules.leastMapped && getSize(intersect(park.area, woods)) < getSize(park.area) * rules.leastWoods,
			needsBenches: rules.benchSpacing > 0 && isMapped('bench', 'picnicTable') === 0
		};
	});
	/** Squares of the tile, so that no other tile asks for the same place */
	const forSquares = (size: number, salt: number, visit: (rnd: SeededRandom, center: Point, width: number) => void): void => {
		const count = Math.max(1, Math.round(side / size));

		for (let i = 0; i < count * count; i++) {
			const rnd = new SeededRandom(Math.imul(tileX, 73856093) ^ Math.imul(tileY, 19349663) ^ Math.imul(i + 1, 83492791) ^ salt);

			visit(rnd, [(Math.floor(i / count) + 0.5) * side / count, (i % count + 0.5) * side / count], side / count);
		}
	};
	/** In a park that lacks them, and in none that has them */
	const lacks = (at: Point, what: 'needsTrees' | 'needsBenches'): boolean => {
		const here = open.filter(park => isInPark(at, park));

		return here.length > 0 && here.every(park => park[what]);
	};

	const paths = new Grid<Way>();

	ways.filter(({isPath}) => isPath).forEach(way => paths.addAround(way, [way.a, way.b], 0));

	// The benches first: there is less room for them
	if (open.some(({needsBenches}) => needsBenches)) {
		forSquares(rules.benchSpacing, 1, (rnd, center, width) => {
			const reach = width / 2;
			const from: Point = [center[0] + (rnd.generate() - 0.5) * width * Shift, center[1] + (rnd.generate() - 0.5) * width * Shift];
			const turn = rnd.generate() < 0.5 ? 1 : -1;
			const closest = Array.from(paths.find(from[0] - reach, from[1] - reach, from[0] + reach, from[1] + reach))
				.map(way => ({way, at: getClosest(from, way.a, way.b)}))
				.filter(({way: {a, b}, at}) => Math.hypot(b[0] - a[0], b[1] - a[1]) > BenchRoom * 2 && Math.abs(at[0] - center[0]) < reach && Math.abs(at[1] - center[1]) < reach)
				.sort((p, q) => Math.hypot(p.at[0] - from[0], p.at[1] - from[1]) - Math.hypot(q.at[0] - from[0], q.at[1] - from[1]))[0];

			if (!closest) {
				return;
			}

			const {way: {a, b, half}, at: [px, pz]} = closest;
			const length = Math.hypot(b[0] - a[0], b[1] - a[1]);

			for (const sign of [turn, -turn]) {
				const [nx, nz] = [-(b[1] - a[1]) / length * sign, (b[0] - a[0]) / length * sign];
				const at: Point = [px + nx * (half + rules.benchOffset), pz + nz * (half + rules.benchOffset)];

				if (at.every(v => v >= 0 && v < side) && lacks(at, 'needsBenches') && space.isFree(at, {...closest.way, room: rules.benchOffset - 0.01})) {
					// It looks at the path
					things.push({x: at[0], z: at[1], rotation: Math.PI / 2 - Math.atan2(-nz, -nx), height: 0});
					space.addThing(at, room.thing + BenchRoom);

					return;
				}
			}
		});
	}

	if (open.some(({needsTrees}) => needsTrees)) {
		forSquares(Math.sqrt(rules.treeArea), 2, (rnd, center, width) => {
			for (let i = 0; i < Tries; i++) {
				const at: Point = [center[0] + (rnd.generate() * 2 - 1) * width * Shift, center[1] + (rnd.generate() * 2 - 1) * width * Shift];

				if (lacks(at, 'needsTrees') && inner.some(piece => isInPark(at, piece)) && space.isFree(at)) {
					const [low, high] = rules.treeHeights;

					things.push({x: at[0], z: at[1], rotation: rnd.generate() * Math.PI * 2, height: 0, tree: {
						kind: rules.treeKinds[Math.floor(rnd.generate() * rules.treeKinds.length)], size: low + (high - low) * rnd.generate(), seed: rnd.generate()
					}});

					return;
				}
			}
		});
	}

	const outlines = parks.flatMap(({outers, holes}) => [...outers, ...holes]).map(ring => ring.map(([x, z]): Point => [x * scale, z * scale]));

	return {
		ground: [
			...toVectorAreas(bare, {type: 'ground', material: rules.material}, scale),
			...toVectorAreas(strips, {type: 'ground', material: rules.pathside, fringe: rules.pathsideFringe, isPathside: true}, scale)
		],
		outlines,
		isInside: (x, z) => parks.some(park => isInPark([x / scale, z / scale], park)),
		things: {
			getRequestedHeightPositions: () => things.length === 0 ? null : {
				positions: new Float64Array(things.flatMap(({x, z}) => [x * scale, z * scale])),
				callback: (heights): void => things.forEach((thing, i) => thing.height = heights[i])
			},
			getFeatures: () => things.map(({x, z, rotation, height, tree}): Tile3DInstance => ({
				type: 'instance', instanceType: tree ? 'tree' : 'bench', x: x * scale, y: height * scale, z: z * scale, rotation,
				scale: tree ? tree.size * getTreeTextureScaling(tree.kind) * scale : scale,
				...tree && {textureId: tree.kind, seed: tree.seed}
			}))
		}
	};
}
