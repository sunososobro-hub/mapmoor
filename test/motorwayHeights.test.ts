import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { BridgeRules, BridgeSegment, MotorwayDeckRules } from '../src/bridges.d.ts';
import type { VectorFeatureCollection } from '../src/vector.d.ts';
import { load } from './built.ts';

// How high the decks of motorways are with `follow` (#201). Points are [north, east], one map unit is a meter, tiles are 500 m
type At = [number, number];
type Way = { id: number; points: At[]; layer: number; roadClass: string; lanes: number };
type Ground = (x: number, z: number) => number;
const api: typeof import('../src/bridges.d.ts') = load();
const Numbers = { asphalt_road: 15, asphalt_unmarked_road: 16, concrete_road: 17, concrete_unmarked_road: 18 };
const Usual: BridgeRules = { clearance: 5, perLayer: 4, slope: 0.06, minLength: 40 }, Size = 500;
const Marks = api.getBridgeMarks(), Motorways = Marks.motorway | Marks.motorwayLink;
const way = (id: number, points: At[], layer = 1, roadClass = 'motorway', lanes = 3): Way => ({ id, points, layer, roadClass, lanes });

/** A layer of 0 is a road on the ground */
const mapOf = (ways: Way[], x: number, z: number): VectorFeatureCollection => {
	const lines = ways.map(({ id, points, roadClass, lanes }) => ({
		type: 'polyline', osmReference: { type: 2, id },
		descriptor: { type: 'path', pathType: 'roadway', roadClass, width: lanes * 3, lanesForward: lanes, lanesBackward: 0, isRoadwayMarked: true },
		nodes: points.map(([n, e]) => ({ type: 'node', x: n - x, y: e - z, rotation: 0, osmReference: { type: 0, id: 0 }, descriptor: {} }))
	}));

	return {
		nodes: [], areas: [], polylines: lines,
		bridges: lines.flatMap((line, i) => ways[i]!.layer ? [{ ...line, descriptor: { type: 'bridge', bridgeLayer: ways[i]!.layer } }] : [])
	} as unknown as VectorFeatureCollection;
};
/** @param east the tiles from the first to the last that are here */
const build = (ways: Way[], getGround: Ground, motorways: MotorwayDeckRules | undefined, east: At = [0, 15]): BridgeSegment[] => {
	const rules = { ...Usual, ...motorways && { motorways } }, tiles = [];

	for (let i = 0; i < 3; i++) {
		for (let j = east[0]; j <= east[1]; j++) {
			const [x, z] = [i * Size, j * Size];

			tiles.push({ x, z, pieces: api.getRoadBridges({ map: mapOf(ways, x, z), size: Size, scale: 1, rules, materialNumbers: Numbers }).pieces });
		}
	}

	return api.buildBridgeDecks({ tiles, getGround, rules, scale: 1, isLoaded: (_x, z) => z >= east[0] * Size && z < (east[1] + 1) * Size });
};
const Follow: MotorwayDeckRules = { follow: 150 };
const above = (decks: BridgeSegment[]): number[] => decks.filter(({ flags }) => flags & Motorways).flatMap(s => [s.ay - s.groundA, s.by - s.groundB]);
const highest = (decks: BridgeSegment[]): number => Math.max(...above(decks));
/** Heights at a place, the lowest first, and once where two stretches of the same deck meet */
const at = (decks: BridgeSegment[], x: number, z: number): number[] => api.createDeckIndex({ segments: decks, scale: 1 }).getHeights(x, z).sort((a, b) => a - b).filter((h, i, all) => !i || h - all[i - 1]! > 0.5);
const steepest = (decks: BridgeSegment[]): number => Math.max(...decks.map(s => Math.abs(s.by - s.ay) / Math.hypot(s.bx - s.ax, s.bz - s.az)));
/** A valley between two plateaus, `wide` from rim to rim with half of that at its bottom */
const valley = (middle: number, wide: number, deep: number): Ground => (_x, z) =>
	-deep * (1 - Math.cos(Math.PI * 2 * Math.min(1, Math.max(0, (z - middle) / wide + 0.5)))) / 2;

describe('a long viaduct', () => {
	const long = [way(1, [[700, 50], [700, 7900]])], wide = valley(4000, 5000, 100);

	test('goes as high as the ground along it, not by the straight way between its ends', () => {
		const [straight, along] = [build(long, wide, {}), build(long, wide, Follow)];

		assert.ok(highest(straight) > 100, `${highest(straight)} m`);
		assert.ok(highest(along) < 12, `${highest(along)} m`);
		assert.ok(Math.min(...above(along.filter(s => s.az > 300 && s.bz < 7650))) > 4.9, 'and never lower than any other');
		assert.ok(steepest(along) < 0.07 && Math.min(...above(along)) > -0.01);
		along.forEach(s => assert.ok(Math.abs(s.riseA - (s.ay - s.groundA)) < 1e-6, 'its rise is from the ground'));
	});

	test('goes straight over a short valley, and no higher than it may over one it can go down into', () => {
		const over = build(long, valley(4000, 300, 40), Follow), into = build(long, valley(4000, 3500, 160), { ...Follow, highest: 50 });

		assert.ok(highest(over) > 30 && highest(over) < 46, `${highest(over)} m`);
		assert.ok(highest(into) < 51, `${highest(into)} m`);
		assert.ok(steepest(over) < 0.065, `${steepest(over)}`);
	});

	test('is the same with four tiles around as with eight', () => {
		const hills: Ground = (x, z) => 40 * Math.sin(z / 420) + 15 * Math.sin(z / 130 + x / 200) + z / 50, heights = (motorways: MotorwayDeckRules, reach: number): number[] => {
			const decks = build(long, hills, motorways, [8 - reach, 7 + reach]);

			return Array.from({ length: 61 }, (_, i) => at(decks, 700, 3400 + i * 20)[0]!);
		};
		const most = (motorways: MotorwayDeckRules): number => {
			const [four, eight] = [heights(motorways, 4), heights(motorways, 8)];

			return Math.max(...four.map((h, i) => Math.abs(h - eight[i]!)));
		};

		assert.ok(most({}) > 5, `by the straight way they are ${most({})} m apart`);
		assert.ok(most(Follow) < 0.05, `${most(Follow)} m apart`);
	});

	test('two that run side by side are equally high, though the ground is not', () => {
		const pair = [way(1, [[700, 50], [700, 7900]]), way(2, [[713, 7900], [713, 50]])];
		const decks = build(pair, (x, z) => wide(x, z) + Math.max(0, x - 706) / 4, Follow);

		for (let z = 1000; z < 7000; z += 100) {
			const [a, b] = [at(decks, 700, z)[0]!, at(decks, 713, z)[0]!];

			assert.ok(Math.abs(a - b) < 0.1, `${a} and ${b} at ${z}`);
		}
	});
});

describe('where it meets others', () => {
	const long = way(1, [[700, 50], [700, 7900]]), ground = valley(4000, 5000, 100);

	test('of two that cross the one the map says is above, with room between them, and both above the ground', () => {
		for (const roadClass of ['motorway', 'motorway_link', 'primary']) {
			for (const [mine, other] of [[1, 2], [2, 1], [3, 1]]) {
				const decks = build([{ ...long, layer: mine! }, way(2, [[50, 2600], [1450, 2600]], other, roadClass)], ground, Follow);
				const [low, high, ...more] = at(decks, 700, 2600), only = (at(decks, 700, 2560)[0]! + at(decks, 700, 2640)[0]!) / 2;

				assert.equal(more.length, 0);
				assert.ok(high! - low! > 3.9 && low! - ground(700, 2600) > 4.6, `${roadClass} ${mine} ${other}: ${low! - ground(700, 2600)}, ${high! - low!} m`);
				assert.ok(Math.abs(only - high!) < Math.abs(only - low!) === mine! > other!, 'the right one is above');
			}
		}
	});

	test('what lies on the ground, a street or a railway, has all the room below it', () => {
		const decks = build([long, way(2, [[50, 4000], [1450, 4000]], 0, 'primary')], (x, z) => ground(x, z) + (Math.abs(z - 4000) < 30 ? 6 : 0), Follow);

		assert.ok(at(decks, 700, 4000)[0]! - ground(700, 4000) - 6 > 4.9);
	});

	test('over a road that is too low to go below, though the map says it is above, and roads of others stay as they are', () => {
		const street = way(2, [[640, 2600], [760, 2600]], 2, 'primary'), without = build([street], ground, undefined), decks = build([long, street], ground, Follow);
		const [low, high] = at(decks, 700, 2600);

		assert.ok(low! - ground(700, 2600) < 5 && high! - low! > 3.9, `${low! - ground(700, 2600)}, ${high! - low!}`);
		assert.deepEqual(decks.filter(({ flags }) => !(flags & Motorways)).map(({ ay, by }) => [ay, by]), without.map(({ ay, by }) => [ay, by]));
	});

	test('a ramp leaves it without a step, and comes down where its road goes on', () => {
		const ramp = way(3, [[700, 2500], [690, 2700], [650, 2900], [500, 3100], [200, 3150]], 1, 'motorway_link', 1);
		const decks = build([way(1, [[700, 50], [700, 2500]]), way(2, [[700, 2500], [700, 7900]]), ramp, way(4, [[200, 3150], [60, 3160]], 0, 'motorway_link', 1)], ground, Follow);
		const ofRamp = decks.filter(({ flags }) => flags & Marks.motorwayLink), index = api.createDeckIndex({ segments: decks.filter(({ flags }) => flags & Marks.motorway), scale: 1 });

		for (const s of ofRamp.filter(({ az }) => az < 2600)) {
			assert.ok(Math.abs(s.ay - index.getHeights(700, s.az)[0]!) < 0.05, `a step at ${s.az}`);
		}

		const end = ofRamp.find(s => Math.hypot(s.bx - 200, s.bz - 3150) < 0.1)!;

		assert.ok(Math.abs(end.by - end.groundB) < 1e-6 && highest(ofRamp) < 15);
		for (const s of ofRamp) {
			const on = ofRamp.find(t => Math.hypot(t.ax - s.bx, t.az - s.bz) < 0.1), slope = ({ ax, ay, az, bx, by, bz }: BridgeSegment): number => (by - ay) / Math.hypot(bx - ax, bz - az);

			assert.ok(!on || Math.abs(slope(on) - slope(s)) < 0.07, 'no fold');
		}
	});
});

test('left out it is as before', () => {
	const ways = [way(1, [[700, 50], [700, 7900]]), way(2, [[50, 2600], [1450, 2600]], 2)], ground = valley(4000, 5000, 100);

	assert.deepEqual(build(ways, ground, { follow: undefined, highest: 20 }), build(ways, ground, {}));
});
