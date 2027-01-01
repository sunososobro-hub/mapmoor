// Where nothing grows beside a ditch (mapmoor#82). The concrete of a trench is no part of what lies on the ground, and the ground
// over its mouth is cut away: asked for the picture there, one finds open land. So the ditches are kept here on their own:
// the openings of the trenches, and the flat strips of the ditches that have none

/** The opening ends below the middle of the rim (`UnderRim`): so much of the rim lies outside of it. Meters */
export const RimBeyond = 0.15;
/** Map units */
const CellSize = 4;
/** Nobody asks from farther than this. Map units */
const MostReach = 2;

/** Triangles on the ground, three vertices each */
export interface DitchPiece {
	/** x, y, z, all moved by `offset` (x, z) from the coordinates of the tile */
	position: Float32Array;
	offset?: [x: number, z: number];
}

/** Map units from a place to a triangle (`t` from `at`: x, z of three corners), 0 inside of it */
function getDistance(t: number[], at: number, x: number, z: number): number {
	let isLeft = false;
	let isRight = false;
	let least = Infinity;

	for (let i = 0; i < 6; i += 2) {
		const ax = t[at + i], az = t[at + i + 1];
		const dx = t[at + (i + 2) % 6] - ax, dz = t[at + (i + 3) % 6] - az;
		const cross = dx * (z - az) - dz * (x - ax);
		const along = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

		isLeft ||= cross > 0;
		isRight ||= cross < 0;
		least = Math.min(least, Math.hypot(ax + dx * along - x, az + dz * along - z));
	}

	return isLeft && isRight ? least : 0;
}

/** The ditches of one tile, in its coordinates */
export class DitchClear {
	/** x, z of three corners, one triangle after the other */
	private readonly corners: number[] = [];
	/** What each triangle adds to the reach. Map units */
	private readonly rims: number[] = [];
	private readonly cells: Map<number, number[]> = new Map();

	/**
	 * Null where the tile has no ditch
	 * @param trenches the openings, x and z of the corners
	 * @param scale map units in a meter
	 * @param isStrip whether the triangle that starts at this vertex is the flat strip of a ditch
	 */
	static from<P extends DitchPiece>(
		trenches: Float32Array | null, pieces: readonly P[], scale: number, isStrip: (piece: P, vertex: number) => boolean
	): DitchClear | null {
		const ditches = new DitchClear();

		for (let i = 0; i + 5 < (trenches?.length ?? 0); i += 6) {
			ditches.add(Array.from(trenches!.subarray(i, i + 6)), RimBeyond * scale);
		}

		for (const piece of pieces) {
			const {position, offset: [dx, dz] = [0, 0]} = piece;

			for (let i = 0; i < position.length / 3; i += 3) {
				if (isStrip(piece, i)) {
					const p = i * 3;

					ditches.add([
						position[p] - dx, position[p + 2] - dz, position[p + 3] - dx, position[p + 5] - dz, position[p + 6] - dx, position[p + 8] - dz
					], 0);
				}
			}
		}

		return ditches.rims.length > 0 ? ditches : null;
	}

	/** Whether a ditch lies within `reach` map units of the place */
	isNear(x: number, z: number, reach: number): boolean {
		const within = this.cells.get(Math.floor(x / CellSize) * 4096 + Math.floor(z / CellSize));

		return !!within && within.some(i => getDistance(this.corners, i * 6, x, z) <= Math.min(MostReach, reach + this.rims[i]));
	}

	/** Every square of `size` map units whose middle a ditch is near, as row (x) and column (z) of such squares */
	forEachNear(size: number, reach: number, found: (row: number, column: number) => void): void {
		for (const key of this.cells.keys()) {
			const i = Math.round(key / 4096);
			const j = key - i * 4096;

			for (let row = Math.ceil(i * CellSize / size - 0.5); (row + 0.5) * size < (i + 1) * CellSize; row++) {
				for (let column = Math.ceil(j * CellSize / size - 0.5); (column + 0.5) * size < (j + 1) * CellSize; column++) {
					if (this.isNear((row + 0.5) * size, (column + 0.5) * size, reach)) {
						found(row, column);
					}
				}
			}
		}
	}

	private add(corners: number[], rim: number): void {
		const index = this.rims.push(rim) - 1;
		const xs = [corners[0], corners[2], corners[4]];
		const zs = [corners[1], corners[3], corners[5]];

		this.corners.push(...corners);

		for (let i = Math.floor((Math.min(...xs) - MostReach) / CellSize); i <= Math.floor((Math.max(...xs) + MostReach) / CellSize); i++) {
			for (let j = Math.floor((Math.min(...zs) - MostReach) / CellSize); j <= Math.floor((Math.max(...zs) + MostReach) / CellSize); j++) {
				const key = i * 4096 + j;

				if (!this.cells.has(key)) {
					this.cells.set(key, []);
				}

				this.cells.get(key)!.push(index);
			}
		}
	}
}

/** The same as `DitchClear.from` */
export function createDitchClear<P extends DitchPiece>(
	trenches: Float32Array | null, pieces: readonly P[], scale: number, isStrip: (piece: P, vertex: number) => boolean
): DitchClear | null {
	return DitchClear.from(trenches, pieces, scale, isStrip);
}

/** A thing of the map that may be a clump of weeds */
export interface PlacedThing {
	type: string;
	instanceType?: string;
	x: number;
	z: number;
	/** Already in map units, of the cluster of `ClusterHalf` meters to each side */
	scale?: number;
}

/** A line of the map that is a ditch: `x` of a node is x, `y` is z. Width in meters */
export interface DitchLine {
	nodes: readonly {x: number; y: number}[];
	descriptor: {width?: number};
}

/** Smaller shrubbery instances are the clumps of weeds of the town */
const WeedScale = 0.5;
const ClusterHalf = 3.7;

/**
 * Takes away the clumps of weeds that would hang into a ditch
 * @param rim meters beside the water that stay clear (`PlacementRules.weedClump.ditch`)
 * @param scale map units in a meter
 */
export function keepWeedsOffDitches<T extends PlacedThing>(instances: T[], ditches: readonly DitchLine[], scale: number, rim: number = 0.3): T[] {
	const isOver = ({x, z, scale: size}: T): boolean => ditches.some(({nodes, descriptor}) => nodes.some((b, i) => {
		const a = nodes[Math.max(0, i - 1)];
		const [dx, dz] = [b.x - a.x, b.y - a.y];
		const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz || 1)));

		return Math.hypot(a.x + dx * t - x, a.y + dz * t - z) < (descriptor.width! / 2 + rim) * scale + size! * ClusterHalf;
	}));

	return ditches.length === 0 ? instances :
		instances.filter(thing => !(thing.instanceType === 'shrubbery' && thing.scale! < WeedScale && isOver(thing)));
}
