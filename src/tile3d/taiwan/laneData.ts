import type {Connector, Junction, Lane, LaneGraph, TurnBox} from './laneGraph.ts';
import type {Point} from './roadNetwork.ts';

/** Lanes between threads and between tiles. In meters */

const Version = 1;
const Turns: Connector['turn'][] = ['left', 'ahead', 'right', 'back'];
/** Written beside what was there before motorways: without them the numbers are the same as ever */
const Kinds: Lane['motorway'][] = [undefined, 'main', 'ramp'];
const TurnBits = 4;
/** Two ends of one lane at the border of two tiles are no further apart: less than half the way to the lane beside it */
const MaxGap = 1;

/** All of it as numbers, to hand over to another thread: `postMessage(data, [data.buffer])` */
export function packLaneGraph({lanes, connectors, junctions, turnBoxes}: LaneGraph): Float32Array {
	const data = [Version, lanes.length, connectors.length, junctions.length, turnBoxes.length];
	const addPoints = (points: Point[]): void => {
		data.push(points.length);
		points.forEach(([x, z]) => data.push(x, z));
	};

	for (const {points, width, rank, road, index, isCutAtStart, isCutAtEnd, hasStopLine, hasSignals, scooterBox, motorway, givesWay, leaves} of lanes) {
		data.push(width, rank, road, index, scooterBox, +isCutAtStart + +isCutAtEnd * 2 + +hasStopLine * 4 + +hasSignals * 8 +
			+!!givesWay * 16 + +!!leaves * 32 + Kinds.indexOf(motorway) * 64);
		addPoints(points);
	}

	for (const {from, to, junction, turn, points, givesWay, leaves} of connectors) {
		data.push(from, to, junction, Turns.indexOf(turn) + +!!givesWay * TurnBits + +!!leaves * TurnBits * 2);
		addPoints(points);
	}

	junctions.forEach(({x, z, roads, hasSignals}) => data.push(x, z, roads, +hasSignals));
	turnBoxes.forEach(({x, z, dx, dz, junction, from, behind}) => data.push(x, z, dx, dz, junction, from, behind));

	return new Float32Array(data);
}

export function unpackLaneGraph(data: Float32Array): LaneGraph {
	let at = 0;
	const read = (): number => data[at++];
	const readMany = <T>(count: number, one: () => T): T[] => Array.from({length: count}, one);
	const readPoints = (): Point[] => readMany(read(), () => [read(), read()]);
	const version = read();

	if (version !== Version) {
		throw new Error(`Not a lane graph this version can read: ${version}`);
	}

	const [laneCount, connectorCount, junctionCount, boxCount] = readMany(4, read);
	const lanes = readMany(laneCount, (): Lane => {
		const [width, rank, road, index, scooterBox, flags] = readMany(6, read);

		return {
			points: readPoints(), width, rank, road, index, next: [], isCutAtStart: (flags & 1) > 0, isCutAtEnd: (flags & 2) > 0,
			hasStopLine: (flags & 4) > 0, hasSignals: (flags & 8) > 0, scooterBox,
			...flags >= 64 && {motorway: Kinds[flags >> 6]}, ...(flags & 16) > 0 && {givesWay: true as const}, ...(flags & 32) > 0 && {leaves: true as const}
		};
	});
	const connectors = readMany(connectorCount, (): Connector => {
		const [from, to, junction, turn] = readMany(4, read);

		return {
			from, to, junction, turn: Turns[turn % TurnBits], points: readPoints(),
			...(turn & TurnBits) > 0 && {givesWay: true as const}, ...(turn & TurnBits * 2) > 0 && {leaves: true as const}
		};
	});

	connectors.forEach(({from}, i) => lanes[from].next.push(i));

	return {
		lanes, connectors,
		junctions: readMany(junctionCount, (): Junction => ({x: read(), z: read(), roads: read(), hasSignals: read() === 1})),
		turnBoxes: readMany(boxCount, (): TurnBox => {
			const [x, z, dx, dz, junction, from, behind] = readMany(7, read);

			return {x, z, dx, dz, junction, from, behind};
		})
	};
}

/**
 * Which lanes of a tile go on into which of the one next door: pairs of indices. The other way round is another question
 * @param offset from the corner of the first tile to that of the second
 */
export function joinLaneGraphs(from: Pick<LaneGraph, 'lanes'>, to: Pick<LaneGraph, 'lanes'>, [offsetX, offsetZ]: Point): [number, number][] {
	const pairs: {gap: number; pair: [number, number]}[] = [];
	const getWay = ([ax, az]: Point, [bx, bz]: Point): Point => {
		const length = Math.hypot(bx - ax, bz - az) || 1;

		return [(bx - ax) / length, (bz - az) / length];
	};
	const starts = to.lanes.map(({points, isCutAtStart}, i) => ({i, isCutAtStart, points})).filter(({isCutAtStart}) => isCutAtStart)
		.map(({i, points}) => ({i, x: points[0][0] + offsetX, z: points[0][1] + offsetZ, way: getWay(points[0], points[1])}));

	from.lanes.forEach(({points, isCutAtEnd}, i) => {
		if (!isCutAtEnd) {
			return;
		}

		const end = points[points.length - 1];
		const [dx, dz] = getWay(points[points.length - 2], end);

		for (const start of starts) {
			const gap = Math.hypot(start.x - end[0], start.z - end[1]);

			if (gap < MaxGap && start.way[0] * dx + start.way[1] * dz > 0.5) {
				pairs.push({gap, pair: [i, start.i]});
			}
		}
	});

	// The nearest first, each end once
	const taken: [Set<number>, Set<number>] = [new Set(), new Set()];

	return pairs.sort((a, b) => a.gap - b.gap).map(({pair}) => pair).filter(([a, b]) => {
		const isFree = !taken[0].has(a) && !taken[1].has(b);

		if (isFree) {
			taken[0].add(a);
			taken[1].add(b);
		}

		return isFree;
	});
}
