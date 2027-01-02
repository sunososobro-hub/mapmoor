import {
	Approach, ArrowLength, BarLength, BoxRearLine, Exits, getApproach, getCrossing, getExits, getLaneExits, getPlainEnd, isShortLink, StopWidth
} from './approach.ts';
import {ClearInset} from './roadEdge.ts';
import {Arm, Point, RoadNode} from './roadNetwork.ts';

export {getLaneExits, isShortLink, MinLink} from './approach.ts';

/**
 * White paint where roads meet, by the Taiwanese rules (issue #197): crossings, stop lines, the box in which scooters
 * wait before the cars, and arrows that say where a lane may go. Where the lines are and where a lane may go is worked out in
 * approach.ts. All sizes are in meters.
 */

/** A strip along a line, or an outline to fill */
export interface Paint {
	points: Point[];
	/** Null for an outline */
	width: number | null;
}

/**
 * A stop line with the box behind it, which reaches over the place of drains and red lines at the edge of the road. Where there are some, it
 * ends at the white line along the edge instead (#153)
 */
export interface StopPaint {
	/** Its pieces in the list of all paint: the first one, and how many */
	index: number;
	count: number;
	/** What it covers of the edge of the road, on the left and on the right of who waits there. Null on the side of the other lanes */
	edges: [Point[] | null, Point[]];
	/** The same pieces, drawn back from the left or the right edge */
	draw(isLeftTaken: boolean, isRightTaken: boolean): Paint[];
}

export interface ArmPaint {
	/** Meters from the node to where the lane lines begin */
	end: number;
}

interface Box {
	x: number;
	z: number;
	dx: number;
	dz: number;
	along: number;
	across: number;
}

const BarWidth = 0.4;
/** From the edge of the road to the end of a stop line */
const StopInset = 0.2;
const BarStep = 0.9;
const BarEdgeGap = 0.3;
/** Bars go on beyond the lanes where the corner opens, up to this far */
const MaxFlare = 3;
const BoxLine = 0.15;
/** The tile next door paints the same, so what crosses the border is whole */
const Overhang = 40;

/** A scooter from the side as it is painted on the road, one unit wide; the head up */
const Scooter: {line: Point[]; width: number}[] = [
	...[-0.42, 0.42].map(middle => ({
		line: Array.from({length: 11}, (_, i): Point => [middle + 0.2 * Math.cos(i * Math.PI / 5), 0.2 + 0.2 * Math.sin(i * Math.PI / 5)]),
		width: 0.09
	})),
	{line: [[-0.42, 0.24], [-0.36, 0.46], [-0.02, 0.44], [0.02, 0.24], [0.22, 0.24], [0.34, 0.8], [0.2, 0.86]], width: 0.1},
	{line: [[-0.5, 0.56], [-0.04, 0.56]], width: 0.12}
];
const ScooterWidth = 1.1;
const ScooterLength = 2;

/** Outlines of an arrow, [to the right, ahead], from the end of its shaft */
export function getArrow({left, ahead, right}: Exits): Point[][] {
	const half = 0.09;
	const outlines: Point[][] = [];
	const turnAt = ahead ? 2 : 3.2;

	outlines.push([[-half, 0], [half, 0], [half, ahead ? 3.2 : turnAt + half], [-half, ahead ? 3.2 : turnAt + half]]);

	if (ahead) {
		outlines.push([[-0.35, 3.1], [0.35, 3.1], [0, ArrowLength]]);
	}

	for (const side of [left ? -1 : 0, right ? 1 : 0]) {
		if (side !== 0) {
			const branch: Point[] = [[0, turnAt - 0.35], [0.5 * side, turnAt - 0.05], [0.5 * side, turnAt + 0.3], [0, turnAt]];
			const head: Point[] = [[0.45 * side, turnAt - 0.55], [0.95 * side, turnAt + 0.35], [0.45 * side, turnAt + 0.95]];

			outlines.push(...[branch, head]);
		}
	}

	return outlines;
}

/** One of the white bars of a crossing */
export const isCrossingBar = ({points, width}: Paint): boolean => width === BarWidth && points.length === 2 &&
	Math.abs(Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]) - BarLength) < 1e-6;

/** The ground a piece of paint takes, as strips. The bars of a crossing take the gaps between them too */
export const getTakenGround = (paint: Paint): {line: Point[]; width: number} =>
	({line: paint.points, width: isCrossingBar(paint) ? BarStep : paint.width});

const getBox = ([ax, az]: Point, [bx, bz]: Point, width: number): Box => {
	const length = Math.hypot(bx - ax, bz - az);

	return {x: (ax + bx) / 2, z: (az + bz) / 2, dx: (bx - ax) / length, dz: (bz - az) / length, along: length / 2, across: width / 2};
};

export function doBoxesOverlap(p: Box, q: Box): boolean {
	return [p, q].flatMap(({dx, dz}) => [[dx, dz], [-dz, dx]]).every(([nx, nz]) => {
		const reach = [p, q].reduce((sum, box) =>
			sum + box.along * Math.abs(box.dx * nx + box.dz * nz) + box.across * Math.abs(box.dx * nz - box.dz * nx), 0);

		return Math.abs((p.x - q.x) * nx + (p.z - q.z) * nz) < reach - 1e-6;
	});
}

export default function getJunctionPaint(
	network: RoadNode[],
	isPaved: (x: number, z: number) => boolean,
	size: number
): {paint: Paint[]; arms: Map<Arm, ArmPaint>; stops: StopPaint[]} {
	const paint: Paint[] = [];
	const stops: StopPaint[] = [];
	const arms = new Map<Arm, ArmPaint>();
	const crossings = new Map<RoadNode, Set<RoadNode>>();
	/** Of each crossing, so that two of them never lie over each other */
	const taken: Box[] = [];
	/** Bars beyond the lanes, when all the others have their place */
	const flares: (() => void)[] = [];

	for (const node of network) {
		if (
			node.arms.length < 3 || node.rank < 2 ||
			node.x < -Overhang || node.z < -Overhang || node.x > size + Overhang || node.z > size + Overhang
		) {
			continue;
		}

		for (const arm of node.arms) {
			if (arm.rank < 2 || !node.isFull && arm.rank === node.rank || isShortLink(arm)) {
				continue;
			}

			const approach = getApproach(arm);

			arms.set(arm, {end: approach ? paintApproach(arm, approach) : getPlainEnd(arm)});
		}
	}

	flares.forEach(add => add());

	return {paint, arms, stops};

	/** How much of the arm it takes */
	function paintApproach(arm: Arm, {start, length, at, incoming, outgoing, inner, laneWidth, stop, rear, arrows}: Approach): number {
		const half = arm.road.halfWidth;
		const own = getBox(at(0, 0), at(length, 0), half * 2);

		// Two roads drawn over each other, such as a bus lane in the big road: one set of bars, and no lines through it
		if (taken.some(box => doBoxesOverlap(box, own))) {
			return start + length;
		}

		taken.push(own);

		const count = Math.floor((half * 2 - BarEdgeGap * 2 - BarWidth) / BarStep) + 1;
		const addBar = (side: number): void => {
			paint.push({points: [at(0, side), at(BarLength, side)], width: BarWidth});
		};

		for (let i = 0; i < count; i++) {
			addBar((i - (count - 1) / 2) * BarStep);
		}

		flares.push(() => [-1, 1].forEach(direction => {
			for (let more = 1; more * BarStep <= MaxFlare; more++) {
				const side = direction * ((count - 1) / 2 + more) * BarStep;
				const outside = side + direction * (BarWidth / 2 + 0.15);
				const bar = getBox(at(0, side), at(BarLength, side), BarWidth);

				if (
					![0, BarLength].every(along => isPaved(...at(along, outside))) ||
					taken.some(box => box !== own && doBoxesOverlap(box, bar))
				) {
					break;
				}

				addBar(side);
				taken.push(bar);
			}
		}));

		if (stop === null) {
			return start + BarLength + 0.3;
		}

		const getLane = (i: number): number => inner + laneWidth * (i + 0.5);
		const drawStop = (isLeftTaken: boolean, isRightTaken: boolean): Paint[] => {
			const from = outgoing > 0 ? inner + 0.1 : inner + (isLeftTaken ? ClearInset : StopInset);
			const to = half - (isRightTaken ? ClearInset : StopInset);
			const pieces: Paint[] = [{points: [at(stop, from), at(stop, to)], width: StopWidth}];

			if (rear !== null) {
				pieces.push({points: [at(rear, from), at(rear, to)], width: BoxRearLine});
				[from + BoxLine / 2, to - BoxLine / 2].forEach(side => pieces.push({points: [at(stop, side), at(rear, side)], width: BoxLine}));

				for (let i = 0; i < incoming; i++) {
					// In the middle of what is left of the lane
					const shift = (Number(isLeftTaken && i === 0) - Number(isRightTaken && i === incoming - 1)) * (ClearInset - StopInset) / 2;

					for (const {line: stroke, width} of Scooter) {
						pieces.push({
							points: stroke.map(([u, v]) => at(rear - 0.7 - v * ScooterLength, getLane(i) + shift + u * ScooterWidth)), width
						});
					}
				}
			}

			return pieces;
		};
		const getEdge = (side: number): Point[] => {
			const [near, far] = [stop - StopWidth / 2, rear === null ? stop + StopWidth / 2 : rear + BoxRearLine / 2];
			const clear = side - Math.sign(side) * ClearInset;

			return [at(near, clear), at(far, clear), at(far, side), at(near, side)];
		};
		const pieces = drawStop(false, false);

		stops.push({
			index: paint.length, count: pieces.length, draw: drawStop,
			edges: [outgoing > 0 ? null : getEdge(inner), getEdge(half)]
		});
		paint.push(...pieces);

		if (arrows !== null) {
			getLaneExits(incoming, getExits(arm, getCrossing(arm.node, crossings))).forEach((exits, i) => {
				getArrow(exits).forEach(outline => paint.push({
					points: outline.map(([u, v]) => at(arrows - v, getLane(i) + u)), width: null
				}));
			});
		}

		return start + (rear === null ? stop + StopWidth / 2 : rear + BoxRearLine / 2);
	}
}
