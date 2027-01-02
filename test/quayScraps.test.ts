// No scraps on the concrete of a quay or beside it (#152): of the bank that belongs to a river, and of bare ground left between the concrete and a road
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Rule } from '../src/neighbours.ts';
import { load } from './built.ts';
// @ts-ignore plain JavaScript, docs/n1/scraps.mjs runs it on whole harbours
import { findBanks, findBare, getScale, getShoreGround, judge, Size, turn } from './quayScan.mjs';

const api = load(), rules: readonly Rule[] = api.getSurroundingRules();
const scale = 1.1;
type Point = [number, number];

const ring = (type: number, points: Point[]) => ({ type, nodes: [...points, points[0]].map(([x, y]) => ({ type: 'node', x: x * scale, y: y * scale, rotation: 0, osmReference: null, descriptor: null })) });
const area = (descriptor: object, points: Point[]): any => ({ type: 'area', osmReference: { type: 2, id: 1 }, descriptor, rings: [ring(1, points)] });
const line = (descriptor: object, points: Point[]): any => ({ type: 'polyline', osmReference: { type: 2, id: 2 }, descriptor, nodes: ring(1, points).nodes.slice(0, -1) });
const box = (x0: number, z0: number, x1: number, z1: number): Point[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const port = (points: Point[], more: object = {}) => area({ type: 'harbour', harbourKind: 'land', harbourType: 'port', ...more }, points);

/** Meters. A port whose edge runs aslant to the street behind it: 3 m of bare ground at one end, none at the other. In the south its basin */
const street = line({ type: 'path', pathType: 'roadway', roadClass: 'tertiary', width: 8 }, [[154, 50], [154, 450]]);
const basin = [area({ type: 'water' }, box(0, 100, 100, 300)), area({ type: 'harbour', harbourKind: 'basin' }, box(0, 100, 100, 300))];
const land = (top: number = 147): any => port([[100, 100], [top, 100], [150, 160], [150, 300], [100, 300]]);
const close = port(box(100, 60, 150.05, 100)), lay = (areas: any[], more: object = { rules }, polylines: any[] = [street]): any[] =>
	api.layQuays({ map: { areas, polylines }, scale, breakwater: 'quay', ...more });
const has = (areas: any[], x: number, z: number): boolean => areas.filter(a => a.descriptor.type === 'quay').some(({ rings }) => rings.reduce((count: number, { nodes }: any) => count + nodes.slice(1).filter((b: any, i: number) => {
	const a = nodes[i];
	return (a.y > z * scale) !== (b.y > z * scale) && x * scale < a.x + (b.x - a.x) * (z * scale - a.y) / (b.y - a.y);
}).length, 0) % 2 === 1);
/** In the middle of the wedge */
const wedge: Point = [149, 110];

test('a wedge between the concrete and the street behind it is concrete too, in one piece with it', () => {
	const before = lay([...basin, land(), close], {}), after = lay([...basin, land(), close]);
	assert.deepEqual([has(before, ...wedge), has(after, ...wedge)], [false, true]);
	assert.equal(after.filter(a => a.descriptor.type === 'quay').length, 1);
	assert.deepEqual([has(after, 120, 200), has(after, 154, 110), has(after, 165, 110), has(after, 50, 200)], [true, false, false, false], 'nothing beyond the edge of the street, or on the water');
});

test('without the rule, or with others, every corner is where it was', () => {
	const old = lay([...basin, land(), close], {});
	assert.deepEqual(lay([...basin, land(), close], { rules: [] }), old);
	assert.deepEqual(lay([...basin, land(), close], { rules: rules.filter(({ kind }) => kind !== 'scrap') }), old);
	assert.deepEqual(lay([...basin, land(), close], { rules: api.adjustRules(rules, { quayScrap: { threshold: 2 } }) }), old);
	assert.deepEqual(lay([...basin, land(), close], { rules: api.adjustRules(rules, { quayScrap: { maxWidth: 0.5 } }) }), old, 'a game sets the widest itself');
});

test('a tile with no harbour comes back as it is', () => {
	const areas = [area({ type: 'grass' }, box(100, 100, 148, 300))];
	assert.equal(lay(areas), areas);
});

test('what is no scrap stays: a wide piece, the strip along a house, a beach, what the map or a surface tag names', () => {
	assert.equal(has(lay([...basin, land(120), close]), 149, 102), false, 'wide');
	// 2 m between a quay and a house, or the sea, or sand; beside a car park they are concrete
	for (const type of ['building', 'water', 'sand', 'asphalt']) {
		const found = lay([...basin, port(box(100, 100, 140, 200)), area({ type }, box(142, 100, 160, 200)), area({ type: 'grass' }, box(100, 90, 160, 100)), area({ type: 'grass' }, box(100, 200, 160, 210))], { rules }, []);
		assert.equal(has(found, 141, 150), type === 'asphalt', type);
	}
	for (const named of [area({ type: 'grass' }, [[147, 100], [150, 100], [150, 160]]), area({ type: 'forest' }, [[147, 100], [150, 100], [150, 160]]), area({ type: 'farmland' }, [[147, 100], [150, 100], [150, 160]]),
		port([[147, 100], [150, 100], [150, 160]], { surface: 'ground' })])
		assert.equal(has(lay([...basin, land(), close, named]), ...wedge), false, `${named.descriptor.type} ${named.descriptor.surface ?? ''}`);
});

test('what goes on over the edge of the tile is left on both sides of it: no new cut along the seam', () => {
	const side = Size / scale, wall = line(street.descriptor, [[154, side - 200], [154, side + 9]]);
	const quay = [area({ type: 'water' }, box(0, side - 200, 100, side + 9)), area({ type: 'harbour', harbourKind: 'basin' }, box(0, side - 200, 100, side + 9)), port([[100, side - 100], [150, side - 100], [147, side + 9], [100, side + 9]])];
	assert.deepEqual(lay(quay, { rules }, [wall]), lay(quay, {}, [wall]));
	// with an end before the edge it is a scrap
	const ended = [...quay, area({ type: 'grass' }, box(140, side - 20, 160, side + 9))];
	assert.notDeepEqual(lay(ended, { rules }, [wall]), lay(ended, {}, [wall]));
});

// Real tiles as they come from the map of 2026-12 (docs/n1/scraps.mjs has more of them). © OpenStreetMap contributors, ODbL
for (const [name, folder, x, y] of [['Wushi', 'quays', 54947, 28091], ['Nanfangao', 'quays', 54953, 28148], ['Nanliao on Green Island', 'shore', 54881, 28531]] as const) {
	test(`no scraps are left on the quays of ${name}, where there were some`, async () => {
		const data = readFileSync(new URL(`fixtures/${folder}/${x}_${y}.pbf`, import.meta.url));
		const map = turn(await api.createVectorTileReader(async () => new Uint8Array(data).buffer).getCollection({ x, y, zoom: 16 })), scale = getScale(y), judged = judge(api, map, y);
		const [before, after] = [{}, { rules }].map(more => ({ polylines: judged.polylines, areas: api.layQuays({ map: judged, scale, breakwater: 'quay', keepBreakwaters: true, ...more }) }));
		const banks = [before, after].map((laid, k) => findBanks(laid, getShoreGround(api, map, laid, scale, () => scale, k === 1), scale).length);

		assert.ok(banks[0] > 20 && banks[1] === 0, `banks on the concrete: ${banks}`);
		const bare = [before, after].map(laid => findBare(laid, scale).length);
		assert.ok(bare[1] === 0 && (folder === 'shore' || bare[0] > 3), `bare ground beside it: ${bare}`);
		// the map's own ground is not touched, and no quay is lost
		const others = [before, after].map(({ areas }) => areas.filter((a: any) => a.descriptor.type !== 'quay'));
		assert.deepEqual(others[1], others[0]);
	});
}

test('the bank of a river and the water are the same with the coast given, and without it all is as it was', async () => {
	const data = readFileSync(new URL('fixtures/shore/54886_28054.pbf', import.meta.url)), [x, y] = [54886, 28054];
	const map = turn(await api.createVectorTileReader(async () => new Uint8Array(data).buffer).getCollection({ x, y, zoom: 16 })), scale = getScale(y);
	// high above the sea
	const [without, given] = [false, true].map(isKept => getShoreGround(api, map, map, scale, () => 60 * scale, isKept));
	assert.ok(without.length > 0);
	assert.deepEqual(given, without);

	// by the sea: what is water stays to the last triangle
	const sea = [...basin, land(), close], shores = [false, true].map(isKept => getShoreGround(api, { areas: sea, polylines: [] }, { areas: lay(sea), polylines: [] }, scale, () => scale, isKept));
	const count = (ground: any[], isWet: boolean): number => ground.reduce((sum, { uvBuffer: uv, textureIdBuffer: ids }) => {
		for (let i = 0; i < ids.length; i += 3) sum += [0, 1, 2].some(k => uv[(i + k) * 2] > 0) === isWet ? 1 : 0;
		return sum;
	}, 0);
	assert.equal(count(shores[1], true), count(shores[0], true));
	assert.ok(count(shores[1], false) < count(shores[0], false));
});
