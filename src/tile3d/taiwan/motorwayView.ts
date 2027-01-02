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
/** So short a piece may point anywhere */
const Crumb = 3;
/** Roads that go on from a ramp are followed over so many pieces */
const Onward = 4;
/** Map units: a motorway is taken to go straight on for so long, to find out which tiles it comes to */
const Ahead = 300;
const Look = 5;

/** The same point is up to a centimeter off in the next tile. In a network two are one only when they are written the same */
const Same = 0.05;
const isOneWay = ({lanesForward, lanesBackward}: NetworkRoad): boolean => (lanesForward > 0) !== (lanesBackward > 0);

interface Line {
	road: NetworkRoad;
	tile: number;
}

/** Points, each once */
class Places {
	private readonly cells: Map<number, Point[]> = new Map();

	public find([x, z]: Point): Point | null {
		for (let i = -1; i < 2; i++) {
			for (let j = -1; j < 2; j++) {
				const found = this.cells.get(Places.getCell(x + i * Same, z + j * Same))?.find(([px, pz]) => Math.hypot(px - x, pz - z) < Same);

				if (found) {
					return found;
				}
			}
		}

		return null;
	}

	/** The one that is there already, or this one from now on */
	public add(point: Point): Point {
		const found = this.find(point);

		if (!found) {
			const cell = Places.getCell(...point);

			this.cells.set(cell, [...this.cells.get(cell) ?? [], point]);
		}

		return found ?? point;
	}

	private static getCell(x: number, z: number): number {
		return Math.round(x / Same / 2) * 1e6 + Math.round(z / Same / 2);
	}
}

/** Which tiles to ask, as [to the east, to the south]: those its motorways go to. Empty for a tile without any */
export function getTilesAround({polylines}: Pick<VectorFeatureCollection, 'polylines'>): [number, number][] {
	const tiles = new Set<string>();
	const getStep = (value: number): number => value < 0 ? -1 : value >= TileSize ? 1 : 0;

	for (const {descriptor, nodes} of polylines) {
		if (descriptor.type !== 'path' || descriptor.pathType !== 'roadway' || !isMotorway(descriptor.roadClass) || nodes.length < 2) {
			continue;
		}

		const look = (from: {x: number; y: number}, to: {x: number; y: number}): void => {
			const count = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Look);

			for (let i = 0; i <= count; i++) {
				const [north, east] = [getStep(from.x + (to.x - from.x) * i / (count || 1)), getStep(from.y + (to.y - from.y) * i / (count || 1))];

				if (north !== 0 || east !== 0) {
					tiles.add([east, -north || 0].join());
				}
			}
		};

		nodes.slice(1).forEach((node, i) => {
			if ([node, nodes[i]].some(({x, y}) => getStep(x) !== 0 || getStep(y) !== 0)) {
				look(nodes[i], node);
			}
		});

		for (const [end, before] of [[nodes[0], nodes[1]], [nodes[nodes.length - 1], nodes[nodes.length - 2]]] as const) {
			const far = Ahead / (Math.hypot(end.x - before.x, end.y - before.y) || 1);

			if (getStep(end.x) !== 0 || getStep(end.y) !== 0) {
				look(end, {x: end.x + (end.x - before.x) * far, y: end.y + (end.y - before.y) * far});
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
	let rest = others.flat().filter(({road}) => !isMotorway(road.roadClass));
	let ends = new Places();

	[...own.filter(({roadClass}) => isMotorway(roadClass)), ...added.map(({road}) => road)].forEach(({points}) => points.forEach(point => ends.add(point)));

	for (let i = 0; i < Onward; i++) {
		const found = rest.filter(({road}) => road.points.some(point => ends.find(point)));
		const taken = new Set(found);

		added.push(...found);
		rest = rest.filter(line => !taken.has(line));
		ends = new Places();
		// On along those that are one-way, as far as ramps go on into them
		found.filter(({road}) => isOneWay(road)).forEach(({road: {points}}) => [points[0], points[points.length - 1]].forEach(point => ends.add(point)));
	}

	around.forEach((tile, i) => signals.push(...getSignals(tile.map, scale).map(([x, z]): Point => [x + offsets[i + 1][0], z + offsets[i + 1][1]])
		.filter(([x, z]) => x < 0 || z < 0 || x >= size || z >= size)));
	lines.push(...added);

	const places = new Places();
	const mended = lines.map(line => mend(line));

	return {roads: mended.map(road => ({...road, points: road.points.map(point => places.add(point))})), signals};

	/** With its ends where the map has them, not where its tile was cut */
	function mend({road, tile}: Line): NetworkRoad {
		const points = road.points.slice();

		for (const isStart of [true, false]) {
			let [from, end, at] = [tile, isStart ? points[0] : points[points.length - 1], isStart ? points[1] : points[points.length - 2]];

			// From tile to tile
			for (let i = 0; i < 8 && isOutside(end, from); i++) {
				const next = getNext(road, from, end, at, isStart);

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

	/** Where the piece of road goes on to in another tile, that is cut off in this one at `end`, next to `inner`. Its points are in the same order there */
	function getNext(road: NetworkRoad, tile: number, end: Point, inner: Point, isStart: boolean): {point: Point; tile: number} | null {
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
				const [dx, dz] = isStart ? [inner[0] - end[0], inner[1] - end[1]] : [end[0] - inner[0], end[1] - inner[1]];
				const piece = Math.hypot(dx, dz);

				if (aside < Near && along > 0.02 && along < length - 0.02 && (piece < Crumb || (dx * (bx - ax) + dz * (bz - az)) / (piece * length) > 0.98)) {
					return {point: isStart ? points[i - 1] : points[i], tile: other.tile};
				}
			}
		}

		return null;
	}
}
