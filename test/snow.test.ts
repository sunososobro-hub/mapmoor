import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LandPlace, LandTile, SnowMap, SnowRules } from '../src/snow.ts';
import { load } from './built.ts';
// @ts-expect-error plain JavaScript, shared with online.mjs
import { checkMountain, cut, readYushan, whole } from './snowLand.mjs';

const api = load();
const rules: SnowRules = { line: 2900, edge: 500, sun: 180 };
const scale = 1.25, spacing = 25;      // 20 m on the ground
/** x to the north and z to the east, in meters on the ground */
type Land = (x: number, z: number) => number;
const place = (land: Land, x = 0, z = 0, more: Partial<LandPlace> = {}): LandPlace => ({ x: x * scale, z: z * scale, scale, heightScale: 1, spacing, getHeight: (a, b) => land(a / scale, b / scale), ...more });
const snow = (land: Land, change: Partial<SnowRules> = {}): number => api.getSnowAmount(place(land), { ...rules, ...change });
const slope = (height: number, north: number, east = 0): Land => (x, z) => height + north * x + east * z;
const near = (a: number, b: number, by: number, what?: string) => assert.ok(Math.abs(a - b) <= by, `${what ?? ''} ${a} and ${b}`);

test('flat ground: none below the line, all of it above the edge, more and more between', () => {
	assert.deepEqual([2000, 2899, 2900, 3150, 3400, 3900].map(h => snow(() => h)), [0, 0, 0, 0.5, 1, 1]);
	assert.ok(snow(() => 3000) < snow(() => 3050));
});

test('without a line nothing is worked out: no height is even asked for', () => {
	const asked = () => { throw new Error('asked'); };
	for (const line of [undefined, null]) {
		assert.equal(api.getSnowAmount(place(asked), { edge: 500, sun: 180, line }), 0);
		assert.equal(api.createSnowMap({ size: 16, scale, heightScale: 1, spacing, getTile: asked }, { edge: 500, sun: 180, line }), null);
	}
});

test('far below the line a place asks for one height, a tile for its own only', () => {
	let count = 0;
	api.getSnowAmount(place(() => { count++; return 500; }), rules);
	const asked: string[] = [];
	assert.equal(api.createSnowMap({ size: 16, scale, heightScale: 1, spacing, getTile: (e: number, s: number) => { asked.push(`${e},${s}`); return new Float32Array(256); } }, rules), null);
	assert.deepEqual([count, asked], [1, ['0,0']]);
});

test('the steeper the less, and none on a wall', () => {
	const on = [0.5, 1.0, 1.25, 1.5, 3].map(rise => snow(slope(4500, 0, rise)));
	assert.deepEqual([on[0], on[4]], [1, 0]);
	assert.ok(on[1] < 1 && on[2] < on[1] && on[3] < on[2], String(on));
});

test('a gully has more than a slope, a ridge less, also far above the line', () => {
	const bent = (height: number, by: number): Land => (_, z) => height + by * Math.abs(z);
	for (const height of [3100, 4500]) assert.ok(snow(bent(height, -0.5)) < snow(() => height), `ridge at ${height}`);
	assert.ok(snow(bent(3100, 0.5)) > snow(() => 3100));
	assert.ok(snow((x, z) => 4500 + 1.3 * x + 0.5 * Math.abs(z)) > snow(slope(4500, 1.3)), 'and keeps it where it is steep');
	near(api.getLandForm(place(slope(3000, 0.7, 0.4))).hollow, 0, 1e-9, 'a slope is neither');
});

test('the side away from the sun has more, and the other one south of the equator', () => {
	// it rises to the north, so it faces south
	const facesSouth = slope(3100, 0.6), facesNorth = slope(3100, -0.6), east = slope(3100, 0, -0.6);
	assert.ok(snow(facesNorth) > snow(() => 3100) && snow(() => 3100) > snow(facesSouth));
	assert.ok(snow(facesSouth, { sun: 0 }) > snow(facesNorth, { sun: 0 }));
	near(snow(facesSouth, { sun: 0 }), snow(facesNorth), 1e-12); near(snow(facesNorth, { sun: 0 }), snow(facesSouth), 1e-12);
	near(snow(east), snow(slope(3100, 0, 0.6)), 1e-12);
	assert.ok(snow(east, { sun: 90 }) < snow(east, { sun: 270 }), 'facing east, sun in the east');
});

test('stretched heights and heights in meters give the same, and mixing them up does not go unnoticed', () => {
	const land = slope(3100, 0.6, 0.3), stretched = place((x, z) => land(x, z) * scale, 0, 0, { heightScale: scale });
	near(api.getSnowAmount(stretched, rules), snow(land), 1e-12);
	near(api.getLandForm(place(land)).slope, Math.hypot(0.6, 0.3), 1e-9);
	for (const missing of ['scale', 'heightScale', 'spacing']) assert.throws(() => api.getSnowAmount(place(land, 0, 0, { [missing]: undefined }), rules), new RegExp(missing));
	assert.throws(() => api.getSnowAmount(place(land), { line: 2900, edge: 0, sun: 180 }), /edge/);
	assert.throws(() => api.getSnowAmount(place(land), { line: 2900, edge: 500 }), /sun/);
});

const yushan = readYushan();
/** The same land, asked at a place. Row 0 is the north */
const asPlace = (column: number, row: number, known = (_c: number, _r: number) => true): LandPlace => ({ ...yushan, x: -row * yushan.spacing, z: column * yushan.spacing, getHeight: (x, z) => {
	const c = Math.round(z / yushan.spacing), r = Math.round(-x / yushan.spacing);
	return c < 0 || r < 0 || c > 255 || r > 255 || !known(c, r) ? null : yushan.heights[r * 256 + c];
} });
const all: SnowMap = api.createSnowMap(whole(yushan), rules);

test('Jade Mountain, real heights: gullies, walls, north and south', () => {
	const mean = checkMountain(api, yushan, rules, 'Jade Mountain');
	assert.deepEqual(Object.keys(mean).sort(), ['gentle', 'gully', 'ridge', 'shaded', 'sunny', 'wall'], 'the piece has all of them');
	assert.ok(Object.values(mean).every((g: any) => g.pixels > 100));
});

test('the same mountain upside down in the south is white on the other side', () => {
	const mirrored = { ...yushan, heights: yushan.heights.map((_: number, i: number) => yushan.heights[(255 - (i >> 8)) * 256 + (i & 255)]) };
	const south: SnowMap = api.createSnowMap(whole(mirrored), { ...rules, sun: 0 });
	assert.ok(south.amount.every((v, i) => Math.abs(v - all.amount[(255 - (i >> 8)) * 256 + (i & 255)]) <= 1));
	assert.ok(api.createSnowMap(whole(mirrored), rules).amount.some((v: number, i: number) => Math.abs(v - south.amount[i]) > 50));
	checkMountain(api, mirrored, { ...rules, sun: 0 }, 'Jade Mountain in the south');
});

test('a place and the picture say the same, up to the edge of what is known', () => {
	const form = api.createLandFormMap(whole(yushan)).form;
	for (let row = 0; row < 256; row += 3) for (let column = row % 2; column < 256; column += 5) {
		const i = row * 256 + column, at = asPlace(column, row), land = api.getLandForm(at);
		near(api.getSnowAmount(at, rules), all.amount[i] / 255, 0.5 / 255 + 1e-9, `${column},${row}:`);
		near(Math.min(land.slope, 2.55), form[i * 2] / 100, 0.00501); near(land.hollow, (form[i * 2 + 1] - 128) / 127, 0.5 / 127 + 1e-9);
	}
});

test('tiles side by side: the same as the whole piece, and each has the edge of the next one as its border', () => {
	for (const size of [64, 128]) for (let r = 0; r < 256 / size; r++) for (let c = 0; c < 256 / size; c++) for (const border of [0, 2]) {
		const map: SnowMap | null = api.createSnowMap({ ...cut(yushan, size, c, r), border }, rules), side = size + 2 * border;
		assert.equal(map?.size ?? side, side);
		for (let row = -border; row < size + border; row++) for (let column = -border; column < size + border; column++) {
			const x = c * size + column, y = r * size + row;
			if (x < 0 || y < 0 || x > 255 || y > 255) continue;
			assert.equal(map?.amount[(row + border) * side + column + border] ?? 0, all.amount[y * 256 + x], `${size}: ${c},${r} at ${column},${row}`);
		}
	}
});

test('neighbors whose scale differs by a latitude of a tile meet without a step', () => {
	const north = { ...cut(yushan, 128, 0, 0), border: 1, scale: 1 / Math.cos(23.55 * Math.PI / 180) }, south = { ...cut(yushan, 128, 0, 1), scale: 1 / Math.cos(23.47 * Math.PI / 180) };
	const above: SnowMap = api.createSnowMap(north, rules), below: SnowMap = api.createSnowMap(south, rules);
	for (let i = 0; i < 128; i++) near(above.amount[129 * 130 + i + 1], below.amount[i], 1);
});

test('the places around are as far away as the rules say, so nothing jumps where that passes from one height to the next', () => {
	const bowl: Land = (x, z) => 3000 + 0.0005 * (x * x + z * z), hollows = Array.from({ length: 200 }, (_, i) => api.getLandForm(place(bowl), 70 + i * 0.4).hollow);
	for (let i = 1; i < 200; i++) near(hollows[i], hollows[i - 1], 0.003, `reach ${70 + i * 0.4}:`);
	assert.ok(hollows[199] > hollows[0] * 1.5);
});

test('neighbors that are not there yet: no hole, no wall at the edge, and the border goes on as the edge', () => {
	const flat = new Float32Array(1024).fill(4000), alone: LandTile = { size: 32, scale, heightScale: 1, spacing, border: 2, getTile: (e, s) => e || s ? null : flat };
	const map: SnowMap = api.createSnowMap(alone, rules);
	assert.ok(map.size === 36 && map.amount.every(v => v === 255));
	assert.ok(api.createLandFormMap(alone).form.every((v: number, i: number) => v === (i % 2 ? 128 : 0)));
	assert.equal(api.createSnowMap({ ...alone, getTile: () => null }, rules), null);
	assert.equal(api.createLandFormMap({ ...alone, getTile: () => null }), null);
	assert.equal(api.getSnowAmount(asPlace(-5, 3), rules), 0);
	assert.equal(api.getLandForm(asPlace(-5, 3)), null);
	// a hole in the heights, as the files have where nothing was measured
	const holed = { ...yushan, heights: yushan.heights.map((h: number, i: number) => (i & 255) > 120 && (i & 255) < 125 ? NaN : h) }, got: SnowMap = api.createSnowMap(whole(holed), rules);
	for (let row = 0; row < 256; row += 7) for (let c = 112; c < 134; c++) near(got.amount[row * 256 + c] / 255, api.getSnowAmount(asPlace(c, row, x => x <= 120 || x >= 125), rules), 0.5 / 255 + 1e-9);
});

test('a tile that is not what was announced is an error, not a wrong mountain', () => {
	assert.throws(() => api.createSnowMap({ ...whole(yushan), size: 128 }, rules), /128 x 128/);
	assert.throws(() => api.createSnowMap(cut(yushan, 64, 1, 1), { ...rules, reach: 5000 }), /beyond the edge/);
});
