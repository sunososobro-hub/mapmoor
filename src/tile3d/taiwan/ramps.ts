import {clean, getDistance, getLanesIn, getLanesOut, getReverse, getSame, getSide, matchLanes} from './laneArms.ts';
import {Arm, canEnter, canLeave, isMotorway, Point, RoadNode} from './roadNetwork.ts';

/**
 * Where motorways and their ramps part and join (mapmoor#168). Nobody stops there, and the roads lie on each other for long: a ramp is
 * drawn from the middle of the motorway. So the ways through such a place go on until the roads have left each other, and places with no
 * room for that between them are one. Which lane leads where is said for each node, and followed from node to node.
 *
 * As everywhere here traffic is on the right; all sizes are in meters, points are [north, east].
 */

export interface RampSettings {
	/** Roads that part are followed this far, until nothing of the one lies on the other. Has to be seen from the tiles on both sides */
	reach: number;
	/** So much of them may still lie on each other: what both keep free of cars */
	overlap: number;
}

/** Places that are one, and the pieces of road between them */
export interface FreeGroup {
	nodes: Set<RoadNode>;
	inner: Set<Arm>;
}

/** A way through: from a lane of `from` to one of `to`, both of which lead away from the group */
export interface FreeWay {
	from: Arm;
	fromLane: number;
	to: Arm;
	toLane: number;
	/** The pieces of road between, the way they are driven, and the lane on each */
	inner: {arm: Arm; lane: number}[];
	givesWay: boolean;
	leaves: boolean;
}

/** What is next to the node of both roads at least: room to go round the bend that the map has there */
const LeastTrim = 12;
/** Where only the lanes change: meters of road to both sides for each meter to the side, within these limits */
const ShiftRate = 10;
const MostShift = 40;
/** A lane between two groups is no shorter; those with less are one */
const LeastLane = 8;
/** Of two roads that begin at a node, the one that is further right here is the right one */
const SideReach = 30;
/** Between the places at which a way is worked out, and how much of it to both sides is taken together */
const Step = 2;
const Smooth = 12;
/** The map has corners where the road has none: a way is one even sweep where that is no further from the line along the map than this */
const MostOff = 1.2;
/** A way keeps the points that are further than this from the line between the others */
const Flat = 0.04;

interface Segment {
	a: Point;
	b: Point;
	half: number;
}

/** A piece of road between two places where something changes */
interface Chain {
	arms: Arm[];
	points: Point[];
	length: number;
}

function getChain(start: Arm): Chain {
	const arms = [start];
	const points: Point[] = [[start.node.x, start.node.z]];
	let length = 0;

	for (let arm = start; ;) {
		const next: Point = [arm.to.x, arm.to.z];

		length += getDistance(points[points.length - 1], next);
		points.push(next);

		const on = arm.to.isFree ? null : getSame(getReverse(arm));

		// Not round and round
		if (!on || on.node === start.node) {
			return {arms, points, length};
		}

		arm = on;
		arms.push(arm);
	}
}

function getPlace(points: Point[], distance: number): Point {
	let left = distance;

	for (let i = 1; i < points.length; i++) {
		const length = getDistance(points[i - 1], points[i]);

		if (left <= length || i === points.length - 1) {
			const t = length > 0 ? Math.min(1, left / length) : 0;

			return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
		}

		left -= length;
	}

	return points[0];
}

/** Between a place and the nearest edge of the roads */
const getClearance = ([x, z]: Point, others: Segment[]): number => others.reduce((least, {a: [ax, az], b: [bx, bz], half}) => {
	const [dx, dz] = [bx - ax, bz - az];
	const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

	return Math.min(least, Math.hypot(ax + dx * t - x, az + dz * t - z) - half);
}, Infinity);

/** What can be driven to from some arms, or from where they can be reached, no further than `reach` */
function follow(starts: Arm[], isForward: boolean, reach: number, isStop: (arm: Arm) => boolean): Segment[] {
	const open = starts.map(arm => ({arm, distance: 0}));
	const seen = new Set<Arm>();
	const segments: Segment[] = [];

	// Grows while it is read
	for (const {arm, distance} of open) {
		if (seen.has(arm) || isStop(arm)) {
			continue;
		}

		const end = distance + Math.hypot(arm.to.x - arm.node.x, arm.to.z - arm.node.z);

		seen.add(arm);
		segments.push({a: [arm.node.x, arm.node.z], b: [arm.to.x, arm.to.z], half: arm.road.halfWidth});

		// Past a crossing with lights is another road
		if (end < reach && (arm.to.isFree || arm.to.arms.length === 2)) {
			const back = getReverse(arm);

			open.push(...arm.to.arms.filter(next => next !== back && (isForward ? canLeave(next) : canEnter(next))).map(next => ({arm: next, distance: end})));
		}
	}

	return segments;
}

/** How much of an arm the group takes: until it has left all the others that go the same way */
function getFreeTrim(arm: Arm, {nodes, inner}: FreeGroup, length: number, {reach, overlap}: RampSettings): number {
	const isForward = canLeave(arm);
	const back = getReverse(arm);
	const starts = Array.from(nodes).flatMap(({arms}) => arms.filter(other => other !== arm && (isForward ? canLeave(other) : canEnter(other))));
	const others = follow(starts, isForward, reach + SideReach, other => other === arm || other === back);
	const {points} = getChain(arm);
	const most = Math.min(length, reach);
	const isClear = (distance: number): boolean => getClearance(getPlace(points, distance), others) >= arm.road.halfWidth - overlap;
	let shift = 0;

	if (arm.node.arms.length === 2) {
		const other = arm.node.arms.find(one => one !== arm);
		const count = (one: Arm): number => getLanesIn(one) + getLanesOut(one);
		const getSides = (one: Arm): number[] => Array.from({length: count(one)}, (_, i) => getSide(one.road.halfWidth, count(one), 0, i));
		const [a, b] = [getSides(arm), getSides(other)];

		shift = Math.max(...matchLanes(a, b).map(([i, j]) => Math.abs(a[i] - b[j])));
	}

	let far = Math.max(LeastTrim, Math.min(MostShift, shift * ShiftRate));

	if (others.length === 0 || isClear(far)) {
		return Math.min(far, most);
	}

	let near = far;

	while (far < most && !isClear(far)) {
		near = far;
		far += Step;
	}

	if (far >= most) {
		return most;
	}

	// The same from both sides of a border
	while (far - near > 0.02) {
		const middle = (near + far) / 2;

		[near, far] = isClear(middle) ? [near, middle] : [middle, far];
	}

	return far;
}

/** All of them, and what each takes of the arms that lead out of it */
export function getFreeGroups(network: RoadNode[], settings: RampSettings): {groups: FreeGroup[]; trims: Map<Arm, number>} {
	const groupOf = new Map<RoadNode, FreeGroup>();
	const trims = new Map<Arm, number>();
	const chains = new Map<Arm, Chain>();
	const getOut = ({nodes, inner}: FreeGroup): Arm[] => Array.from(nodes).flatMap(({arms}) => arms.filter(arm => !inner.has(arm)));
	const measure = (group: FreeGroup): void => getOut(group).forEach(arm => {
		if (!chains.has(arm)) {
			chains.set(arm, getChain(arm));
		}

		trims.set(arm, getFreeTrim(arm, group, chains.get(arm).length, settings));
	});

	for (const node of network) {
		if (node.isFree) {
			groupOf.set(node, {nodes: new Set([node]), inner: new Set()});
		}
	}

	let open = new Set(groupOf.values());

	open.forEach(measure);

	while (open.size > 0) {
		const changed = new Set<FreeGroup>();

		for (const group of open) {
			if (changed.has(group) || !Array.from(group.nodes).every(node => groupOf.get(node) === group)) {
				continue;
			}

			for (const arm of getOut(group)) {
				const {arms, length} = chains.get(arm) ?? getChain(arm);
				const end = arms[arms.length - 1];
				const other = groupOf.get(end.to);
				const back = getReverse(end);

				if (!other || group.inner.has(arm) || length >= (trims.get(arm) ?? 0) + (trims.get(back) ?? 0) + LeastLane) {
					continue;
				}

				for (const piece of arms) {
					group.inner.add(piece).add(getReverse(piece));
					group.nodes.add(piece.to);
				}

				if (other !== group) {
					other.nodes.forEach(node => group.nodes.add(node));
					other.inner.forEach(piece => group.inner.add(piece));
					changed.delete(other);
				}

				group.nodes.forEach(node => groupOf.set(node, group));
				changed.add(group);
			}
		}

		changed.forEach(measure);
		open = changed;
	}

	return {groups: Array.from(new Set(groupOf.values())), trims};
}

interface Target {
	arm: Arm;
	lane: number;
	givesWay: boolean;
	leaves: boolean;
}

/** One of several roads that share the `count` lanes of another: which of its lanes goes with which of those */
interface Pair {
	shared: number;
	road: number;
	lane: number;
	/** Side by side, not beside it for want of room */
	isOwn: boolean;
}

/**
 * The main road keeps its lanes on the side where nobody leaves or joins. Those beside it have what is left, and one of its lanes when
 * there are more lanes than are shared: the outer lane may go on or leave. Every lane on both sides has a partner
 * @param lanes of each road, from the left
 */
export function shareLanes(count: number, lanes: number[], main: number): Pair[] {
	const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
	const sum = (from: number, to: number): number => lanes.slice(from, to).reduce((all, one) => all + one, 0);
	const [left, right] = [sum(0, main), sum(main + 1, lanes.length)];
	const own = lanes[main];
	const spare = Math.max(0, count - own);
	const first = right === 0 && left > 0 ? count - own : left > 0 ? Math.min(left, Math.round((count - own) / 2)) : 0;
	const common = left + own + right > count ? 1 : 0;
	const [leftFeed, rightFeed] = [clamp(Math.min(spare, Math.max(0, first)) + common, 1, Math.max(1, left)),
		clamp(Math.max(0, count - first - own) + common, 1, Math.max(1, right))].map(feed => Math.min(feed, count));
	const pairs: Pair[] = [];
	let [onLeft, onRight] = [0, 0];

	lanes.forEach((own, road) => {
		for (let lane = 0; lane < own; lane++) {
			const wanted = road === main ? first + lane : road < main ? onLeft++ : count - rightFeed + onRight++ - (right - rightFeed);
			const shared = road === main ? clamp(wanted, 0, count - 1) : road < main ? Math.min(wanted, leftFeed - 1) : Math.max(wanted, count - rightFeed);

			pairs.push({shared, road, lane, isOwn: shared === wanted});
		}
	});

	// More than go on: with the nearest that does, rather on the main road
	for (let shared = 0; shared < count; shared++) {
		if (!pairs.some(pair => pair.shared === shared)) {
			const getCost = (pair: Pair): number => Math.abs(pair.shared - shared) + (pair.road === main ? 0 : 0.5) + (pair.isOwn ? 0 : 100);
			const {road, lane} = pairs.slice().sort((a, b) => getCost(a) - getCost(b))[0];

			pairs.push({shared, road, lane, isOwn: false});
		}
	}

	return pairs;
}

const getClass = ({road: {roadClass}, rank}: Arm): number => roadClass === 'motorway' ? 5 : roadClass === 'motorway_link' ? 2 : /_link$/.test(roadClass) ? 1 : rank + 1;

/** From the left, for who drives through; and which of them is the main one */
function sortArms(arms: Arm[], [dx, dz]: Point): {arms: Arm[]; main: number} {
	const getAside = (arm: Arm): number => {
		const [x, z] = getPlace(getChain(arm).points, SideReach);

		return -(x - arm.node.x) * dz + (z - arm.node.z) * dx;
	};
	const count = (arm: Arm): number => getLanesIn(arm) + getLanesOut(arm);
	const sorted = arms.map(arm => ({arm, aside: getAside(arm)})).sort((a, b) => a.aside - b.aside).map(({arm}) => arm);
	const main = sorted.reduce((best, arm) => (getClass(arm) - getClass(best) || count(arm) - count(best)) > 0 ? arm : best);

	return {arms: sorted, main: sorted.indexOf(main)};
}

/** For each lane into a node, where it may go on */
function getTargets(node: RoadNode): Map<Arm, Target[][]> {
	const [ins, outs] = [node.arms.filter(canEnter), node.arms.filter(canLeave)];
	const targets = new Map(ins.map((arm): [Arm, Target[][]] => [arm, Array.from({length: getLanesIn(arm)}, () => [])]));

	if (ins.length === 1 && outs.length === 1) {
		const [[from], [to]] = [ins, outs];
		const [a, b] = [getLanesIn(from), getLanesOut(to)];
		const getSides = ({road: {halfWidth}}: Arm, count: number): number[] => Array.from({length: count}, (_, i) => getSide(halfWidth, count, 0, i));
		const pairs = matchLanes(getSides(from, a), getSides(to, b));
		const [first, last] = [pairs[0], pairs[pairs.length - 1]];

		for (let i = 0; i < a; i++) {
			const own = pairs.find(([lane]) => lane === i);

			targets.get(from)[i].push({arm: to, lane: (own ?? (i < first[0] ? first : last))[1], givesWay: !own, leaves: false});
		}

		// Those that are new come out of the ones beside them
		for (let j = 0; j < b; j++) {
			if (!pairs.some(([, lane]) => lane === j)) {
				targets.get(from)[(j < first[1] ? first : last)[0]].push({arm: to, lane: j, givesWay: false, leaves: false});
			}
		}

		return targets;
	}

	const sum = (arms: Arm[], count: (arm: Arm) => number): number => arms.reduce((all, arm) => all + count(arm), 0);
	const most = (arms: Arm[], count: (arm: Arm) => number): number => Math.max(...arms.map(count));
	const direction: Point = [sum(outs, ({dx}) => dx) / outs.length - sum(ins, ({dx}) => dx) / ins.length, sum(outs, ({dz}) => dz) / outs.length - sum(ins, ({dz}) => dz) / ins.length];
	/** At the node all are on one road for a moment */
	const shared = ins.length === 1 ? getLanesIn(ins[0]) : outs.length === 1 ? getLanesOut(outs[0]) :
		Math.max(most(ins, getLanesIn), most(outs, getLanesOut), Math.min(sum(ins, getLanesIn), sum(outs, getLanesOut)) - 1);
	const share = (arms: Arm[], count: (arm: Arm) => number): {sorted: Arm[]; main: number; pairs: Pair[]} => {
		const {arms: sorted, main} = sortArms(arms, direction);

		return {sorted, main, pairs: arms.length === 1 && count(arms[0]) === shared ?
			Array.from({length: shared}, (_, i): Pair => ({shared: i, road: 0, lane: i, isOwn: true})) : shareLanes(shared, sorted.map(count), main)};
	};
	const [coming, going] = [share(ins, getLanesIn), share(outs, getLanesOut)];

	for (const {shared: lane, road, lane: from} of coming.pairs) {
		const rivals = coming.pairs.filter(pair => pair.shared === lane && (pair.road !== road || pair.lane !== from));
		const isFirst = rivals.every(rival => {
			const [mine, theirs] = [road === coming.main, rival.road === coming.main];
			const own = coming.pairs.find(pair => pair.shared === lane && pair.road === road && pair.lane === from).isOwn;

			return own !== rival.isOwn && mine === theirs ? own : mine !== theirs ? mine : road !== rival.road ? road < rival.road : from < rival.lane;
		});

		for (const {road: to, lane: toLane} of going.pairs.filter(pair => pair.shared === lane)) {
			const list = targets.get(coming.sorted[road])[from];
			const arm = going.sorted[to];

			if (!list.some(target => target.arm === arm && target.lane === toLane)) {
				list.push({arm, lane: toLane, givesWay: !isFirst, leaves: to !== going.main});
			}
		}
	}

	return targets;
}

/** All ways through a group, from lane to lane */
export function getFreeWays({nodes, inner}: FreeGroup): FreeWay[] {
	const targets = new Map(Array.from(nodes).map((node): [RoadNode, Map<Arm, Target[][]>] => [node, getTargets(node)]));
	const ways = new Map<string, FreeWay & {length: number}>();
	const ids = new Map(Array.from(nodes).flatMap(({arms}) => arms).map((arm, i): [Arm, number] => [arm, i]));

	for (const from of Array.from(nodes).flatMap(({arms}) => arms.filter(arm => !inner.has(arm) && canEnter(arm)))) {
		for (let fromLane = 0; fromLane < getLanesIn(from); fromLane++) {
			const open: {at: Arm; lane: number; way: FreeWay['inner']; givesWay: boolean; leaves: boolean; length: number}[] =
				[{at: from, lane: fromLane, way: [], givesWay: false, leaves: false, length: 0}];

			// Grows while it is read
			for (const {at, lane, way, givesWay, leaves, length} of open) {
				for (const target of targets.get(at.node).get(at)[lane]) {
					const flags = {givesWay: givesWay || target.givesWay, leaves: leaves || target.leaves};

					if (inner.has(target.arm)) {
						if (!way.some(({arm}) => arm === target.arm)) {
							open.push({
								at: getReverse(target.arm), lane: target.lane, way: [...way, {arm: target.arm, lane: target.lane}], ...flags,
								length: length + Math.hypot(target.arm.to.x - target.arm.node.x, target.arm.to.z - target.arm.node.z)
							});
						}

						continue;
					}

					const key = [ids.get(from), fromLane, ids.get(target.arm), target.lane].join();

					// Two ways round to the same lane: the shorter one, and of those as long the one that need not give way
					if (!ways.has(key) || length < ways.get(key).length - 1e-6 || length < ways.get(key).length + 1e-6 && ways.get(key).givesWay && !flags.givesWay) {
						ways.set(key, {from, fromLane, to: target.arm, toLane: target.lane, inner: way, ...flags, length});
					}
				}
			}
		}
	}

	return Array.from(ways.values()).map(({length, ...way}) => way);
}

/** The part of a line with a distance to the left and right of it */
interface Stop {
	at: number;
	side: number;
}

/**
 * The line that is driven on the way: along the middle of the roads, with the lane slowly changing beside it, and round where the map has a corner
 * @param lead what the group takes of the road it comes on, towards the group, and `tail` of the one it leaves by. Middle lines
 * @param start the end of the lane it comes from, `end` the beginning of the one it leads to
 */
export function getFreeLine({from, fromLane, to, toLane, inner}: FreeWay, lead: Point[], tail: Point[], start: Point, end: Point): Point[] {
	const middle = lead.slice();
	const getLength = (line: Point[]): number => line.reduce((sum, point, i) => i === 0 ? 0 : sum + getDistance(line[i - 1], point), 0);
	const sideIn = (arm: Arm, lane: number): number => getSide(arm.road.halfWidth, getLanesIn(arm), getLanesOut(arm), lane);
	const sideOut = (arm: Arm, lane: number): number => getSide(arm.road.halfWidth, getLanesOut(arm), getLanesIn(arm), lane);
	const stops: Stop[] = [{at: 0, side: sideIn(from, fromLane)}];
	let side = stops[0].side;

	for (const {arm, lane} of [...inner, {arm: to, lane: toLane}]) {
		const [ins, outs] = [arm.node.arms.filter(canEnter).length, arm.node.arms.filter(canLeave).length];
		const next = sideOut(arm, lane);

		// Where roads part all are still on the one they came on, where they join already on the one they go on
		stops.push({at: getLength(middle), side: outs > 1 && ins === 1 ? side : ins > 1 && outs === 1 ? next : (side + next) / 2});
		side = next;

		if (arm !== to) {
			middle.push([arm.to.x, arm.to.z]);
		}
	}

	middle.push(...tail.slice(1));

	const along = [0];

	for (let i = 1; i < middle.length; i++) {
		along.push(along[i - 1] + getDistance(middle[i - 1], middle[i]));
	}

	const length = along[along.length - 1];
	const count = Math.max(2, Math.ceil(length / Step));
	const size = length / count;

	stops.push({at: length, side});

	let [piece, stop] = [1, 1];
	const raw = Array.from({length: count + 1}, (_, i): Point => {
		const at = size * i;

		while (piece < along.length - 1 && along[piece] < at) {
			piece++;
		}

		while (stop < stops.length - 1 && stops[stop].at < at) {
			stop++;
		}

		const [[ax, az], [bx, bz]] = [middle[piece - 1], middle[piece]];
		const reach = along[piece] - along[piece - 1] || 1;
		const [dx, dz] = [(bx - ax) / reach, (bz - az) / reach];
		const t = Math.min(1, Math.max(0, (at - stops[stop - 1].at) / (stops[stop].at - stops[stop - 1].at || 1)));
		const aside = stops[stop - 1].side + (stops[stop].side - stops[stop - 1].side) * t;

		return [ax + dx * (at - along[piece - 1]) - dz * aside, az + dz * (at - along[piece - 1]) + dx * aside];
	});
	// Twice, so that no corner is left
	const line = smooth(smooth(raw, Math.round(Smooth / size)), Math.round(Smooth / size / 2));

	line[0] = start;
	line[count] = end;

	const even = getEven(start, [middle[0], middle[1]], end, [middle[middle.length - 2], middle[middle.length - 1]], count);

	return clean(flatten(line.every(([x, z], i) => getClearance([x, z], [
		{a: even[Math.max(0, i - 1)], b: even[i], half: 0}, {a: even[i], b: even[Math.min(count, i + 1)], half: 0}
	]) < MostOff) ? even : line));
}

/** Each point moved to the middle of those around it, fewer of them near the ends */
function smooth(line: Point[], reach: number): Point[] {
	const sums: Point[] = [[0, 0]];

	line.forEach(([x, z], i) => sums.push([sums[i][0] + x, sums[i][1] + z]));

	return line.map((_, i): Point => {
		const around = Math.min(i, line.length - 1 - i, reach);
		const [a, b] = [sums[i - around], sums[i + around + 1]];

		return [(b[0] - a[0]) / (around * 2 + 1), (b[1] - a[1]) / (around * 2 + 1)];
	});
}

/** One even sweep from the one end to the other */
function getEven(start: Point, first: [Point, Point], end: Point, last: [Point, Point], count: number): Point[] {
	const handle = getDistance(start, end) * 0.35;
	const getHandle = ([[ax, az], [bx, bz]]: [Point, Point]): Point => {
		const length = Math.hypot(bx - ax, bz - az) || 1;

		return [(bx - ax) / length * handle, (bz - az) / length * handle];
	};
	const [[ux, uz], [vx, vz]] = [getHandle(first), getHandle(last)];

	return Array.from({length: count + 1}, (_, i): Point => {
		const t = i / count;
		const [p, q, r, s] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];

		return [p * start[0] + q * (start[0] + ux) + r * (end[0] - vx) + s * end[0], p * start[1] + q * (start[1] + uz) + r * (end[1] - vz) + s * end[1]];
	});
}

/** Without the points that lie on the line between the others */
function flatten(line: Point[]): Point[] {
	const [[ax, az], [bx, bz]] = [line[0], line[line.length - 1]];
	const length = Math.hypot(bx - ax, bz - az) || 1;
	let [far, most] = [0, Flat];

	for (let i = 1; i < line.length - 1; i++) {
		const off = Math.abs((line[i][0] - ax) * (bz - az) - (line[i][1] - az) * (bx - ax)) / length;

		if (off > most) {
			[far, most] = [i, off];
		}
	}

	return far === 0 ? [line[0], line[line.length - 1]] : [...flatten(line.slice(0, far + 1)).slice(0, -1), ...flatten(line.slice(far))];
}

export const getMotorwayKind = (roadClass: string): 'main' | 'ramp' | null => isMotorway(roadClass) ? roadClass === 'motorway' ? 'main' : 'ramp' : null;
