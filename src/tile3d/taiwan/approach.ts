import type {CrossingPlan, FreeCrossing} from './mappedCrossings.ts';
import {Arm, canEnter, canLeave, getArmPath, getNextNode, Point, RoadNode} from './roadNetwork.ts';

/**
 * How traffic comes to a junction: where it stops, and which lane may go where. The paint on the road (junctionPaint.ts) and the lanes
 * cars drive on (laneGraph.ts) both ask here, so that the two always agree. All sizes are in meters.
 */

export interface Exits {
	left: boolean;
	ahead: boolean;
	right: boolean;
}

export type Turn = keyof Exits;

/** An arm with a crossing for people and, where traffic comes in, a stop line. Distances further on are from `start` */
export interface Approach {
	/** From the node to the crossing */
	start: number;
	/** What the crossing and the stop line take */
	length: number;
	/** `side` grows to the right of who drives towards the junction, from the middle of the road */
	at(along: number, side: number): Point;
	incoming: number;
	outgoing: number;
	/** Where the lanes towards the junction begin, as a `side` */
	inner: number;
	laneWidth: number;
	/** The middle of the stop line; null where nobody comes in */
	stop: number | null;
	/** The far end of the box in which scooters wait before the cars; null without one */
	rear: number | null;
	/** Where the arrows begin, that is the ends of their shafts; null without arrows */
	arrows: number | null;
	/** False where the map says that the crossing is not there: only the stop line is */
	hasBars: boolean;
	/** How far the bars move on along the road for each meter of `side`: people do not always cross straight over (#172). Else 0 */
	lean: number;
}

export const BarLength = 3;
/** From the edge of the crossing road to the bars. More where the corners are wide */
const BigSetback = 3;
const SmallSetback = 1;
export const StopWidth = 0.4;
/** From the bars to the middle of the stop line */
const StopGap = 1.2;
const BoxDepth = 3.5;
export const BoxRearLine = 0.2;
export const ArrowLength = 5;
const ArrowGap = 6;
/** Without bars the lane lines stop this far before the junction */
const PlainGap: Record<number, number> = {3: 4, 2: 2};
/** Further from the node than this the road is no longer an approach but lies beside another one */
export const MaxNear = 24;
const MaxBend = 0.35;
/** Two junctions with less than this between them are one: no room for a stop line */
export const MinLink = 18;
/** Of a short road between two junctions, what the other one needs */
const FarSide = 8;

const Straight = 0.77;

/** Junctions with no room between them, as one crossing */
export function getCrossing(start: RoadNode, known: Map<RoadNode, Set<RoadNode>>): Set<RoadNode> {
	if (known.has(start)) {
		return known.get(start);
	}

	const crossing = new Set([start]);

	// Grows while it is read
	for (const node of crossing) {
		known.set(node, crossing);

		for (const arm of node.arms) {
			const next = arm.rank > 1 ? getNextNode(arm, 80, true) : null;

			if (next && isShortLink(arm, next)) {
				crossing.add(next.node);
			}
		}
	}

	return crossing;
}

/** Between two junctions, both of which stop the paint, with no room for a stop line */
export function isShortLink(arm: Arm, next = getNextNode(arm, 80, true)): boolean {
	return !!next && arm.node.isFull && next.node.isFull && next.distance - arm.near - (next.arm?.near ?? 0) < MinLink;
}

/** Which way it is from one arm to another, for who comes in on the first. Null almost back to where he came from */
export function getTurn(arm: Arm, other: Arm): Turn | null {
	const [hx, hz] = [-arm.dx, -arm.dz];
	const along = other.dx * hx + other.dz * hz;

	if (along > Straight) {
		return 'ahead';
	}

	return along <= -Straight ? null : other.dx * -hz + other.dz * hx > 0 ? 'right' : 'left';
}

/** The ways the arrows tell of: streets, not driveways, and none into a road that only leads here */
export function getExits(arm: Arm, crossing: Iterable<RoadNode>): Exits {
	const exits: Exits = {left: false, ahead: false, right: false};

	for (const node of crossing) {
		for (const other of node.arms) {
			if (other === arm || other.rank < 2 || !canLeave(other) || isShortLink(other)) {
				continue;
			}

			const turn = getTurn(arm, other);

			if (turn) {
				exits[turn] = true;
			}
		}
	}

	return exits;
}

/** What the lanes of an approach, from the left, are for: the outer ones turn, the ones between go on */
export function getLaneExits(lanes: number, {left, ahead, right}: Exits): Exits[] {
	return Array.from({length: lanes}, (_, i) => {
		const turnsLeft = left && i === 0;
		const turnsRight = right && i === lanes - 1;

		return {
			left: turnsLeft,
			right: turnsRight,
			// With three lanes or more the left one is for turning alone
			ahead: ahead && !(turnsLeft && lanes > 2) || !turnsLeft && !turnsRight
		};
	});
}

function getBendAway([x, z]: Point, [ax, az]: Point, [bx, bz]: Point): number {
	return Math.abs((x - ax) * (bz - az) - (z - az) * (bx - ax)) / (Math.hypot(bx - ax, bz - az) || 1);
}

const countBigArms = ({arms}: RoadNode): number => arms.filter(({rank}) => rank === 3).length;

/** From the node to where the lane lines begin on an arm without a crossing */
export const getPlainEnd = (arm: Arm): number => arm.near + PlainGap[Math.min(arm.rank, countBigArms(arm.node) > 2 ? 3 : 2)];

/** Whether traffic comes to a junction on this arm, and does not just go on through it */
export const isEntry = (arm: Arm): boolean =>
	arm.node.arms.length > 2 && arm.rank > 1 && (arm.node.isFull || arm.rank !== arm.node.rank) && !isShortLink(arm);

/** Of such an arm: whether it has a crossing where the map does not say */
export const hasCrossingByRule = ({node, rank, near}: Arm): boolean =>
	near < MaxNear && (node.hasSignals || node.rank === 3 && (rank < 3 || countBigArms(node) > 2));

/** How far along the road the bars go, all of them together */
export const getBarsLength = (halfWidth: number, lean: number): number => BarLength + 2 * halfWidth * Math.abs(lean);

/**
 * Null for an arm without a crossing for people, also where it does not fit
 * @param plan where the map has crossings; without it all are made up by rule
 */
export function getApproach(arm: Arm, plan: CrossingPlan | null = null): Approach | null {
	const {road, node} = arm;
	const bigArms = countBigArms(node);
	const mapped = plan?.arms.get(arm);

<<<<<<< HEAD
	if (!isEntry(arm) || plan?.inner.has(arm) || !mapped && !hasCrossingByRule(arm)) {
=======
	if (
		node.isFree || node.arms.length < 3 || arm.rank < 2 || !node.isFull && arm.rank === node.rank || isShortLink(arm) ||
		arm.near >= MaxNear || !(node.hasSignals || node.rank === 3 && (arm.rank < 3 || bigArms > 2))
	) {
>>>>>>> origin/main
		return null;
	}

	if (mapped) {
		return getMappedApproach(arm, mapped.distance, mapped.lean);
	}

	const setback = bigArms > 2 && arm.rank === 3 ? BigSetback : SmallSetback;
	const next = getNextNode(arm, 120);
	const hasStop = canEnter(arm);
	const room = next ? next.distance - (next.arm?.near ?? 0) - 2 : 120;
	const length = BarLength + (hasStop ? StopGap + StopWidth / 2 : 0.3);
	let start = arm.near + setback;
	let line: Point[] = null;

	// Past a bend right at the junction
	for (; !line && start < arm.near + setback + 6; start += 1) {
		const path = start + length < room ? getArmPath(arm, start, start + length) : [];

		if (path.length > 1 && path.every(point => getBendAway(point, path[0], path[path.length - 1]) < MaxBend)) {
			line = path;
			break;
		}
	}

	if (!line) {
		return null;
	}

	return addLines(arm, room, {...layLanes(arm, start, length, line), stop: hasStop ? BarLength + StopGap : null, hasBars: !plan?.bare.has(arm)});
}

/** What of an approach does not depend on the lines across it. `line`: of the road, from the crossing on */
function layLanes({road, sense}: Pick<Arm, 'road' | 'sense'>, start: number, length: number, line: Point[]): Approach {
	const [incoming, outgoing] = sense === 1 ? [road.lanesBackward, road.lanesForward] : [road.lanesForward, road.lanesBackward];
	const [[ax, az], [bx, bz]] = [line[0], line[line.length - 1]];
	const reach = Math.hypot(bx - ax, bz - az);
	const [dx, dz] = [(bx - ax) / reach, (bz - az) / reach];
	const half = road.halfWidth;

	return {
		start, length, incoming, outgoing,
		at: (along: number, side: number): Point => [ax + dx * along + dz * side, az + dz * along - dx * side],
		inner: half - half * 2 * incoming / (incoming + outgoing),
		laneWidth: half * 2 / (incoming + outgoing),
		stop: null,
		rear: null,
		arrows: null,
		hasBars: true,
		lean: 0
	};
}

/** The box for scooters and the arrows, where there is room for them */
function addLines(arm: Arm, room: number, approach: Approach): Approach {
	const {start, at} = approach;

	if (approach.stop !== null && arm.rank === 3 && approach.incoming > 1) {
		const canFit = (end: number): boolean => {
			const path = start + end < room - FarSide ? getArmPath(arm, start, start + end) : [];

			return path.length > 1 && path.every(point => getBendAway(point, at(0, 0), at(10, 0)) < MaxBend);
		};

		if (arm.node.hasSignals && canFit(approach.stop + BoxDepth + 1)) {
			approach.rear = approach.stop + BoxDepth;
		}

		const tail = (approach.rear === null ? approach.stop + StopWidth / 2 : approach.rear + BoxRearLine / 2) + ArrowGap + ArrowLength;

		if (canFit(tail)) {
			approach.arrows = tail;
		}
	}

	return approach;
}

/** With the crossing where the map has it. It never lies on the road that crosses */
function getMappedApproach(arm: Arm, distance: number, wantedLean: number): Approach | null {
	const half = arm.road.halfWidth;
	// As much aslant as there is room for
	const most = Math.max(0, distance - BarLength / 2 - arm.near) / half;
	const lean = Math.sign(wantedLean) * Math.min(Math.abs(wantedLean), most);
	const bars = getBarsLength(half, lean);
	const start = Math.max(arm.near, distance - bars / 2);
	const getRoom = (isPastMouths: boolean): number => {
		const next = getNextNode(arm, 120, isPastMouths);

		return next ? next.distance - (next.arm?.near ?? 0) : 120;
	};
	const [room, roomToMouth] = [getRoom(true), getRoom(false)];
	const withStop = bars + StopGap + StopWidth / 2;
	const hasStop = canEnter(arm) && start + withStop < room;
	const line = getArmPath(arm, start, start + bars);

	// A side street may join between the junction and the crossing
	return line.length < 2 ? null : addLines(arm, (roomToMouth > start + bars ? roomToMouth : room) - 2, {
		...layLanes(arm, start, hasStop ? withStop : bars + 0.3, line), stop: hasStop ? bars + StopGap : null, lean
	});
}

/** A crossing away from junctions, as the traffic from both sides comes to it. The bars are in the first */
export function getFreeApproaches({x, z, arm: {road, sense}, dx, dz, lean, hasStops}: FreeCrossing): [Approach, Approach] {
	const bars = getBarsLength(road.halfWidth, lean);

	return <[Approach, Approach]>[1, -1].map(way => {
		const [ux, uz] = [dx * way, dz * way];
		const line: Point[] = [[x - ux * bars / 2, z - uz * bars / 2], [x + ux * bars / 2, z + uz * bars / 2]];
		const lanes = layLanes({road, sense: <1 | -1>(sense * way)}, 0, 0, line);
		const hasStop = hasStops && lanes.incoming > 0;

		return {...lanes, length: bars + (hasStop ? StopGap + StopWidth / 2 : 0.3), stop: hasStop ? bars + StopGap : null, hasBars: way === 1, lean};
	});
}
