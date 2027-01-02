// The water of canals: level from bank to bank, never up the way it runs, and the same in two tiles (#214)
import assert from 'node:assert/strict';
import test from 'node:test';
import { load } from './built.ts';

const api = load();
const Size = 611.4962158203125, Numbers = { shore: 255, concrete: 39 };
type Point = [number, number];
type Land = (x: number, z: number) => number;
const ask = (land: Land) => async (at: Float64Array) => Float64Array.from({ length: at.length / 2 }, (_, i) => land(at[i * 2], at[i * 2 + 1]));
const solve = (lines: Point[][], land: Land, more: object = {}) => api.createWaterLevels({ lines: lines.map(points => ({ points, halfWidth: 2 })), getHeights: ask(land), scale: 1, ...more });
const canal = (points: Point[], width = 4) => ({
	type: 'polyline', osmReference: null, descriptor: { type: 'waterway', width, judged: { rule: 'channel', type: 'channel', confidence: 1 } }, nodes: points.map(([x, y]) => ({ type: 'node', x, y, rotation: 0 }))
});
const Row = { depth: 1.8, waterDepth: 0.5, rim: 0.35, pipe: 0 };
const dig = (points: Point[], levels: object | null, land: Land, covers: any[] = [], row: object = { hasLevel: true }) => api.digDitches({
	lines: [canal(points)], scale: 1, materialNumbers: Numbers, profiles: { channel: { ...Row, ...row } }, covers, ...(levels && { levels, getGround: land })
});
const near = (a: number, b: number, off = 1e-3) => assert.ok(Math.abs(a - b) <= off, `${a} is not ${b}`);

test('on a slope to the side the water is level, and as far below the lower bank as it should be', async () => {
	const land: Land = (_, z) => 50 + z * 0.1, line: Point[] = [[50, 300], [550, 300]];
	const levels = await solve([line], land), { ground: [water], concrete } = dig(line, levels, land);
	near(levels.getAt(300, 300), 50 + (300 - 2.5) * 0.1 - 1.3);
	assert.equal(levels.getAt(300, 320), null, 'nothing is known away from the water');
	const p = water.positionBuffer, heights = Array.from({ length: p.length / 3 }, (_, i) => p[i * 3 + 1] + land(p[i * 3], p[i * 3 + 2]));
	near(Math.max(...heights), Math.min(...heights));
	// Without it the water leans as the land does
	const old = dig(line, null, land).ground[0].positionBuffer as Float32Array;
	assert.ok(old.every((v, i) => i % 3 !== 1 || Math.abs(v + 1.3) < 1e-6));
	// Every wall goes down to the bed, and none of the bed comes out of the water
	const q = concrete.positionBuffer, low = Array.from({ length: q.length / 3 }, (_, i) => q[i * 3 + 1] + land(q[i * 3], q[i * 3 + 2])).filter((_, i) => q[i * 3 + 1] < -0.5);
	low.forEach(v => near(v, heights[0] - 0.5));
});

test('it never rises the way it runs: behind a hump of the land the walls are higher', async () => {
	const land: Land = x => 20 - x * 0.002 + 1.2 * Math.exp(-(((x - 300) / 60) ** 2)), levels = await solve([[[10, 100], [600, 100]]], land);
	let last = Infinity;
	for (let x = 10; x <= 600; x += 5) {
		const level = levels.getAt(x, 100);
		assert.ok(level <= last + 1e-9, `up at ${x}`);
		assert.ok(level <= land(x, 100) - 1.3 + 0.01, `too near to the top at ${x}`);
		last = level;
	}
	assert.ok(land(300, 100) - levels.getAt(300, 100) > 2);
	// no deeper than the rules allow
	const shallow = await solve([[[10, 100], [600, 100]]], land, { rules: { most: 2 } });
	near(land(300, 100) - shallow.getAt(300, 100), 2, 0.01);
});

test('two tiles find the same where they meet', async () => {
	const land: Land = (x, z) => 30 - z * 0.001 + Math.sin(z / 70) + Math.cos(x / 45) * 0.4;
	const pieces: Point[][] = [[[200, -900], [260, -Size]], [[260, -Size], [330, -300], [300, 0]], [[300, 0], [280, 200], [350, Size]], [[350, Size], [300, 900]]];
	const here = await solve(pieces, land);
	const there = await solve(pieces.map(line => line.map(([x, z]): Point => [x, z + Size])), (x, z) => land(x, z - Size));
	for (const [x, z] of [[300, 0], [302, 1], [298.5, -1]]) near(here.getAt(x, z), there.getAt(x, z + Size), 1e-9);
	assert.equal(await solve([[[300, 5000], [300, 5100]]], land), null, 'far from the tile there is none');
});

test('where one runs into another there is no step', async () => {
	const land: Land = (x, z) => 10 + (z === 300 || Math.abs(z - 300) < 3 ? 0 : 1.5) - x * 0.001, main: Point[] = [[50, 300], [550, 300]], side: Point[] = [[300, 100], [300, 300]];
	const levels = await solve([main, side], land);
	near(levels.getAt(300, 297.9), levels.getAt(300, 300), 0.1);
	assert.ok(levels.getAt(300, 150) - levels.getAt(300, 300) > 1);
	// what came in from a lower place keeps the other one low from there on
	const low = await solve([main, side], (_, z) => z < 290 ? 9 : 10);
	assert.ok(low.getAt(200, 300) > low.getAt(310, 300) + 0.9);
});

test('a road goes over it as before, and who falls in comes to the bed that is seen', async () => {
	const land: Land = (x, z) => 50 + z * 0.1 - x * 0.01, line: Point[] = [[50, 300], [550, 300]], levels = await solve([line], land);
	const road = { type: 'polyline', osmReference: null, descriptor: { type: 'path', pathType: 'roadway', width: 8 }, nodes: [[300, 250], [300, 350]].map(([x, y]) => ({ type: 'node', x, y })) };
	const { opening, beds, depths } = dig(line, levels, land, [road]);
	assert.equal(depths.length * 6, opening.length);
	assert.equal(beds.length * 2, opening.length);
	for (let i = 0; i < beds.length; i++) {
		const [x, z] = [opening[i * 2], opening[i * 2 + 1]];
		near(beds[i], levels.getAt(x, z) - 0.5);
		assert.ok(Math.abs(x - 300) >= 4, 'open under the road');
	}
});

test('without levels, or in a kind that does not ask for them, nothing changes', async () => {
	const land: Land = (_, z) => 50 + z * 0.1, line: Point[] = [[50, 300], [550, 300]], levels = await solve([line], land);
	const [old, off, none] = [dig(line, null, land, [], {}), dig(line, levels, land, [], {}), dig(line, null, land)];
	for (const other of [off, none]) {
		assert.deepEqual(other.concrete, old.concrete);
		assert.deepEqual(other.ground, old.ground);
		assert.deepEqual([other.opening, other.depths], [old.opening, old.depths]);
	}
	assert.equal(old.beds, undefined);
	assert.ok(off.beds.every(Number.isNaN));
});
