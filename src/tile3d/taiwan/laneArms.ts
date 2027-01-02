import type {Arm, Point} from './roadNetwork.ts';

/** What the lanes of a road are, seen from a node it leads away from: shared by laneGraph.ts and ramps.ts */

export const getDistance = ([ax, az]: Point, [bx, bz]: Point): number => Math.hypot(bx - ax, bz - az);
export const getLanesIn = ({road, sense}: Arm): number => sense === 1 ? road.lanesBackward : road.lanesForward;
export const getLanesOut = ({road, sense}: Arm): number => sense === 1 ? road.lanesForward : road.lanesBackward;
export const getReverse = (arm: Arm): Arm => arm.to.arms.find(other => other.to === arm.node);

/** How far to the right of the middle of the road lane `i` of `own` is, for who drives on it */
export const getSide = (halfWidth: number, own: number, other: number, i: number): number => halfWidth * (2 * (other + i + 0.5) / (own + other) - 1);

/** The other arm of a node where the road just goes on, the same as before */
export function getSame(back: Arm): Arm | null {
	const {node, road} = back;

	if (node.arms.length !== 2) {
		return null;
	}

	const on = node.arms[0] === back ? node.arms[1] : node.arms[0];

	return on.rank === back.rank && Math.abs(on.road.halfWidth - road.halfWidth) < 0.01 &&
		getLanesOut(on) === getLanesIn(back) && getLanesIn(on) === getLanesOut(back) ? on : null;
}

/** Without points that lie on each other */
export function clean(line: Point[]): Point[] {
	const [first, ...rest] = line;
	const last = rest.pop();
	const kept = [first];

	for (const point of rest) {
		if (getDistance(point, kept[kept.length - 1]) > 0.1 && getDistance(point, last) > 0.1) {
			kept.push(point);
		}
	}

	return [...kept, last];
}

/** Which lanes go on into which, when a road goes on: side by side, with as few meters to the side as can be. Pairs of indices, one to one */
export function matchLanes(from: number[], to: number[]): [number, number][] {
	const few = Math.min(from.length, to.length);
	const shifts = Array.from({length: Math.max(from.length, to.length) - few + 1}, (_, shift) => shift);
	const getPairs = (shift: number): [number, number][] => Array.from({length: few}, (_, i) => from.length > to.length ? [i + shift, i] : [i, i + shift]);
	const getCost = (shift: number): number => getPairs(shift).reduce((sum, [i, j]) => sum + Math.abs(from[i] - to[j]), 0);

	return getPairs(shifts.reduce((best, shift) => getCost(shift) < getCost(best) - 1e-6 ? shift : best));
}
