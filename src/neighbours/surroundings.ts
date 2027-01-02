import type {VectorArea, VectorFeatureCollection} from '../vector.js';
import type {NeighbourKind} from '../neighbours.ts';

/** Of a tile of zoom 16. Map tiles are drawn on a grid of this many units a side: in it every place is a whole number */
export const TileSize = 40075016.68 / 65536;
export const Units = 4096;
const CellSize = 256;

export interface Line {
	kind: 'roadway' | 'path' | 'waterway' | 'wall' | 'viaduct';
	/** What the map calls it: `waterwayType`, `pathClass`, `roadClass` */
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
	/** The map says what it is made of */
	hasSurface?: boolean;
	rings: Int32Array[];
}

export interface Shapes {
	lines: Line[];
	areas: Area[];
}

const Kinds: Record<string, NeighbourKind> = {
	building: 'building', buildingPart: 'building', water: 'water', forest: 'forest', shrubbery: 'forest', farmland: 'farmland',
	garden: 'park', manicuredGrass: 'park', pitch: 'park', pavement: 'paved', asphalt: 'paved',
	sand: 'sand', grass: 'grass', rock: 'grass', construction: 'grass', helipad: 'grass'
};

export const getKind = ({type, harbourKind, harbourType}: VectorArea['descriptor']): NeighbourKind | null =>
	type === 'harbour' ? harbourKind === 'basin' ? 'basin' : harbourType === 'breakwater' ? 'breakwater' : 'port' :
	Object.prototype.hasOwnProperty.call(Kinds, type) ? Kinds[type] : null;

/** Roads a harbour or a yard does not go across. What leads through them (`service`, `track`) is no street */
const Lanes = ['service', 'track', 'raceway', 'busway'];
export const isStreet = (roadClass?: string): boolean => !Lanes.includes(roadClass ?? '');

const MainRoads = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const isMainRoad = (roadClass: string = ''): boolean => MainRoads.includes(roadClass.replace(/_link$/, ''));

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
		const kind = type === 'waterway' || type === 'wall' ? type : type === 'bridge' ? 'viaduct' : type !== 'path' || side ? null :
			pathType === 'roadway' ? 'roadway' : pathType === 'footway' || pathType === 'cycleway' ? 'path' : null;

		if (kind && nodes.length > 1) {
			shapes.lines.push({
				kind, index, width, points: toUnits(nodes), hasSurface: descriptor.surface !== undefined,
				name: kind === 'waterway' ? descriptor.waterwayType : kind === 'roadway' ? descriptor.roadClass : descriptor.pathClass
			});
		}
	});

	areas.forEach(({descriptor, rings, osmReference}) => {
		const kind = getKind(descriptor);

		if (kind) {
			const outlines = rings.map(ring => toUnits(ring.nodes));
			const id = osmReference?.id ? `${osmReference.type}/${osmReference.id}` : `${outlines[0]?.slice(0, 4).join('/')}`;

			shapes.areas.push({kind, id, rings: outlines, ...(descriptor.surface !== undefined && {hasSurface: true})});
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

export interface Thing {
	id: string;
	/** Half its width, meters */
	half: number;
	isArea: boolean;
	/** The edges of an area by the rows they cross, to tell what is inside */
	rows: Map<number, number[]>;
}

/** An edge of an area or a stretch of a line, units */
export interface Stretch {
	thing: Thing;
	ax: number;
	az: number;
	bx: number;
	bz: number;
}

const toCell = (v: number): number => Math.floor(v / CellSize);
const toKey = (i: number, j: number): number => (i + 512) * 4096 + j + 512;

/** What lies where on one tile, by kind */
export class TileIndex {
	private readonly stretches: Map<NeighbourKind, Map<number, Stretch[]>> = new Map();
	/** Areas by the cells their box covers */
	private readonly insides: Map<NeighbourKind, Map<number, Thing[]>> = new Map();

	private readonly shapes: Shapes;

	public constructor(shapes: Shapes) {
		this.shapes = shapes;
	}

	/** A kind is sorted into the cells when it is asked about first: most rules want a few only */
	private sort(kind: NeighbourKind): Map<number, Stretch[]> {
		const known = this.stretches.get(kind);

		if (known) {
			return known;
		}

		const stretches = new Map<number, Stretch[]>();
		const isOne = kind === 'street' ? (line: Line): boolean => line.kind === 'roadway' && isStreet(line.name) :
			kind === 'mainRoad' ? (line: Line): boolean => line.kind === 'roadway' && isMainRoad(line.name) : (line: Line): boolean => line.kind === kind;

		this.stretches.set(kind, stretches);
		this.shapes.lines.forEach((line, i) => {
			if (isOne(line)) {
				this.add(kind, {id: `line/${i}`, half: line.width / 2, isArea: false, rows: new Map()}, [line.points]);
			}
		});

		for (const {kind: own, id, rings} of this.shapes.areas) {
			if (own === kind) {
				this.add(kind, {id, half: 0, isArea: true, rows: new Map()}, rings);
			}
		}

		return stretches;
	}

	private add(kind: NeighbourKind, thing: Thing, rings: Int32Array[]): void {
		const stretches = this.stretches.get(kind)!;
		const [low, high] = [[Infinity, Infinity], [-Infinity, -Infinity]];

		for (const ring of rings) {
			for (let i = 2; i < ring.length; i += 2) {
				const [ax, az, bx, bz] = [ring[i - 2], ring[i - 1], ring[i], ring[i + 1]];
				const stretch: Stretch = {thing, ax, az, bx, bz};
				const [x0, x1, z0, z1] = [Math.min(ax, bx), Math.max(ax, bx), Math.min(az, bz), Math.max(az, bz)];

				[low[0], low[1], high[0], high[1]] = [Math.min(low[0], x0), Math.min(low[1], z0), Math.max(high[0], x1), Math.max(high[1], z1)];

				for (let m = toCell(x0); m <= toCell(x1); m++) {
					for (let n = toCell(z0); n <= toCell(z1); n++) {
						put(stretches, toKey(m, n), stretch);
					}
				}

				for (let n = toCell(z0); thing.isArea && az !== bz && n <= toCell(z1); n++) {
					const row = thing.rows.get(n);
					row ? row.push(ax, az, bx, bz) : thing.rows.set(n, [ax, az, bx, bz]);
				}
			}
		}

		if (thing.isArea && low[0] <= high[0]) {
			const insides = this.insides.get(kind) ?? new Map<number, Thing[]>();

			this.insides.set(kind, insides);

			for (let m = toCell(low[0]); m <= toCell(high[0]); m++) {
				for (let n = toCell(low[1]); n <= toCell(high[1]); n++) {
					put(insides, toKey(m, n), thing);
				}
			}
		}
	}

	/** Every stretch of a kind that may be within `reach` units; a long one can come more than once */
	public visit(kind: NeighbourKind, x: number, z: number, reach: number, call: (stretch: Stretch) => void): void {
		const cells = this.sort(kind);

		if (cells.size === 0) {
			return;
		}

		for (let i = toCell(x - reach); i <= toCell(x + reach); i++) {
			for (let j = toCell(z - reach); j <= toCell(z + reach); j++) {
				cells.get(toKey(i, j))?.forEach(call);
			}
		}
	}

	/** The areas of a kind with the place in them */
	public getAround(kind: NeighbourKind, x: number, z: number): Thing[] {
		this.sort(kind);

		return this.insides.get(kind)?.get(toKey(toCell(x), toCell(z)))?.filter(thing => isInside(x, z, thing)) ?? [];
	}
}

function put<T>(cells: Map<number, T[]>, key: number, value: T): void {
	const cell = cells.get(key);
	cell ? cell.push(value) : cells.set(key, [value]);
}

function isInside(px: number, pz: number, {rows}: Thing): boolean {
	const row = rows.get(toCell(pz)) ?? [];
	let inside = false;

	for (let i = 0; i < row.length; i += 4) {
		const [ax, az, bx, bz] = [row[i], row[i + 1], row[i + 2], row[i + 3]];

		if ((bz > pz) !== (az > pz) && px - bx < (ax - bx) * (pz - bz) / (az - bz)) {
			inside = !inside;
		}
	}

	return inside;
}
