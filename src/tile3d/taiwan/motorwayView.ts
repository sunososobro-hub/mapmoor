import type VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import {getNetworkRoads, getSignals, TileSize} from './networkRoads.ts';
import {isMotorway, NetworkRoad, Point} from './roadNetwork.ts';

/**
 * Motorways and ramps lie on each other for longer than a tile reaches over its border (52 m), so its lanes ask the tiles around it for
 * theirs. What a tile cuts off there goes on in the next one: put together it is the same line from wherever one looks.
 */

type Map2 = Pick<VectorFeatureCollection, 'nodes' | 'polylines'>;

/** A tile next door: `dx` to the east, `dy` to the south, as tiles are numbered. Its points from its own south-west corner */
export interface TileAround {
	dx: number;
	dy: number;
	map: Map2;
}

/** A point cut off in one tile lies on the line in another, but for the grid that tiles are written in */
const Near = 0.3;
/** Roads that go on from a ramp are followed over so many pieces */
const Onward = 4;
/** Map units: a motorway is taken to go straight on for so long, to find out which tiles it comes to */
const Ahead = 300;

const getKey = ([x, z]: Point): string => `${Math.round(x * 10)},${Math.round(z * 10)}`;
const isOneWay = ({lanesForward, lanesBackward}: NetworkRoad): boolean => (lanesForward > 0) !== (lanesBackward > 0);

interface Line {
	road: NetworkRoad;
	tile: number;
}

/** Which tiles to ask, as [to the east, to the south]: those its motorways go to. Empty for a tile without any */
export function getTilesAround({polylines}: Pick<VectorFeatureCollection, 'polylines'>): [number, number][] {
	const tiles = new Set<string>();
	const getStep = (value: number): number => value < 0 ? -1 : value >= TileSize ? 1 : 0;

	for (const {descriptor, nodes} of polylines) {
		if (descriptor.type !== 'path' || descriptor.pathType !== 'roadway' || !isMotorway(descriptor.roadClass) || nodes.length < 2) {
			continue;
		}

		for (const [{x, y}, before] of [[nodes[0], nodes[1]], [nodes[nodes.length - 1], nodes[nodes.length - 2]]] as const) {
			const length = Math.hypot(x - before.x, y - before.y) || 1;

			if (getStep(x) === 0 && getStep(y) === 0) {
				continue;
			}

			for (let on = 0; on <= Ahead; on += Ahead / 10) {
				const [north, east] = [getStep(x + (x - before.x) / length * on), getStep(y + (y - before.y) / length * on)];

				if (north !== 0 || east !== 0) {
					tiles.add([east, -north || 0].join());
				}
			}
		}
	}

	return Array.from(tiles).sort().map(tile => <[number, number]>tile.split(',').map(Number));
}

/** The roads and lights of a tile, with its motorways as far as the tiles around know them, and with what they lead to there */
export function getRoadsAround(map: Map2, around: TileAround[], scale: number): {roads: NetworkRoad[]; signals: Point[]} {
	const size = TileSize / scale;
	const own = getNetworkRoads(map, scale);
	const signals = getSignals(map, scale);
	const offsets: Point[] = [[0, 0], ...around.map(({dx, dy}): Point => [-dy * size, dx * size])];
	const others = around.map((tile, i) => getNetworkRoads(tile.map, scale).map((road): Line => ({
		tile: i + 1, road: {...road, points: road.points.map(([x, z]): Point => [x + offsets[i + 1][0], z + offsets[i + 1][1]])}
	})));
	const lines: Line[] = own.map(road => ({road, tile: 0}));
	const added = others.flat().filter(({road}) => isMotorway(road.roadClass));
	let ends = new Set([...own.filter(({roadClass}) => isMotorway(roadClass)), ...added.map(({road}) => road)].flatMap(({points}) => points.map(getKey)));
	let rest = others.flat().filter(({road}) => !isMotorway(road.roadClass));

	for (let i = 0; i < Onward && ends.size > 0; i++) {
		const found = rest.filter(({road}) => road.points.some(point => ends.has(getKey(point))));
		const taken = new Set(found);

		added.push(...found);
		rest = rest.filter(line => !taken.has(line));
		// On along those that are one-way, as far as ramps go on into them
		ends = new Set(found.filter(({road}) => isOneWay(road)).flatMap(({road: {points}}) => [getKey(points[0]), getKey(points[points.length - 1])]));
	}

	around.forEach((tile, i) => signals.push(...getSignals(tile.map, scale).map(([x, z]): Point => [x + offsets[i + 1][0], z + offsets[i + 1][1]])
		.filter(([x, z]) => x < 0 || z < 0 || x >= size || z >= size)));
	lines.push(...added);

	return {roads: lines.map(line => mend(line)), signals};

	/** With its ends where the map has them, not where its tile was cut */
	function mend({road, tile}: Line): NetworkRoad {
		const points = road.points.slice();

		for (const isStart of [true, false]) {
			let [from, end, at] = [tile, isStart ? points[0] : points[points.length - 1], isStart ? points[1] : points[points.length - 2]];

			// From tile to tile
			for (let i = 0; i < 8 && isOutside(end, from); i++) {
				const next = getNext(road, from, end, at);

				if (!next) {
					break;
				}

				[from, at, end] = [next.tile, end, next.point];
				points[isStart ? 0 : points.length - 1] = end;
			}
		}

		return {...road, points};
	}

	function isOutside([x, z]: Point, tile: number): boolean {
		const [north, east] = offsets[tile];

		return x < north || z < east || x > north + size || z > east + size;
	}

	/** Where the piece of road goes on to in another tile, that ends in this one at `end`, coming from `before` */
	function getNext(road: NetworkRoad, tile: number, end: Point, before: Point): {point: Point; tile: number} | null {
		for (const other of lines) {
			const {points, roadClass, lanesForward, lanesBackward} = other.road;

			if (other.tile === tile || roadClass !== road.roadClass || lanesForward !== road.lanesForward || lanesBackward !== road.lanesBackward) {
				continue;
			}

			for (let i = 1; i < points.length; i++) {
				const [[ax, az], [bx, bz]] = [points[i - 1], points[i]];

				if (Math.min(ax, bx) - Near > end[0] || Math.max(ax, bx) + Near < end[0] || Math.min(az, bz) - Near > end[1] || Math.max(az, bz) + Near < end[1]) {
					continue;
				}

				const length = Math.hypot(bx - ax, bz - az);
				const along = ((end[0] - ax) * (bx - ax) + (end[1] - az) * (bz - az)) / length;
				const aside = Math.abs((end[0] - ax) * (bz - az) - (end[1] - az) * (bx - ax)) / length;
				const [dx, dz] = [end[0] - before[0], end[1] - before[1]];
				const cosine = (dx * (bx - ax) + dz * (bz - az)) / (Math.hypot(dx, dz) * length);

				if (aside < Near && along > Near && along < length - Near && Math.abs(cosine) > 0.98) {
					return {point: cosine > 0 ? points[i] : points[i - 1], tile: other.tile};
				}
			}
		}

		return null;
	}
}
