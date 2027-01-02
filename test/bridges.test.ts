import { test } from 'node:test';
import type * as Bridges from '../src/bridges.d.ts';
import type { VectorPolyline } from '../src/vector.d.ts';
import { load } from './built.ts';
import expect from './expect.ts';

// The public functions of the built code. What they decide is tested in test/bridges, next to the code
const api: typeof Bridges = load();
const Numbers = { asphalt_road: 15, asphalt_unmarked_road: 16, concrete_road: 17, concrete_unmarked_road: 18 };
const Rules = { clearance: 5, perLayer: 4, slope: 0.1, minLength: 40 };
const FootRules = { clearance: 0.5, overWater: 1.5, overRoad: 4.6, perLayer: 0, slope: 0.1, steepest: 0.35, minLength: 8, minWidth: 2.5, step: 4 };
const Size = 611.5;
const line = (id: number, points: [number, number][], descriptor: object): VectorPolyline => ({
	type: 'polyline', osmReference: { type: 2, id }, nodes: points.map(([x, y]) => ({ type: 'node', x, y, rotation: 0, osmReference: { type: 0, id: 0 }, descriptor: {} })),
	descriptor: { type: 'path', width: 8, ...descriptor }
});
/** Meets the edge in the east, where it goes on in the next tile */
const road = line(1, [[100, 300], [100, Size]], { pathType: 'roadway' }), onward = line(1, [[100, 0], [100, 200]], { pathType: 'roadway' });
const path = line(2, [[300, 100], [300, 250]], { pathType: 'footway', width: 3 });
const asBridge = (one: VectorPolyline, more: object = {}): VectorPolyline => ({ ...one, descriptor: { type: 'bridge', bridgeLayer: 1, ...more } });
const west = { bridges: [asBridge(road), asBridge(path, { bridgeStructure: 'suspension' })], polylines: [road, path], areas: [] };
const east = { bridges: [asBridge(onward)], polylines: [onward], areas: [] };
const options = { size: Size, scale: 1, rules: Rules, materialNumbers: Numbers };

test('a road bridge over two tiles is one deck, and somebody up there stands on it', () => {
	const tiles = [west, east].map((map, i) => ({ x: 0, z: i * Size, pieces: api.getRoadBridges({ map, ...options }).pieces }));
	const segments = api.buildBridgeDecks({ tiles, getGround: () => 2, rules: Rules, scale: 1 }), index = api.createDeckIndex({ segments });

	expect(api.getBridgePlacesBeyond(tiles[0], 1).some(([, z]) => z > Size)).toBe(true);
	expect(index.getHeights(100, 300)[0]).toBeCloseTo(2);
	expect(Math.max(...index.getHeights(100, Size))).toBeCloseTo(7);
	expect(index.getAlong(100, Size, 0)).toBeCloseTo(7);
	expect(index.getAlong(100, Size, Math.PI / 2)).toBeNull();
	expect(index.getHeights(100, Size + 250)).toEqual([]);
	expect(segments[0].paint?.material).toBe(Numbers.asphalt_road);
	expect(api.getParapetSpans(index, segments[0], 1, 1)).toEqual([[0, 1]]);
	expect(api.createDeckIndex().getHeights(0, 0)).toEqual([]);

	const steps = api.buildBridgeDecksInSteps({ tiles, getGround: () => 2, rules: Rules, scale: 1 });
	let last = steps.next();

	while (!last.done) last = steps.next();

	expect(last.value).toEqual(segments);
});

test('roads and paths are told apart, and a suspension bridge is found again', () => {
	const roads = api.getRoadBridges({ map: west, ...options }), paths = api.getFootbridges({ map: west, size: Size, scale: 1, rules: FootRules });
	const tiles = [{ x: 0, z: 0, pieces: new Float32Array([...roads.pieces, ...paths.pieces]) }], marks = api.getBridgeMarks();
	const foot = api.buildBridgeDecks({ tiles, getGround: () => 2, rules: FootRules, scale: 1, foot: FootRules });

	expect([road, path].map(one => [roads.isRaised(one), paths.isRaised(one)])).toEqual([[true, false], [false, true]]);
	expect(foot.length > 0 && foot.every(({ flags }) => !!(flags & marks.foot) && !!(flags & marks.hung))).toBe(true);
	expect(api.getHungDecks(foot, 0.3)).toHaveLength(1);
});

test('the deck of a motorway or of a ramp is marked in its U when the game asks for it', () => {
	const pieces = (roadClass: string, more: object = {}): Float32Array => {
		const one = line(3, [[100, 100], [100, 400]], { pathType: 'roadway', roadClass, lanesForward: 3, lanesBackward: 0 });

		return api.getRoadBridges({ map: { bridges: [asBridge(one)], polylines: [one], areas: [] }, ...options, ...more }).pieces;
	};
	const getSeed = (u: number): number => Math.floor(Math.floor(u / 3) / 81);

	for (const roadClass of ['motorway', 'motorway_link', 'trunk', 'primary']) {
		const [plain, marked] = [pieces(roadClass), pieces(roadClass, { markMotorways: true })];
		const isMarked = roadClass.startsWith('motorway');

		expect(pieces(roadClass, { markMotorways: false })).toEqual(plain);
		expect([getSeed(plain[6]!), getSeed(plain[7]!)]).toEqual([3, 3]);
		expect([getSeed(marked[6]!), getSeed(marked[7]!)]).toEqual(isMarked ? [-1, -1] : [3, 3]);
		expect([...marked].filter((value, i) => value !== plain[i])).toHaveLength(isMarked ? 2 : 0);
	}
});

test('a map without bridges has none, and a material the game has no number for is an error that names it', () => {
	const map = { polylines: [road], areas: [] }, none = api.getRoadBridges({ map, ...options });

	expect([none.pieces.length, none.toGround([road]).length]).toEqual([0, 1]);

	let error = '';

	try { api.getRoadBridges({ map: west, ...options, materialNumbers: {} as typeof Numbers }); } catch (e) { error = String(e); }

	expect(error).toContain('asphalt_road');
});
