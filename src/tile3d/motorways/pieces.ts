import {getMotorwayRules, type MotorwayRules} from './rules.ts';

// The motorways in one tile and how much room there is beside them (#169). What lies further off than the tile, and how the carriageways go
// together, is up to `edges.ts`, where all tiles are

interface Point {x: number; y: number}
interface Line {
	nodes: Point[];
	osmReference?: {type: number; id: number};
	descriptor: {type?: string; pathType?: string; roadClass?: string; width?: number; lanesForward?: number; lanesBackward?: number};
}
interface Area {descriptor: {type?: string; buildingRoofOnly?: boolean; buildingMinHeight?: number}; rings: {nodes: Point[]}[]}

/** Numbers of a piece before its points, and of each point: x, z, room on the right, room on the left */
export const Head = 6;
export const PerPoint = 4;
export enum MotorwayFlags {
	Link = 1,
	Bridge = 2,
	/** Cut by the edge of the tile at its start, at its end */
	CutStart = 4,
	CutEnd = 8
}
/** Room where the edge lies on another road: it is open there */
export const Joined = -1;
/** A house this far over the ground stands on nobody's way */
const LeastHeadroom = 4.5;

const Sides = [1, -1];
/** Of a place, which of its sides another road lies on */
const isOpen = ([, , right, left]: number[]): string => `${right === Joined} ${left === Joined}`;
/** Map units */
const Cell = 40;
const getCell = (i: number, j: number): number => i * 0x4000000 + j;

/** A side of a house (`of`), or the middle of a road: half its width, and its level */
interface Wall {ax: number; ay: number; bx: number; by: number; of: Area | null; road: number; level: number}

/** Where the line goes through the tile, as shares of each stretch */
function *clip(nodes: Point[], size: number): Generator<{points: Point[]; isCutAtStart: boolean; isCutAtEnd: boolean}> {
	let points: Point[] = [];
	let isCutAtStart = false;
	const isOnEdge = ({x, y}: Point): boolean => Math.min(Math.abs(x), Math.abs(y), Math.abs(size - x), Math.abs(size - y)) < 0.05;

	for (let i = 1; i < nodes.length; i++) {
		const [a, b] = [nodes[i - 1], nodes[i]];
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		let [from, to] = [0, 1];

		for (const [p, q] of [[-dx, a.x], [dx, size - a.x], [-dy, a.y], [dy, size - a.y]]) {
			if (p === 0) {
				to = q < 0 ? -1 : to;
			} else if (p < 0) {
				from = Math.max(from, q / p);
			} else {
				to = Math.min(to, q / p);
			}
		}

		if (to <= from) {
			continue;
		}

		if (!points.length) {
			points.push({x: a.x + dx * from, y: a.y + dy * from});
			isCutAtStart = from > 0 || i === 1 && isOnEdge(a);
		}

		if (Math.hypot(dx, dy) * (to - from) > 0.01) {
			points.push({x: a.x + dx * to, y: a.y + dy * to});
		}

		if (to < 1) {
			yield {points, isCutAtStart, isCutAtEnd: true};
			points = [];
		}
	}

	yield {points, isCutAtStart, isCutAtEnd: isOnEdge(nodes[nodes.length - 1])};
}

const isInside = ({rings}: Area, x: number, y: number): boolean => {
	let inside = false;

	for (const {nodes} of rings) {
		for (let i = 0, j = nodes.length - 1; i < nodes.length; j = i++) {
			const [a, b] = [nodes[i], nodes[j]];

			if (a.y > y !== b.y > y && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) {
				inside = !inside;
			}
		}
	}

	return inside;
};

/**
 * One piece after the other: flags, half the width, lanes this way and against it, layer, number of points, then the points
 * @param isRaised whether a line goes over a bridge: what is on the ground is not in its way, nor is it in the way of that
 */
export default function getMotorwayPieces(
	polylines: Line[], bridges: Line[], areas: Area[], size: number, scale: number, options: MotorwayRules | undefined, isRaised: (line: Line) => boolean
): Float32Array {
	const rules = getMotorwayRules(options);
	const isMotorway = ({descriptor: {type, pathType, roadClass}}: Line): boolean =>
		type === 'path' && pathType === 'roadway' && (rules.main.includes(roadClass) || rules.links.includes(roadClass));
	const motorways = polylines.filter(line => isMotorway(line) && line.nodes.length > 1);

	if (!motorways.length) {
		return new Float32Array();
	}

	const layers = new Map(bridges.map(({osmReference, descriptor}) => [osmReference?.id, (descriptor as {bridgeLayer?: number}).bridgeLayer || 1]));
	const roads = polylines.filter(line => line.descriptor.type === 'path' && line.nodes.length > 1 && !isMotorway(line));
	const reach = (Math.max(rules.outerShoulder, rules.innerShoulder) + rules.room) * scale;
	/** The layer of its bridge, 0 on the ground: only what has the same is in its way */
	const levels = new Map([...motorways, ...roads].map(line => [line, isRaised(line) ? layers.get(line.osmReference?.id) ?? 1 : 0]));
	const cells = new Map<number, Wall[]>();
	const put = (wall: Wall, more: number): void => {
		for (let i = Math.floor((Math.min(wall.ax, wall.bx) - more) / Cell); i <= Math.floor((Math.max(wall.ax, wall.bx) + more) / Cell); i++) {
			for (let j = Math.floor((Math.min(wall.ay, wall.by) - more) / Cell); j <= Math.floor((Math.max(wall.ay, wall.by) + more) / Cell); j++) {
				const key = getCell(i, j);

				if (cells.has(key)) {
					cells.get(key).push(wall);
				} else {
					cells.set(key, [wall]);
				}
			}
		}
	};
	for (const area of areas) {
		const {type, buildingRoofOnly, buildingMinHeight} = area.descriptor;

		if ((type === 'building' || type === 'buildingPart') && !buildingRoofOnly && !(buildingMinHeight > LeastHeadroom)) {
			for (const {nodes} of area.rings) {
				nodes.forEach((b, i) => {
					const a = nodes[i - 1] ?? nodes[nodes.length - 1];

					put({ax: a.x, ay: a.y, bx: b.x, by: b.y, of: area, road: 0, level: 0}, 0);
				});
			}
		}
	}

	for (const line of roads) {
		const half = (line.descriptor.width || 2) / 2 * scale;

		line.nodes.slice(1).forEach((b, i) => {
			put({ax: line.nodes[i].x, ay: line.nodes[i].y, bx: b.x, by: b.y, of: null, road: half, level: levels.get(line)}, half);
		});
	}

	/**
	 * From a place on the edge of the road straight out: how far to the next house or road
	 * @param within meters along the road that this place stands for, to both sides
	 */
	const getRoom = (x: number, y: number, ux: number, uy: number, side: number, half: number, within: number, level: number): number => {
		const [ox, oy] = [-uy * side, ux * side];
		const [ex, ey] = [x + ox * half, y + oy * half];
		const near = new Set<Wall>();
		let room = reach;

		for (let i = Math.floor((ex - reach) / Cell); i <= Math.floor((ex + reach) / Cell); i++) {
			for (let j = Math.floor((ey - reach) / Cell); j <= Math.floor((ey + reach) / Cell); j++) {
				cells.get(getCell(i, j))?.forEach(wall => near.add(wall));
			}
		}

		for (const wall of near) {
			if (wall.of ? isInside(wall.of, x, y) : wall.level !== level) {
				continue;
			}

			// along the road and out from its edge
			const [au, bu] = [(wall.ax - ex) * ux + (wall.ay - ey) * uy, (wall.bx - ex) * ux + (wall.by - ey) * uy];
			const [av, bv] = [(wall.ax - ex) * ox + (wall.ay - ey) * oy, (wall.bx - ex) * ox + (wall.by - ey) * oy];

			if (!wall.of) {
				const length = (wall.bx - wall.ax) ** 2 + (wall.by - wall.ay) ** 2;
				const t = Math.min(1, Math.max(0, ((ex - wall.ax) * (wall.bx - wall.ax) + (ey - wall.ay) * (wall.by - wall.ay)) / (length || 1)));
				const away = Math.hypot(wall.ax + (wall.bx - wall.ax) * t - ex, wall.ay + (wall.by - wall.ay) * t - ey);

				if (away < wall.road) {
					return Joined;
				}

				// it meets the road somewhere else, and is not beside it here
				if (Math.min(av, bv) < -half * 2) {
					continue;
				}
			}

			const [low, high] = [Math.max(Math.min(au, bu), -within - wall.road), Math.min(Math.max(au, bu), within + wall.road)];

			if (low > high) {
				continue;
			}

			for (const u of [low, high]) {
				const v = bu === au ? Math.min(av, bv) : av + (bv - av) * (u - au) / (bu - au);

				// behind the edge: a house that stands in the road has no room in front of it, one across the road is none of this side
				if (v > -half) {
					room = Math.min(room, Math.max(0, v - wall.road));
				}
			}
		}

		return room;
	};

	const out: number[] = [];

	for (const line of motorways) {
		const {width, lanesForward = 1, lanesBackward = 1, roadClass} = line.descriptor;
		const half = (width || 6) / 2 * scale;
		const level = levels.get(line);
		const kind = (rules.links.includes(roadClass) ? MotorwayFlags.Link : 0) | (level ? MotorwayFlags.Bridge : 0);

		for (const {points, isCutAtStart, isCutAtEnd} of clip(line.nodes, size)) {
			if (points.length < 2) {
				continue;
			}

			const places: number[] = [];

			points.slice(1).forEach((b, i) => {
				const a = points[i];
				const length = Math.hypot(b.x - a.x, b.y - a.y);
				const count = Math.ceil(length / (rules.step * scale));
				const [ux, uy] = [(b.x - a.x) / length, (b.y - a.y) / length];
				const look = (t: number): number[] => {
					const [x, y] = [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t];

					return [x, y, ...Sides.map(side => getRoom(x, y, ux, uy, side, half, length / count / 2, level))];
				};
				let last = look(0);

				if (!i) {
					places.push(...last);
				}

				for (let j = 1; j <= count; j++) {
					const next = look(j / count);

					// where another road begins to one side, to a hand
					if (isOpen(last) !== isOpen(next)) {
						let [low, high, before, after] = [(j - 1) / count, j / count, last, next];

						while ((high - low) * length > 0.1 * scale) {
							const middle = look((low + high) / 2);

							if (isOpen(middle) === isOpen(last)) {
								[low, before] = [(low + high) / 2, middle];
							} else {
								[high, after] = [(low + high) / 2, middle];
							}
						}

						places.push(...before !== last ? before : [], ...after !== next ? after : []);
					}

					places.push(...next);
					last = next;
				}
			});

			out.push(
				kind | (isCutAtStart ? MotorwayFlags.CutStart : 0) | (isCutAtEnd ? MotorwayFlags.CutEnd : 0), half, lanesForward, lanesBackward,
				level, places.length / PerPoint, ...places
			);
		}
	}

	return new Float32Array(out);
}
