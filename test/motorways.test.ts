import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type { Lane, LaneGraph } from '../src/roads.d.ts';
import type { GroundPoint } from '../src/earthworks.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { readMap } from './roadTile.mjs';

// Motorways and ramps in the lane graph (#168). Points are [north, east]; traffic keeps to the right
type Road = { points: GroundPoint[]; halfWidth: number; roadClass: string; lanesForward: number; lanesBackward: number };
const api: typeof import('../src/roads.d.ts') = load();
const { getLaneGraph, shareLanes } = inside(`
	export {default as getLaneGraph} from './tile3d/taiwan/laneGraph.ts';
	export {shareLanes} from './tile3d/taiwan/ramps.ts';
`);
const Size = 611.4962158203125;
const road = (points: GroundPoint[], lanes: number, roadClass = 'motorway', back = 0): Road =>
	({ points, halfWidth: lanes + back === 1 ? 2 : (lanes + back) * 1.5, roadClass, lanesForward: lanes, lanesBackward: back });
const ramp = (points: GroundPoint[], lanes = 1): Road => road(points, lanes, 'motorway_link');
const graph = (roads: Road[], more: object = {}): LaneGraph => getLaneGraph({ roads, signals: [], size: 600, ramps: { reach: 250, overlap: 0.5 }, ...more });
const last = <T>(list: T[]): T => list[list.length - 1]!;
const gap = ([ax, az]: GroundPoint, [bx, bz]: GroundPoint): number => Math.hypot(ax - bx, az - bz);
const way = (a: GroundPoint, b: GroundPoint): GroundPoint => [(b[0] - a[0]) / gap(a, b), (b[1] - a[1]) / gap(a, b)];

/** From which lane to which, as `main2 > ramp0`, with what is said of it */
const ways = ({ lanes, connectors }: LaneGraph): string[] => connectors.map(({ from, to, givesWay, leaves }) =>
	`${[from, to].map(i => `${lanes[i]!.motorway ?? 'street'}${lanes[i]!.index}`).join(' > ')}${givesWay ? ' givesWay' : ''}${leaves ? ' leaves' : ''}`).sort();

/** What holds wherever motorways are */
function check({ lanes, connectors, junctions }: LaneGraph, size = 600): void {
	connectors.forEach(({ from, to, junction, points }, i) => {
		const [a, b] = [lanes[from]!, lanes[to]!];

		assert.ok(junctions[junction] && a.next.includes(i) && !a.isCutAtEnd && !b.isCutAtStart && points.flat().every(Number.isFinite));
		assert.ok(gap(last(a.points), points[0]!) < 1e-6 && gap(last(points), b.points[0]!) < 1e-6, 'no gap between them');
	});
	junctions.forEach(({ x, z }) => assert.ok(x >= 0 && z >= 0 && x < size && z < size));
}

const isLost = ({ lanes, connectors }: LaneGraph): { ends: Lane[]; starts: Lane[] } => {
	const fed = new Set(connectors.map(({ to }) => to));

	return {
		ends: lanes.filter(({ motorway, isCutAtEnd, next }) => motorway && !isCutAtEnd && next.length === 0),
		starts: lanes.filter(({ motorway, isCutAtStart }, i) => motorway && !isCutAtStart && !fed.has(i))
	};
};

/** Meters of lanes that lie on each other, of those that part from the same place or come to the same one */
function getOverlap({ lanes, connectors }: LaneGraph): number {
	let meters = 0;

	for (const side of ['from', 'to'] as const) {
		const at = new Map<number, Set<number>>();

		connectors.forEach(one => at.set(one.junction, (at.get(one.junction) ?? new Set()).add(one[side])));

		for (const ids of at.values()) {
			for (const [a, b] of [...ids].flatMap(i => [...ids].filter(j => i < j).map(j => [lanes[i]!, lanes[j]!] as const))) {
				if (!a.motorway || !b.motorway || a.road === b.road) continue;

				for (let i = 1; i < a.points.length; i++) {
					const [p, q] = [a.points[i - 1]!, a.points[i]!], steps = Math.ceil(gap(p, q)), [dx, dz] = way(p, q);

					for (let k = 0; k < steps; k++) {
						const at: GroundPoint = [p[0] + (q[0] - p[0]) * k / steps, p[1] + (q[1] - p[1]) * k / steps];
						const isOn = b.points.slice(1).some((to, j) => {
							const from = b.points[j]!, [ex, ez] = way(from, to), along = Math.min(gap(from, to), Math.max(0, (at[0] - from[0]) * ex + (at[1] - from[1]) * ez));

							return ex * dx + ez * dz > 0.9 && gap(at, [from[0] + ex * along, from[1] + ez * along]) < 2.2;
						});

						if (isOn) meters += gap(p, q) / steps;
					}
				}
			}
		}
	}

	return meters;
}

const north = road([[-50, 300], [300, 300], [650, 300]], 3);

describe('ways on and off a motorway', () => {
	test('one leaves from the outer lane only, and the others go on', () => {
		const g = graph([north, ramp([[300, 300], [400, 320], [500, 400], [500, 650]])]);

		check(g);
		assert.deepEqual(ways(g), ['main0 > main0', 'main1 > main1', 'main2 > main2', 'main2 > ramp0 leaves']);
		assert.deepEqual(g.lanes.filter(({ leaves }) => leaves).map(({ index, motorway }) => [motorway, index]), [['main', 2]]);
		// Until the ramp is clear of the motorway: half of each, less the half meter that may be
		const start = g.lanes.find(({ motorway, isCutAtStart }) => motorway === 'ramp' && !isCutAtStart)!.points[0]!;
		assert.ok(Math.abs(start[1] - 300 - 6) < 0.15, `${start}`);
		assert.equal(getOverlap(g), 0);
	});

	test('it does not weave on the way out', () => {
		const g = graph([north, ramp([[300, 300], [400, 320], [500, 400], [500, 650]])]), { points } = g.connectors.find(({ leaves }) => leaves)!;

		points.slice(1).forEach(([, z], i) => assert.ok(z >= points[i]![1] - 0.02, 'never back to the left'));
		points.slice(2).forEach((c, i) => assert.ok(way(points[i]!, points[i + 1]!)[0] * way(points[i + 1]!, c)[0] + way(points[i]!, points[i + 1]!)[1] * way(points[i + 1]!, c)[1] > Math.cos(0.12)));
	});

	test('one joins on the outer lane and gives way to those who are on it', () => {
		const g = graph([north, ramp([[100, 650], [100, 400], [200, 320], [300, 300]])]);

		check(g);
		assert.deepEqual(ways(g), ['main0 > main0', 'main1 > main1', 'main2 > main2', 'ramp0 > main2 givesWay']);
		assert.deepEqual(g.lanes.filter(({ givesWay }) => givesWay).map(({ motorway }) => motorway), ['ramp']);
		assert.equal(getOverlap(g), 0);
	});

	test('from the left it is the lane on the left', () => {
		const off = graph([north, ramp([[300, 300], [400, 280], [500, 200], [500, -50]])]), on = graph([north, ramp([[100, -50], [100, 200], [200, 280], [300, 300]])]);

		assert.deepEqual(ways(off).filter(one => one.includes('ramp')), ['main0 > ramp0 leaves']);
		assert.deepEqual(ways(on).filter(one => one.includes('ramp')), ['ramp0 > main0 givesWay']);
	});

	test('a lane of its own: nobody has to give way, and the lane that ends in a ramp leads nowhere else', () => {
		const on = graph([road([[-50, 300], [300, 300]], 2), road([[300, 300], [650, 300]], 3), ramp([[100, 650], [100, 400], [200, 320], [300, 300]])]);
		const off = graph([road([[-50, 300], [300, 300]], 3), road([[300, 300], [650, 300]], 2), ramp([[300, 300], [400, 320], [500, 400], [500, 650]])]);

		[on, off].forEach(one => check(one));
		assert.deepEqual(ways(on), ['main0 > main0', 'main1 > main1', 'ramp0 > main2']);
		assert.deepEqual(ways(off), ['main0 > main0', 'main1 > main1', 'main2 > ramp0 leaves']);
	});

	test('two motorways part and join', () => {
		const east: GroundPoint[] = [[300, 300], [400, 330], [500, 420], [520, 650]], west: GroundPoint[] = [[300, 300], [400, 290], [650, 200]];
		const part = graph([road([[-50, 300], [300, 300]], 3), road(west, 2), road(east, 2)]), join = graph([road(west.slice().reverse(), 2), road(east.slice().reverse(), 2), road([[300, 300], [-50, 300]], 3)]);

		[part, join].forEach(one => {
			check(one);
			assert.deepEqual(isLost(one), { ends: [], starts: [] });
			assert.equal(getOverlap(one), 0);
		});
		assert.equal(part.connectors.length, 4);
		assert.equal(join.connectors.filter(({ givesWay }) => givesWay).length, 1);
	});

	test('on and off again with no room between is one place: one may go from the one ramp to the other, or stay', () => {
		const g = graph([north, ramp([[100, 650], [100, 400], [200, 320], [300, 300]]), ramp([[320, 300], [420, 320], [500, 400], [500, 650]])].map(one => one === north ?
			{ ...north, points: [[-50, 300], [300, 300], [320, 300], [650, 300]] as GroundPoint[] } : one));

		check(g);
		assert.equal(g.junctions.length, 1);
		assert.deepEqual(ways(g), ['main0 > main0', 'main1 > main1', 'main2 > main2', 'main2 > ramp0 leaves', 'ramp0 > main2 givesWay', 'ramp0 > ramp0 givesWay leaves']);
	});

	test('no lane leads into the air where there are more or fewer', () => {
		for (const [from, to] of [[3, 2], [2, 3], [4, 2], [1, 3], [5, 3]] as const) {
			const g = graph([road([[-50, 300], [300, 300]], from), road([[300, 300], [650, 300]], to)]);

			check(g);
			assert.deepEqual(isLost(g), { ends: [], starts: [] }, `${from} to ${to}`);
			assert.equal(g.connectors.filter(({ givesWay }) => givesWay).length, Math.max(0, from - to), 'a lane that ends gives way');
			assert.equal(g.connectors.length, Math.max(from, to));
		}
	});

	test('every lane has a partner, whatever meets, and no two cross', () => {
		for (let count = 1; count < 7; count++) {
			for (const lanes of [[1, 3], [3, 1], [3, 2], [2, 2], [4, 1], [1, 1], [1, 3, 1], [2, 1, 1], [1, 1, 3], [3, 3]]) {
				for (const main of lanes.keys()) {
					const pairs: { shared: number; road: number; lane: number; isOwn: boolean }[] = shareLanes(count, lanes, main);

					for (let i = 0; i < count; i++) assert.ok(pairs.some(({ shared }) => shared === i), `${count} ${lanes} ${main}`);
					lanes.forEach((own, one) => { for (let i = 0; i < own; i++) assert.ok(pairs.some(({ road: r, lane }) => r === one && lane === i)); });
					pairs.forEach(a => pairs.forEach(b => assert.ok(a.road !== b.road || a.lane >= b.lane || a.shared <= b.shared, `${count} ${lanes} ${main}`)));
				}
			}
		}
	});
});

describe('beside other roads', () => {
	const street = road([[300, -50], [300, 500], [300, 650]], 2, 'primary', 2);

	test('a road over a motorway does not meet it', () => {
		const g = graph([north, street]);

		assert.deepEqual([g.junctions.length, g.connectors.length], [0, 0]);
	});

	test('nobody turns off a motorway into a track that the map draws up to it', () => {
		const g = graph([north, road([[300, 300], [300, 650]], 1, 'service', 1)]);

		check(g);
		assert.ok(g.connectors.every(({ from }) => !g.lanes[from]!.motorway));
	});

	test('a ramp ends at the lights of a street', () => {
		const g = graph([street, ramp([[650, 500], [300, 500]], 2)], { signals: [[300, 500]] });
		const coming = g.lanes.filter(({ motorway }) => motorway === 'ramp');

		check(g);
		assert.equal(coming.length, 2);
		coming.forEach(({ hasSignals, next, givesWay }) => assert.ok(hasSignals && next.length > 0 && !givesWay));
		// And nobody turns into it from its end
		assert.ok(g.connectors.every(({ to }) => g.lanes[to]!.motorway !== 'ramp'));
	});

	test('on the left everything is the other way round', () => {
		const off = ramp([[300, 300], [400, 280], [500, 200], [500, -50]]), g = graph([north, off], { drivesLeft: true });

		check(g);
		assert.deepEqual(ways(g).filter(one => one.includes('ramp')), ['main2 > ramp0 leaves']);
	});
});

type Kept = { roads: [string, number, number, number, ...number[]][]; signals: [number, number][] };
const { interchanges, tiles }: { interchanges: string[]; tiles: Record<string, Kept> } =
	JSON.parse(gunzipSync(readFileSync(new URL('fixtures/interchanges.json.gz', import.meta.url))).toString());
const maps = new Map(Object.entries(tiles).map(([key, { roads, signals }]): [string, any] => [key, {
	polylines: roads.map(([roadClass, lanesForward, lanesBackward, width, ...p]) => ({
		descriptor: { type: 'path', pathType: 'roadway', pathMaterial: 'asphalt', roadClass, lanesForward, lanesBackward, width }, nodes: p.flatMap((x, i) => i % 2 ? [] : [{ x, y: p[i + 1]! }])
	})),
	nodes: signals.map(([x, y]) => ({ x, y, descriptor: { type: 'trafficSignals' } }))
}]));
const getScale = (y: number): number => Math.cosh(Math.PI * (1 - 2 * (y + 0.5) / 65536));
const made = new Map<string, LaneGraph>();
const make = (x: number, y: number): LaneGraph | null => {
	const key = `${x}_${y}`, map = maps.get(key);

	if (map && !made.has(key)) {
		const around = api.getLaneTilesAround(map).flatMap(([dx, dy]) => maps.has(`${x + dx}_${y + dy}`) ? [{ dx, dy, map: maps.get(`${x + dx}_${y + dy}`) }] : []);

		made.set(key, api.createLaneGraph({ map, scale: getScale(y), motorways: { around } }));
	}

	return made.get(key) ?? null;
};

describe('20 interchanges from the north to the south', () => {
	test('there are 20 of them', () => assert.equal(interchanges.length, 20));

	for (const [n, key] of interchanges.entries()) {
		const [x, y] = key.split('_').map(Number) as [number, number], scale = getScale(y);

		test(`${key}: on and off, no dead ends, no lane on another`, () => {
			const g = make(x, y)!, { ends, starts } = isLost(g);

			check(g, Size / scale);
			assert.ok(g.connectors.some(({ leaves }) => leaves) || g.connectors.some(({ givesWay }) => givesWay));

			// The map itself has ends, where a motorway goes underground
			const isEnd = (at: GroundPoint): boolean => {
				const nodes: GroundPoint[][] = maps.get(key).polylines.map((line: any) => line.nodes.map((node: any) => [node.x / scale, node.y / scale]));

				return nodes.flatMap(line => [line[0]!, last(line)]).some(end => gap(end, at) < 8 && nodes.filter(line => line.some(point => gap(point, end) < 0.1)).length === 1);
			};

			assert.ok(ends.every(({ points }) => isEnd(last(points))) && starts.every(({ points }) => isEnd(points[0]!)), `${ends.map(({ points }) => last(points))} ${starts.map(({ points }) => points[0])}`);
			assert.ok(getOverlap(g) < 1, `${getOverlap(g)} m`);
		});

		if (n % 5 === 0) {
			test(`${key}: goes on in the tiles next door, also in the middle of an interchange`, () => {
				const g = make(x, y)!, on = new Set<number>(), fed = new Set<number>(), size = Size / scale;

				for (const [dx, dy] of [-1, 0, 1].flatMap(i => [-1, 0, 1].map(j => [i, j] as const))) {
					const other = dx || dy ? make(x + dx, y + dy) : null;

					if (other) {
						api.joinLaneGraphs(g, other, [-dy * size, dx * size]).forEach(([from]) => on.add(from));
						api.joinLaneGraphs(other, g, [dy * size, -dx * size]).forEach(([, to]) => fed.add(to));
					}
				}

				let count = 0;

				g.lanes.forEach(({ motorway, isCutAtStart, isCutAtEnd, points }, i) => {
					if (motorway && isCutAtEnd) assert.ok(++count && on.has(i), `ends at ${last(points)}`);
					if (motorway && isCutAtStart) assert.ok(fed.has(i), `begins at ${points[0]}`);
				});
				assert.ok(count > 2);
			});
		}

		test(`${key}: without the tiles around it still has no dead ends`, () => {
			const g = api.createLaneGraph({ map: maps.get(key), scale, motorways: true });

			check(g, Size / scale);
			assert.ok(isLost(g).ends.length <= isLost(make(x, y)!).ends.length);
		});

		test(`${key}: comes through a thread whole`, () => {
			const g = make(x, y)!, back = api.unpackLaneGraph(structuredClone(api.packLaneGraph(g)));
			const isSame = (a: any, b: any): boolean => typeof a === 'number' ? Math.abs(a - b) < 1e-4 : typeof a !== 'object' ? a === b :
				Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(name => isSame(a[name], b[name]));

			assert.ok(isSame(g, back));
		});
	}
});

describe('who does not ask for motorways gets what was there before', () => {
	/** Of the release before (8906a5b) */
	const Before: Record<string, string> = {
		'54735_28238': '3d4f022ce93c5281', '54821_28082': '7550711063933553', '54882_28049': '26b27e234c3ed4c4', '54894_28055': '68e70b3224f7086e',
		'54889_28049': '2bc98930f5663d4f', '54859_28052': 'adc5a9849149e78e', '54907_28058': 'f9b54eb52d113313', '54890_28070': 'caa0f6e13836b851',
		'54825_28082': '0f315ef468b1e48f', '54796_28108': '113c2a5e7f66aba0', '54764_28135': 'b7d2e394449fc916', '54734_28190': 'b60539b86cd6babd',
		'54721_28216': 'dd04ce9918108a42', '54724_28248': '7a42805d4e9f3ad7', '54761_28264': '9b1dd8def71d1027', '54700_28306': '472e0f3190d33deb',
		'54694_28336': '39af5adcc2235a2c', '54701_28375': 'f303a46990c71109', '54681_28412': '5bd5a6a07330a42c', '54659_28446': '37f945f65bb7a8ee',
		'54658_28470': '4d46372574a79638', '54671_28504': '58437737ae320d42', '54671_28527': '556107a150468677', '54670_28547': '26e5aff03087f30a'
	};
	const digest = (g: LaneGraph): string => createHash('sha256').update(JSON.stringify(g)).update(new Uint8Array(api.packLaneGraph(g).buffer)).digest('hex').slice(0, 16);

	for (const key of ['54735_28238', '54821_28082', '54882_28049', '54894_28055']) {
		test(`${key}: to the last bit`, async () => {
			const g = api.createLaneGraph({ map: await readMap(api, ...key.split('_').map(Number)), scale: 1.1 });

			assert.equal(digest(g), Before[key]);
		});
	}

	for (const key of interchanges.slice(0, 20)) {
		test(`${key}: to the last bit, with motorways in the tile`, () => assert.equal(digest(api.createLaneGraph({ map: maps.get(key), scale: 1.1 })), Before[key]));
	}

	test('a tile without motorways is the same with them asked for, and asks for no tiles', async () => {
		const map = await readMap(api, 54735, 28238);

		assert.deepEqual(api.getLaneTilesAround(map), []);
		assert.equal(digest(api.createLaneGraph({ map, scale: 1.1, motorways: { around: [] } })), Before['54735_28238']);
	});
});
