// May something this large be put here? One question for whoever scatters things, whatever lies on the ground (mapmoor#102)
import {createDitchClear} from './ditches.ts';
import {Footprints, getCorners, type GroundTriangles, type OccupantSource} from './footprints.ts';
import {getOccupantRules, type OccupantRule, type PlacedKind} from './placement.ts';

export type {GroundTriangles, OccupantSource} from './footprints.ts';

export interface OccupiedSettings<P extends GroundTriangles> {
	/** Map units in a meter */
	scale: number;
	/** What lies on the ground of the tile */
	pieces?: readonly P[];
	/** What the triangle that starts at this vertex is, or null for plain ground. See `getOccupant` */
	getOccupant?: (piece: P, vertex: number) => string | null;
	/** The openings of ditches with a depth: x and z of the corners */
	trenches?: Float32Array | null;
	/** Whoever knows of more: the walls of the game, or the lines of `createDitchLines` */
	sources?: readonly OccupantSource[];
	/** `getOccupantRules()`, or that and more */
	rules?: Readonly<Record<string, OccupantRule>>;
}

/** What takes up room on one tile. Places are in its coordinates, reaches in map units too */
export class Occupied {
	/** Those a kind keeps off at all, with the map units that stay free */
	private readonly asked: Map<PlacedKind, {source: OccupantSource; margin: number}[]> = new Map();

	constructor(sources: readonly OccupantSource[], rules: Readonly<Record<string, OccupantRule>>, scale: number) {
		for (const source of sources) {
			for (const [kind, margin] of Object.entries(getRule(rules, source.occupant)) as [PlacedKind, number | null][]) {
				if (margin !== null) {
					this.asked.set(kind, [...this.asked.get(kind) ?? [], {source, margin: margin * scale}]);
				}
			}
		}
	}

	/** @param radius how far it reaches to the sides, its leaves too */
	mayStand(kind: PlacedKind, x: number, z: number, radius: number): boolean {
		const asked = this.asked.get(kind);

		if (asked) {
			for (const {source, margin} of asked) {
				if (source.isNear(x, z, radius + margin)) {
					return false;
				}
			}
		}

		return true;
	}
}

/** A thing nobody has thought about is a mistake, not a place where anything goes */
function getRule(rules: Readonly<Record<string, OccupantRule>>, occupant: string): OccupantRule {
	if (!rules[occupant]) {
		throw new Error(`No rule for the occupant ${occupant}`);
	}

	return rules[occupant];
}

export function createOccupied<P extends GroundTriangles>(
	{scale, pieces = [], getOccupant = () => null, trenches = null, sources = [], rules = getOccupantRules()}: OccupiedSettings<P>
): Occupied {
	const footprints: Map<string, Footprints> = new Map();
	// What keeps nothing off need not be remembered: there is a lot of paint
	const isFree: Map<string, boolean> = new Map();
	const ditches = createDitchClear(trenches, [], scale, () => false);

	if (ditches) {
		footprints.set(ditches.occupant, ditches);
	}

	for (const piece of pieces) {
		for (let i = 0; i < piece.position.length / 3; i += 3) {
			const occupant = getOccupant(piece, i);

			if (occupant === null) {
				continue;
			}

			if (!isFree.has(occupant)) {
				isFree.set(occupant, Object.values(getRule(rules, occupant)).every(margin => margin === null));
			}

			if (isFree.get(occupant)) {
				continue;
			}

			if (!footprints.has(occupant)) {
				footprints.set(occupant, new Footprints(occupant));
			}

			footprints.get(occupant)!.add(getCorners(piece, i));
		}
	}

	return new Occupied([...footprints.values(), ...sources], rules, scale);
}
