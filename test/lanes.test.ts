import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, test } from 'node:test';
import type { Lane, LaneGraph } from '../src/roads.d.ts';
import type { GroundPoint } from '../src/earthworks.d.ts';
import type { VectorFeatureCollection } from '../src/vector.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { materialNumbers, readMap } from './roadTile.mjs';

// The lanes of a tile and the ways from one to another (#112). Points are [north, east]
type Road = { points: GroundPoint[]; halfWidth: number; roadClass: string; lanesForward: number; lanesBackward: number };
type Input = { roads: Road[]; signals: GroundPoint[]; size: number; drivesLeft?: boolean };
const api: typeof import('../src/roads.d.ts') = load();
const { getLaneGraph, getNetworkRoads, getSignals, getLaneExits, getRoadShape } = inside(`
	export {default as getLaneGraph} from './tile3d/taiwan/laneGraph.ts';
	export {getNetworkRoads, getSignals} from './tile3d/taiwan/networkRoads.ts';
	export {getLaneExits} from './tile3d/taiwan/approach.ts';
	export {default as getRoadShape} from './tile3d/taiwan/roadShape.ts';
`);
const road = (points: GroundPoint[], forward = 1, backward = 1, roadClass = 'residential'): Road =>
	({ points, halfWidth: (forward + backward) * 1.5, roadClass, lanesForward: forward, lanesBackward: backward });
const graph = (roads: Road[], more: Partial<Input> = {}): LaneGraph => getLaneGraph({ roads, signals: [], size: 600, ...more });
const last = <T>(list: T[]): T => list[list.length - 1]!;
const gap = ([ax, az]: GroundPoint, [bx, bz]: GroundPoint): number => Math.hypot(ax - bx, az - bz);
const way = ([ax, az]: GroundPoint, [bx, bz]: GroundPoint): GroundPoint => [(bx - ax) / gap([ax, az], [bx, bz]), (bz - az) / gap([ax, az], [bx, bz])];
const endWay = ({ points }: { points: GroundPoint[] }): GroundPoint => way(points.at(-2)!, points.at(-1)!);
const startWay = ({ points }: { points: GroundPoint[] }): GroundPoint => way(points[0]!, points[1]!);
const turnsOf = ({ connectors }: LaneGraph, { next }: Lane): string[] => [...new Set(next.map(i => connectors[i]!.turn))].sort();
/** Where a lane comes from and goes to, as a compass point seen from (300, 300) */
const side = ([x, z]: GroundPoint): string => Math.abs(x - 300) > Math.abs(z - 300) ? x > 300 ? 'N' : 'S' : z > 300 ? 'E' : 'W';
const ways = ({ lanes, connectors }: LaneGraph): string[] => connectors.map(({ from, to, turn }) => `${side(lanes[from]!.points[0]!)}${side(last(lanes[to]!.points))} ${turn}`).sort();

const street = road([[-50, 300], [300, 300], [650, 300]]), cross = road([[300, -50], [300, 300], [300, 650]]);
const big = road([[-50, 300], [300, 300], [650, 300]], 3, 3, 'secondary'), bigCross = road([[300, -50], [300, 300], [300, 650]], 3, 3, 'secondary');

/** What holds for every graph */
function check({ lanes, connectors, junctions, turnBoxes }: LaneGraph, size: number): void {
	for (const line of [...lanes, ...connectors]) {
		assert.ok(line.points.length > 1 && line.points.flat().every(Number.isFinite));
	}

	connectors.forEach(({ from, to, junction, turn, points }, i) => {
		const [a, b] = [lanes[from]!, lanes[to]!];

		assert.ok(a && b && junctions[junction], 'from a lane to a lane that exist');
		assert.ok(a.next.includes(i) && !a.isCutAtEnd && !b.isCutAtStart);
		assert.ok(gap(last(a.points), points[0]!) < 1e-6 && gap(last(points), b.points[0]!) < 1e-6, 'no gap between them');
		assert.ok(from !== to);

		// It leaves and arrives the way the lanes are driven: nowhere against the traffic
		const [[ux, uz], [px, pz]] = [endWay(a), startWay({ points })], [[vx, vz], [qx, qz]] = [startWay(b), endWay({ points })];

		if (gap(points[0]!, points[1]!) > 0.3) assert.ok(ux * px + uz * pz > 0.5, `${turn} leaves its lane sideways at ${points[0]}`);
		if (gap(last(points), points.at(-2)!) > 0.3) assert.ok(vx * qx + vz * qz > 0.5, `${turn} comes in sideways at ${last(points)}`);
	});

	// Side by side: the one with the higher number is further to the right, or to the left where they drive there
	lanes.forEach(({ road: id, index }, i) => assert.equal(index, i > 0 && lanes[i - 1]!.road === id ? lanes[i - 1]!.index + 1 : 0));

	for (const { x, z } of junctions) {
		assert.ok(x >= 0 && z >= 0 && x < size && z < size, 'a junction is in this tile');
	}

	for (const { from, behind, junction, dx, dz } of turnBoxes) {
		const [hx, hz] = endWay(lanes[behind]!);

		assert.ok(junctions[junction]!.hasSignals && lanes[from] && dx * hx + dz * hz > 0.95, 'a scooter faces the way the lane behind it goes');
	}
}

describe('ways through a junction', () => {
	test('a crossing: each way left, ahead and right', () => {
		const g = graph([street, cross]);

		check(g, 600);
		assert.deepEqual(ways(g), ['EN right', 'ES left', 'EW ahead', 'NE left', 'NS ahead', 'NW right', 'SE right', 'SN ahead', 'SW left', 'WE ahead', 'WN left', 'WS right']);
		assert.deepEqual(g.junctions.map(({ x, z, roads }) => [x, z, roads]), [[300, 300, 4]]);
	});

	test('traffic keeps to the right', () => {
		const [north] = graph([street, cross]).lanes.filter(({ points }) => startWay({ points })[0] > 0.9);

		assert.ok(north!.points.every(([, z]) => Math.abs(z - 301.5) < 1e-6));
		assert.equal(north!.width, 3);
	});

	test('a street that ends at another one', () => {
		const g = graph([street, road([[300, 300], [300, 650]])]);

		check(g, 600);
		assert.deepEqual(ways(g), ['EN right', 'ES left', 'NE left', 'NS ahead', 'SE right', 'SN ahead']);
	});

	test('nobody drives into a one-way street from its end, or comes out at its start', () => {
		const g = graph([street, road([[300, 300], [300, 650]], 1, 0)]);
		const back = graph([street, road([[300, 300], [300, 650]], 0, 1)]);

		[g, back].forEach(one => check(one, 600));
		assert.deepEqual(ways(g), ['NE left', 'NS ahead', 'SE right', 'SN ahead']);
		assert.deepEqual(ways(back), ['EN right', 'ES left', 'NS ahead', 'SN ahead']);
	});

	test('at a dead end the way is back, and a one-way street that leads nowhere just ends', () => {
		const g = graph([road([[300, 300], [300, 650]])]), oneWay = graph([road([[300, 650], [300, 300]], 1, 0)]);

		check(g, 600);
		assert.deepEqual(g.connectors.map(({ turn }) => turn), ['back']);
		assert.ok(g.connectors[0]!.points.every(([, z]) => z >= 300), 'on the road');
		assert.deepEqual(oneWay.connectors, []);
		assert.deepEqual(oneWay.lanes.map(({ next, isCutAtEnd }) => [next.length, isCutAtEnd]), [[0, false]]);
	});

	test('who can go nowhere else turns back at a junction too, and nobody else does', () => {
		const g = graph([road([[-50, 300], [300, 300]]), road([[650, 300], [300, 300]], 1, 0), road([[300, 650], [300, 300]], 1, 0)]);

		check(g, 600);
		assert.deepEqual(ways(g), ['ES left', 'NS ahead', 'SS back']);
	});

	test('a ring that nothing joins goes round', () => {
		const g = graph([road([[200, 200], [400, 200], [400, 400], [200, 400], [200, 200]])]);

		assert.equal(g.lanes.length, 2);
		assert.deepEqual(g.connectors.map(({ from, to, turn }) => [from === to, turn]), [[true, 'ahead'], [true, 'ahead']]);
	});
});

describe('several lanes', () => {
	test('go where the arrows say', () => {
		const g = graph([big, bigCross]), all = { left: true, ahead: true, right: true };
		const arrows = getLaneExits(3, all).map((exits: Record<string, boolean>) => Object.keys(exits).filter(key => exits[key]).sort());

		check(g, 600);
		g.lanes.filter(({ next }) => next.length > 0).forEach(lane => assert.deepEqual(turnsOf(g, lane), arrows[lane.index]));
		// The left one into the left one, the right one into the right one, and side by side ahead
		g.connectors.forEach(({ from, to, turn }) => assert.equal(g.lanes[to]!.index, turn === 'left' ? 0 : turn === 'right' ? 2 : g.lanes[from]!.index));
	});

	test('stop at the painted line, the cars behind the scooters', () => {
		const signals: GroundPoint[] = [[300, 300]], g = graph([big, bigCross], { signals });
		const { paint } = getRoadShape({ roads: [big, bigCross], walls: [], signals, middles: [], size: 600 });
		const lines = paint.filter(({ points, width }: any) => width === 0.4 && points.length === 2 && gap(points[0], points[1]) > 5);
		const coming = g.lanes.filter(({ next }) => next.length > 0);

		assert.equal(lines.length, 4);
		assert.equal(coming.length, 12);
		coming.forEach(({ points, hasStopLine, hasSignals, scooterBox }) => {
			assert.ok(hasStopLine && hasSignals && scooterBox === 3.5);
			assert.ok(lines.some(({ points: [a, b] }: any) => Math.abs(gap(a, last(points)) + gap(last(points), b) - gap(a, b)) < 1e-6));
		});
	});

	test('a scooter that turns left waits before the traffic from the right', () => {
		const g = graph([big, bigCross], { signals: [[300, 300]] });

		check(g, 600);
		assert.equal(g.turnBoxes.length, 4);

		for (const { x, z, from, behind } of g.turnBoxes) {
			assert.ok(Math.max(Math.abs(x - 300), Math.abs(z - 300)) < 13, 'in the junction');
			assert.ok(gap([x, z], last(g.lanes[behind]!.points)) < 9);
			// Of the lane it came on it is ahead
			const [dx, dz] = endWay(g.lanes[from]!), [ex, ez] = last(g.lanes[from]!.points);
			assert.ok((x - ex) * dx + (z - ez) * dz > 0);
			// And the lane behind it goes where a left turn would
			const left = g.connectors.find(c => c.turn === 'left' && g.lanes[c.from]!.road === g.lanes[from]!.road)!;
			assert.ok(g.connectors.some(c => c.from === behind && c.turn === 'ahead' && g.lanes[c.to]!.road === g.lanes[left.to]!.road));
		}
	});

	test('none is left over where a road ends, gets narrower or wider', () => {
		const end = graph([big, road([[300, 650], [300, 300]], 3, 3, 'secondary')]);
		const joint = graph([road([[-50, 300], [300, 300]], 3, 0, 'secondary'), road([[300, 300], [650, 300]], 2, 0, 'secondary')]);
		const wider = graph([road([[-50, 300], [300, 300]], 1, 0, 'secondary'), road([[300, 300], [650, 300]], 3, 0, 'secondary')]);

		for (const g of [end, joint, wider]) {
			check(g, 600);
			assert.ok(g.lanes.every(({ next, isCutAtEnd }) => isCutAtEnd || next.length > 0));
			// Into the middle one of a street that only begins here nobody turns: it is for changing lanes
			assert.ok(g.lanes.every(({ isCutAtStart }, i) => g === end || isCutAtStart || g.connectors.some(({ to }) => to === i)));
		}

		assert.deepEqual(joint.connectors.map(({ turn }) => turn), ['ahead', 'ahead', 'ahead']);
	});

	test('a road in two halves and a crossing road are one junction', () => {
		const halves = [road([[-50, 306], [300, 306], [650, 306]], 2, 0, 'secondary'), road([[650, 294], [300, 294], [-50, 294]], 2, 0, 'secondary')];
		const g = graph([...halves, road([[300, -50], [300, 294], [300, 306], [300, 650]], 2, 2, 'secondary')]);

		check(g, 600);
		assert.deepEqual(g.junctions.map(({ roads }) => roads), [6]);
		assert.deepEqual([...new Set(ways(g))], ['EN right', 'ES left', 'EW ahead', 'NE left', 'NS ahead', 'NW right', 'SE right', 'SN ahead', 'SW left', 'WE ahead', 'WN left', 'WS right']);
	});
});

test('on the left everything is the other way round', () => {
	const g = graph([big, road([[300, 300], [300, 650]], 2, 1, 'secondary')], { drivesLeft: true, signals: [[300, 300]] });
	const right = graph([big, road([[300, 300], [300, 650]], 2, 1, 'secondary')], { signals: [[300, 300]] });

	check(g, 600);
	assert.ok(g.lanes.filter(lane => startWay(lane)[0] > 0.9).every(({ points }) => points.every(([, z]) => z < 300)));
	assert.ok(right.lanes.filter(lane => startWay(lane)[0] > 0.9).every(({ points }) => points.every(([, z]) => z > 300)));
	// To the east: across the other traffic from the south, now from the lane in the middle
	const across = g.connectors.find(({ from, to }) => side(g.lanes[from]!.points[0]!) === 'S' && side(last(g.lanes[to]!.points)) === 'E')!;
	assert.deepEqual([across.turn, g.lanes[across.from]!.index], ['right', 0]);
	assert.ok(g.connectors.some(({ turn, from }) => turn === 'left' && g.lanes[from]!.index === 2));
});

/** What of a line is within a box */
function cut(points: GroundPoint[], low: GroundPoint, high: GroundPoint): GroundPoint[][] {
	const pieces: GroundPoint[][] = [];
	let piece: GroundPoint[] | null = null;

	for (let i = 1; i < points.length; i++) {
		const [a, b] = [points[i - 1]!, points[i]!];
		let [from, to] = [0, 1];

		for (const k of [0, 1] as const) {
			const [p, q] = [(low[k] - a[k]) / (b[k] - a[k]), (high[k] - a[k]) / (b[k] - a[k])];

			if (a[k] !== b[k]) [from, to] = [Math.max(from, Math.min(p, q)), Math.min(to, Math.max(p, q))];
			else if (a[k] < low[k] || a[k] > high[k]) to = -1;
		}

		if (from >= to) { piece = null; continue; }

		const at = (t: number): GroundPoint => t === 0 ? a : t === 1 ? b : [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

		if (!piece || from > 0) pieces.push(piece = [at(from)]);
		piece.push(at(to));
		if (to < 1) piece = null;
	}

	return pieces;
}

describe('real tiles', async () => {
	const Scale = 1.1, Size = 611.4962158203125 / Scale;
	/** What the release before the lanes made of them (83edd94) */
	const Painted: Record<string, string> = {
		'54735_28238': '843 f4019b9bb500a3fa',
		'54821_28082': '415 1b9d3d4f44866d3f',
		'54882_28049': '562 71246f8bdfceff95',
		'54894_28055': '1104 d9ca7bb90d112c51'
	};
	const tiles = ['54735_28238', '54821_28082', '54882_28049', '54894_28055'];

	for (const name of tiles) {
		const map: VectorFeatureCollection = await readMap(api, ...name.split('_').map(Number));
		const g = api.createLaneGraph({ map, scale: Scale });
		const surface = api.createRoadSurface({ map, scale: Scale, materialNumbers: materialNumbers(api) });

		test(`${name}: no way against the traffic, none to nowhere, all of it on the road`, () => {
			check(g, Size);
			assert.ok(g.lanes.length > 100);
			const fed = new Set(g.connectors.map(({ to }) => g.lanes[to]!.road));
			assert.ok(g.lanes.every(({ isCutAtStart, road: id }) => isCutAtStart || fed.has(id)), 'every road can be reached');
			assert.ok(g.lanes.filter(({ isCutAtEnd, next }) => !isCutAtEnd && next.length === 0).length <= 1);

			const off = (lines: { points: GroundPoint[] }[]): number => {
				const points = lines.flatMap(({ points: line }) => line);
				return points.filter(([x, z]) => surface.shape.getDepth(x, z) < 0).length / points.length;
			};
			assert.ok(off(g.lanes) < 0.01 && off(g.connectors) < 0.02, `${off(g.lanes)} ${off(g.connectors)}`);
		});

		test(`${name}: the paint and the surface are as they were before the lanes came`, () => {
			const features = surface.getFeatures().map(({ type, ...rest }) => [type, Object.entries(rest).map(([key, v]) => [key, ArrayBuffer.isView(v) ? [...(v as Float32Array)] : v])]);

			assert.equal(`${features.length} ${createHash('sha256').update(JSON.stringify(features)).digest('hex').slice(0, 16)}`, Painted[name]);
		});

		test(`${name}: cars do what the paint says`, () => {
			const roads = getNetworkRoads(map, Scale), signals = getSignals(map, Scale);
			const { paint }: { paint: { points: GroundPoint[]; width: number | null }[] } = getRoadShape({ roads, walls: [], signals, middles: [], size: Size });
			const isInTile = ([x, z]: GroundPoint): boolean => x > 15 && z > 15 && x < Size - 15 && z < Size - 15;
			const near = ([x, z]: GroundPoint, [dx, dz]: GroundPoint, [px, pz]: GroundPoint): GroundPoint => [(px - x) * -dz + (pz - z) * dx, (px - x) * dx + (pz - z) * dz];
			const shafts = paint.filter(({ points, width }) => width === null && points.length === 4 && Math.abs(gap(points[0]!, points[1]!) - 0.18) < 1e-6 && isInTile(points[0]!));
			let agreed = 0;

			for (const { points: [a, b, c] } of shafts) {
				const tail: GroundPoint = [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2], up = way(b!, c!);
				const heads = paint.filter(({ points, width }) => width === null && points.length === 3 && points.every(p => gap(p, tail) < 6))
					.map(({ points }) => near(tail, up, [points.reduce((s, [x]) => s + x, 0) / 3, points.reduce((s, [, z]) => s + z, 0) / 3]))
					.filter(([aside, ahead]) => Math.abs(aside) < 1 && ahead > 0);
				const shown = heads.map(([aside]) => Math.abs(aside) < 0.1 ? 'ahead' : aside > 0 ? 'right' : 'left').sort();
				const lane = g.lanes.find(one => !one.isCutAtEnd && one.hasStopLine && gap(last(one.points), tail) < 30 && endWay(one)[0] * up[0] + endWay(one)[1] * up[1] > 0.95 &&
					Math.abs(near(tail, up, last(one.points))[0]) < 0.5 && near(tail, up, last(one.points))[1] > 0);

				assert.ok(lane, `a lane under the arrow at ${tail}`);
				const turns = turnsOf(g, lane);

				// An arrow may tell of a road that only others can reach; then the lane goes with the others
				if (turns.every(turn => (shown as string[]).includes(turn))) agreed++;
			}

			assert.ok(shafts.length > 1 && shafts.length - agreed <= (name === '54894_28055' ? 1 : 0), `${agreed} of ${shafts.length}`);
		});

		test(`${name}: four small tiles out of it fit together and have the same junctions`, () => {
			const roads: Road[] = getNetworkRoads(map, Scale), signals: GroundPoint[] = getSignals(map, Scale), half = Size / 2, Margin = 52;
			const parts = [0, 1].map(i => [0, 1].map(j => {
				const [x, z] = [i * half, j * half], low: GroundPoint = [x - Margin, z - Margin], high: GroundPoint = [x + half + Margin, z + half + Margin];
				const move = ([px, pz]: GroundPoint): GroundPoint => [px - x, pz - z];

				return graph(roads.flatMap(one => cut(one.points, low, high).map(points => ({ ...one, points: points.map(move) }))), {
					size: half, signals: signals.filter(([px, pz]) => px > low[0] && pz > low[1] && px < high[0] && pz < high[1]).map(move)
				});
			}));
			const count = (of: (one: LaneGraph) => number): number => parts.flat().reduce((sum, one) => sum + of(one), 0);

			parts.flat().forEach(one => check(one, half));
			assert.equal(count(({ junctions }) => junctions.length), g.junctions.length);
			assert.equal(count(({ connectors }) => connectors.length), g.connectors.length);

			parts.forEach((row, i) => row.forEach((part, j) => {
				const on = new Set<number>();

				for (const [di, dj] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as const) {
					const other = parts[i + di]?.[j + dj];

					if (other) api.joinLaneGraphs(part, other, [di * half, dj * half]).forEach(([from]) => on.add(from));
				}

				part.lanes.forEach(({ points, isCutAtEnd }, n) => {
					const [x, z] = [last(points)[0] + i * half, last(points)[1] + j * half];

					// Those at the outside of the whole tile go on elsewhere
					if (isCutAtEnd && Math.min(x, z, Size - x, Size - z) > 25) assert.ok(on.has(n), `a lane goes on at ${x}, ${z}`);
				});
			}));
		});

		test(`${name}: comes through a thread whole`, () => {
			const data = api.packLaneGraph(g), back = api.unpackLaneGraph(structuredClone(data));
			/** The same but for what 32 bits cannot hold */
			const isSame = (a: any, b: any): boolean => typeof a === 'number' ? Math.abs(a - b) < 1e-4 : typeof a !== 'object' ? a === b :
				Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => isSame(a[key], b[key]));

			assert.equal(Object.prototype.toString.call(data), '[object Float32Array]');
			assert.ok(isSame(g, back));
		});
	}

	test('numbers of another kind are refused', () => assert.throws(() => api.unpackLaneGraph(new Float32Array([9, 0, 0, 0, 0])), /version/));
});
