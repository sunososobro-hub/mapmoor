import type VectorArea from '../../vector/features/VectorArea.ts';
import {VectorAreaRingType} from '../../vector/features/VectorArea.ts';
import type VectorPolyline from '../../vector/features/VectorPolyline.ts';
import AABB3D from '../../math/AABB3D.ts';
import Vec3 from '../../math/Vec3.ts';
import {getLotOutline} from '../buildingPads.ts';
import type Tile3DHuggingGeometry from '../features/Tile3DHuggingGeometry.ts';
import {chooseGround, getMaterialNumber, type GroundMaterial, type GroundSettings, PavementSize, SlabSize} from '../groundMaterials.ts';
import {joinLines} from '../shore/ditches.ts';
import type {PartHouseSize} from '../taiwan/gameValues.ts';
import type {MappedLot} from '../taiwan/mappedHouses.ts';
import {getWalkWidth} from '../taiwan/sidewalks.ts';
import {TileSize} from '../tileGrid.ts';
import getFlights from './flights.ts';
import {DefaultStairRules, type StairRules} from './rules.ts';
import addFlight, {type Corners, createCorners} from './stairGeometry.ts';
import {getOpen, getStations, narrow, type Point, type Station} from './stairLine.ts';

// The stairs of a tile (`highway=steps`), step by step (#174). The land keeps its height: its squares are wider than stairs, and houses and
// roads beside them go by it. So every tread lies over the highest land under it, and the sides go down into the slope

type GetHeights = (positions: Float64Array) => Promise<Float64Array>;
type StairMaterial = Extract<GroundMaterial, 'concrete' | 'paving_stones' | 'cobblestone'>;

export interface StairsOptions {
	/** `polylines` without those that are up on a bridge; `areas`: the houses that are drawn */
	map: {polylines: VectorPolyline[]; areas: VectorArea[]};
	scale: number;
	ground: GroundSettings;
	/** Meters, on the land as it is changed */
	getHeights: GetHeights;
	/** Map units in a meter of height where the game asks how high the land is, if it is not `scale` */
	heightScale?: number;
	/** Where houses made of parts stand, and what one measures */
	lots?: MappedLot[];
	houseSize?: PartHouseSize;
	rules?: Partial<StairRules>;
}

export interface Stairs {
	/** Null where there are none */
	steps: Tile3DHuggingGeometry | null;
	/** Where one stands on them, for `createStairFinder` */
	stands: Float32Array;
	/** Of the ways the map has on this tile: with a step anywhere, and those that stay a path */
	built: number;
	left: number;
}

/** Meters between two places where the land is looked at */
const LandStep = 0.4;
/** Of the way from the middle to each side */
const Across = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
/** A road that goes the same way as the stairs, or nearly: the cosine. They get narrow beside it, and end at any other */
const Parallel = 0.85;
/** Meters of one picture */
const PictureSizes: Record<StairMaterial, number> = {concrete: SlabSize, paving_stones: PavementSize, cobblestone: 3.6};
/** What the surface tag asks for. Without one, or with another, it goes by what is around */
const Surfaces: Record<string, StairMaterial> = {
	concrete: 'concrete', 'concrete:plates': 'concrete', asphalt: 'concrete', paving_stones: 'paving_stones', bricks: 'paving_stones',
	sett: 'cobblestone', cobblestone: 'cobblestone', unhewn_cobblestone: 'cobblestone', stone: 'cobblestone', rock: 'cobblestone'
};

type Edge = [a: Point, b: Point];

const getEdges = (points: Point[], isClosed: boolean): Edge[] => (isClosed ? [...points, points[0]] : points).slice(1).map((b, i): Edge => [points[i], b]);

/** How far it is along a ray to the edge; `Infinity` where it does not meet it */
function getHit(x: number, z: number, dx: number, dz: number, [a, b]: Edge): number {
	const [ex, ez] = [b[0] - a[0], b[1] - a[1]];
	const area = dx * ez - dz * ex;
	const far = ((a[0] - x) * ez - (a[1] - z) * ex) / area;
	const along = ((a[0] - x) * dz - (a[1] - z) * dx) / area;

	return area !== 0 && far >= 0 && along >= 0 && along <= 1 ? far : Infinity;
}

function getDistance(x: number, z: number, [a, b]: Edge): number {
	const [ex, ez] = [b[0] - a[0], b[1] - a[1]];
	const t = Math.min(1, Math.max(0, ((x - a[0]) * ex + (z - a[1]) * ez) / (ex * ex + ez * ez || 1)));

	return Math.hypot(a[0] + ex * t - x, a[1] + ez * t - z);
}

const isInside = (x: number, z: number, outline: Edge[]): boolean => outline.reduce((is, [a, b]) => (
	(a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0] ? !is : is
), false);

const toKey = ([x, z]: Point): string => `${Math.round(x * 20)},${Math.round(z * 20)}`;

export default async function createStairs({map: {polylines, areas}, scale, ground, getHeights, heightScale = scale, lots = [], houseSize, rules: changes = {}}: StairsOptions): Promise<Stairs> {
	const rules: StairRules = {...DefaultStairRules, ...changes};
	const toMeters = (nodes: {x: number; y: number}[]): Point[] => nodes.map(({x, y}): Point => [x / scale, y / scale]);
	const size = TileSize / scale;
	const paths = polylines.filter(({descriptor}) => descriptor.type === 'path');
	const isOnTile = ([x, z]: Point): boolean => Math.min(x, z, size - x, size - z) >= 0;
	const ways = paths
		.filter(({descriptor}) => descriptor.pathClass === 'steps' && !descriptor.isUnderground)
		.map(line => ({line, points: toMeters(line.nodes)}));
	const nothing: Stairs = {steps: null, stands: new Float32Array(), built: 0, left: 0};

	if (ways.length === 0) {
		return nothing;
	}

	const houses = areas
		.filter(({descriptor}) => (descriptor.type === 'building' || descriptor.type === 'buildingPart') && !(descriptor.buildingMinHeight > 0))
		.flatMap(({rings}) => rings.filter(({type}) => type !== VectorAreaRingType.Inner).map(({nodes}) => toMeters(nodes)))
		.concat(lots.map(lot => getLotOutline(lot, houseSize, 1)))
		.map(points => {
			const [xs, zs] = [0, 1].map(k => points.map(point => point[k]));

			return {edges: getEdges(points, true), box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]};
		});
	const roads = paths
		.filter(({descriptor}) => ['roadway', 'railway', 'tramway'].includes(descriptor.pathType))
		.flatMap(({descriptor: {width, roadClass}, nodes}) => {
			const half = (width || 6) / 2 + Math.max(rules.toRoad, getWalkWidth(roadClass));

			return getEdges(toMeters(nodes), false).map(edge => ({edge, half}));
		});
	// How many ways come to a place
	const joints = new Map<string, number>();

	for (const {nodes} of paths) {
		for (const key of new Set(toMeters(nodes).map(toKey))) {
			joints.set(key, (joints.get(key) ?? 0) + 1);
		}
	}

	const isNearBox = (box: number[], points: Point[], reach: number): boolean => points.some((b, i) => {
		const a = points[Math.max(0, i - 1)];

		return Math.min(a[0], b[0]) - reach < box[2] && Math.max(a[0], b[0]) + reach > box[0] &&
			Math.min(a[1], b[1]) - reach < box[3] && Math.max(a[1], b[1]) + reach > box[1];
	});
	const getMaterial = ({osmReference, descriptor}: VectorPolyline, points: Point[]): StairMaterial => {
		const {chosen, source} = chooseGround(osmReference, {kind: 'footway'}, scale, ground.choices);

		if (source.choice === 'object' && chosen?.material in PictureSizes) {
			return <StairMaterial>chosen.material;
		}

		return Surfaces[descriptor.surface] ?? (houses.some(({box}) => isNearBox(box, points, rules.townReach)) ? 'concrete' : 'cobblestone');
	};

	// What goes on as the same stairs is one
	const groups = new Map<string, {width: number; material: StairMaterial; stepCount: number; lines: Point[][]}>();

	for (const {line, points} of ways) {
		const {width, hasMappedWidth, stepCount = null} = line.descriptor;
		const own = {width: hasMappedWidth ? width : rules.width, material: getMaterial(line, points), stepCount};
		// Counted steps belong to one way
		const key = `${own.width} ${own.material} ${stepCount === null ? '' : line.osmReference?.id}`;

		groups.set(key, {...own, lines: [...groups.get(key)?.lines ?? [], points]});
	}

	const runs: {stations: Station[]; stops: number[]; stepCount: number | null; material: StairMaterial}[] = [];

	for (const {width, material, stepCount, lines} of groups.values()) {
		const half = width / 2 + rules.curb;
		const ends = new Set(lines.flatMap(line => [line[0], line[line.length - 1]].map(toKey)));

		for (const line of joinLines(lines)) {
			const nearHouses = houses.filter(({box}) => isNearBox(box, line, half + 1));
			const nearRoads = roads.filter(({edge: [a, b], half: reach}) => isNearBox(
				[Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])], line, reach + half
			));
			const getRoom = (x: number, z: number, dx: number, dz: number): [number, number] => {
				const [left, right] = [-1, 1].map(side => {
					const [sx, sz] = [-dz * side, dx * side];
					let room = Infinity;

					for (const {edges} of nearHouses) {
						for (const edge of edges) {
							room = Math.min(room, getHit(x, z, sx, sz, edge) - rules.toHouse);
						}
					}

					for (const {edge, half: reach} of nearRoads) {
						const [ex, ez] = [edge[1][0] - edge[0][0], edge[1][1] - edge[0][1]];

						if (Math.abs(ex * dx + ez * dz) > Parallel * Math.hypot(ex, ez)) {
							room = Math.min(room, Math.max(0, getHit(x, z, sx, sz, edge) - reach));
						}
					}

					return Math.max(0, room);
				});

				return [left, right];
			};
			const isOpen = ({x, z, dx, dz, left, right}: Station): boolean => isOnTile([x, z]) &&
				left + right >= rules.leastWidth && Math.min(left, right) > rules.curb &&
				!nearHouses.some(({edges}) => isInside(x, z, edges)) &&
				![[x, z], [x + dz * left, z - dx * left], [x - dz * right, z + dx * right]]
					.some(([px, pz]) => nearRoads.some(({edge, half: reach}) => getDistance(px, pz, edge) < reach - 0.02));
			const stations = getStations(line, half, LandStep, getRoom);
			const meets = line.slice(1, -1).filter(point => joints.get(toKey(point)) > (ends.has(toKey(point)) ? 2 : 1));

			for (const run of getOpen(stations, isOpen, rules.tread * 2)) {
				const stops = meets.map(([x, z]) => run.reduce((best, station) => (
					Math.hypot(station.x - x, station.z - z) < Math.hypot(best.x - x, best.z - z) ? station : best
				))).filter(({x, z}) => meets.some(point => Math.hypot(point[0] - x, point[1] - z) < half * 1.5)).map(({along}) => along - run[0].along);

				runs.push({
					stations: run.map(station => ({...station, along: station.along - run[0].along})), stops, material, stepCount
				});
			}
		}
	}

	const asked = runs.flatMap(({stations}) => stations.flatMap(({x, z, dx, dz, left, right}) => Across.flatMap(t => {
		const across = t * (t < 0 ? left : right);

		return [(x - dz * across) * scale, (z + dx * across) * scale];
	})));
	const land = asked.length > 0 ? await getHeights(new Float64Array(asked)) : new Float64Array();
	const out = new Map<StairMaterial, Corners>();
	const stands: number[] = [];
	const built: {stations: Station[]; box: number[]}[] = [];
	let at = 0;

	for (const {stations, stops, material, stepCount} of runs) {
		const height = fitToLand(stations, land.subarray(at, at + stations.length * Across.length), rules);
		const flights = getFlights({along: stations.map(({along}) => along), height}, rules, stops, stepCount);

		at += stations.length * Across.length;
		out.has(material) || out.set(material, createCorners());

		for (const flight of flights) {
			for (const value of addFlight(out.get(material), stations, flight, rules)) {
				stands.push(value);
			}
		}

		if (flights.length > 0) {
			const [xs, zs] = [stations.map(({x}) => x), stations.map(({z}) => z)];

			built.push({stations, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)]});
		}
	}

	const mapped = ways.filter(({points}) => points.some(isOnTile));
	const count = mapped.filter(({points}) => {
		const edges = getEdges(points, false);

		return built.some(({stations, box}) => isNearBox(box, points, 0.1) && stations.some(({x, z}) => edges.some(edge => getDistance(x, z, edge) < 0.05)));
	}).length;

	return {
		steps: await toGeometry([...out].filter(([, {x}]) => x.length > 0), scale, ground, getHeights),
		stands: new Float32Array(stands).map((value, i) => value * (i % 9 === 8 ? heightScale : scale)), built: count, left: mapped.length - count
	};
}

/**
 * Takes in the sides where a bank rises beside the way: over the land up there the steps would stand as high over that in the middle
 * @returns the highest land under the stairs at each station
 */
function fitToLand(stations: Station[], land: Float64Array, {bank, leastWidth, lift}: StairRules): number[] {
	const middle = Across.indexOf(0);
	const own = stations.map(({left, right}, i) => ({left, right, heights: land.subarray(i * Across.length, (i + 1) * Across.length)}));
	/** The share of the side up to where the land is higher than `limit` */
	const getShare = (heights: Float64Array, side: number, limit: number): number => {
		for (let k = 1; k <= middle; k++) {
			const [before, next] = [heights[middle + side * (k - 1)], heights[middle + side * k]];

			if (next > limit) {
				return (k - 1 + Math.max(0, limit - before) / (next - before)) / middle;
			}
		}

		return 1;
	};

	own.forEach(({left, right, heights}, i) => {
		const limit = heights[middle] + bank;
		const station = stations[i];

		station.left = Math.max(Math.min(left, leastWidth / 2), left * getShare(heights, -1, limit));
		station.right = Math.max(Math.min(right, leastWidth / 2), right * getShare(heights, 1, limit));
	});
	narrow(stations);

	return own.map(({left, right, heights}, i) => {
		const shares = [stations[i].left / left, stations[i].right / right];
		const inside = [...heights].filter((_, k) => Math.abs(Across[k]) <= shares[k < middle ? 0 : 1]);
		const edges = shares.map((share, k) => {
			const place = share * middle;
			const low = Math.min(middle - 1, Math.floor(place));
			const at = (n: number): number => heights[middle + (k === 0 ? -n : n)];

			return at(low) + (at(low + 1) - at(low)) * (place - low);
		});

		return Math.max(...inside, ...edges) + lift;
	});
}

async function toGeometry(
	parts: [StairMaterial, Corners][], scale: number, {materialNumbers}: GroundSettings, getHeights: GetHeights
): Promise<Tile3DHuggingGeometry | null> {
	if (parts.length === 0) {
		return null;
	}

	// Most corners are shared: each place is asked for once, those that count from the land not at all
	const places = new Map<number, number>();
	const asked: number[] = [];
	const which = parts.flatMap(([, {x, z, isFoot}]) => x.map((value, i) => {
		if (isFoot[i]) {
			return -1;
		}

		// To half a millimeter
		const key = Math.round(value * 2000) * 2 ** 22 + Math.round(z[i] * 2000);

		if (!places.has(key)) {
			places.set(key, places.size);
			asked.push(value * scale, z[i] * scale);
		}

		return places.get(key);
	}));
	const land = await getHeights(new Float64Array(asked));
	const count = which.length;
	const geometry = {positionBuffer: new Float32Array(count * 3), normalBuffer: new Float32Array(count * 3), uvBuffer: new Float32Array(count * 2), textureIdBuffer: new Uint8Array(count)};
	const {positionBuffer, normalBuffer, uvBuffer, textureIdBuffer} = geometry;
	const box = new AABB3D();
	let at = 0;

	for (const [material, {x, z, y, normal, uv}] of parts) {
		normalBuffer.set(normal, at * 3);
		uvBuffer.set(uv.map(value => value / PictureSizes[material]), at * 2);
		textureIdBuffer.fill(getMaterialNumber(materialNumbers, material), at, at + x.length);

		for (let i = 0; i < x.length; i++, at++) {
			positionBuffer[at * 3] = x[i] * scale;
			positionBuffer[at * 3 + 1] = (which[at] === -1 ? y[i] : y[i] - land[which[at]]) * scale;
			positionBuffer[at * 3 + 2] = z[i] * scale;
		}
	}

	const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];

	positionBuffer.forEach((value, i) => {
		low[i % 3] = Math.min(low[i % 3], value);
		high[i % 3] = Math.max(high[i % 3], value);
	});
	box.includePoint(new Vec3(low[0], low[1], low[2]));
	box.includePoint(new Vec3(high[0], high[1], high[2]));

	return {
		type: 'hugging', boundingBox: box, ...geometry,
		// In the distance the path below them is all there is
		far: {positionBuffer: new Float32Array(), normalBuffer: new Float32Array(), uvBuffer: new Float32Array(), textureIdBuffer: new Uint8Array()}
	};
}
