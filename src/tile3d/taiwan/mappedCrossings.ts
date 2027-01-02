import type VectorFeatureCollection from '../../vector/features/VectorFeatureCollection.ts';
import {getCrossing, hasCrossingByRule, isEntry, isShortLink, MaxNear} from './approach.ts';
import Grid from './Grid.ts';
import {Arm, getArmPath, getNextNode, Point, RoadNode} from './roadNetwork.ts';

/**
 * Where OpenStreetMap says that people cross the road (`highway=crossing`), and what that means for each junction (#172). This is the one
 * place that decides it: the paint (junctionPaint.ts) and the lanes (laneGraph.ts) both take the plan made here. All sizes are in meters.
 */

export interface CrossingRules {
	/** A crossing further than this from the middle line of every paved road is not on one */
	onRoad: number;
	/** From the edge of a junction to the middle of a crossing that still belongs to it. Further on it lies between two junctions */
	junctionReach: number;
	/** Two points of one road no further apart than this along it are one crossing: some are drawn on both sides of an island */
	samePlace: number;
	/** Degrees. People who cross more aslant than this get a crossing straight over the road */
	greatestSkew: number;
	/** Of the arms of a junction that would have a crossing by rule. With fewer than this share on the map it is taken for half done, and the rest are still made up. 0: never */
	leastShare: number;
	/** A crossing of which the map does not say whether it is painted is, on roads of this rank or above: 3 big roads, 2 streets, 1 driveways */
	unsaidRank: number;
}

export const DefaultCrossingRules: CrossingRules = {
	onRoad: 1.5, junctionReach: 25, samePlace: 5, greatestSkew: 30, leastShare: 0.3, unsaidRank: 2
};

/** What the map says of the paint: nothing, where it only says that one crosses there */
export type Said = 'painted' | 'bare' | 'unsaid';

export interface CrossingInput {
	places: {point: Point; said: Said}[];
	/** Lines people walk along */
	walks: Point[][];
	rules: CrossingRules;
}

/** A crossing at an arm of a junction */
export interface ArmCrossing {
	/** From the node to its middle, along the arm */
	distance: number;
	/** How far people go along the road for each meter they go to the right of who drives to the junction */
	lean: number;
}

/** A crossing away from junctions */
export interface FreeCrossing {
	x: number;
	z: number;
	/** The piece of road it is on, and its direction there */
	arm: Arm;
	dx: number;
	dz: number;
	lean: number;
	/** Whether there is room for stop lines: not between two halves of one junction, nor on a driveway */
	hasStops: boolean;
}

export interface CrossingPlan {
	arms: Map<Arm, ArmCrossing>;
	/** These have no crossing though the rules would give them one */
	bare: Set<Arm>;
	/** People cross these within the junction, where the road has not yet left the others: a free crossing, and nothing further out */
	inner: Set<Arm>;
	free: FreeCrossing[];
}

/** Values of `crossing:markings` and of `crossing` without paint. The first says more */
const NoMarkings = ['no', 'surface'];
const NoCrossing = ['no', 'unmarked', 'informal'];
/** Two halves of a divided road with more than this between their edges are two roads */
const WidestMedian = 15;
/** Lines people walk along go through the very point; the map tiles round both */
const OnWalk = 0.5;
/** The direction of a walk is measured over the half of the road, but not over less */
const LeastWalk = 3;
/** The direction of the road is measured this far to both sides */
const Heading = 2;
/** From one junction to the next */
const Limit = 200;
/** A crossing may be moved this far to clear the road that crosses; where more is needed, the arm only leaves the other road slowly */
const MostMove = 6;

export function getSaid({crossing, crossingMarkings}: {crossing?: string; crossingMarkings?: string}): Said {
	if (crossingMarkings !== undefined) {
		return NoMarkings.includes(crossingMarkings) ? 'bare' : 'painted';
	}

	return crossing === undefined ? 'unsaid' : NoCrossing.includes(crossing) ? 'bare' : 'painted';
}

/** Null where the map has none, as in tiles from before it was cut with them (#155): then all is made up by rule */
export function getCrossingInput(
	{crossings, polylines}: Pick<VectorFeatureCollection, 'crossings' | 'polylines'>, scale: number, rules: boolean | Partial<CrossingRules>
): CrossingInput | null {
	if (!rules || !crossings?.length) {
		return null;
	}

	const given = Object.entries(rules === true ? {} : rules).filter(([, value]) => value !== undefined);
	const toMeters = ({x, y}: {x: number; y: number}): Point => [x / scale, y / scale];

	return {
		places: crossings.map(node => ({point: toMeters(node), said: getSaid(node.descriptor)})),
		// A sidewalk made from the road (`side`) has the line of the road
		walks: polylines.filter(({descriptor: {pathType, side}, nodes}) => (pathType === 'footway' || pathType === 'cycleway') && !side && nodes.length > 1)
			.map(({nodes}) => nodes.map(toMeters)),
		rules: {...DefaultCrossingRules, ...Object.fromEntries(given)}
	};
}

/** On a road */
interface Place {
	x: number;
	z: number;
	said: Said;
	arm: Arm;
	/** From the node of the arm */
	along: number;
	dx: number;
	dz: number;
	lean: number;
}

const getReverse = (arm: Arm): Arm | undefined => arm.to.arms.find(other => other.to === arm.node);
const getLength = ({node, to}: Arm): number => Math.hypot(to.x - node.x, to.z - node.z);

export default function planCrossings(network: RoadNode[], {places, walks, rules}: CrossingInput): CrossingPlan {
	const plan: CrossingPlan = {arms: new Map(), bare: new Set(), inner: new Set(), free: []};
	const roads = new Grid<Arm>();
	const walkGrid = new Grid<Point[]>();
	const steepest = Math.tan(rules.greatestSkew * Math.PI / 180) + 1e-9;
	const groups = new Map<RoadNode, Set<RoadNode>>();
	/** Junctions with a painted crossing that is not at one of their arms */
	const passed = new Map<Set<RoadNode>, number>();

	for (const {arms} of network) {
		arms.filter(({sense}) => sense === 1).forEach(arm => roads.addAround(arm, [[arm.node.x, arm.node.z], [arm.to.x, arm.to.z]], rules.onRoad));
	}

	walks.forEach(walk => walkGrid.addAround(walk, walk, OnWalk));

	// The same order whatever tile asks
	const found = places.slice().sort((a, b) => a.point[0] - b.point[0] || a.point[1] - b.point[1])
		.map(({point, said}) => getPlace(point, said))
		.filter(place => place !== null && !(place.said === 'unsaid' && place.arm.rank < rules.unsaidRank));
	const painted = join(found.filter(({said}) => said !== 'bare'));

	painted.forEach(place => {
		place.lean = getLean(place, getWalk(place) ?? getOtherHalf(place, painted));
	});

	const claims = new Map<Arm, {place: Place; distance: number}[]>();

	for (const place of painted) {
		const entry = getEntry(place);

		if (entry && (entry.gap <= -MostMove || entry.arm.near >= MaxNear)) {
			plan.inner.add(entry.arm);
			addFree(place);
		} else if (entry) {
			claims.set(entry.arm, [...claims.get(entry.arm) ?? [], {place, distance: entry.distance}]);
		} else {
			addFree(place);
		}
	}

	for (const [arm, all] of claims) {
		const [first, ...others] = all.sort((a, b) => a.distance - b.distance);

		if (plan.inner.has(arm)) {
			all.forEach(({place}) => addFree(place));
			continue;
		}

		plan.arms.set(arm, {distance: first.distance, lean: first.place.lean});
		others.forEach(({place}) => addFree(place));
	}

	for (const place of found.filter(({said}) => said === 'bare')) {
		const entry = getEntry(place);

		if (entry && !plan.arms.has(entry.arm) && !plan.inner.has(entry.arm)) {
			plan.bare.add(entry.arm);
		}
	}

	leaveOutRest();

	return plan;

	function getPlace([x, z]: Point, said: Said): Place | null {
		let best: {arm: Arm; t: number; gap: number} | null = null;

		for (const arm of roads.find(x, z, x, z)) {
			const {node, to} = arm;
			const length = getLength(arm);
			const t = Math.min(1, Math.max(0, ((x - node.x) * arm.dx + (z - node.z) * arm.dz) / length));
			const gap = Math.hypot(node.x + (to.x - node.x) * t - x, node.z + (to.z - node.z) * t - z);

			// Where roads share the point, the bigger one
			if (gap <= rules.onRoad && (!best || gap < best.gap - 0.05 || gap < best.gap + 0.05 && arm.rank > best.arm.rank)) {
				best = {arm, t, gap};
			}
		}

		if (!best) {
			return null;
		}

		const {arm, t} = best;
		const length = getLength(arm);
		const back = getReverse(arm);
		const ahead = getArmPath(arm, t * length, t * length + Heading);
		const behind = back ? getArmPath(back, (1 - t) * length, (1 - t) * length + Heading) : [];
		const [[ax, az], [bx, bz]] = [behind[behind.length - 1] ?? [arm.node.x, arm.node.z], ahead[ahead.length - 1] ?? [arm.to.x, arm.to.z]];
		const reach = Math.hypot(bx - ax, bz - az);

		return {
			x: arm.node.x + arm.dx * length * t, z: arm.node.z + arm.dz * length * t, said, arm, along: t * length, lean: 0,
			dx: reach > 0.1 ? (bx - ax) / reach : arm.dx, dz: reach > 0.1 ? (bz - az) / reach : arm.dz
		};
	}

	/** Those drawn twice on the same road, as one between both */
	function join(all: Place[]): Place[] {
		const joined: Place[] = [];

		for (const place of all) {
			const i = joined.findIndex(({x, z, dx, dz}) =>
				Math.abs((place.x - x) * dx + (place.z - z) * dz) <= rules.samePlace && Math.abs((place.x - x) * dz - (place.z - z) * dx) < 1);
			const both = i === -1 ? null : getPlace([(joined[i].x + place.x) / 2, (joined[i].z + place.z) / 2], 'painted');

			if (both) {
				joined[i] = both;
			} else {
				joined.push(place);
			}
		}

		return joined;
	}

	/** Which way people walk over the road there, on the lines of the map */
	function getWalk({x, z, dx, dz, arm}: Place): Point | null {
		const reach = Math.max(LeastWalk, arm.road.halfWidth);
		/** To the left and to the right of the road, the one that goes most straight over it */
		const ends: (Point | null)[] = [null, null];
		const getSquare = ([u, v]: Point): number => Math.abs(u * dz - v * dx) / Math.hypot(u, v);

		for (const walk of walkGrid.find(x, z, x, z)) {
			for (const line of [walk, walk.slice().reverse()]) {
				const end = getEnd(line, x, z, reach);

				if (end) {
					const side = Number(end[0] * dz - end[1] * dx > 0);

					ends[side] = ends[side] && getSquare(ends[side]) >= getSquare(end) ? ends[side] : end;
				}
			}
		}

		const [left, right] = ends;

		return left && right ? [right[0] - left[0], right[1] - left[1]] : left ?? right;
	}

	/** From the crossing on one half of a divided road to the one on the other half */
	function getOtherHalf({x, z, dx, dz, arm}: Place, all: Place[]): Point | null {
		let nearest: Point | null = null;

		for (const other of all) {
			const [u, v] = [other.x - x, other.z - z];
			const [beside, along] = [Math.abs(u * dz - v * dx), Math.abs(u * dx + v * dz)];

			if (
				beside > 1 && beside < arm.road.halfWidth + other.arm.road.halfWidth + WidestMedian && along <= beside * steepest &&
				Math.abs(dx * other.dx + dz * other.dz) > 0.9 && (!nearest || Math.hypot(u, v) < Math.hypot(...nearest))
			) {
				nearest = [u, v];
			}
		}

		return nearest;
	}

	/** Meters along the road per meter across it: the same number seen from either end of the road */
	function getLean({dx, dz}: Place, walk: Point | null): number {
		const across = walk ? walk[0] * dz - walk[1] * dx : 0;
		const lean = across === 0 ? 0 : (walk[0] * dx + walk[1] * dz) / across;

		return Math.abs(lean) <= steepest ? lean : 0;
	}

	/** The junctions to both sides, and how far the crossing is from each: from the node, and from the edge of the junction */
	function getEnds({arm, along}: Place, isPastMouths: boolean): {arm: Arm; distance: number; gap: number}[] {
		return [{from: arm, done: along}, {from: getReverse(arm), done: getLength(arm) - along}].flatMap(({from, done}) => {
			const next = from ? getNextNode(from, Limit, isPastMouths) : null;

			return next?.arm && next.node.arms.length > 2 ?
				[{arm: next.arm, distance: next.distance - done, gap: next.distance - done - next.arm.near}] : [];
		}).sort((a, b) => a.gap - b.gap);
	}

	/** The arm of a junction a crossing is at, if it is */
	function getEntry(place: Place): {arm: Arm; distance: number; gap: number} | null {
		const [nearest] = getEnds(place, true);

		return nearest && nearest.gap <= rules.junctionReach && isEntry(nearest.arm) ? nearest : null;
	}

	function addFree(place: Place): void {
		const {x, z, arm, dx, dz, lean} = place;
		const isWithin = getEnds(place, true).some(end => isShortLink(end.arm));
		// It is one of the junction it lies next to, also where the road just goes on through that
		const [nearest] = getEnds(place, false);

		if (nearest && nearest.gap <= rules.junctionReach) {
			const group = getCrossing(nearest.arm.node, groups);

			passed.set(group, (passed.get(group) ?? 0) + 1);
		}

		plan.free.push({x, z, arm, dx, dz, lean, hasStops: arm.rank > 1 && !isWithin});
	}

	/** Where somebody drew the crossings of a junction, the ones he left out are not there */
	function leaveOutRest(): void {
		const seen = new Set<Set<RoadNode>>();

		for (const node of [...Array.from(plan.arms.keys()).map(arm => arm.node), ...Array.from(passed.keys()).flatMap(group => Array.from(group))]) {
			const group = getCrossing(node, groups);

			if (seen.has(group)) {
				continue;
			}

			seen.add(group);

			const arms = Array.from(group).flatMap(member => member.arms);
			const drawn = arms.filter(arm => plan.arms.has(arm)).length + (passed.get(group) ?? 0);
			const others = arms.filter(arm => !plan.arms.has(arm) && !plan.bare.has(arm) && !plan.inner.has(arm) && isEntry(arm) && hasCrossingByRule(arm));

			if (drawn >= (drawn + others.length) * rules.leastShare) {
				others.forEach(arm => plan.bare.add(arm));
			}
		}
	}
}

/** How far a line gets from a point on it, `reach` meters on. Null where it does not pass there, or ends there */
function getEnd(line: Point[], x: number, z: number, reach: number): Point | null {
	/** Where the line was last, seen from the point */
	let last: Point | null = null;

	for (let i = 1; i < line.length; i++) {
		const [[ax, az], [bx, bz]] = [line[i - 1], line[i]];
		const [dx, dz] = [bx - ax, bz - az];

		if (!last) {
			const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
			const place: Point = [ax + dx * t - x, az + dz * t - z];

			last = Math.hypot(...place) < OnWalk ? place : null;
		}

		if (last) {
			const [before, after] = [Math.hypot(...last), Math.hypot(bx - x, bz - z)];

			if (after >= reach) {
				const t = (reach - before) / (after - before);

				return [last[0] + (bx - x - last[0]) * t, last[1] + (bz - z - last[1]) * t];
			}

			last = [bx - x, bz - z];
		}
	}

	return last && Math.hypot(...last) > 1 ? last : null;
}
