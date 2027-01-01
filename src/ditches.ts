// Where nothing grows beside a ditch (mapmoor#82). The concrete of a trench is no part of what lies on the ground, and the ground
// over its mouth is cut away: asked for the picture there, one finds open land. So the ditches are kept here on their own:
// the openings of the trenches, and the flat strips of the ditches that have none
import {Footprints, getCorners, type OccupantSource} from './footprints.ts';

/** The opening ends below the middle of the rim (`UnderRim`): so much of the rim lies outside of it. Meters */
export const RimBeyond = 0.15;

/** Triangles on the ground, three vertices each */
export interface DitchPiece {
	/** x, y, z, all moved by `offset` (x, z) from the coordinates of the tile */
	position: Float32Array;
	offset?: [x: number, z: number];
}

/** The ditches of one tile, in its coordinates */
export class DitchClear extends Footprints {
	constructor() {
		super('ditch');
	}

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
			for (let i = 0; i < piece.position.length / 3; i += 3) {
				if (isStrip(piece, i)) {
					ditches.add(getCorners(piece, i));
				}
			}
		}

		return ditches.isEmpty ? null : ditches;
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

/** The ditches of a map that is still lines: for who asks before the ground is made. The sides are those of the water. @param scale map units in a meter */
export function createDitchLines(ditches: readonly DitchLine[], scale: number): OccupantSource {
	return {
		occupant: 'ditch',
		isNear: (x, z, reach) => ditches.some(({nodes, descriptor}) => nodes.some((b, i) => {
			const a = nodes[Math.max(0, i - 1)];
			const [dx, dz] = [b.x - a.x, b.y - a.y];
			const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.y) * dz) / (dx * dx + dz * dz || 1)));

			return Math.hypot(a.x + dx * t - x, a.y + dz * t - z) < descriptor.width! / 2 * scale + reach;
		}))
	};
}

/** Takes away the clumps of weeds that would reach over something. @param mayStand for a place and how far the clump reaches, in map units */
export function clearWeedClumps<T extends PlacedThing>(instances: T[], mayStand: (x: number, z: number, reach: number) => boolean): T[] {
	return instances.filter(({instanceType, x, z, scale}) =>
		!(instanceType === 'shrubbery' && scale! < WeedScale && !mayStand(x, z, scale! * ClusterHalf)));
}

/**
 * Takes away the clumps of weeds that would hang into a ditch. `clearWeedClumps` with `createOccupied` knows of other things too
 * @param rim meters beside the water that stay clear (`PlacementRules.weedClump.ditch`)
 * @param scale map units in a meter
 */
export function keepWeedsOffDitches<T extends PlacedThing>(instances: T[], ditches: readonly DitchLine[], scale: number, rim: number = 0.3): T[] {
	const {isNear} = createDitchLines(ditches, scale);

	return ditches.length === 0 ? instances : clearWeedClumps(instances, (x, z, reach) => !isNear(x, z, reach + rim * scale));
}
