// What may hang on the walls of the map (tin-apocalypse#1330): on real tiles nothing floats, sticks in the next house or covers a shutter,
// a sign or another window, and the same town gives the same places every time
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { askTown, buildingNumbers, Lands } from './buildingTile.mjs';
// @ts-ignore no types
import { readSkeletons } from './skeletons.mjs';

const api: any = load();
const { values } = inside("export * as values from '../test/buildings/tin/values.ts';");
const names: string[] = api.getBuildingMaterials();
const isWindow = (id: number): boolean => names[id]!.endsWith('_window');
const Scale = 1.1;
const numbers = buildingNumbers(api);

interface Box { x: number; z: number; w: number; d: number; h: number; id?: number; windows?: boolean }

/** Plain blocks, as the map builds them: x, z of a corner, width along x, depth along z and height in meters */
async function ask(boxes: Box[], more: any = {}): Promise<any> {
	const node = (x: number, y: number): any => ({ type: 'node', osmReference: null, descriptor: null, x: x * Scale, y: y * Scale, rotation: 0 });
	const areas = boxes.map(({ x, z, w, d, h, id = 7, windows = true }) => ({
		type: 'area', osmReference: { type: 0, id },
		descriptor: {
			type: 'building', buildingKind: 'yes', buildingLevels: Math.round(h / 3.3), buildingHeight: h, buildingMinHeight: 0, buildingRoofHeight: 0,
			buildingRoofType: 'flat', buildingFacadeMaterial: 'tile', buildingFacadeColor: 0xffffff, buildingRoofMaterial: 'concrete',
			buildingRoofColor: 0x808080, buildingWindows: windows, buildingFoundation: false
		},
		rings: [{ type: 1, nodes: [[x, z], [x + w, z], [x + w, z + d], [x, z + d], [x, z]].map(([a, b]) => node(a!, b!)) }]
	}));
	const part = api.createAreas({
		map: { areas, polylines: [] }, scale: Scale, ground: { materialNumbers: {} },
		buildings: { materialNumbers: numbers, colors: values.Colors, houseWidth: values.House.width, signShape: values.Signs }
	});
	const asked = part.getRequestedHeightPositions();
	asked.callback(new Float64Array(asked.positions.length / 2));
	const pieces = part.getFeatures().filter((f: any) => f.type === 'extruded');

	return { pieces, ...await api.findWallPlaces({ pieces, scale: Scale, isWindow, ...more }) };
}

const near = (a: number, b: number, slack = 0.02): void => assert.ok(Math.abs(a - b) <= slack, `${a} is not ${b}`);

describe('blocks', () => {
	test('a house that stands alone has all its windows, each on its wall and facing out', async () => {
		const { windows } = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 9.9 }]);

		// 3, 2, 3 and 2 on each of three floors; the shutters have the front of the ground floor
		assert.equal(windows.length, 27);

		for (const { x, z, rotation, lift, width, out, left, right } of windows) {
			const [nx, nz] = [Math.sin(rotation), Math.cos(rotation)];

			near(Math.max(Math.abs(x / Scale - 106) - 6, Math.abs(z / Scale - 104) - 4), 0);
			assert.ok(nx * (x / Scale - 106) + nz * (z / Scale - 104) > 3.9);
			near((lift - 0.19 * 3.3) / 3.3, Math.round(lift / 3.3), 0.01);
			near(width, 0.56 * 4);
			assert.ok(out >= 1.19 && left > 0.8 && right > 0.8);
		}
	});

	test('no window looks at the next house, only over its roof', async () => {
		const { windows } = await ask([{ x: 100, z: 100, w: 8, d: 8, h: 13.2, id: 1 }, { x: 108.1, z: 100, w: 8, d: 8, h: 6.6, id: 2 }]);
		const towards = windows.filter(({ piece, rotation }: any) => piece === 0 && Math.sin(rotation) > 0.9);

		assert.equal(towards.length, 4);
		assert.ok(towards.every(({ lift }: any) => lift > 6.6));
		assert.equal(windows.filter(({ piece, rotation }: any) => piece === 1 && Math.sin(rotation) < -0.9).length, 0);
	});

	test('a house further off leaves as much air as there is', async () => {
		const { windows } = await ask([{ x: 100, z: 100, w: 8, d: 8, h: 6.6, id: 1 }, { x: 108.8, z: 100, w: 8, d: 8, h: 6.6, id: 2 }]);
		const towards = windows.filter(({ piece, rotation }: any) => piece === 0 && Math.sin(rotation) > 0.9);

		assert.ok(towards.length > 0);
		assert.ok(towards.every(({ out }: any) => out >= 0.3 && out <= 0.8));
	});

	test('what is not drawn is in the way too', async () => {
		const ring = [[108, 90], [120, 90], [120, 120], [108, 120]].map(([x, z]) => [x! * Scale, z! * Scale]);
		const { windows } = await ask([{ x: 100, z: 100, w: 7.9, d: 8, h: 6.6 }], { outlines: [ring] });

		assert.equal(windows.filter(({ rotation }: any) => Math.sin(rotation) > 0.9).length, 0);
		assert.ok(windows.length > 8);
	});

	test('a sign takes the window behind it, and the wall beside the next one ends there', async () => {
		const box = { x: 100, z: 100, w: 12, d: 8, h: 6.6 };
		const sign = { x: 102 * Scale, y: 0.5 * Scale, z: 99.9 * Scale, width: 3, height: 2.5 };
		const [without, withSign] = [await ask([box]), await ask([box], { signs: [sign] })];

		assert.equal(withSign.windows.length, without.windows.length - 1);
		const beside = withSign.windows.find(({ x, z, lift }: any) => Math.abs(z / Scale - 100) < 0.01 && Math.abs(x / Scale - 106) < 0.1 && lift < 1);

		near(Math.min(beside.left, beside.right), 104.88 - 103.5, 0.05);
	});

	test('a wall without windows has no places, and no roof either', async () => {
		const { windows, roofs } = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 6.6, windows: false }]);

		assert.deepEqual([windows.length, roofs.length], [0, 0]);
	});

	test('what the ground covers is left out', async () => {
		const box = { x: 100, z: 100, w: 12, d: 8, h: 6.6 };
		const getHeights = async (p: Float64Array): Promise<Float64Array> => Float64Array.from({ length: p.length / 2 }, (_, i) => p[i * 2 + 1]! / Scale > 107 ? 2 : 0);
		const { windows } = await ask([box], { getHeights });

		assert.equal(windows.filter(({ rotation, lift }: any) => Math.cos(rotation) > 0.9 && lift < 1.5).length, 0);
		assert.equal(windows.filter(({ rotation }: any) => Math.cos(rotation) < -0.9).length, 6);
	});

	test('places on a roof are on it, apart from each other and clear of its edge', async () => {
		const { roofs } = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 6.6 }]);

		assert.equal(roofs.length, 3);

		for (const { x, y, z, clear } of roofs) {
			near(y / Scale, 6.6);
			assert.ok(clear >= 1.18);
			assert.ok(Math.min(x / Scale - 100, 112 - x / Scale, z / Scale - 100, 108 - z / Scale) >= 1.18);
		}

		assert.ok(roofs.every((a: any) => roofs.every((b: any) => a === b || Math.hypot(a.x - b.x, a.z - b.z) >= 2.6 * Scale)));
		assert.equal((await ask([{ x: 100, z: 100, w: 2, d: 8, h: 6.6 }])).roofs.length, 0);
	});
});

const Inside = (x: number, z: number, t: number[][]): boolean => {
	const sides = t.map((a, i) => { const b = t[(i + 1) % 3]!; return (b[0]! - a[0]!) * (z - a[2]!) - (b[2]! - a[2]!) * (x - a[0]!); });
	return sides.every(s => s > 1e-3) || sides.every(s => s < -1e-3);
};

describe('real tiles', () => {
	for (const [tile, land] of [['54882_28049', 'flat'], ['54882_28049', 'slope'], ['54894_28055', 'flat'], ['54821_28082', 'slope']] as const) {
		test(`${tile} ${land}`, async () => {
			api.setSkeletonBuilder(readSkeletons('tiles'));
			const [x, y] = tile.split('_').map(Number);
			const features = await askTown(api, x, y, Lands[land], values);
			const pieces = features.filter((f: any) => f.type === 'extruded'), lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y! / 65536)));
			const scale = 1 / Math.cos(lat);
			const signs = features.filter((f: any) => /^shopSign/.test(f.instanceType ?? '')).map((s: any) => ({
				x: s.x, y: s.y + values.Signs.boardBottom * s.scale, z: s.z, width: 4.5, height: 0.84
			}));
			const getHeights = async (p: Float64Array): Promise<Float64Array> => Float64Array.from({ length: p.length / 2 }, (_, i) => Lands[land](p[i * 2], p[i * 2 + 1]));
			const options = { pieces, scale, isWindow, signs, getHeights };
			const began = performance.now(), { windows, roofs } = await api.findWallPlaces(options), took = performance.now() - began;

			console.log(tile, land, pieces.length, 'buildings', windows.length, 'windows', roofs.length, 'roofs', Math.round(took), 'ms');
			assert.ok(windows.length > 1000 && roofs.length > 50);
			assert.deepEqual(await api.findWallPlaces(options), { windows, roofs });

			const lids = pieces.map(({ positionBuffer: p }: any) => {
				const all: number[][][] = [];
				for (let i = 0; i < p.length; i += 9) {
					const t = [0, 3, 6].map(k => [p[i + k], p[i + k + 1], p[i + k + 2]]);
					if (Math.abs((t[1]![0]! - t[0]![0]!) * (t[2]![2]! - t[0]![2]!) - (t[1]![2]! - t[0]![2]!) * (t[2]![0]! - t[0]![0]!)) > 0.01) all.push(t);
				}
				return all;
			});

			for (const w of windows.filter((_: any, i: number) => i % 7 === 0)) {
				const [nx, nz] = [Math.sin(w.rotation), Math.cos(w.rotation)], far = 0.25 * scale;
				const at = [w.x + nx * far, w.z + nz * far];

				lids.forEach((all: number[][][], i: number) => {
					if (i !== w.piece) assert.ok(!all.some(t => t[0]![1]! > w.y + 0.1 && Inside(at[0]!, at[1]!, t)), `a window of ${w.piece} is in ${i}`);
				});
				assert.ok(w.lift >= 0.25 && w.left >= 0 && w.right >= 0, JSON.stringify(w));
			}

			for (const r of roofs) {
				assert.ok(lids[r.piece].some((t: number[][]) => Math.abs(t[0]![1]! - r.y) < 0.1 && Inside(r.x, r.z, t)));
			}
		});
	}
});
