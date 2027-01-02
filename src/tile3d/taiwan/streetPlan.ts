import type {Settlement, SettlementHint, SettlementMap} from '../../settlement.ts';
import Grid from './Grid.ts';
import type {Point} from './sidewalks.ts';

// What kind of place each stretch of road goes through (#162): one answer for all that stands along it. Sidewalks, red lines, drains, poles and
// lamps ask here and do not judge for themselves. All sizes are in meters

/** How a road through a village looks. All of it can be set by the game */
export interface VillageRules {
	/** A change along a road that is over again after so many meters is none */
	steady: number;
	/** Concrete along the edge of the road where a town would have its sidewalk. 0: bare earth */
	shoulder: number;
	/** A house further away than this has its garden before it and no concrete up to the road */
	yardReach: number;
	/** From one pole to the next: on average, and the share of it that is more or less by chance */
	poleSpacing: number;
	poleJitter: number;
	/** How much higher or lower a pole is than the next, as a share */
	poleSize: number;
	/** Of a hundred poles so many have a transformer, as a share */
	transformers: number;
	/** Of the places where a town would have a lamp */
	lamps: number;
}

export const DefaultVillage: VillageRules = {
	steady: 60, shoulder: 0.5, yardReach: 8, poleSpacing: 34, poleJitter: 0.2, poleSize: 0.04, transformers: 0.12, lamps: 0.5
};

const Step = 5;
/** A place further than this from the edge of every road answers for itself */
const Beside = 12;

interface PlannedRoad {
	points: Point[];
	halfWidth: number;
	hint?: SettlementHint | null;
}

interface Stretch {
	a: Point;
	b: Point;
	half: number;
	settlement: Settlement;
}

/** 0 to 1, the same for the same place every time */
export function getLuck(x: number, z: number, salt: number): number {
	const value = Math.sin(Math.round(x * 2) * 12.9898 + Math.round(z * 2) * 78.233 + salt * 37.719) * 43758.5453;

	return value - Math.floor(value);
}

export default class StreetPlan {
	private readonly stretches: Grid<Stretch> = new Grid();
	/** What there is along the roads of the tile */
	public readonly kinds: ReadonlySet<Settlement>;
	private readonly only: Settlement | null;
	private readonly getPlace: (x: number, z: number, hint?: SettlementHint | null) => Settlement;

	/** @param size of the tile. `settlement` is asked in map units, `scale` of them to a meter */
	public constructor(roads: PlannedRoad[], settlement: SettlementMap, scale: number, size: number, {steady}: Pick<VillageRules, 'steady'>) {
		this.getPlace = (x, z, hint) => settlement.getAt(x * scale, z * scale, hint);

		const all: {pieces: Omit<Stretch, 'half'>[]; halfWidth: number}[] = [];

		for (const {points, halfWidth, hint} of roads) {
			const pieces: Omit<Stretch, 'half'>[] = [];

			for (let i = 1; i < points.length; i++) {
				const [[ax, az], [bx, bz]] = [points[i - 1], points[i]];
				const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / Step));

				for (let k = 0; k < count; k++) {
					const at = (t: number): Point => [ax + (bx - ax) * t / count, az + (bz - az) * t / count];

					pieces.push({a: at(k), b: at(k + 1), settlement: this.getPlace(...at(k + 0.5), hint)});
				}
			}

			StreetPlan.steady(pieces, steady, size);
			all.push({pieces, halfWidth});
		}

		this.kinds = new Set(all.flatMap(({pieces}) => pieces.map(piece => piece.settlement)));
		this.only = this.kinds.size === 1 ? [...this.kinds][0]! : null;

		// Nothing to look up in the middle of a city
		for (const {pieces, halfWidth} of this.kinds.size > 1 ? all : []) {
			pieces.forEach(piece => this.stretches.addAround({...piece, half: halfWidth}, [piece.a, piece.b], halfWidth + Beside));
		}
	}

	/** Not at the edge of the tile, where the next one would have to know how long it goes on */
	private static steady(pieces: Omit<Stretch, 'half'>[], least: number, size: number): void {
		const isInside = ([x, z]: Point): boolean => x > 0 && z > 0 && x < size && z < size;

		for (let from = 0, to = 0; from < pieces.length; from = to) {
			let length = 0;

			for (to = from; to < pieces.length && pieces[to].settlement === pieces[from].settlement; to++) {
				length += Math.hypot(pieces[to].b[0] - pieces[to].a[0], pieces[to].b[1] - pieces[to].a[1]);
			}

			const [before, after] = [pieces[from - 1]?.settlement, pieces[to]?.settlement];

			if (before && before === after && length < least && pieces.slice(from, to).every(({a, b}) => isInside(a) && isInside(b))) {
				pieces.slice(from, to).forEach(piece => piece.settlement = before);
			}
		}
	}

	/** By the nearest road, as all that stands beside it */
	public getAt(x: number, z: number): Settlement {
		if (this.only) {
			return this.only;
		}

		let [least, settlement]: [number, Settlement | null] = [Infinity, null];

		for (const {a, b, half, settlement: its} of this.stretches.find(x, z, x, z)) {
			const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
			const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
			const distance = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z) - half;

			if (distance < least) {
				[least, settlement] = [distance, its];
			}
		}

		return settlement ?? this.getPlace(x, z);
	}
}
