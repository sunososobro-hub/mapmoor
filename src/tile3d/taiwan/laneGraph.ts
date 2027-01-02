import {Approach, Exits, getApproach, getCrossing, getExits, getLaneExits, getPlainEnd, getTurn, isShortLink, Turn} from './approach.ts';
<<<<<<< HEAD
import planCrossings, {CrossingInput, CrossingPlan} from './mappedCrossings.ts';
import getRoadNetwork, {Arm, canEnter, canLeave, getNextNode, NetworkRoad, Point, RoadNode} from './roadNetwork.ts';
=======
import {clean, getDistance, getLanesIn, getLanesOut, getReverse, getSame, getSide, matchLanes} from './laneArms.ts';
import {FreeGroup, getFreeGroups, getFreeLine, getFreeWays, getMotorwayKind, type RampSettings} from './ramps.ts';
import getRoadNetwork, {Arm, canEnter, canLeave, getNextNode, isMotorway, NetworkRoad, Point, RoadNode} from './roadNetwork.ts';
>>>>>>> origin/main

/**
 * The lanes of a tile as traffic sees them (mapmoor#112): the middle line of every lane, and the ways through each junction from one lane
 * to another. Where a lane stops and where it may go comes from approach.ts, as the paint does. The idea of lanes, connectors and
 * approaches follows citygen (https://github.com/hxtnv/citygen, MIT, (c) hxtnv); no code of it is here.
 *
 * Everything is worked out for traffic on the right. For the left the map is turned over like a page, and the answer turned back.
 * All sizes are in meters; points are [north, east].
 */

export interface Lane {
	/** The middle of it, the way it is driven. Where it has a stop line, it ends in the middle of that */
	points: Point[];
	width: number;
	/** 3: the big roads, 2: streets, 1: driveways, alleys and parking */
	rank: number;
	/** The same for the lanes side by side that go the same way */
	road: number;
	/** Among them: 0 is the one in the middle of the road, where the traffic that comes the other way is next to it */
	index: number;
	/** In `connectors`: the ways on. None where it ends at the border of the tile, or where nobody may go on */
	next: number[];
	/** Cut there by the border of the tile: it goes on in the tile next door */
	isCutAtStart: boolean;
	isCutAtEnd: boolean;
	/** A stop line is painted across its end */
	hasStopLine: boolean;
	/** At its end are traffic lights */
	hasSignals: boolean;
	/** Cars wait this far before its end, behind the scooters; 0 without a box for them */
	scooterBox: number;
	/** Only where motorways are asked for, as all that follows: a lane of one, or of a ramp */
	motorway?: 'main' | 'ramp';
	/** Every way on from its end comes onto a lane that others drive on, who go first */
	givesWay?: true;
	/** At its end one may leave the road that it goes on with */
	leaves?: true;
}

export interface Connector {
	/** In `lanes` */
	from: number;
	to: number;
	/** In `junctions` */
	junction: number;
	turn: Turn | 'back';
	/** From the last point of the one lane to the first of the other */
	points: Point[];
	/** Where motorways and ramps join: it comes onto a lane that others drive on, who go first */
	givesWay?: true;
	/** Where they part: it leaves the main road */
	leaves?: true;
}

export interface Junction {
	x: number;
	z: number;
	/** How many roads meet: 1 is a dead end, at 2 only the lanes change */
	roads: number;
	hasSignals: boolean;
}

/** Where a scooter waits that turns across the other traffic in two steps */
export interface TurnBox {
	x: number;
	z: number;
	/** Unit direction it faces then */
	dx: number;
	dz: number;
	junction: number;
	/** The lane it came on, and the one behind it, with which it drives on */
	from: number;
	behind: number;
}

export interface LaneGraph {
	lanes: Lane[];
	connectors: Connector[];
	junctions: Junction[];
	turnBoxes: TurnBox[];
}

export interface LaneGraphInput {
	roads: NetworkRoad[];
	signals: Point[];
	/** Side of the tile. The roads have to reach out of it on all sides, as they do in the map tiles, so that neighbors agree */
	size: number;
	drivesLeft?: boolean;
<<<<<<< HEAD
	/** What the map says of crossings, as the paint was given it. Without it they are made up by rule */
	crossings?: CrossingInput | null;
=======
	/** With motorways and their ramps */
	ramps?: RampSettings | null;
>>>>>>> origin/main
}

/** Junctions with no room between them are one, with what joins in between */
interface Group {
	nodes: Set<RoadNode>;
	/** Those that lead out of it */
	arms: Arm[];
	/** Pieces of road within it */
	inner: Set<Arm>;
	x: number;
	z: number;
	isOwn: boolean;
	id: number;
	/** Nobody stops here (ramps.ts) */
	free: FreeGroup | null;
}

/** A road between two groups */
interface Link {
	arm: Arm;
	/** The way back from the other end */
	back: Arm;
	points: Point[];
	/** Of each point along the line */
	along: number[];
	length: number;
	/** What the groups at both ends take of it, as `length` counts */
	from: number;
	to: number;
}

/** One end of a link, as its group sees it */
interface Mouth {
	arm: Arm;
	link: Link;
	isStart: boolean;
	approach: Approach | null;
	/** Ids of the lanes into the group, from the middle of the road out, and of those out of it */
	incoming: number[];
	outgoing: number[];
}

/** Of the kerb at a corner, as it is paved (roadShape.ts). Lanes begin to turn where the kerb does */
const BigRadius = 6;
const SmallRadius = 3;
/** Where only the lanes change: this much of the road to both sides for each meter that they move, within these limits */
const TaperRate = 2.5;
const MinTaper = 1;
const MaxTaper = 10;
/** A lane is never shorter than this, or than this share of its road */
const MinLane = 2;
const MinShare = 0.4;
/** Next to a junction this much of a road is in the tile the junction is in */
const Stub = 1;
/** Degrees between the points of a curve */
const CurveStep = 12;
/** A way through a junction that strays further than this from the roads in it keeps to them */
const MaxStray = 3;

function getGroups(network: RoadNode[], isInTile: (x: number, z: number) => boolean, frees: FreeGroup[]): Map<RoadNode, Group> {
	const groups = new Map<RoadNode, Group>();
	const crossings = new Map<RoadNode, Set<RoadNode>>();
	const add = (members: Iterable<RoadNode>, inner: Set<Arm>, free: FreeGroup | null = null): void => {
		const nodes = new Set(members);
		const all = Array.from(nodes);
		const [x, z] = [all.reduce((sum, node) => sum + node.x, 0) / all.length, all.reduce((sum, node) => sum + node.z, 0) / all.length];
		const group: Group = {
			nodes, inner, x, z, isOwn: isInTile(x, z), id: -1, free,
			arms: all.flatMap(({arms}) => arms.filter(arm => !inner.has(arm)))
		};

		all.forEach(node => groups.set(node, group));
	};

	frees.forEach(free => add(free.nodes, free.inner, free));

	for (const node of network) {
		if (!node.isFull || groups.has(node)) {
			continue;
		}

		const nodes = new Set(getCrossing(node, crossings));
		const inner = new Set<Arm>();

		for (const arm of Array.from(nodes).flatMap(({arms}) => arms)) {
			const next = arm.rank > 1 ? getNextNode(arm, 80, true) : null;

			// On past bends and side streets to the next one
			for (let at = arm; next && isShortLink(arm, next);) {
				inner.add(at).add(getReverse(at));

				if (at.to === next.node) {
					break;
				}

				nodes.add(at.to);
				at = at.to.arms.find(other => other.to !== at.node && (at.to.arms.length === 2 || other.rank === at.rank));
			}
		}

		add(nodes, inner);
	}

	for (const node of network) {
		if (!groups.has(node) && !(node.arms.length === 2 && getSame(node.arms[0]))) {
			add([node], new Set());
		}
	}

	// A ring that nothing joins begins somewhere
	const seen = new Set<RoadNode>(groups.keys());

	for (const node of network) {
		const isNew = !seen.has(node) && !reachesGroup(node, seen);

		if (isNew) {
			add([node], new Set());
		}
	}

	return groups;

	/** Marks all it passes */
	function reachesGroup(from: RoadNode, known: Set<RoadNode>): boolean {
		const open = [from];
		let isFound = false;

		known.add(from);

		// Grows while it is read
		for (const node of open) {
			for (const {to} of node.arms) {
				isFound ||= groups.has(to);

				if (!known.has(to)) {
					known.add(to);
					open.push(to);
				}
			}
		}

		return isFound;
	}
}

<<<<<<< HEAD
function getLinks(groups: Iterable<Group>, groupOf: Map<RoadNode, Group>, plan: CrossingPlan | null): Map<Arm, Link> {
=======
function getLinks(groups: Iterable<Group>, groupOf: Map<RoadNode, Group>, getTrim: (arm: Arm) => number): Map<Arm, Link> {
>>>>>>> origin/main
	const links = new Map<Arm, Link>();

	for (const arm of Array.from(groups).flatMap(({arms}) => arms)) {
		if (links.has(arm)) {
			continue;
		}

		const points: Point[] = [[arm.node.x, arm.node.z]];
		const along = [0];
		let last = arm;

		for (;;) {
			points.push([last.to.x, last.to.z]);
			along.push(along[along.length - 1] + getDistance(points[points.length - 2], points[points.length - 1]));

			if (groupOf.has(last.to)) {
				break;
			}

			last = getSame(getReverse(last));
		}

		const back = getReverse(last);
		const length = along[along.length - 1];
		const link: Link = {arm, back, points, along, length, from: getTrim(arm, plan), to: 0};
		const wanted = link.from + getTrim(back, plan);
		const room = length - Math.min(MinLane, length * MinShare);
		const share = Math.min(1, room / wanted);

		link.to = length - (wanted - link.from) * share;
		link.from *= share;
		links.set(arm, link).set(back, link);
	}

	return links;
}

/** What a junction takes of an arm: to the stop line, or to where the kerb begins to turn */
<<<<<<< HEAD
function getTrim(arm: Arm, plan: CrossingPlan | null): number {
=======
function getJunctionTrim(arm: Arm, approach: Approach | null): number {
>>>>>>> origin/main
	const {node} = arm;

	if (node.arms.length === 2) {
		const other = node.arms[node.arms[0] === arm ? 1 : 0];
		const [a, b] = [[getLanesIn(arm), getLanesOut(other), getLanesOut(arm), getLanesIn(other)], [arm.road.halfWidth, other.road.halfWidth]];
		const moves = [a[0] > 0 && a[1] > 0 ? getSide(b[0], a[0], a[2], a[0] - 1) - getSide(b[1], a[1], a[3], a[1] - 1) : 0,
			a[0] > 0 && a[1] > 0 ? getSide(b[0], a[0], a[2], 0) - getSide(b[1], a[1], a[3], 0) : 0];

		return Math.min(MaxTaper, Math.max(MinTaper, ...moves.map(move => Math.abs(move) * TaperRate)));
	}

<<<<<<< HEAD
	const approach = getApproach(arm, plan);

=======
>>>>>>> origin/main
	if (approach) {
		return approach.start + (approach.stop ?? approach.length);
	}

	return Math.max(getTurnStart(arm), arm.rank > 1 ? getPlainEnd(arm) : 0);
}

function getTurnStart(arm: Arm): number {
	const {node, rank, near} = arm;

	if (node.arms.length < 3) {
		// At the end of a road there is room to turn round on it
		return node.arms.length === 1 && canEnter(arm) && canLeave(arm) ? arm.road.halfWidth : 0;
	}

	return near + (rank === 3 && node.rank === 3 ? BigRadius : SmallRadius);
}

/** A line beside the middle of a road, `side` to the right of who drives from `from` to `to`, which may be the other way round */
function getBeside({points, along}: Link, from: number, to: number, side: number): Point[] {
	const sense = to < from ? -1 : 1;
	const [low, high] = sense === 1 ? [from, to] : [to, from];
	const getDirection = (i: number): Point => {
		const length = along[i] - along[i - 1];

		return [(points[i][0] - points[i - 1][0]) / length, (points[i][1] - points[i - 1][1]) / length];
	};
	const place = (i: number, distance: number): Point => {
		const [dx, dz] = getDirection(i);
		const more = distance - along[i - 1];

		return [points[i - 1][0] + dx * more - dz * side * sense, points[i - 1][1] + dz * more + dx * side * sense];
	};
	const getPiece = (distance: number, isEnd: boolean): number => {
		const i = along.findIndex((end, n) => n > 0 && (isEnd ? end >= distance - 1e-9 : end > distance + 1e-9));

		return i === -1 ? along.length - 1 : i;
	};
	const [first, last] = [getPiece(low, false), getPiece(high, true)];
	const line = [place(first, low)];
	const directions: Point[] = [];

	for (let i = first; i < last; i++) {
		const [[ax, az], [bx, bz]] = [getDirection(i), getDirection(i + 1)];
		// Both sides of a bend meet in the middle of it; at a sharp one not too far out
		const stretch = side * sense / Math.max(0.5, 1 + ax * bx + az * bz);

		line.push([points[i][0] - (az + bz) * stretch, points[i][1] + (ax + bx) * stretch]);
		directions.push([ax, az]);
	}

	line.push(place(last, high));
	directions.push(getDirection(last));

	// Inside a bend short pieces of the line would run backwards
	for (let i = 1; i < line.length; i++) {
		const [dx, dz] = directions[i - 1];

		if (line.length > 2 && (line[i][0] - line[i - 1][0]) * dx + (line[i][1] - line[i - 1][1]) * dz <= 0) {
			const gone = i === line.length - 1 ? i - 1 : i;

			line.splice(gone, 1);
			directions.splice(gone === i ? i - 1 : i - 2, 1);
			i = Math.max(0, i - 2);
		}
	}

	return sense === 1 ? line : line.reverse();
}

/** A smooth way from one place and direction to another: straight on, then round an even bend, where that fits. Without its two ends */
function getCurve([ax, az]: Point, [ux, uz]: Point, [bx, bz]: Point, [vx, vz]: Point): Point[] {
	const [dx, dz] = [bx - ax, bz - az];
	const distance = Math.hypot(dx, dz);
	const sine = ux * vz - uz * vx;
	const cosine = ux * vx + uz * vz;
	const angle = Math.abs(Math.atan2(sine, cosine));
	/** To where the two directions cross */
	const ahead = (dx * vz - dz * vx) / (sine || 1e-9);
	const behind = (ux * dz - uz * dx) / (sine || 1e-9);
	const curve: Point[] = [];
	let [start, end]: [Point, Point] = [[ax, az], [bx, bz]];
	let handle = distance * 0.4;
	let steps = 8;

	if (distance < 0.05) {
		return [];
	}

	if (cosine < -0.97) {
		// Back: half a circle
		handle = distance * 2 / 3;
		steps = 12;
	} else if (angle > 0.15 && ahead > 0.1 && behind > 0.1) {
		const reach = Math.min(ahead, behind);

		start = [ax + ux * (ahead - reach), az + uz * (ahead - reach)];
		end = [bx - vx * (behind - reach), bz - vz * (behind - reach)];
		handle = 4 / 3 * Math.tan(angle / 4) * reach / Math.tan(angle / 2);
		steps = Math.max(2, Math.ceil(angle * 180 / Math.PI / CurveStep));
	} else if (Math.abs(dx * uz - dz * ux) < 0.02 && angle < 0.02) {
		return [];
	}

	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const [p, q, r, s] = [(1 - t) ** 3, 3 * (1 - t) ** 2 * t, 3 * (1 - t) * t * t, t ** 3];

		curve.push([
			p * start[0] + q * (start[0] + ux * handle) + r * (end[0] - vx * handle) + s * end[0],
			p * start[1] + q * (start[1] + uz * handle) + r * (end[1] - vz * handle) + s * end[1]
		]);
	}

	return curve;
}

/** The shortest legal way within a group, node by node, or null */
function getRoutes(start: RoadNode, {inner}: Group): Map<RoadNode, Arm[]> {
	const routes = new Map<RoadNode, Arm[]>([[start, []]]);
	const lengths = new Map<RoadNode, number>([[start, 0]]);
	const open = new Set([start]);

	while (open.size > 0) {
		const node = Array.from(open).reduce((a, b) => lengths.get(b) < lengths.get(a) ? b : a);

		open.delete(node);

		for (const arm of node.arms) {
			const length = lengths.get(node) + Math.hypot(arm.to.x - node.x, arm.to.z - node.z);

			if (inner.has(arm) && canLeave(arm) && length < (lengths.get(arm.to) ?? Infinity)) {
				lengths.set(arm.to, length);
				routes.set(arm.to, [...routes.get(node), arm]);
				open.add(arm.to);
			}
		}
	}

	return routes;
}

/** Of one line from another, at the most */
function getStray(line: Point[], roads: [Point, Point, number][]): number {
	return Math.max(...line.map(([x, z]) => Math.min(...roads.map(([[ax, az], [bx, bz], half]) => {
		const [dx, dz] = [bx - ax, bz - az];
		const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));

		return Math.hypot(ax + dx * t - x, az + dz * t - z) - half;
	}))));
}

export default function getLaneGraph({drivesLeft = false, ...input}: LaneGraphInput): LaneGraph {
	if (!drivesLeft) {
		return getRightGraph(input);
	}

	const turnOver = ([x, z]: Point): Point => [x, input.size - z];
	const {lanes, connectors, junctions, turnBoxes} = getRightGraph({
		...input,
		roads: input.roads.map(road => ({...road, points: road.points.map(turnOver)})),
		signals: input.signals.map(turnOver),
		crossings: input.crossings && {
			...input.crossings,
			places: input.crossings.places.map(({point, said}) => ({point: turnOver(point), said})),
			walks: input.crossings.walks.map(walk => walk.map(turnOver))
		}
	});

	return {
		lanes: lanes.map(lane => ({...lane, points: lane.points.map(turnOver)})),
		connectors: connectors.map(({turn, points, ...rest}) => ({
			...rest, turn: turn === 'left' ? 'right' : turn === 'right' ? 'left' : turn, points: points.map(turnOver)
		})),
		junctions: junctions.map(({z, ...rest}) => ({...rest, z: input.size - z})),
		turnBoxes: turnBoxes.map(({z, dz, ...rest}) => ({...rest, z: input.size - z, dz: -dz}))
	};
}

<<<<<<< HEAD
function getRightGraph({roads, signals, size, crossings = null}: LaneGraphInput): LaneGraph {
	const graph: LaneGraph = {lanes: [], connectors: [], junctions: [], turnBoxes: []};
	const isInTile = (x: number, z: number): boolean => x >= 0 && z >= 0 && x < size && z < size;
	const network = getRoadNetwork(roads, signals);
	const plan = crossings && planCrossings(network, crossings);
	const groupOf = getGroups(network, isInTile);
	const groups = new Set(groupOf.values());
	const links = getLinks(groups, groupOf, plan);
=======
/** As it is painted, also where a ramp comes in beside it: the paint knows nothing of ramps */
function getApproaches(roads: NetworkRoad[], signals: Point[], hasRamps: boolean): (arm: Arm) => Approach | null {
	if (!hasRamps) {
		return getApproach;
	}

	const getKey = ({node, to}: Arm): string => [node.x, node.z, to.x, to.z].join();
	const ends = new Set(roads.filter(({roadClass}) => isMotorway(roadClass)).flatMap(({points}) => points.map(point => point.join())));
	const painted = new Map<string, Arm>();

	for (const {x, z, arms} of getRoadNetwork(roads, signals)) {
		if (ends.has([x, z].join())) {
			arms.forEach(arm => painted.set(getKey(arm), arm));
		}
	}

	return arm => {
		const old = arm.node.isFree ? null : painted.get(getKey(arm));

		return old && getApproach(old) || getApproach(arm);
	};
}

function getRightGraph({roads, signals, size, ramps = null}: LaneGraphInput): LaneGraph {
	const graph: LaneGraph = {lanes: [], connectors: [], junctions: [], turnBoxes: []};
	const isInTile = (x: number, z: number): boolean => x >= 0 && z >= 0 && x < size && z < size;
	const network = getRoadNetwork(roads, signals, !!ramps);
	const {groups: frees, trims} = ramps ? getFreeGroups(network, ramps) : {groups: <FreeGroup[]>[], trims: new Map<Arm, number>()};
	const getApproach = getApproaches(roads, signals, !!ramps);
	const groupOf = getGroups(network, isInTile, frees);
	const groups = new Set(groupOf.values());
	const links = getLinks(groups, groupOf, arm => trims.get(arm) ?? getJunctionTrim(arm, arm.node.arms.length === 2 ? null : getApproach(arm)));
>>>>>>> origin/main
	const mouths = new Map<Arm, Mouth>();
	let roadCount = 0;

	for (const [arm, link] of links) {
		mouths.set(arm, {arm, link, isStart: arm === link.arm, approach: getApproach(arm, plan), incoming: [], outgoing: []});
	}

	for (const link of new Set(links.values())) {
		addLanes(link);
	}

	for (const group of groups) {
		if (group.isOwn && group.arms.length > 0) {
			addJunction(group);
		}
	}

	return graph;

	/** The lanes of a road, or of the pieces of it that are in this tile */
	function addLanes(link: Link): void {
		const {arm, back, from, to, points, along} = link;
		const [out, home] = [getLanesOut(arm), getLanesIn(arm)];
		const half = arm.road.halfWidth;
		const stub = Math.min(Stub, (to - from) / 4);
		const [isOwnStart, isOwnEnd] = [groupOf.get(arm.node).isOwn, groupOf.get(back.node).isOwn];
		const cuts = [from, from + stub, to - stub, to];

		for (let i = 1; i < points.length; i++) {
			const [a, b] = [points[i - 1], points[i]];

			for (const [p, q] of [[a[0], b[0]], [a[1], b[1]]]) {
				for (const edge of [0, size]) {
					if ((p >= edge) !== (q >= edge)) {
						const place = along[i - 1] + (edge - p) / (q - p) * (along[i] - along[i - 1]);

						if (place > cuts[1] && place < to - stub) {
							cuts.push(place);
						}
					}
				}
			}
		}

		cuts.sort((a, b) => a - b);

		const getMiddle = (distance: number): Point => {
			const i = Math.max(1, along.findIndex(end => end >= distance));
			const t = (distance - along[i - 1]) / (along[i] - along[i - 1]);

			return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
		};
		/** Next to a junction it goes with that, the rest lies where it lies */
		const isOwn = (i: number): boolean => i === 0 ? isOwnStart : i === cuts.length - 2 ? isOwnEnd :
			isInTile(...getMiddle((cuts[i] + cuts[i + 1]) / 2));

		for (let i = 0; i < cuts.length - 1; i++) {
			if (!isOwn(i)) {
				continue;
			}

			const start = cuts[i];

			while (i < cuts.length - 2 && isOwn(i + 1)) {
				i++;
			}

			const end = cuts[i + 1];

			for (const [count, other, a, b, first, last] of <[number, number, number, number, Arm, Arm][]>[
				[out, home, start, end, arm, back], [home, out, end, start, back, arm]
			]) {
				const isCutAtStart = a !== (first === arm ? from : to);
				const isCutAtEnd = b !== (last === back ? to : from);
				const approach = isCutAtEnd ? null : mouths.get(last).approach;
				const road = count > 0 ? roadCount++ : 0;
				const motorway = getMotorwayKind(arm.road.roadClass);

				for (let index = 0; index < count; index++) {
					if (!isCutAtStart) {
						mouths.get(first).outgoing.push(graph.lanes.length);
					}

					if (!isCutAtEnd) {
						mouths.get(last).incoming.push(graph.lanes.length);
					}

					graph.lanes.push({
						points: clean(getBeside(link, a, b, getSide(half, count, other, index))),
						width: half * 2 / (count + other),
						rank: arm.rank, road, index, next: [], isCutAtStart, isCutAtEnd,
						hasStopLine: !!approach && approach.stop !== null,
						hasSignals: !isCutAtEnd && last.node.hasSignals,
						scooterBox: approach && approach.rear !== null ? approach.rear - approach.stop : 0,
						...motorway && {motorway}
					});
				}
			}
		}
	}

	function addJunction(group: Group): void {
		const junction = graph.junctions.length;
		const ends = group.arms.map(arm => mouths.get(arm));
		const hasSignals = Array.from(group.nodes).some(node => node.hasSignals);

		graph.junctions.push({x: group.x, z: group.z, roads: group.arms.length, hasSignals: hasSignals && !group.free});

		if (group.free) {
			connectFree(group.free, junction);
			return;
		}

		for (const mouth of ends) {
			if (mouth.incoming.length > 0) {
				connect(mouth, ends, group, junction);
			}
		}

		if (hasSignals) {
			addTurnBoxes(ends, junction);
		}
	}

	function connectFree(free: FreeGroup, junction: number): void {
		/** What the group takes of the road, from its node out */
		const getTaken = ({link, isStart}: Mouth): Point[] => {
			const {points, along, length} = link;
			const trim = isStart ? link.from : length - link.to;
			const [line, far] = isStart ? [points, along] : [points.slice().reverse(), along.map(at => length - at).reverse()];
			const i = Math.max(1, far.findIndex(at => at >= trim - 1e-9));
			const t = (trim - far[i - 1]) / (far[i] - far[i - 1]);

			return [...line.slice(0, i), [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]];
		};

		for (const way of getFreeWays(free)) {
			const [start, end] = [mouths.get(way.from), mouths.get(way.to)];
			const [from, to] = [start.incoming[way.fromLane], end.outgoing[way.toLane]];
			const points = graph.lanes[from].points;
			const line = getFreeLine(way, getTaken(start).reverse(), getTaken(end), points[points.length - 1], graph.lanes[to].points[0]);

			graph.lanes[from].next.push(graph.connectors.length);
			graph.connectors.push({
				from, to, junction, turn: 'ahead', points: line, ...way.givesWay && {givesWay: true as const}, ...way.leaves && {leaves: true as const}
			});
		}

		for (const lane of Array.from(free.nodes).flatMap(({arms}) => arms.flatMap(arm => mouths.get(arm)?.incoming ?? []))) {
			const ways = graph.lanes[lane].next.map(i => graph.connectors[i]);

			if (ways.length > 0 && ways.every(({givesWay}) => givesWay)) {
				graph.lanes[lane].givesWay = true;
			}

			if (ways.some(({leaves}) => leaves)) {
				graph.lanes[lane].leaves = true;
			}
		}
	}

	function connect(mouth: Mouth, ends: Mouth[], group: Group, junction: number): void {
		const {arm, link, incoming} = mouth;
		const routes = getRoutes(arm.node, group);
		const isJoint = group.arms.length === 2 && group.nodes.size === 1;
		const all = incoming.map((_, i) => i);
		const ways = ends
			.filter(end => end !== mouth && end.outgoing.length > 0 && routes.has(end.arm.node) && (isJoint || isAhead(end)))
			.map(end => ({end, turn: isJoint ? 'ahead' as const : getTurn(arm, end.arm)}));
		const allowed = getAllowed(mouth, group);
		const isOpen = (i: number): boolean => graph.lanes[incoming[i]].next.length > 0;
		const add = (from: number, end: Mouth, to: number, turn: Connector['turn']): void => {
			graph.lanes[incoming[from]].next.push(graph.connectors.length);
			graph.connectors.push({
				from: incoming[from], to: end.outgoing[to], junction, turn, points: getWay(mouth, from, end, to, routes.get(end.arm.node) ?? [], group)
			});
		};

		ways.filter(({turn}) => turn === 'left' || turn === 'right').forEach(({end, turn}) => all.filter(i => allowed(i, turn))
			.forEach(from => add(from, end, turn === 'left' ? 0 : end.outgoing.length - 1, turn)));

		const ahead = ways.filter(({turn}) => turn === 'ahead').map(({end}) => end);

		// Also a lane with an arrow to a side to which nobody may drive
		goAhead(all.filter(i => isJoint || allowed(i, 'ahead') || !isOpen(i)), ahead.filter(end => !isBeyond(end, ahead)));

		// No other way: round a sharp corner, or back
		if (!all.some(isOpen)) {
			const sharp = ways.filter(({turn}) => !turn);

			for (const {end} of sharp) {
				const isRight = end.arm.dx * arm.dz - end.arm.dz * arm.dx > 0;
				const from = isRight ? incoming.length - 1 : 0;

				add(from, end, isRight ? end.outgoing.length - 1 : 0, isRight ? 'right' : 'left');
			}

			if (sharp.length === 0 && mouth.outgoing.length > 0) {
				add(0, mouth, 0, 'back');
			}
		}

		// An arrow ahead where no road is, as on the middle one of three lanes at the end of a street: with the lane beside it
		for (const closed of all.filter(i => !isOpen(i))) {
			const beside = all.filter(isOpen).sort((a, b) => Math.abs(a - closed) - Math.abs(b - closed))[0];

			if (beside === undefined) {
				return;
			}

			for (const {to, turn} of graph.lanes[incoming[beside]].next.map(i => graph.connectors[i])) {
				const end = ends.find(({outgoing}) => outgoing.includes(to));

				add(closed, end, end.outgoing.indexOf(to), turn);
			}
		}

		/** Of a large junction some roads begin before this one ends. And never round in a ring on to the same one */
		function isAhead(end: Mouth, start: Mouth = mouth): boolean {
			const [x, z] = getLead(end, 0, false)[0];
			const [startX, startZ] = getLead(start, 0, true)[0];

			return end.link !== start.link && (x - startX) * start.arm.dx + (z - startZ) * start.arm.dz < 0;
		}

		/** Within a large junction may be a road long enough for lanes of its own. What it leads to is reached by it, not past it */
		function isBeyond(end: Mouth, roads: Mouth[]): boolean {
			return roads.some(({link: between}) => {
				const far = ends.find(other => other.link === between && !roads.includes(other));

				return far && end.link !== between && far.incoming.length > 0 && getTurn(far.arm, end.arm) === 'ahead' && isAhead(end, far) &&
					getRoutes(far.arm.node, group).has(end.arm.node);
			});
		}

		/** One lane into one, where there are as many. Of several roads ahead the one on the left is for the lanes on the left */
		function goAhead(lanes: number[], roads: Mouth[]): void {
			if (lanes.length === 0 || roads.length === 0) {
				return;
			}

			const getAside = ({arm: {dx, dz}}: Mouth): number => dx * arm.dz - dz * arm.dx;
			const sorted = roads.slice().sort((a, b) => getAside(a) - getAside(b));
			const sides = lanes.map(i => getSide(arm.road.halfWidth, incoming.length, mouth.outgoing.length, i));
			const pairs = sorted.flatMap((end, n) => {
				const {arm: {road}, outgoing, incoming: other} = end;
				const spare = lanes.length - outgoing.length;
				const targets = outgoing.map((_, i) => getSide(road.halfWidth, outgoing.length, other.length, i));
				const isOuter = sorted.length > 1 && spare > 0 && (n === 0 || n === sorted.length - 1);

				return (isOuter ? outgoing.map((_, i): [number, number] => [n === 0 ? i : i + spare, i]) : matchLanes(sides, targets))
					.map(([from, to]) => ({from, end, to}));
			});

			// More lanes than go on: into the nearest of those that do
			lanes.forEach((_, i) => {
				if (!pairs.some(({from}) => from === i)) {
					pairs.push({...pairs.slice().sort((a, b) => Math.abs(a.from - i) - Math.abs(b.from - i))[0], from: i});
				}
			});

			// Where a road just gets wider, the lanes that are new come out of the ones beside them
			if (isJoint) {
				const [{end, to: first}] = pairs;

				end.outgoing.forEach((_, to) => {
					if (!pairs.some(pair => pair.to === to)) {
						pairs.push({from: to < first ? 0 : lanes.length - 1, end, to});
					}
				});
			}

			pairs.forEach(({from, end, to}) => add(lanes[from], end, to, 'ahead'));
		}
	}

	/** May lane `i` turn that way? By the arrows on the road; without any, also into what they would not tell of: driveways and the like */
	function getAllowed({arm, approach, incoming}: Mouth, group: Group): (i: number, turn: Turn) => boolean {
		const count = incoming.length;
		const hasArrows = !!approach && approach.arrows !== null;
		const exits = getLaneExits(count, getExits(arm, hasArrows ? getCrossing(arm.node, new Map()) : group.nodes));

		return (i, turn) => exits[i][turn] || !hasArrows && !exits.some(lane => lane[turn]) && (
			turn === 'ahead' || i === (turn === 'left' ? 0 : count - 1)
		);
	}

	/** Lane `i` of the end of a road on to where the kerb turns, and the other way */
	function getLead({arm, link, isStart, incoming, outgoing}: Mouth, i: number, isIn: boolean): Point[] {
		const trim = isStart ? link.from : link.length - link.to;
		const turn = Math.min(trim, getTurnStart(arm));
		const [far, near] = isStart ? [trim, turn] : [link.length - trim, link.length - turn];
		const [own, other] = isIn ? [incoming, outgoing] : [outgoing, incoming];
		const side = getSide(arm.road.halfWidth, own.length, other.length, i);
		// A hair further, so that there is a direction
		const reach = Math.abs(far - near) > 0.05 ? near : near + (isStart ? -0.05 : 0.05);

		return isIn ? getBeside(link, far, reach, side) : getBeside(link, reach, far, side);
	}

	function getWay(from: Mouth, i: number, to: Mouth, j: number, route: Arm[], group: Group): Point[] {
		const [lead, tail] = [getLead(from, i, true), getLead(to, j, false)];
		const getDirection = ([ax, az]: Point, [bx, bz]: Point): Point => {
			const length = Math.hypot(bx - ax, bz - az) || 1;

			return [(bx - ax) / length, (bz - az) / length];
		};
		const [start, end] = [lead[lead.length - 1], tail[0]];
		const [u, v] = [getDirection(lead[lead.length - 2], start), getDirection(end, tail[1])];
		const direct = getCurve(start, u, end, v);

		if (route.length > 0 && direct.length > 0) {
			const pieces = [from.arm, to.arm, ...Array.from(group.inner)].map(({node, to: {x, z}, road}): [Point, Point, number] =>
				[[node.x, node.z], [x, z], road.halfWidth]);

			if (getStray(direct, pieces) > MaxStray) {
				return clean([...lead, ...getWayAlong(start, u, end, v, route, j), ...tail]);
			}
		}

		return clean([...lead, ...direct, ...tail]);
	}

	/** Through the middle of each piece of road on the way */
	function getWayAlong(start: Point, u: Point, end: Point, v: Point, route: Arm[], lane: number): Point[] {
		const line: Point[] = [];
		let [at, direction] = [start, u];

		for (const arm of route) {
			const [own, other] = [getLanesOut(arm), getLanesIn(arm)];
			const side = getSide(arm.road.halfWidth, own, other, Math.min(lane, own - 1));
			const [x, z] = [(arm.node.x + arm.to.x) / 2 - arm.dz * side, (arm.node.z + arm.to.z) / 2 + arm.dx * side];

			// Not for a piece that is over before it can be reached
			if ((x - at[0]) * direction[0] + (z - at[1]) * direction[1] > 2 && (end[0] - x) * arm.dx + (end[1] - z) * arm.dz > 2) {
				line.push(...getCurve(at, direction, [x, z], [arm.dx, arm.dz]), [x, z]);
				[at, direction] = [[x, z], [arm.dx, arm.dz]];
			}
		}

		return [...line, ...getCurve(at, direction, end, v)];
	}

	/** In front of the traffic that comes from the right, whose green light lets the scooter go on */
	function addTurnBoxes(ends: Mouth[], junction: number): void {
		for (const {arm, incoming} of ends) {
			const isWanted = incoming.length > 0 && arm.rank > 1 && arm.node.hasSignals &&
				incoming.some(id => graph.lanes[id].next.some(i => graph.connectors[i].turn === 'left'));

			if (!isWanted) {
				continue;
			}

			const beside = ends.filter(end => end.incoming.length > 0 && end.arm.rank > 1 && end.approach?.stop && getTurn(arm, end.arm) === 'right')
				// Most nearly square to it
				.sort((a, b) => Math.abs(a.arm.dx * arm.dx + a.arm.dz * arm.dz) - Math.abs(b.arm.dx * arm.dx + b.arm.dz * arm.dz))[0];

			if (beside) {
				const {approach, arm: {near, road}} = beside;
				const [x, z] = approach.at((near - approach.start) / 2, (approach.inner + road.halfWidth) / 2);
				const [farX, farZ] = approach.at(1, 0);
				const [nearX, nearZ] = approach.at(0, 0);

				graph.turnBoxes.push({
					x, z, dx: nearX - farX, dz: nearZ - farZ, junction,
					from: incoming[incoming.length - 1], behind: beside.incoming[beside.incoming.length - 1]
				});
			}
		}
	}
}
