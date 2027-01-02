// Outdoor stairs step by step (#174): made up on slopes of every kind, from the public functions
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Stairs, StairRules } from '../src/roads.d.ts';
import { inside, load } from './built.ts';

const api = load(), Size = 40075016.68 / 65536, scale = 1.1, rules: StairRules = api.getStairDefaults();
const materialNumbers = Object.fromEntries(api.getGroundMaterials().map((name: string, i: number) => [name, i]));
type Point = [number, number];
/** Places and heights in meters */
type Land = (x: number, z: number) => number;

let id = 0;
const line = (descriptor: object, ...points: Point[]) =>
	({ type: 'polyline', osmReference: { type: 2, id: ++id }, descriptor: { type: 'path', width: 2, ...descriptor }, nodes: points.map(([x, z]) => ({ type: 'node', x: x * scale, y: z * scale, rotation: 0, osmReference: null, descriptor: null })) });
const steps = (points: Point[], more: object = {}) => line({ pathType: 'footway', pathClass: 'steps', ...more }, ...points);
const house = (...points: Point[]) => ({ type: 'area', osmReference: null, descriptor: { type: 'building' }, rings: [{ type: 1, nodes: points.map(([x, z]) => ({ x: x * scale, y: z * scale })) }] });
const build = (polylines: object[], land: Land, areas: object[] = [], own?: Partial<StairRules>): Promise<Stairs> => api.createStairs({
	map: { polylines, areas }, scale, ground: { materialNumbers }, rules: own,
	getHeights: async (p: Float64Array) => Float64Array.from({ length: p.length / 2 }, (_, i) => land(p[i * 2]! / scale, p[i * 2 + 1]! / scale))
});
/** Everything one stands on: corners and height in meters */
const standsOf = ({ stands }: Stairs) => Array.from({ length: stands.length / 9 }, (_, i) => {
	const own = Array.from(stands.subarray(i * 9, i * 9 + 9), v => v / scale);
	return { corners: [0, 2, 4, 6].map((k): Point => [own[k]!, own[k + 1]!]), height: own[8]! };
});
const levels = (stairs: Stairs): number[] => [...new Set(standsOf(stairs).map(({ height }) => Math.round(height * 1000) / 1000))].sort((a, b) => a - b);
/** No land through a tread, and no side that ends above the land */
function assertOnLand(stairs: Stairs, land: Land, most = 1): void {
	for (const { corners: [a, b, c, d], height } of standsOf(stairs)) for (let u = 0; u <= 4; u++) for (let v = 0; v <= 4; v++) {
		const at = [0, 1].map(k => (a![k]! * (4 - u) + b![k]! * u) * (4 - v) / 16 + (d![k]! * (4 - u) + c![k]! * u) * v / 16);
		const over = height - land(at[0]!, at[1]!);
		assert.ok(over > -0.001 && over < most, `${over} over the land at ${at}`);
	}
	// both sides go down into the land, all along
	const { positionBuffer: p } = stairs.steps!, isFoot = (i: number): boolean => Math.abs(p[i * 3 + 1]! / scale + rules.foot) < 1e-4;
	let sides = 0;
	for (let i = 0; i < p.length / 3; i += 6) if (isFoot(i) && isFoot(i + 1)) sides += Math.hypot(p[i * 3]! - p[i * 3 + 3]!, p[i * 3 + 2]! - p[i * 3 + 5]!) / scale;
	const along = standsOf(stairs).reduce((sum, { corners: [a, b, c, d] }) => sum + Math.hypot(a![0] - d![0], a![1] - d![1]) + Math.hypot(b![0] - c![0], b![1] - c![1]), 0);
	assert.ok(sides > along, `${sides} of ${along}`);
}
const walk = (stairs: Stairs, land: Land, from: Point, to: Point, step = 0.05): number[] => {
	const find = api.createStairFinder(stairs.stands), count = Math.round(Math.hypot(to[0] - from[0], to[1] - from[1]) / step);
	return Array.from({ length: count + 1 }, (_, i) => {
		const [x, z] = [0, 1].map(k => from[k]! + (to[k]! - from[k]!) * i / count) as Point, found = find(x * scale, z * scale);
		return Math.max(land(x, z), found === null ? -Infinity : found / scale);
	});
};
const biggest = (heights: number[]): number => Math.max(...heights.slice(1).map((h, i) => Math.abs(h - heights[i]!)));

const climbing = (slope: number): Land => x => 50 + (x - 100) * slope;

describe('stairs on a slope', () => {
	test('a steep one is steps all the way, each as high as the next', async () => {
		const land = climbing(0.45), stairs = await build([steps([[100, 200], [120, 200]])], land), all = levels(stairs);
		assert.equal(stairs.built, 1);
		assert.equal(all.length, Math.round(20 * 0.45 / rules.rise));
		all.slice(1).forEach((h, i) => assert.ok(Math.abs(h - all[i]! - 9 / all.length) < 0.002));
		assertOnLand(stairs, land);
		// one goes up it without a jump, and comes out level with the land
		const heights = walk(stairs, land, [98, 200], [122, 200]);
		assert.ok(biggest(heights) < rules.rise * 1.4);
		heights.slice(1).forEach((h, i) => assert.ok(h >= heights[i]! - rules.lift - 0.001));
	});
	test('down is the same as up', async () => {
		const [up, down] = [await build([steps([[100, 200], [120, 200]])], climbing(0.45)), await build([steps([[120, 200], [100, 200]])], climbing(0.45))];
		assert.deepEqual(levels(up), levels(down));
		assert.ok(biggest(walk(down, climbing(0.45), [122, 200], [98, 200])) < rules.rise * 1.4);
	});
	test('a gentle one comes in groups with landings between', async () => {
		const land = climbing(0.15), stairs = await build([steps([[100, 200], [140, 200]])], land);
		const long = standsOf(stairs).filter(({ corners: [a, , , d] }) => Math.hypot(a![0] - d![0], a![1] - d![1]) > rules.longTread);
		assert.equal(levels(stairs).length, Math.round(6 / rules.rise));
		assert.ok(Math.abs(long.length - levels(stairs).length / rules.group) <= 1, `${long.length} landings`);
		assertOnLand(stairs, land);
		assert.ok(biggest(walk(stairs, land, [98, 200], [142, 200])) < rules.rise * 1.4);
	});
	test('level ground stays a path, and so does the level part of a long way', async () => {
		const none = await build([steps([[100, 200], [140, 200]])], climbing(0.03));
		assert.deepEqual([none.steps, none.stands.length, none.built, none.left], [null, 0, 0, 1]);
		const land: Land = x => x < 120 ? 50 : x < 130 ? 50 + (x - 120) * 0.4 : 54;
		const part = standsOf(await build([steps([[100, 200], [150, 200]])], land)).flatMap(({ corners }) => corners.map(([x]) => x));
		assert.ok(Math.min(...part) > 117 && Math.max(...part) < 131);
	});
	test('up and down again over a hill', async () => {
		const land: Land = x => 50 - Math.abs(x - 120) * 0.35, stairs = await build([steps([[100, 200], [140, 200]])], land);
		assertOnLand(stairs, land);
		assert.ok(biggest(walk(stairs, land, [98, 200], [142, 200])) < rules.rise * 1.4);
	});
	test('across a slope the treads are over its high side and the low side goes down to the land', async () => {
		const land: Land = (x, z) => 50 + (x - 100) * 0.3 + z * 0.4, stairs = await build([steps([[100, 200], [120, 200]])], land);
		assertOnLand(stairs, land, 1.6);
	});
	test('as steep as a cliff: no stairs rather than land through them', async () => {
		const land: Land = x => x < 110 ? 50 : x < 112 ? 50 + (x - 110) * 6 : 62, stairs = await build([steps([[109.9, 200], [112, 200]])], land);
		assert.equal(stairs.steps, null);
	});
});

test('round a bend the treads turn with the way and none lies over another', async () => {
	const land: Land = (x, z) => 50 + (x - 100) * 0.3 + (z - 200) * 0.3;
	for (const corner of [[[100, 200], [110, 200], [110, 212]], [[100, 200], [110, 200], [104, 209]], [[100, 200], [110, 200], [118, 206]]] as Point[][]) {
		const stairs = await build([steps(corner)], land), stands = standsOf(stairs);
		assert.ok(stands.length > 10);
		// each is turned the same way round: nothing is folded over
		const turns = stands.map(({ corners: q }) => Math.sign(q.reduce((sum, [x, z], i) => sum + x * q[(i + 1) % 4]![1] - q[(i + 1) % 4]![0] * z, 0)));
		assert.equal(new Set(turns).size, 1);
		assertOnLand(stairs, land, 1.6);
	}
});

test('at a road they end beside it, level with the land, and go on behind it', async () => {
	const land = climbing(0.3), road = line({ pathType: 'roadway', roadClass: 'residential', width: 4 }, [120, 100], [120, 300]);
	const stairs = await build([steps([[100, 200], [140, 200]]), road], land), xs = standsOf(stairs).flatMap(({ corners }) => corners.map(([x]) => x));
	const [before, behind] = [Math.max(...xs.filter(x => x < 120)), Math.min(...xs.filter(x => x > 120))];
	assert.ok(before <= 118 - rules.toRoad + 0.05 && before > 117, `${before}`);
	assert.ok(behind >= 122 + rules.toRoad - 0.05 && behind < 123.2, `${behind}`);
	assert.ok(biggest(walk(stairs, land, [98, 200], [142, 200])) < rules.rise * 1.4);
	// a road with a sidewalk: beside that
	road.descriptor = { ...road.descriptor, roadClass: 'primary' } as never;
	assert.ok(Math.max(...standsOf(await build([steps([[100, 200], [120, 200]]), road], land)).flatMap(({ corners }) => corners.map(([x]) => x))) < 115.1);
});

test('where another way joins on the way up, the steps come to the land', async () => {
	const land = climbing(0.3), path = line({ pathType: 'footway', pathClass: 'footway' }, [110, 200], [110, 230]);
	const stairs = await build([steps([[100, 200], [110, 200], [120, 200]]), path], land);
	assert.ok(Math.abs(walk(stairs, land, [109.95, 200], [110, 200])[0]! - land(110, 200)) < 0.1);
});

test('two ways that go on into each other are one flight; counted steps and a mapped width are kept', async () => {
	const land = climbing(0.3);
	const [whole, parts] = [await build([steps([[100, 200], [120, 200]])], land), await build([steps([[100, 200], [109, 200]]), steps([[109, 200], [120, 200]])], land)];
	assert.deepEqual(levels(parts), levels(whole));
	const counted = await build([steps([[100, 200], [120, 200]], { stepCount: 40, hasMappedWidth: true, width: 3 })], land);
	assert.equal(levels(counted).length, 40);
	const { corners: [a, b] } = standsOf(counted)[5]!;
	assert.ok(Math.abs(Math.hypot(a![0] - b![0], a![1] - b![1]) - 3 - 2 * rules.curb) < 0.01);
	// nobody climbs steps of 1 m
	assert.equal(levels(await build([steps([[100, 200], [120, 200]], { stepCount: 6 })], land)).length, levels(whole).length);
});

test('both tiles come to the same height at their edge', async () => {
	const size = Size / scale;
	for (const slope of [0.45, 0.15]) {
		const land: Land = (x, z) => 50 + (x - size) * slope + Math.sin(x / 5) * 0.3 + (z - 200) * 0.1;
		const way: Point[] = [[size - 30, 200], [size - 9, 201], [size + 4, 203], [size + 30, 203]], there = (points: Point[]): Point[] => points.map(([x, z]) => [x - size, z]);
		// what a tile knows of a line ends 8.8 m outside
		const here = await build([steps([way[0]!, way[1]!, way[2]!, [size + 8.8, 203]])], land);
		const next = await build([steps(there([[size - 8.8, 201.02], way[2]!, way[3]!]))], (x, z) => land(x + size, z));
		const heights = [...walk(here, land, [size - 6, 202], [size - 0.02, 202.4]), ...walk(next, (x, z) => land(x + size, z), [0.02, 202.4], [6, 203])];
		assert.ok(biggest(heights) < rules.rise * 1.5, `${biggest(heights)}`);
		assertOnLand(here, land, 1.2);
		const xs = [...standsOf(here).flatMap(({ corners }) => corners.map(([x]) => x)), ...standsOf(next).flatMap(({ corners }) => corners.map(([x]) => x + size))];
		for (let x = size - 20; x < size + 20; x += 0.8) assert.ok(xs.some(at => Math.abs(at - x) < 4), `nothing at ${x - size}`);
	}
});

test('houses: none goes into one, beside one they get narrow', async () => {
	const land = climbing(0.3), ends = house([112, 190], [125, 190], [125, 210], [112, 210]), beside = house([105, 200.7], [112, 200.7], [112, 210], [105, 210]);
	assert.ok(Math.max(...standsOf(await build([steps([[100, 200], [120, 200]])], land, [ends])).flatMap(({ corners }) => corners.map(([x]) => x))) <= 112.001);
	const corners = standsOf(await build([steps([[100, 200], [120, 200]])], land, [beside])).flatMap(s => s.corners);
	assert.ok(corners.filter(([x]) => x > 105 && x < 112).every(([, z]) => z <= 200.7));
	assert.ok(corners.some(([x, z]) => x < 102 && z > 201));
	// between two walls with no room for anybody
	const other = house([105, 190], [112, 190], [112, 199.7], [105, 199.7]);
	assert.ok(!standsOf(await build([steps([[100, 200], [120, 200]])], land, [beside, house([105, 190], [112, 190], [112, 199.9], [105, 199.9]), other])).some(s => s.corners.every(([x]) => x > 105.5 && x < 111.5)));
});

test('concrete among houses, stone slabs away from them, and what a tag says', async () => {
	const land = climbing(0.3), way: Point[] = [[100, 200], [120, 200]], far = house([300, 300], [310, 300], [310, 310]), near = house([100, 210], [110, 210], [110, 220]);
	const of = async (area: object, more = {}) => (await build([steps(way, more)], land, [area])).steps!.textureIdBuffer[0];
	assert.equal(await of(near), materialNumbers.concrete);
	assert.equal(await of(far), materialNumbers.cobblestone);
	assert.equal(await of(near, { surface: 'sett' }), materialNumbers.cobblestone);
	assert.equal(await of(far, { surface: 'paving_stones' }), materialNumbers.paving_stones);
});

test('nothing below the ground or inside: the notes of the map are read', async () => {
	assert.equal((await build([steps([[100, 200], [120, 200]], { isUnderground: true })], climbing(0.4))).steps, null);
	const { notes } = inside(`export {default as notes} from './vector/qualifiers/factories/vector-tile/helpers/getStairNotes.ts';`);
	for (const tags of [{ tunnel: 'yes' }, { indoor: 'yes' }, { layer: -1 }, { level: '-1' }, { level: '-2;-1' }]) assert.deepEqual(notes(tags), { isUnderground: true });
	assert.deepEqual(notes({ tunnel: 'no', layer: 1, level: '0;1', step_count: 24, width: 3 }), { hasMappedWidth: true, stepCount: 24 });
	assert.deepEqual(notes({}), {});
});

test('in the distance there is nothing of them, and a game sets its own numbers', async () => {
	const { steps: piece } = await build([steps([[100, 200], [120, 200]])], climbing(0.4));
	assert.equal(piece!.far!.positionBuffer.length, 0);
	const land = climbing(0.4), options = { map: { polylines: [steps([[100, 200], [120, 200]])], areas: [] }, scale, ground: { materialNumbers }, getHeights: async (p: Float64Array) => Float64Array.from({ length: p.length / 2 }, (_, i) => land(p[i * 2]! / scale, 0)) };
	const [usual, other]: Stairs[] = [await api.createStairs(options), await api.createStairs({ ...options, heightScale: scale * 1.001 })];
	assert.deepEqual(other!.steps, usual!.steps);
	usual!.stands.forEach((value, i) => assert.ok(Math.abs(other!.stands[i]! - value * (i % 9 === 8 ? 1.001 : 1)) < 1e-3));
	const few = await build([steps([[100, 200], [120, 200]])], climbing(0.4), [], { rise: 0.2, width: 3 });
	assert.equal(levels(few).length, 40);
});
