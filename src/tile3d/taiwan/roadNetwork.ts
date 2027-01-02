/**
 * The hard-paved roads of a tile as nodes and arms, and how much of each arm belongs to the junction it leads into (issue #197).
 * At-grade junctions share a point in the map tiles; roads that cross without one are on different levels.
 * All sizes are in meters; points are [north, east].
 */

export type Point = [number, number];

/** 3: the big roads, 2: streets and lanes, 1: driveways and parking, 0: motorways, which join nothing here */
export type RoadRank = 0 | 1 | 2 | 3;

export interface NetworkRoad {
	points: Point[];
	halfWidth: number;
	/** The `highway` value */
	roadClass: string;
	/** Lanes along the points, and against them */
	lanesForward: number;
	lanesBackward: number;
}

export interface Arm {
	node: RoadNode;
	to: RoadNode;
	road: NetworkRoad;
	rank: RoadRank;
	/** 1: leads along the points of its road, -1: against them */
	sense: 1 | -1;
	/** Unit direction away from the node */
	dx: number;
	dz: number;
	/** Meters from the node to where this road has left all the others */
	near: number;
}

export interface RoadNode {
	x: number;
	z: number;
	arms: Arm[];
	/** The highest rank here */
	rank: RoadRank;
	hasSignals: boolean;
	/** No road just goes on through here: the paint of all of them stops */
	isFull: boolean;
	/** Traffic parts or joins here without stopping. Only in a network with motorways (ramps.ts) */
	isFree: boolean;
}

const Ranks: Record<string, RoadRank> = {
	trunk: 3, primary: 3, secondary: 3, tertiary: 3,
	trunk_link: 3, primary_link: 3, secondary_link: 3, tertiary_link: 3,
	unclassified: 2, residential: 2, living_street: 2, busway: 2,
	service: 1
};
const Motorway = /^motorway(_link)?$/;
/** Ways on that bend less than about 60 degrees are driven without stopping */
const FreeTurn = 0.5;
/** Where two roads part at a small angle they stay together for long: no longer than this counts as the junction */
const MaxNear = 30;
/** Signals are drawn on the junction or at the stop lines before it */
const SignalReach = 28;
/** Roads that go on this straight are one road */
const StraightTurn = -0.8;

export const getRank = (roadClass: string): RoadRank => Ranks[roadClass] ?? 0;

export const isMotorway = (roadClass: string): boolean => Motorway.test(roadClass);

export const canEnter = ({road, sense}: Arm): boolean => (sense === 1 ? road.lanesBackward : road.lanesForward) > 0;
export const canLeave = ({road, sense}: Arm): boolean => (sense === 1 ? road.lanesForward : road.lanesBackward) > 0;

/** Meters along a road before its edge is clear of another one that leaves at the angle with this cosine */
function getOverlap(half: number, otherHalf: number, cosine: number): number {
	const sine = Math.sqrt(Math.max(0, 1 - cosine * cosine));

	// The other one goes on straight, or nearly
	if (cosine < -0.95) {
		return 0;
	}

	return Math.min(MaxNear, Math.max(0, (otherHalf + half * cosine) / Math.max(0.05, sine)));
}

/** @param hasMotorways with them and their ramps. Nothing is painted from that: only the lanes are made of it */
export default function getRoadNetwork(roads: NetworkRoad[], signals: Point[], hasMotorways: boolean = false): RoadNode[] {
	const getRankHere = (roadClass: string): RoadRank => hasMotorways && isMotorway(roadClass) ? 3 : getRank(roadClass);
	const nodes = new Map<string, RoadNode>();
	const getNode = ([x, z]: Point): RoadNode => {
		const key = `${Math.round(x * 10)},${Math.round(z * 10)}`;

		if (!nodes.has(key)) {
			nodes.set(key, {x, z, arms: [], rank: 0, hasSignals: false, isFull: false, isFree: false});
		}

		return nodes.get(key);
	};
	const addArm = (node: RoadNode, to: RoadNode, road: NetworkRoad, sense: 1 | -1): void => {
		const length = Math.hypot(to.x - node.x, to.z - node.z);

		node.arms.push({
			node, to, road, sense, rank: getRankHere(road.roadClass),
			dx: (to.x - node.x) / length, dz: (to.z - node.z) / length, near: 0
		});
	};

	for (const road of roads) {
		if (getRankHere(road.roadClass) === 0) {
			continue;
		}

		for (let i = 1; i < road.points.length; i++) {
			const [a, b] = [getNode(road.points[i - 1]), getNode(road.points[i])];

			// The same piece twice (two ways drawn over each other) is one
			if (a !== b && !a.arms.some(arm => arm.to === b)) {
				addArm(a, b, road, 1);
				addArm(b, a, road, -1);
			}
		}
	}

	const all = Array.from(nodes.values());

	if (hasMotorways) {
		all.push(...all.flatMap(node => partFromMotorway(node) ?? []));
	}

	for (const node of all) {
		node.rank = <RoadRank>Math.max(...node.arms.map(arm => arm.rank));

		if (hasMotorways && isFreeFlow(node, signals)) {
			node.isFree = true;
			continue;
		}

		if (node.arms.length < 3) {
			continue;
		}

		for (const arm of node.arms) {
			arm.near = Math.max(...node.arms.filter(other => other !== arm).map(other => getOverlap(
				arm.road.halfWidth, other.road.halfWidth, arm.dx * other.dx + arm.dz * other.dz
			)));
		}

		const top = node.arms.filter(arm => arm.rank === node.rank);

		node.hasSignals = signals.some(([x, z]) => Math.hypot(x - node.x, z - node.z) < SignalReach);
		node.isFull = node.rank > 1 && (
			top.length !== 2 || top[0].dx * top[1].dx + top[0].dz * top[1].dz > StraightTurn ||
			node.hasSignals && node.arms.filter(arm => arm.rank > 1).length > 2
		);
	}

	return all;
}

/** Nobody turns off a motorway into a track, or stops on it for one: what is drawn across it on the map is a road of its own. That one, or null */
function partFromMotorway(node: RoadNode): RoadNode | null {
	const main = node.arms.filter(({road}) => road.roadClass === 'motorway');
	const isSide = ({road, rank}: Arm): boolean => !isMotorway(road.roadClass) && (rank === 1 || road.lanesForward > 0 && road.lanesBackward > 0);
	const side = node.arms.filter(isSide);

	if (side.length === 0 || !main.some(canEnter) || !main.some(canLeave)) {
		return null;
	}

	const own: RoadNode = {...node, arms: side};

	node.arms = node.arms.filter(arm => !isSide(arm));

	for (const arm of side) {
		arm.to.arms.find(back => back.to === node && back.road === arm.road).to = own;
		arm.node = own;
	}

	return own;
}

/** Only one-way roads that go on in nearly the same direction, one of them a motorway or a ramp */
function isFreeFlow({x, z, arms}: RoadNode, signals: Point[]): boolean {
	const [ins, outs] = [arms.filter(canEnter), arms.filter(canLeave)];

	if (!arms.some(({road}) => isMotorway(road.roadClass)) || ins.length === 0 || outs.length === 0 || ins.length + outs.length > arms.length) {
		return false;
	}

	if (arms.length === 2 && ins[0].road.halfWidth === outs[0].road.halfWidth && getLanes(ins[0]) === getLanes(outs[0])) {
		return false;
	}

	// The lights beside a motorway are those of the road below it
	return ins.every(from => outs.every(to => -(from.dx * to.dx + from.dz * to.dz) > FreeTurn)) &&
		(arms.every(({road}) => isMotorway(road.roadClass)) || !signals.some(([sx, sz]) => Math.hypot(sx - x, sz - z) < SignalReach));
}

const getLanes = ({road}: Arm): number => road.lanesForward + road.lanesBackward;

/** The way on after an arm: past a bend, and where the road goes on through a junction as if there were none */
function getOnward({node, to, rank}: Arm, isPastMouths: boolean): Arm {
	if (to.isFree) {
		return null;
	}

	if (to.arms.length === 2 || isPastMouths && !to.isFull && rank === to.rank) {
		return to.arms.find(other => other.to !== node && (to.arms.length === 2 || other.rank === rank));
	}

	return null;
}

/** The middle of the road from `from` to `to` meters along an arm, on through bends and past side streets; shorter where the next junction comes first */
export function getArmPath(arm: Arm, from: number, to: number): Point[] {
	const path: Point[] = [];
	let done = 0;
	let current = arm;

	for (;;) {
		const {node, to: next, dx, dz} = current;
		const length = Math.hypot(next.x - node.x, next.z - node.z);
		const at = (distance: number): Point => [node.x + dx * (distance - done), node.z + dz * (distance - done)];

		if (from < done + length && path.length === 0) {
			path.push(at(from));
		}

		if (to <= done + length) {
			path.push(at(to));
			return path;
		}

		done += length;

		if (path.length > 0) {
			path.push([next.x, next.z]);
		}

		const onward = getOnward(current, true);

		if (!onward || done > 200) {
			return path;
		}

		current = onward;
	}
}

/** The next junction or end of the road along an arm, and how far it is. Null further away than `limit` */
export function getNextNode(arm: Arm, limit: number, isPastMouths: boolean = false): {node: RoadNode; arm: Arm; distance: number} {
	let current = arm;
	let distance = 0;

	for (;;) {
		distance += Math.hypot(current.to.x - current.node.x, current.to.z - current.node.z);

		if (distance > limit) {
			return null;
		}

		const next = current.to;
		const onward = getOnward(current, isPastMouths);

		if (!onward) {
			return {node: next, arm: next.arms.find(back => back.to === current.node), distance};
		}

		current = onward;
	}
}
