import type {VectorFeatureCollection} from '../vector.js';
import type {NeighbourKind} from '../neighbours.ts';

/** Of a tile of zoom 16. Map tiles are drawn on a grid of this many units a side: in it every place is a whole number */
export const TileSize = 40075016.68 / 65536;
export const Units = 4096;
const CellSize = 256;

export interface Line {
	kind: 'roadway' | 'path' | 'waterway';
	/** What the map calls it: `waterwayType`, `pathClass` */
	name?: string;
	/** Which of the lines of the tile */
	index: number;
	/** Meters */
	width: number;
	hasSurface: boolean;
	/** x and z in turn, units */
	points: Int32Array;
}

export interface Area {
	kind: NeighbourKind;
	/** The same in every tile that has a part of it */
	id: string;
	rings: Int32Array[];
}

export interface Shapes {
	lines: Line[];
	areas: Area[];
}

const Kinds: Record<string, NeighbourKind> = {
	building: 'building', buildingPart: 'building', water: 'water', forest: 'forest', shrubbery: 'forest', farmland: 'farmland',
	garden: 'park', manicuredGrass: 'park', pitch: 'park', pavement: 'paved', asphalt: 'paved'
};

const toUnits = (nodes: {x: number; y: number}[]): Int32Array => {
	const out = new Int32Array(nodes.length * 2);
	nodes.forEach(({x, y}, i) => {
		out[i * 2] = Math.round(x / TileSize * Units);
		out[i * 2 + 1] = Math.round(y / TileSize * Units);
	});
	return out;
};

export function getSurroundings({polylines, areas}: Pick<VectorFeatureCollection, 'polylines' | 'areas'>): Shapes {
	const shapes: Shapes = {lines: [], areas: []};

	polylines.forEach(({descriptor, nodes}, index) => {
		const {type, pathType, side, width = 0} = descriptor;
		// Sidewalks and cycle lanes come as lines of their own along the same road
		const kind = type === 'waterway' ? type : type !== 'path' || side ? null :
			pathType === 'roadway' ? 'roadway' : pathType === 'footway' || pathType === 'cycleway' ? 'path' : null;

		if (kind && nodes.length > 1) {
			shapes.lines.push({
				kind, index, width, points: toUnits(nodes), hasSurface: descriptor.surface !== undefined,
				name: kind === 'waterway' ? descriptor.waterwayType : descriptor.pathClass
			});
		}
	});

	areas.forEach(({descriptor, rings, osmReference}) => {
		const kind = Object.prototype.hasOwnProperty.call(Kinds, descriptor.type) ? Kinds[descriptor.type] : null;

		if (kind) {
			const outlines = rings.map(ring => toUnits(ring.nodes));
			const id = osmReference?.id ? `${osmReference.type}/${osmReference.id}` : `${outlines[0]?.slice(0, 4).join('/')}`;

			shapes.areas.push({kind, id, rings: outlines});
		}
	});

	return shapes;
}

/** Of the nearest point of a segment. Only differences are used: the same number wherever the tile lies that asks */
export function getSquare(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
	const dx = bx - ax, dz = bz - az, ex = px - ax, ez = pz - az;
	const t = Math.min(1, Math.max(0, (ex * dx + ez * dz) / (dx * dx + dz * dz || 1)));

	return (ex - dx * t) ** 2 + (ez - dz * t) ** 2;
}

function isInside(px: number, pz: number, rings: Int32Array[]): boolean {
	let inside = false;

	for (const ring of rings) {
		for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
			if ((ring[i + 1] > pz) !== (ring[j + 1] > pz) &&
				px - ring[i] < (ring[j] - ring[i]) * (pz - ring[i + 1]) / (ring[j + 1] - ring[i + 1])) {
				inside = !inside;
			}
		}
	}

	return inside;
}

interface Thing {
	id: string;
	/** Half its width, meters */
	half: number;
	rings: Int32Array[];
	isArea: boolean;
}

/** What lies where on one tile, by kind */
export class TileIndex {
	private readonly cells: Map<string, Set<Thing>> = new Map();

	public constructor({lines, areas}: Shapes) {
		lines.forEach(({kind, width, points}, i) => this.add(kind, {id: `line/${i}`, half: width / 2, rings: [points], isArea: false}));
		areas.forEach(({kind, id, rings}) => this.add(kind, {id, half: 0, rings, isArea: true}));
	}

	private add(kind: NeighbourKind, thing: Thing): void {
		const put = (x0: number, z0: number, x1: number, z1: number): void => {
			for (let i = Math.floor(x0 / CellSize); i <= Math.floor(x1 / CellSize); i++) {
				for (let j = Math.floor(z0 / CellSize); j <= Math.floor(z1 / CellSize); j++) {
					const key = `${kind}/${i}/${j}`, cell = this.cells.get(key);
					cell ? cell.add(thing) : this.cells.set(key, new Set([thing]));
				}
			}
		};

		if (thing.isArea) {
			const xs = thing.rings.flatMap(ring => [...ring].filter((_, i) => i % 2 === 0));
			const zs = thing.rings.flatMap(ring => [...ring].filter((_, i) => i % 2 === 1));
			const least = (values: number[]): number => values.reduce((a, b) => Math.min(a, b), Infinity);
			const most = (values: number[]): number => values.reduce((a, b) => Math.max(a, b), -Infinity);

			put(least(xs), least(zs), most(xs), most(zs));
			return;
		}

		const [points] = thing.rings;

		for (let i = 2; i < points.length; i += 2) {
			put(Math.min(points[i - 2], points[i]), Math.min(points[i - 1], points[i + 1]), Math.max(points[i - 2], points[i]), Math.max(points[i - 1], points[i + 1]));
		}
	}

	/** Everything of a kind that may be within `reach` units, each once */
	public find(kind: NeighbourKind, x: number, z: number, reach: number): Set<Thing> {
		const found = new Set<Thing>();

		for (let i = Math.floor((x - reach) / CellSize); i <= Math.floor((x + reach) / CellSize); i++) {
			for (let j = Math.floor((z - reach) / CellSize); j <= Math.floor((z + reach) / CellSize); j++) {
				this.cells.get(`${kind}/${i}/${j}`)?.forEach(thing => found.add(thing));
			}
		}

		return found;
	}
}

/** Units from a place to the edge of a thing, 0 inside an area; for a line to its middle */
export function getDistance(x: number, z: number, {rings, isArea}: Thing): number {
	if (isArea && isInside(x, z, rings)) {
		return 0;
	}

	let square = Infinity;

	for (const ring of rings) {
		for (let i = 2; i < ring.length; i += 2) {
			square = Math.min(square, getSquare(x, z, ring[i - 2], ring[i - 1], ring[i], ring[i + 1]));
		}
	}

	return Math.sqrt(square);
}
