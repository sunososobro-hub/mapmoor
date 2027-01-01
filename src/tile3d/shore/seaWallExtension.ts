import type Coast from '../../earthworks/coast.ts';
import {TileSize} from '../tileGrid.ts';
import type {ShoreOnTile} from './coastSource.ts';
import type SeaWallFacing from './seaWallFacing.ts';

// Where the map's wall against the sea ends at the water's edge on a narrow mole, and the mole goes on, the wall goes on with it (#119).
// That is a guess: nobody drew it. So it is a switch of its own, it stops wherever one of its reasons does, and where no end is found in
// reach there is none at all

type Point = [number, number];

/** Meters. A start, not measured */
export interface ExtensionRules {
	/** The wall of the map ends so near to the water's edge */
	touch: number;
	/** A mole is as wide as this, [at least, at most], from the sea to the water of the harbour. Less is a seam in the map, often in the mouth */
	mole: [number, number];
	/** It may be wider for so long along the sea: where a jetty or a quay leaves it on the inside */
	wider: number;
	/** Shorter ones are not built, and one that would be longer is not either */
	shortest: number;
	longest: number;
}

export const DefaultExtension: ExtensionRules = {touch: 6, mole: [5, 50], wider: 25, shortest: 15, longest: 300};

/** A step across the mole. Meters */
const Step = 1;

interface Edge {
	a: Point;
	b: Point;
}

const getKey = ([x, z]: Point): string => `${Math.round(x * 20)} ${Math.round(z * 20)}`;
const getSide = ([ax, az]: Point, [bx, bz]: Point, [x, z]: Point): number => (bx - ax) * (z - az) - (bz - az) * (x - ax);
const isCrossing = (a: Point, b: Point, c: Point, d: Point): boolean =>
	getSide(a, b, c) * getSide(a, b, d) < 0 && getSide(c, d, a) * getSide(c, d, b) < 0;

function getNearest({a, b}: Edge, [x, z]: Point): {at: Point; distance: number} {
	const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
	const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
	const at: Point = [a[0] + dx * t, a[1] + dz * t];

	return {at, distance: Math.hypot(at[0] - x, at[1] - z)};
}

/**
 * @param shores of this tile and those around it
 * @param inset so far from the water's edge the middle of the new wall is. Meters
 * @returns the lines of the new walls, whole, also where they are beyond the tile
 */
export default function extendSeaWalls(
	shores: ShoreOnTile[], coast: Coast, looks: SeaWallFacing, scale: number, inset: number, rules: Partial<ExtensionRules>
): Point[][] {
	const {touch, mole, wider, shortest, longest} = {...DefaultExtension, ...rules};
	const walls = shores.flatMap(({seaWalls = []}) => seaWalls);
	const segments = walls.flatMap(({line}) => line.slice(1).map((b, i): Edge => ({a: line[i], b})));
	const edges: readonly Edge[] = coast.getEdges();
	const ends = new Map<string, Edge[]>();

	for (const edge of edges) {
		for (const key of [getKey(edge.a), getKey(edge.b)]) {
			ends.set(key, [...(ends.get(key) ?? []), edge]);
		}
	}

	/** Which way the water is from an edge, and is there a mole behind; null where no wall belongs: no open sea in front, or a wall already */
	const look = ({a, b}: Edge): {out: Point; isMole: boolean} | null => {
		const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
		const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
		let out: Point = [-(b[1] - a[1]) / length, (b[0] - a[0]) / length];

		if (!coast.isWater(middle[0] + out[0] * 0.2 * scale, middle[1] + out[1] * 0.2 * scale)) {
			out = [-out[0], -out[1]];
		}

		if (!looks.isOpenTo(middle, Math.atan2(out[1], out[0]))) {
			return null;
		}

		const behind = (far: number): Point => [middle[0] - out[0] * far * scale, middle[1] - out[1] * far * scale];
		// what is asked lies on a grid of two units: nearer than this it may still be the sea
		let width = 2 * Step;

		while (width <= mole[1] && looks.getGround(...behind(width)) === 0) {
			width += Step;
		}

		if (width < mole[0] || segments.some(wall => isCrossing(middle, behind(width), wall.a, wall.b))) {
			return null;
		}

		return {out, isMole: width <= mole[1] && looks.getGround(...behind(width)) === 1};
	};

	return walls.flatMap(({line, corner}) => [line[0], line[line.length - 1]].flatMap((end): Point[][] => {
		// cut off at the edge of its tile: no end of the map's line
		if (!end.every((v, k) => v > corner[k] && v < corner[k] + TileSize)) {
			return [];
		}

		const [start] = edges.map(edge => ({edge, ...getNearest(edge, end)})).filter(({distance}) => distance <= touch * scale)
			.sort((p, q) => p.distance - q.distance);

		return start ? (['a', 'b'] as const).flatMap((side): Point[][] => {
			const points: Point[] = [end];
			let [edge, to] = [start.edge, start.edge[side]];
			let length = Math.hypot(to[0] - end[0], to[1] - end[1]);
			// up to the last place with a mole behind it
			let [count, sure, unsure] = [0, 0, 0];
			const inward = (at: Point, [nx, nz]: Point): Point => [at[0] - nx * inset * scale, at[1] - nz * inset * scale];

			for (let here = look(edge); here !== null && length <= longest * scale;) {
				const next = (ends.get(getKey(to)) ?? []).find(one => one !== edge);
				const ahead = next ? look(next) : null;
				const square = ahead ? (here.out[0] + ahead.out[0]) ** 2 + (here.out[1] + ahead.out[1]) ** 2 : 0;

				// halfway around a corner, as far from both edges
				points.push(inward(to, ahead && square > 0.5 ?
					[(here.out[0] + ahead.out[0]) * 2 / square, (here.out[1] + ahead.out[1]) * 2 / square] : here.out));

				if (here.isMole) {
					[count, sure] = [points.length, length];
				}

				if (!next) {
					break;
				}

				const from = to;

				edge = next;
				to = getKey(next.a) === getKey(from) ? next.b : next.a;

				const more = Math.hypot(to[0] - from[0], to[1] - from[1]);

				length += more;
				unsure = ahead?.isMole ? 0 : unsure + more;
				here = unsure > wider * scale ? null : ahead;
			}

			return sure >= shortest * scale && length <= longest * scale ? [points.slice(0, count)] : [];
		}) : [];
	}));
}
