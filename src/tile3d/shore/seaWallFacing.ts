import type Coast from '../../earthworks/coast.ts';
import {TileSize} from '../tileGrid.ts';
import type {SeaWallOnTile, ShoreOnTile} from './coastSource.ts';

// Which walls keep the sea out, and which only stand along a quay (#119). What they stand on does not tell: the one at the mouth of a
// harbour is often on no breakwater of the map. So each place of a wall looks out to both sides: over the land it stands on, then over
// water, out of the harbour and far on. Nothing here knows of any place by name

type Point = [number, number];

/** Meters unless the name says otherwise. The numbers are a start, not measured */
export interface FacingRules {
	/** At most so much land lies between a wall and the water in front of it: the rocks and blocks at its foot */
	foreshore: number;
	/** The open sea begins no farther away than this, with the water of the harbour in between */
	reach: number;
	/** And goes on so far with nothing in the way */
	open: number;
	/** It looks out in these directions from straight across, degrees, and has to see the sea in so many of them */
	fan: number[];
	least: number;
	/** A breakwater that is only a line in the map is in the way from here on; nearer it is the foot of the wall itself */
	ownBarrier: number;
	/** So far to both sides along the wall the places count together, so that it does not change its height at every corner */
	along: number;
}

export const DefaultFacing: FacingRules = {
	foreshore: 50, reach: 100, open: 250, fan: [-45, -30, -15, 0, 15, 30, 45], least: 2, ownBarrier: 30, along: 30
};

/** Steps of a look: near the wall, and out on the sea. Meters */
const [NearStep, FarStep] = [2, 4];
/** Answers are kept on a grid as fine as this. Map units */
const Probe = 2;
/** A place on a wall is asked for so often, at places that are the same on the next tile: this divides the side of a tile */
export const Spacing = TileSize / 128;

/** The places of a line from a to b where it crosses the lines of a grid, as shares of its length. The same from all tiles that have it */
export function getMarks(a: Point, b: Point): number[] {
	const k = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 0 : 1;
	const [from, to] = [Math.min(a[k], b[k]), Math.max(a[k], b[k])];
	const marks: number[] = [];

	for (let i = Math.ceil(from / Spacing); i * Spacing <= to && to > from; i++) {
		marks.push((i * Spacing - a[k]) / (b[k] - a[k]));
	}

	return marks.sort((p, q) => p - q);
}

const isIn = (v: number, from: number): boolean => v >= from && v < from + TileSize;

const getSide = ([ax, az]: Point, [bx, bz]: Point, [x, z]: Point): number => (bx - ax) * (z - az) - (bz - az) * (x - ax);
const isCrossing = (a: Point, b: Point, c: Point, d: Point): boolean =>
	getSide(a, b, c) * getSide(a, b, d) < 0 && getSide(c, d, a) * getSide(c, d, b) < 0;

/** Tells how much of a wall around a place looks at the open sea, 0 to 1 */
export default class SeaWallFacing {
	private readonly water: Map<number, 0 | 1 | 2> = new Map();
	private readonly barriers: [Point, Point][];
	private readonly walls: Map<number, {at: Point; isOpen: () => boolean}[]> = new Map();

	/** @param shores of this tile and those around it */
	public constructor(
		private readonly coast: Coast | null, shores: ShoreOnTile[], private readonly scale: number, private readonly rules: FacingRules
	) {
		this.barriers = shores.flatMap(({barriers = []}) => barriers.flatMap(({line, outline}) => [
			...(line ? [line] : []), ...(outline ?? []).map(({points}) => points)
		])).flatMap(points => points.slice(1).map((point, i): [Point, Point] => [points[i], point]));

		for (const wall of shores.flatMap(({seaWalls = []}) => seaWalls)) {
			this.add(wall);
		}
	}

	private add({id, line, corner}: SeaWallOnTile): void {
		if (!this.walls.has(id)) {
			this.walls.set(id, []);
		}

		for (let i = 1; i < line.length; i++) {
			const [a, b] = [line[i - 1], line[i]];

			for (const t of getMarks(a, b)) {
				const at: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

				// what is beyond its tile comes with the next one
				if (isIn(at[0], corner[0]) && isIn(at[1], corner[1])) {
					let isOpen: boolean;

					this.walls.get(id).push({at, isOpen: () => isOpen ??= this.looksOut(at, Math.atan2(b[1] - a[1], b[0] - a[0]))});
				}
			}
		}
	}

	public getShare(id: number, [x, z]: Point): number {
		const near = (this.walls.get(id) ?? []).filter(({at}) => Math.hypot(at[0] - x, at[1] - z) <= this.rules.along * this.scale);

		return this.coast === null || near.length === 0 ? 0 : near.filter(({isOpen}) => isOpen()).length / near.length;
	}

	private looksOut(at: Point, along: number): boolean {
		return [Math.PI / 2, -Math.PI / 2].some(side => this.isOpenTo(at, along + side));
	}

	/** Whether the open sea is seen from a place at the water's edge, looking out that way. Radians */
	public isOpenTo(at: Point, angle: number): boolean {
		return this.rules.fan.filter(degrees => this.seesSea(at, angle + degrees * Math.PI / 180)).length >= this.rules.least;
	}

	private seesSea([x, z]: Point, angle: number): boolean {
		const {foreshore, reach, open, ownBarrier} = this.rules;
		const [dx, dz] = [Math.cos(angle) * this.scale, Math.sin(angle) * this.scale];
		let [isAfloat, begin] = [false, Infinity];

		for (let far = NearStep; far < begin + open; far += begin === Infinity ? NearStep : FarStep) {
			const ground = this.getGround(x + dx * far, z + dz * far);

			isAfloat ||= ground !== 0;

			if (isAfloat ? ground === 0 : far > foreshore) {
				return false;
			}

			if (begin === Infinity && ground === 2) {
				begin = far;
			}

			if (begin === Infinity && far > reach || begin !== Infinity && ground === 1) {
				return false;
			}
		}

		const [from, to] = [ownBarrier, begin + open].map((far): Point => [x + dx * far, z + dz * far]);

		return !this.barriers.some(([a, b]) => isCrossing(from, to, a, b));
	}

	/** 0 land, 1 the water of a harbour, 2 other water */
	public getGround(x: number, z: number): 0 | 1 | 2 {
		const [i, j] = [Math.round(x / Probe), Math.round(z / Probe)];
		const key = i * 100000 + j;
		let ground = this.water.get(key);

		if (ground === undefined) {
			const [px, pz] = [i * Probe, j * Probe];

			ground = !this.coast.isWater(px, pz) ? 0 : this.coast.isInBasin(px, pz) ? 1 : 2;
			this.water.set(key, ground);
		}

		return ground;
	}
}
