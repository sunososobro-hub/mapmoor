import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import type * as Shore from '../src/shore.d.ts';
import type { GroundPoint } from '../src/earthworks.d.ts';
import type { VectorArea } from '../src/vector.d.ts';
import { load } from './built.ts';
import expect from './expect.ts';
// @ts-expect-error plain JavaScript, docs/d2/shore.mjs runs it too
import { Numbers, Places, run } from './shoreCases.mjs';

const Mapmoor = load(), api: typeof Shore = Mapmoor;
const answers: Record<string, Record<string, string>> = JSON.parse(readFileSync(new URL('fixtures/shore.json', import.meta.url), 'utf8'));

for (const place of Object.keys(Places)) {
	test(`the shore is what it was before it moved here: ${place}`, async () => {
		expect(await run(Mapmoor, place)).toEqual(answers[place]);
	});
}

const box = (x0: number, z0: number, x1: number, z1: number): GroundPoint[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
const pond = { type: 'area', descriptor: { type: 'water' }, rings: [{ type: 1, nodes: box(100, 100, 200, 200).map(([x, y]) => ({ x, y })) }] } as unknown as VectorArea;
const fails = (call: () => unknown): string => {
	try { call(); } catch (e) { return String(e); }
	return 'no error';
};

test('a material the game has no number for is an error that names it, not the picture with the number 0', () => {
	const get = (materialNumbers: Shore.ShoreMaterialNumbers): Shore.ShoreGround[] =>
		api.createShoreGround({ map: { areas: [pond], polylines: [] }, scale: 1, materialNumbers }).getFeatures();
	const water = get(Numbers);
	const [noShore, noWater, noConcrete] = ['shore', 'water', 'concrete'].map((name): any => ({ ...Numbers, [name]: undefined })), coast: any = { getQuayEdges: () => [] };

	expect(fails(() => get(noShore))).toContain('shore');
	expect(fails(() => api.getWaterMap({ projected: water, materialNumbers: noShore }))).toContain('shore');
	expect(fails(() => api.getWaterMap({ projected: water, materialNumbers: noWater }))).toContain('water');
	expect(fails(() => api.levelSea({ projected: water, coast, materialNumbers: noWater }))).toContain('water');
	expect(fails(() => api.extendSeaToWalls({ projected: water, coast, materialNumbers: noShore }))).toContain('shore');
	expect(fails(() => api.getQuayWalls({ coast, scale: 1, materialNumbers: noConcrete }))).toContain('concrete');
	expect(fails(() => api.createDitches({ lines: [], scale: 1, materialNumbers: noShore }))).toContain('shore');
	expect(fails(() => api.digDitches({ lines: [], scale: 1, materialNumbers: noConcrete }))).toContain('concrete');
	expect(fails(() => get(Numbers))).toBe('no error');
});

test('ditches that cannot be dug are left flat with a warning, not the whole tile lost', (t) => {
	const warned = t.mock.method(console, 'warn', () => {});
	const broken: any = [{ type: 'polyline', descriptor: { type: 'waterway', width: 1.2 }, nodes: null }];
	const dug = api.digDitches({ lines: broken, scale: 1, materialNumbers: Numbers }), land: any[] = [{}];

	expect([dug.concrete, dug.ground.length, dug.opening.length]).toEqual([null, 0, 0]);
	expect(dug.cutGround(land) === land).toBe(true);
	expect(warned.mock.callCount()).toBe(1);
});

test('the box of a piece is a plain object, and none at all where there is no corner', () => {
	const polylines: any[] = [{ type: 'polyline', descriptor: { type: 'waterway', width: 4 }, nodes: [{ x: -90, y: 300 }, { x: -60, y: 300 }] }];
	const [outside, shore] = api.createShoreGround({ map: { areas: [pond], polylines }, scale: 1, materialNumbers: Numbers }).getFeatures();

	expect(outside.positionBuffer.length).toBe(0);
	expect(outside.boundingBox).toBe(null);
	expect(Object.getPrototypeOf(shore.boundingBox) === Object.prototype).toBe(true);
	expect(shore.boundingBox!.min.x > 80 && shore.boundingBox!.max.x < 220).toBe(true);
});

test('a ditch can be dug through the public door, and is told apart by its marks', () => {
	const lines: any[] = [{ type: 'polyline', descriptor: { type: 'waterway', width: 1.2 }, nodes: [{ x: 100, y: 100 }, { x: 100, y: 130 }] }];
	const { ground: [water], concrete, opening, cutGround } = api.digDitches({ lines, scale: 1, materialNumbers: Numbers, sizes: { depth: 1 } });
	const marks = api.getShoreMarks();

	expect(water.uvBuffer[1]).toBe(marks.trench);
	expect(concrete!.uvBuffer[1]).toBe(marks.trenchWall - 1 / 4);
	expect(Object.getPrototypeOf(concrete!.boundingBox) === Object.prototype).toBe(true);
	expect(opening.length > 0 && opening.length % 6 === 0).toBe(true);
	expect(cutGround([])).toEqual([]);
	expect(api.digDitches({ lines: [], scale: 1, materialNumbers: Numbers }).concrete).toBe(null);
});
