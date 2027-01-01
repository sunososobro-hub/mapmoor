// Where the things that take up room on the ground lie, as triangles in cells (mapmoor#102). What they keep off is `OccupantRules`

/** Map units */
const CellSize = 4;
/** Cells along a line: more than a tile has */
const Row = 4096;

/** Something that takes up room, and who can say where */
export interface OccupantSource {
	/** Its line in the table of rules */
	readonly occupant: string;
	/** Whether it lies within `reach` map units of the place */
	isNear(x: number, z: number, reach: number): boolean;
}

/** Triangles on the ground, three vertices each */
export interface GroundTriangles {
	/** x, y, z, all moved by `offset` (x, z) from the coordinates of the tile */
	position: Float32Array;
	offset?: [x: number, z: number];
}

/** x, z of the corners of the triangle that starts at a vertex, in the coordinates of the tile */
export function getCorners({position, offset: [dx, dz] = [0, 0]}: GroundTriangles, vertex: number): number[] {
	const p = vertex * 3;

	return [
		position[p] - dx, position[p + 2] - dz, position[p + 3] - dx, position[p + 5] - dz, position[p + 6] - dx, position[p + 8] - dz
	];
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

/** Everything of one occupant on one tile, in its coordinates */
export class Footprints implements OccupantSource {
	readonly occupant: string;
	/** x, z of three corners, one triangle after the other */
	private readonly corners: number[] = [];
	/** What each triangle adds to the reach. Map units */
	private readonly rims: number[] = [];
	private widestRim: number = 0;
	private readonly cells: Map<number, number[]> = new Map();

	constructor(occupant: string) {
		this.occupant = occupant;
	}

	get isEmpty(): boolean {
		return this.rims.length === 0;
	}

	/** @param rim so much of it lies outside of the triangle. Map units */
	add(corners: number[], rim: number = 0): void {
		const index = this.rims.push(rim) - 1;
		const xs = [corners[0], corners[2], corners[4]];
		const zs = [corners[1], corners[3], corners[5]];

		this.corners.push(...corners);
		this.widestRim = Math.max(this.widestRim, rim);

		for (let i = Math.floor(Math.min(...xs) / CellSize); i <= Math.floor(Math.max(...xs) / CellSize); i++) {
			for (let j = Math.floor(Math.min(...zs) / CellSize); j <= Math.floor(Math.max(...zs) / CellSize); j++) {
				const key = i * Row + j;
				const cell = this.cells.get(key);

				if (cell) {
					cell.push(index);
				} else {
					this.cells.set(key, [index]);
				}
			}
		}
	}

	isNear(x: number, z: number, reach: number): boolean {
		const far = reach + this.widestRim;
		const lastRow = Math.floor((x + far) / CellSize);
		const lastColumn = Math.floor((z + far) / CellSize);

		for (let i = Math.floor((x - far) / CellSize); i <= lastRow; i++) {
			for (let j = Math.floor((z - far) / CellSize); j <= lastColumn; j++) {
				const within = this.cells.get(i * Row + j);

				if (within && within.some(n => getDistance(this.corners, n * 6, x, z) <= reach + this.rims[n])) {
					return true;
				}
			}
		}

		return false;
	}

	/** Every square of `size` map units whose middle it is near, once, as row (x) and column (z) of such squares */
	forEachNear(size: number, reach: number, found: (row: number, column: number) => void): void {
		const wide = Math.ceil((reach + this.widestRim) / CellSize);
		const around: Set<number> = new Set();

		for (const key of this.cells.keys()) {
			for (let i = -wide; i <= wide; i++) {
				for (let j = -wide; j <= wide; j++) {
					around.add(key + i * Row + j);
				}
			}
		}

		for (const key of around) {
			const i = Math.round(key / Row);
			const j = key - i * Row;

			for (let row = Math.ceil(i * CellSize / size - 0.5); (row + 0.5) * size < (i + 1) * CellSize; row++) {
				for (let column = Math.ceil(j * CellSize / size - 0.5); (column + 0.5) * size < (j + 1) * CellSize; column++) {
					if (this.isNear((row + 0.5) * size, (column + 0.5) * size, reach)) {
						found(row, column);
					}
				}
			}
		}
	}
}
