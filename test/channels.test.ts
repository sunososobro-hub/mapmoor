// Ditches of several kinds out of one table, and the walls between a road and a drop (#171)
import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from './built.ts';

const api = load();
const Numbers = { shore: 255, concrete: 39, water: 1 };
type Point = [number, number];
const line = (descriptor: object, points: Point[], id = 1): any => ({
	type: 'polyline', osmReference: { type: 2, id }, descriptor, nodes: points.map(([x, y]) => ({ type: 'node', x, y, rotation: 0, osmReference: null, descriptor: null }))
});
const water = (type: string, width: number, points: Point[]) => line({ type: 'waterway', width, judged: { rule: 'r', type, confidence: 1 } }, points);
const profiles = { ditch: { depth: 0.75 }, channel: { depth: 1.8, waterDepth: 0.5, rim: 0.4 }, earthDitch: { depth: 0.5, batter: 0.3, look: 'earth', pipe: 0 } };
const dig = (lines: any[], more: object = { profiles }) => api.digDitches({ lines, scale: 1, materialNumbers: Numbers, ...more });
/** Heights of the level triangles over a place */
function getLevels({ positionBuffer: p, normalBuffer: n }: any, x: number, z: number): number[] {
	const found: number[] = [];
	for (let i = 0; i < p.length; i += 9) {
		const [ax, az, bx, bz, cx, cz] = [p[i], p[i + 2], p[i + 3], p[i + 5], p[i + 6], p[i + 8]], area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
		const b = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / area, c = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / area;
		if (n[i + 1] === 1 && b >= 0 && c >= 0 && b + c <= 1) found.push(Math.round(p[i + 1] * 1000) / 1000);
	}
	return found;
}

test('without a table every ditch is dug alike, to the last digit as with a table of one row', () => {
	const lines = [water('ditch', 1.2, [[100, 100], [100, 140], [130, 160]])];
	const [one, other] = [dig(lines, {}), dig(lines)];
	for (const name of ['positionBuffer', 'normalBuffer', 'uvBuffer']) assert.deepEqual(one.concrete[name], other.concrete[name], name);
	assert.deepEqual(one.opening, other.opening);
});

test('each kind has its own depth, and the small one ends at the wall of the deep one', () => {
	const { concrete, ground, opening, depths } = dig([water('channel', 4, [[100, 50], [100, 150]]), water('ditch', 1.2, [[100, 100], [140, 100]])]);
	assert.deepEqual(getLevels(concrete, 99.1, 80.3), [-1.8]);
	assert.deepEqual(getLevels(concrete, 120.3, 100.1), [-0.75]);
	assert.deepEqual(getLevels(concrete, 101.9, 100.1), [-1.8], 'nothing of the ditch in the channel');
	assert.equal(ground.length, 2);
	assert.ok(Math.abs(getLevels(ground[0], 99.1, 80.3)[0] + 1.3) < 1e-3);
	assert.equal(depths.length, opening.length / 6);
	assert.deepEqual([...new Set([...depths].map(v => Math.round(v * 100) / 100))].sort(), [0.75, 1.8]);
	assert.deepEqual(concrete.textureIdBuffer.length, concrete.positionBuffer.length / 3);
});

test('a line of a kind that has no row is left out', () => {
	assert.equal(dig([water('stream', 2, [[100, 50], [100, 150]])]).concrete, null);
	const ground: any[] = [{}];
	assert.equal(dig([]).cutGround(ground), ground);
});

test('sides of earth lean, and the bed between their feet is narrower', () => {
	const marks = api.getShoreMarks();
	const { concrete } = dig([water('earthDitch', 1.4, [[100, 100], [100, 140]])]);
	assert.deepEqual(getLevels(concrete, 100.35, 120.3), [-0.5]);
	assert.deepEqual(getLevels(concrete, 100.45, 120.3), [], 'the side is there');
	const sides = Array.from(concrete.normalBuffer as Float32Array).filter((v, i) => i % 3 === 1 && v > 0.1 && v < 0.99);
	assert.ok(sides.length > 0);
	assert.ok((concrete.uvBuffer as Float32Array).every((v, i) => i % 2 === 0 || v < marks.trenchEarth + 1 && v > marks.trenchEarth - 1));
	// Every side looks up and into the ditch
	const { positionBuffer: p, normalBuffer: n } = concrete;
	for (let i = 0; i < n.length; i += 3) if (n[i + 1] > 0.1 && n[i + 1] < 0.99 && p[i + 2] > 101 && p[i + 2] < 139) assert.ok((p[i] - 100) * n[i] <= 1e-6, `${p[i]} ${n[i]}`);
});

const has = (triangles: Float32Array, x: number, z: number) => getLevels({ positionBuffer: Array.from({ length: triangles.length / 2 }, (_, i) => [triangles[i * 2], 0, triangles[i * 2 + 1]]).flat(), normalBuffer: new Array(triangles.length / 2).fill([0, 1, 0]).flat() }, x, z).length > 0;
const road = (points: Point[], more: object = {}, id = 9) => line({ type: 'path', pathType: 'roadway', width: 6, ...more }, points, id);
const guard = (drops: any[], polylines: any[], rules = {}, covers?: any[]) => api.createRoadBarriers({ drops, map: { polylines }, scale: 1, rules, covers });

test('under a way that lies over it a ditch is not open, and has its rim on either side', () => {
	const channel = water('channel', 4, [[100, 50], [100, 150]]), over = road([[60, 100], [140, 100]]);
	const [open, covered] = [dig([channel]), dig([channel], { profiles, covers: [over] })];
	assert.deepEqual([getLevels(open.concrete, 99.1, 100.1), has(open.opening, 99.1, 100.1)], [[-1.8], true]);
	assert.deepEqual([getLevels(covered.concrete, 99.1, 100.1), has(covered.opening, 99.1, 100.1)], [[], false]);
	assert.deepEqual(getLevels(covered.concrete, 99.1, 95.1), [-1.8]);
	assert.deepEqual(getLevels(covered.concrete, 102.2, 100.1), [], 'no rim across the road');
	assert.deepEqual(getLevels(covered.concrete, 99.1, 96.8), [0.04], 'but one along it');
	const far = dig([channel], { profiles, covers: [road([[60, 300], [140, 300]])] });
	assert.deepEqual(far.concrete.positionBuffer, open.concrete.positionBuffer, 'a way elsewhere changes nothing');
});

test('one that runs half under a road is narrower, and none is left of one all under it', () => {
	const channel = water('channel', 4, [[100, 50], [100, 150]]);
	const half = dig([channel], { profiles, covers: [road([[104, 0], [104, 200]])] });
	assert.deepEqual([getLevels(half.concrete, 99.1, 80.3), getLevels(half.concrete, 101.5, 80.3)], [[-1.8], []]);
	assert.equal(dig([channel], { profiles, covers: [road([[100.5, 0], [100.5, 200]])] }).concrete, null);
});

const getSpans = (lines: any[], type: string) => lines.filter(l => l.descriptor.type === type).map(({ nodes }) => [nodes[0], nodes.at(-1)].map(({ x, y }: any) => [x, y].map(Math.round)));

test('a wall stands between a road and the channel beside it, on that side alone', () => {
	const { lines, faces } = guard([water('channel', 4, [[100, 50], [100, 150]])], [road([[107, 0], [107, 200]])]);
	assert.deepEqual(getSpans(lines, 'wall'), [[[102, 50], [102, 150]]]);
	assert.deepEqual(getSpans(lines, 'fence'), [[[102, 50], [102, 150]]], 'with railings on it');
	const fence = lines.find((l: any) => l.descriptor.type === 'fence').descriptor;
	assert.ok(fence.minHeight === 0.7 && fence.height > 1.1);
	assert.equal(faces.length, 6);
	assert.ok(Math.abs(faces[4] - 1.2) < 1e-6);
	assert.deepEqual(guard([water('channel', 4, [[100, 50], [100, 150]])], [road([[130, 0], [130, 200]])]).lines, [], 'the road is far');
	assert.deepEqual(guard([], [road([[107, 0], [107, 200]])]).lines, []);
});

test('it is open where a way goes over, and a road that only crosses gets none', () => {
	const channel = water('channel', 4, [[100, 50], [100, 150]]);
	const { lines } = guard([channel], [road([[107, 0], [107, 200]]), road([[107, 100], [60, 100]], { width: 4 }, 10)]);
	const walls = getSpans(lines, 'wall');
	assert.equal(walls.length, 2);
	assert.ok(walls.every(([[, a], [, b]]: number[][]) => b <= 98 || a >= 102), JSON.stringify(walls));
	assert.deepEqual(guard([channel], [road([[60, 100], [140, 100]])]).lines, []);
	assert.equal(guard([water('ditch', 2, [[100, 50], [100, 150]])], [road([[107, 0], [107, 200]])]).lines.length, 1, 'no railings at a narrow one');
});

test('over a channel a road has walls on both sides, as on a bridge', () => {
	const channel = water('channel', 4, [[100, 50], [100, 150]]), roads = [road([[60, 100], [140, 100]])];
	const walls = guard([channel], roads, {}, roads).lines.filter((l: any) => l.descriptor.type === 'wall');
	assert.equal(walls.length, 2);
	assert.deepEqual(walls.map(({ nodes }: any) => Math.round(nodes[0].y * 10) / 10 + Math.round(nodes.at(-1).y * 10) / 10).sort((a: number, b: number) => a - b).map((v: number) => v < 200), [true, false]);
	assert.ok(walls.every(({ nodes }: any) => nodes.every(({ y }: any) => Math.abs(y - 100) > 3)), 'none on the road');
});

test('the walls are drawn by what draws those of the map, as thick as they say', () => {
	const { lines } = guard([water('channel', 4, [[100, 50], [100, 150]])], [road([[107, 0], [107, 200]])], { railHeight: 0 });
	const numbers = new Proxy({}, { get: (_, name) => typeof name === 'string' ? 7 : undefined, has: () => true });
	const draw = (wall: any) => api.createMapObjects({ map: { nodes: [], polylines: [wall], areas: [] }, scale: 1, ground: { materialNumbers: numbers, choices: {} } }).lines.getFeatures()[0].positionBuffer as Float32Array;
	const getWidth = (p: Float32Array) => { const xs = p.filter((_, i) => i % 3 === 0); return Math.max(...xs) - Math.min(...xs); };
	assert.ok(Math.abs(getWidth(draw(lines[0])) - 0.25) < 1e-3);
	assert.ok(Math.abs(getWidth(draw({ ...lines[0], descriptor: { ...lines[0].descriptor, width: undefined } })) - 0.8) < 1e-3, 'those of the map as ever');
});
