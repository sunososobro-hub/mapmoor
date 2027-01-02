import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Barrier, EdgePoint, MotorwayEdges, MotorwayRules } from '../src/motorways.d.ts';
import type { BridgeSegment } from '../src/bridges.d.ts';
import type { VectorFeatureCollection, VectorPolyline } from '../src/vector.d.ts';
import { load } from './built.ts';

// Motorways (#169): smooth decks, barriers and shoulders. Points are [north, east], one map unit is a meter
type At = [number, number];
const api: typeof import('../src/motorways.d.ts') & typeof import('../src/bridges.d.ts') = load();
const Numbers = { asphalt_road: 15, asphalt_unmarked_road: 16, concrete_road: 17, concrete_unmarked_road: 18 };
const Usual = { clearance: 5, perLayer: 4, slope: 0.06, minLength: 40 }, Smooth = { ...Usual, motorways: {} };
const Marks = api.getBridgeMarks(), Motorways = Marks.motorway | Marks.motorwayLink;
type Way = { id: number; points: At[]; layer: number; descriptor: object };
const way = (id: number, points: At[], roadClass = 'motorway', lanes = 3, layer = 0, more: object = {}): Way =>
	({ id, points, layer, descriptor: { type: 'path', pathType: 'roadway', roadClass, width: lanes * 3, lanesForward: lanes, lanesBackward: 0, isRoadwayMarked: true, ...more } });
const line = ({ id, points, descriptor }: Way, more: object = {}, x = 0, z = 0): VectorPolyline => ({
	type: 'polyline', osmReference: { type: 2, id }, descriptor: { ...descriptor, ...more } as VectorPolyline['descriptor'],
	nodes: points.map(([n, e]) => ({ type: 'node', x: n - x, y: e - z, rotation: 0, osmReference: { type: 0, id: 0 }, descriptor: {} }))
});
const house = (points: At[]): object => ({ type: 'area', osmReference: { type: 2, id: 999 }, descriptor: { type: 'building' }, rings: [{ type: 1, nodes: points.map(([x, y]) => ({ x, y })) }] });
const mapOf = (ways: Way[], houses: At[][] = [], x = 0, z = 0): VectorFeatureCollection => ({
	nodes: [], polylines: ways.map(w => line(w, {}, x, z)), areas: houses.map(h => house(h.map(([n, e]) => [n - x, e - z]))) as VectorFeatureCollection['areas'],
	bridges: ways.filter(w => w.layer).map(w => line(w, { type: 'bridge', bridgeLayer: w.layer }, x, z))
});
const flat = (): number => 10;
type Options = { size?: number; houses?: At[][]; rules?: MotorwayRules; ground?: (x: number, z: number) => number | null; corners?: At[]; smooth?: object };
function make(ways: Way[], { size = 4000, houses = [], rules, ground = flat, corners = [[0, 0]], smooth = Smooth }: Options = {}): MotorwayEdges & { smooth: BridgeSegment[] } {
	const tiles = corners.map(([x, z]) => {
		const map = mapOf(ways, houses, x, z), roads = api.getRoadBridges({ map, size, scale: 1, rules: smooth as typeof Smooth, materialNumbers: Numbers });

		return { x, z, roads: roads.pieces, pieces: api.getMotorways({ map, size, scale: 1, rules, isRaised: roads.isRaised }).pieces };
	});
	const decks = api.buildBridgeDecks({ tiles: tiles.map(({ x, z, roads }) => ({ x, z, pieces: roads })), getGround: ground, rules: smooth as typeof Smooth, scale: 1 });

	return { ...api.getMotorwayEdges({ tiles, getGround: ground, decks, scale: 1, rules }), smooth: decks };
}
const lengthOf = (points: EdgePoint[]): number => points.slice(1).reduce((sum, [x, , z], i) => sum + Math.hypot(x - points[i]![0], z - points[i]![2]), 0);
const nearest = (points: EdgePoint[], [x, z]: At): number => points.slice(1).reduce((least, [bx, , bz], i) => {
	const [ax, , az] = points[i]!, [dx, dz] = [bx - ax, bz - az], t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
	return Math.min(least, Math.hypot(ax + dx * t - x, az + dz * t - z));
}, Infinity);
const isAt = (barriers: Barrier[], place: At, within = 0.3): Barrier[] => barriers.filter(({ points }) => nearest(points, place) < within);
/** Change of slope from one stretch of a motorway deck to the next, for each place inside a bridge, with the length of road it happens on */
function getBends(segments: BridgeSegment[]): { bend: number; wide: number; x: number; z: number }[] {
	const ends = new Map<string, { slope: number; ux: number; uz: number; length: number }[]>(), out: ReturnType<typeof getBends> = [];

	for (const s of segments.filter(({ flags }) => flags & Motorways)) {
		for (const [x, y, z, tx, ty, tz] of [[s.ax, s.ay, s.az, s.bx, s.by, s.bz], [s.bx, s.by, s.bz, s.ax, s.ay, s.az]] as const) {
			const length = Math.hypot(tx - x, tz - z), one = { slope: (ty - y) / length, ux: (tx - x) / length, uz: (tz - z) / length, length }, key = `${x.toFixed(2)} ${z.toFixed(2)}`;

			for (const other of ends.get(key) ?? []) {
				if (one.ux * other.ux + one.uz * other.uz < -0.6) out.push({ bend: Math.abs(one.slope + other.slope), wide: (length + other.length) / 2, x, z });
			}

			ends.set(key, [...ends.get(key) ?? [], one]);
		}
	}

	return out;
}
const heightAt = (segments: BridgeSegment[], x: number, z: number): number => {
	const { top } = api.createDeckIndex({ segments }).getNearest(x, z, 1)!;
	return top;
};

describe('smooth decks of motorways', () => {
	const long = [way(1, [[500, 100], [500, 900]], 'motorway', 3, 1), way(2, [[500, 900], [500, 1300]], 'motorway', 3, 3), way(3, [[500, 1300], [500, 2200]], 'motorway', 3, 1)];
	const bumpy = (_x: number, z: number): number => 10 + 3 * Math.sin(z / 23) + (z > 1500 && z < 1540 ? 6 : 0);

	test('the slope changes little by little, where it had corners, and the deck still clears the ground', () => {
		const [before, after] = [Usual, Smooth].map(smooth => make(long, { smooth, ground: bumpy }).smooth) as [BridgeSegment[], BridgeSegment[]];
		const most = (bends: ReturnType<typeof getBends>): number => Math.max(...bends.map(({ bend }) => bend));

		assert.ok(most(getBends(before.map((s, i) => ({ ...s, flags: after[i]!.flags })))) > 0.1, 'there were corners');
		assert.ok(getBends(after).length > 200);
		getBends(after).forEach(({ bend, wide, z }) => assert.ok(bend <= wide / 400 * 1.05, `bends by ${bend} at ${z}`));
		after.forEach(s => assert.ok(s.ay - s.groundA > Math.min(5, (Math.min(s.az - 100, 2200 - s.az)) * 0.06 - 0.8) - 0.5, `${s.ay - s.groundA} over the ground at ${s.az}`));
		assert.ok(Math.abs(after[0]!.ay - bumpy(500, 100)) < 1e-6, 'it comes down where it did');
	});

	test('carriageways side by side are equally high, whatever the ground does below each', () => {
		const ground = (x: number, z: number): number => x > 500 ? 10 + 4 * Math.sin(z / 90) : 13;
		const { smooth } = make([way(1, [[490, 100], [490, 2100]], 'motorway', 3, 2), way(2, [[510, 2100], [510, 100]], 'motorway', 3, 2)], { ground });

		for (let z = 400; z < 1800; z += 50) assert.ok(Math.abs(heightAt(smooth, 490, z) - heightAt(smooth, 510, z)) < 0.25, `a step at ${z}`);
	});

	test('a ramp and the road it joins are one surface until they part', () => {
		const ways = [way(1, [[500, 100], [500, 1000]], 'motorway', 3, 2), way(2, [[500, 1000], [500, 2000]], 'motorway', 3, 2), way(3, [[500, 1000], [506, 1120], [540, 1300], [600, 1500]], 'motorway_link', 1, 1)];
		const { smooth } = make(ways), index = api.createDeckIndex({ segments: smooth }), ramp = smooth.filter(({ flags }) => flags & Marks.motorwayLink);
		let together = 0;

		for (const s of ramp.filter(({ az, ax }) => az > 1000 && ax < 506)) {
			const main = index.getHeights(s.ax, s.az).filter(h => Math.abs(h - s.ay) > 1e-9);

			together++;
			main.forEach(h => assert.ok(h - s.ay > -0.005 && h - s.ay < 0.05, `${h - s.ay} apart at ${s.az}`));
		}

		assert.ok(together > 10);
		getBends(smooth).forEach(({ bend, wide, z }) => assert.ok(bend <= wide / 400 * 1.05, `bends by ${bend} at ${z}`));
	});

	test('one above the other stays above, and roads of other kinds stay as they are', () => {
		const ways = [way(1, [[500, 100], [500, 2000]], 'motorway', 3, 1), way(2, [[100, 1000], [900, 1000]], 'motorway', 3, 2), way(3, [[100, 1400], [900, 1400]], 'primary', 4, 3)];
		const [before, after] = [Usual, Smooth].map(smooth => make(ways, { smooth }).smooth) as [BridgeSegment[], BridgeSegment[]];
		const tops = api.createDeckIndex({ segments: after }).getHeights(500, 1000).sort((a, b) => a - b);

		assert.ok(tops.at(-1)! - tops[0]! > 3.9, `only ${tops.at(-1)! - tops[0]!} apart`);
		assert.deepEqual(after.filter(({ flags }) => !(flags & Motorways)), before.filter((_, i) => !(after[i]!.flags & Motorways)));
	});

	test('without the option nothing says it is a motorway, and a place whose ground is not known waits', () => {
		assert.ok(make(long, { smooth: Usual }).smooth.every(({ flags }) => !(flags & Motorways)));
		assert.deepEqual(make(long, { ground: () => null }).smooth, []);
	});
});

describe('barriers', () => {
	test('a motorway has one in the middle and one on each side, and all of them go on over a bridge', () => {
		// traffic on the right: who goes east is in the south
		const { barriers } = make([
			way(1, [[492.5, 100], [492.5, 400]]), way(2, [[492.5, 400], [492.5, 700]], 'motorway', 3, 1), way(3, [[492.5, 700], [492.5, 1000]]),
			way(4, [[507.5, 1000], [507.5, 700]]), way(5, [[507.5, 700], [507.5, 400]], 'motorway', 3, 1), way(6, [[507.5, 400], [507.5, 100]])
		]);

		for (const z of [150, 250, 550, 850, 950]) {
			const isUp = z === 550;

			// 4 m apart: on the ground one in the middle; nothing stands between two decks, so each has its own
			for (const [x, kind, isShared] of isUp ? [[498.3, 'bridge', false], [501.7, 'bridge', false]] as const : [[500, 'median', true]] as const) {
				const [middle, ...more] = isAt(barriers, [x, z]);

				assert.equal(more.length, 0, 'not twice');
				assert.deepEqual([middle!.kind, middle!.isMedian, middle!.isShared], [kind, true, isShared]);
			}

			for (const x of [507.5 + 7.8, 492.5 - 7.8]) {
				const [side, ...others] = isAt(barriers, [x, z]);

				assert.deepEqual([side!.kind, side!.isMedian, side!.isShared, others.length], [isUp ? 'bridge' : 'outer', false, false, 0]);
			}
		}

		// and where one becomes two there is no gap
		for (const { points } of barriers.filter(b => b.isShared)) {
			for (const end of [points[0]!, points.at(-1)!].filter(([, , z]) => z > 110 && z < 990)) {
				assert.ok(barriers.filter(b => !b.isShared && nearest(b.points, [end[0], end[2]]) < 0.1).length >= 2, `a gap at ${end[2]}`);
			}
		}
	});

	test('two decks that nearly touch have one barrier, and go on until they meet below it', () => {
		const { barriers, decks } = make([way(1, [[494, 100], [494, 1000]], 'motorway', 3, 1), way(2, [[506, 1000], [506, 100]], 'motorway', 3, 1)]);
		const [middle, ...more] = isAt(barriers, [500, 504]), index = api.createDeckIndex({ segments: decks });

		assert.deepEqual([middle!.kind, middle!.isMedian, middle!.isShared, more.length], ['bridge', true, true, 0]);
		[499.6, 500.4].forEach(x => assert.ok(index.getHeights(x, 504).length > 0, `nothing below it at ${x}`));
	});

	test('on the right side of the road: 3 m of shoulder outside, 1 m inside, and the other way round where they drive on the left', () => {
		// to the east, the right is south
		const only = [way(1, [[500, 100], [500, 900]])];
		const at = (rules?: MotorwayRules): number[] => make(only, { rules }).barriers.map(({ points: [[x]] }) => x - 500).sort((a, b) => a - b);

		at().forEach((x, i) => assert.ok(Math.abs(x - [-7.8, 5.8][i]!) < 1e-3, `at ${x}`));
		at({ drivesLeft: true }).forEach((x, i) => assert.ok(Math.abs(x - [-5.8, 7.8][i]!) < 1e-3, `at ${x}`));
		assert.deepEqual(make(only).barriers.map(({ traffic }) => traffic).sort(), [-1, 1]);
	});

	const fork = (isLeaving: boolean): Way[] => {
		const ramp: At[] = [[500, 1000], [494, 1100], [485, 1200], [460, 1300], [400, 1400]];
		const mirror = (points: At[]): At[] => isLeaving ? points : points.map(([x, z]): At => [x, 2000 - z]).reverse();

		return [way(1, mirror([[500, 100], [500, 1000]])), way(2, mirror([[500, 1000], [500, 1900]])), way(3, mirror(ramp), 'motorway_link', 1)];
	};

	for (const isLeaving of [true, false]) {
		test(`open where a ramp ${isLeaving ? 'leaves' : 'joins'}, closed from the nose on, and nowhere on a roadway`, () => {
			const { barriers } = make(fork(isLeaving)), place = (x: number, z: number): At => [x, isLeaving ? z : 2000 - z];
			const south = (z: number, within: number): Barrier[] => isAt(barriers, place(500 - 4.5 - within / 2, z), within / 2);

			assert.equal(south(600, 4).length, 1, 'before the ramp the road has its own');
			// the ramp is over the edge of the road from about 1040 to 1110, and 3 m away from it at about 1140
			[1060, 1080, 1100, 1120].forEach(z => assert.equal(isAt(barriers, place(495.5 - Math.max(0, (z - 1110) * 0.04), z), 1.2).length, 0, `closed at ${z}`));
			assert.ok(south(1400, 4).length === 1 && isAt(barriers, place(401, 1400), 6).length > 0, 'both have theirs again');

			const nose = barriers.flatMap(({ points }) => [points[0]!, points.at(-1)!]).filter(([x, , z]) => { const e = isLeaving ? z : 2000 - z; return e > 1100 && e < 1300 && x > 470; });
			assert.ok(nose.length > 0 && nose.every(p => (isLeaving ? p[2] : 2000 - p[2]) > 1120), 'it begins where they are 3 m apart');

			for (const { points } of barriers) {
				for (const [x, , z] of points) {
					fork(isLeaving).forEach(({ points: road, descriptor }) => assert.ok(
						nearest(road.map(([a, b]) => [a, 0, b]), [x, z]) > (descriptor as { width: number }).width / 2 - 0.05, `on the roadway at ${x}, ${z}`
					));
				}
			}
		});
	}

	test('a road above or below has nothing to do with it, a street that a ramp ends at opens it', () => {
		const over = way(2, [[100, 500], [900, 500]], 'motorway_link', 1, 2), under = way(1, [[500, 100], [500, 900]]);
		const both = make([under, over]).barriers, alone = make([under]).barriers;
		const ofRoad = both.filter(({ kind }) => kind !== 'bridge');

		assert.deepEqual(ofRoad.map(({ points }) => Math.round(lengthOf(points))), alone.map(({ points }) => Math.round(lengthOf(points))));

		const street = way(9, [[400, 900], [600, 900]], 'secondary', 4, 0, { lanesBackward: 2, lanesForward: 2 });
		const ends = make([way(1, [[500, 100], [500, 900]], 'motorway_link', 1), street]).barriers.flatMap(({ points }) => points.map(p => p[2]));

		assert.ok(Math.abs(Math.max(...ends) - 894) < 0.5, `it ends at ${Math.max(...ends)}`);
	});
});

describe('shoulders', () => {
	const road = way(1, [[500, 100], [500, 900]]);
	const widths = (shoulder: { road: EdgePoint[]; edge: EdgePoint[] }): number[] => shoulder.road.map(([x, , z], i) => Math.hypot(shoulder.edge[i]![0] - x, shoulder.edge[i]![2] - z));

	test('3 m outside and 1 m inside, and what the road is wider than its lanes counts', () => {
		const { shoulders } = make([road]), [inner, outer] = ['inner', 'outer'].map(kind => shoulders.find(s => s.kind === kind)!);

		assert.ok(widths(outer!).every(w => Math.abs(w - 3) < 1e-3) && widths(inner!).every(w => Math.abs(w - 1) < 1e-3));
		assert.deepEqual([outer!.side, inner!.side, outer!.edge.length], [1, -1, outer!.road.length]);
		assert.ok(Math.abs(outer!.line[5]![0] - 495.5) < 1e-3);

		// 9 m of lanes on 13 m: nothing is added, the lines move in
		const wide = make([way(1, road.points, 'motorway', 3, 0, { width: 13 })]).shoulders.find(s => s.kind === 'outer')!;

		assert.ok(widths(wide).every(w => w < 1e-3) && Math.abs(wide.line[5]![0] - (500 - 6.5 + 3)) < 1e-3);
	});

	test('narrower before a house and beside a street, little by little', () => {
		const houses: At[][] = [[[493.9, 480], [493.9, 500], [480, 500], [480, 480]]];
		const street = way(7, [[505 + 3, 700], [505 + 3, 760]], 'residential', 2, 0, { width: 6, lanesForward: 1, lanesBackward: 1 });
		const { shoulders, barriers } = make([road, street], { houses }), outer = shoulders.find(s => s.kind === 'outer')!, all = widths(outer);

		outer.edge.forEach(([x, , z], i) => {
			if (z > 478 && z < 502) assert.ok(x > 494.4, `in the house at ${z}`);
			if (i) assert.ok(Math.abs(all[i]! - all[i - 1]!) <= Math.abs(z - outer.edge[i - 1]![2]) / 10 + 1e-3);
			if (z < 440 || z > 540) assert.ok(Math.abs(all[i]! - 3) < 1e-3);
		});
		assert.ok(Math.min(...barriers.filter(b => b.traffic === -1).flatMap(b => b.points).filter(([, , z]) => z > 478 && z < 502).map(([x]) => x)) > 494, 'nor does the barrier stand in it');
	});

	test('the deck gets as wide as its pavement, and somebody on the shoulder stands on it', () => {
		const { decks, smooth } = make([way(1, road.points, 'motorway', 3, 1)]), before = api.createDeckIndex({ segments: smooth }), index = api.createDeckIndex({ segments: decks });

		const isOn = (deck: typeof index, x: number): boolean => deck.getHeights(x, 504).length > 0;

		assert.deepEqual([isOn(before, 493.5), isOn(index, 493.5), isOn(index, 491.5), isOn(before, 505), isOn(index, 505), isOn(index, 506.5)], [false, true, false, false, true, false]);
		assert.ok(Math.abs(index.getHeights(493.5, 504)[0]! - index.getHeights(500, 504)[0]!) < 1e-6, 'as high as the roadway');

		const middle = decks[decks.length >> 1]!;

		assert.ok(Math.abs(api.getDeckOuterEdge(middle, 1)[0]![0] + 8.1) < 1e-3 && Math.abs(api.getDeckOuterEdge(middle, -1)[0]![0] - 6.1) < 1e-3, 'the barriers stand on it');
		assert.deepEqual(api.getDeckOuterEdge(smooth[0]!, 1), api.getDeckEdge(smooth[0]!, 1));
	});
});

test('tiles: cut at their edges it is the same as in one, in whatever order they come', () => {
	const ways = [
		way(1, [[510, 20], [510, 900], [530, 1980]], 'motorway', 3, 0), way(2, [[495, 1980], [480, 900], [490, 20]]), way(3, [[480, 900], [470, 800], [300, 600]], 'motorway_link', 1),
		way(4, [[1000, 20], [1100, 1980]], 'motorway', 3, 1)
	];
	const corners: At[] = [[0, 0], [0, 1000], [1000, 0], [1000, 1000]];
	const one = make(ways, { size: 2000 }), four = make(ways, { size: 1000, corners }), turned = make(ways, { size: 1000, corners: [...corners].reverse() });
	const sum = ({ barriers }: MotorwayEdges): Record<string, number> => barriers.reduce((all: Record<string, number>, { kind, isShared, points }) => {
		const key = `${kind} ${isShared}`;
		return { ...all, [key]: (all[key] ?? 0) + lengthOf(points) };
	}, {});
	const [all, cut] = [sum(one), sum(four)];

	const round = ({ barriers }: MotorwayEdges): string => JSON.stringify(barriers, (_, v) => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 + 0 : v);

	assert.equal(round(turned), round(four));
	assert.equal(four.barriers.length, one.barriers.length, 'no barrier ends at the edge of a tile');
	assert.deepEqual(Object.keys(cut).sort(), Object.keys(all).sort());
	Object.keys(all).forEach(key => assert.ok(Math.abs(all[key]! - cut[key]!) < 1, `${key}: ${all[key]} m in one tile, ${cut[key]} m in four`));
	four.barriers.forEach(({ points }) => points.forEach(([x, , z]) => assert.ok(one.barriers.some(b => nearest(b.points, [x, z]) < 0.15), `another place at ${x}, ${z}`)));
	// half of the tiles not there yet: what is there stays, and ends at the edge
	assert.ok(make(ways, { size: 1000, corners: corners.slice(0, 1) }).barriers.every(({ points }) => points.every(([, , z]) => z < 1012)));
});

test('a map without motorways has nothing, a little at a time gives the same, and every rule has a usual value', () => {
	assert.equal(api.getMotorways({ map: mapOf([way(1, [[0, 0], [100, 100]], 'primary')]), size: 1000, scale: 1 }).pieces.length, 0);

	const tiles = [{ x: 0, z: 0, pieces: api.getMotorways({ map: mapOf([way(1, [[500, 100], [500, 900]])]), size: 1000, scale: 1 }).pieces }], options = { tiles, getGround: flat, scale: 1 };
	const steps = api.getMotorwayEdgesInSteps(options);
	let last = steps.next();

	while (!last.done) last = steps.next();

	assert.deepEqual(last.value, api.getMotorwayEdges(options));
	assert.deepEqual([api.getMotorwayRules({ outerShoulder: 2 }).outerShoulder, api.getMotorwayRules().innerShoulder], [2, 1]);
	assert.deepEqual(api.getMotorwayEdges({ ...options, getGround: () => null }).barriers, []);
});
