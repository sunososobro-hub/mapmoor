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

/** The corners and the middle of a large thing, tile map units */
const getFoot = ({ x, z, rotation, room }: any, rooms: any[], grow = 0): [number, number][] => {
	const [c, s] = [Math.cos(rotation), Math.sin(rotation)];

	return [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([p, q]) => {
		const [a, b] = [p! * (rooms[room].width / 2 + grow) * Scale, q! * (rooms[room].depth / 2 + grow) * Scale];
		return [x + c * a + s * b, z - s * a + c * b];
	});
};

describe('larger things on roofs', () => {
	const rooms = [{ width: 3, depth: 4 }, { width: 5, depth: 7 }];

	test('all of it is on the roof, and only where there is room', async () => {
		for (const [w, d, kinds] of [[12, 8, [0, 1]], [8, 12, [0, 1]], [5.5, 9, [0]], [3.9, 4.9, [0]], [3.5, 20, []]] as const) {
			const found = (await ask([{ x: 100, z: 100, w, d, h: 6.6 }], { rooms })).rooms;

			assert.deepEqual(found.map(({ room }: any) => room), kinds, `${w} x ${d}`);

			for (const place of found) {
				near(place.y / Scale, 6.6);
				for (const [x, z] of getFoot(place, rooms)) assert.ok(x / Scale > 100.35 && x / Scale < 99.65 + w && z / Scale > 100.35 && z / Scale < 99.65 + d, `${w} x ${d}`);
			}
		}
	});

	test('not in a higher house that stands in the roof, and none when not asked for', async () => {
		const boxes = [{ x: 100, z: 100, w: 12, d: 8, h: 6.6, id: 1 }, { x: 104, z: 99, w: 9, d: 10, h: 13.2, id: 2 }];
		const found = (await ask(boxes, { rooms })).rooms.filter(({ piece }: any) => piece === 0);

		for (const place of found) for (const [x] of getFoot(place, rooms)) assert.ok(x / Scale < 104.1);
		assert.ok(found.every(({ room }: any) => room === 0));
		assert.deepEqual((await ask(boxes)).rooms, []);
	});
});

test('above `highest` there are none, and the others are as they were', async () => {
	const box = { x: 100, z: 100, w: 12, d: 8, h: 33 }, rooms = [{ width: 3, depth: 4 }];
	const [all, low] = [await ask([box], { rooms }), await ask([box], { rooms, highest: 15 })];

	assert.deepEqual(low.windows, all.windows.filter(({ lift }: any) => lift <= 15));
	assert.ok(low.windows.length > 20 && low.windows.length < all.windows.length);
	assert.deepEqual([all.rooms.length, low.rooms.length], [1, 0]);
	assert.deepEqual(low.roofs, all.roofs);
});

describe('balconies and pipes', () => {
	const balcony = { half: 1.5, bottom: 0.03, top: 2.7, out: 1.8 }, strip = { left: 0.2, right: 0.45, out: 0.6 };
	const sideOf = ({ rotation }: any): string => Math.abs(Math.sin(rotation)) > 0.9 ? (Math.sin(rotation) > 0 ? 'east' : 'west') : (Math.cos(rotation) > 0 ? 'south' : 'north');

	test('none when not asked for, and what was there before is as it was', async () => {
		const box = { x: 100, z: 100, w: 12, d: 8, h: 9.9 }, [without, all] = [await ask([box]), await ask([box], { balcony, strip })];

		assert.deepEqual([without.balconies, without.strips], [[], []]);
		assert.deepEqual([all.windows, all.roofs], [without.windows, without.roofs]);
	});

	test('a balcony is in front of its window, on the floor line, with wall behind all of it', async () => {
		const { windows, balconies } = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 9.9 }], { balcony });

		assert.ok(balconies.length > 15);

		for (const { window, x, y, z, rotation, storey, lift } of balconies) {
			const own = windows[window];

			assert.deepEqual([x, z, rotation], [own.x, own.z, own.rotation]);
			near(storey, 3.3);
			near(y / Scale / 3.3, Math.round(y / Scale / 3.3));
			near(lift, y / Scale);
			const along = Math.abs(Math.sin(rotation)) > 0.9 ? z / Scale - 100 : x / Scale - 100;
			assert.ok(along > 1.49 && along < (Math.abs(Math.sin(rotation)) > 0.9 ? 8 : 12) - 1.49);
		}
	});

	test('only for the windows that are wanted', async () => {
		const box = { x: 100, z: 100, w: 12, d: 8, h: 9.9 }, isWanted = (piece: number, x: number, z: number): boolean => piece === 0 && z / Scale > 107 && x / Scale > 105;
		const [all, some] = [await ask([box], { balcony }), await ask([box], { balcony: { ...balcony, isWanted } })];

		assert.deepEqual(some.balconies, all.balconies.filter(({ piece, x, z }: any) => isWanted(piece, x, z)));
		assert.ok(some.balconies.length > 1 && some.balconies.length < all.balconies.length);
	});

	test('no balcony into an alley, over the next window or through a sign', async () => {
		const alley = await ask([{ x: 100, z: 100, w: 8, d: 8, h: 9.9, id: 1 }, { x: 109.5, z: 100, w: 8, d: 8, h: 9.9, id: 2 }], { balcony });
		assert.equal(alley.balconies.filter((b: any) => b.piece === 0 && sideOf(b) === 'east' || b.piece === 1 && sideOf(b) === 'west').length, 0);
		assert.ok(alley.balconies.length > 10);
		assert.ok(alley.windows.some((w: any) => w.piece === 0 && sideOf(w) === 'east'));

		const wide = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 9.9 }], { balcony: { ...balcony, half: 3 } });
		assert.equal(wide.balconies.length, 0);

		const sign = { x: 102 * Scale, y: 3.2 * Scale, z: 99.9 * Scale, width: 3, height: 0.5 };
		const signed = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 9.9 }], { balcony, signs: [sign] });
		assert.ok(!signed.balconies.some((b: any) => sideOf(b) === 'north' && b.x / Scale < 104 && Math.abs(b.lift - 3.3) < 0.1));
	});

	test('the number of its window holds when the ground takes others away', async () => {
		const getHeights = async (p: Float64Array): Promise<Float64Array> => Float64Array.from({ length: p.length / 2 }, (_, i) => p[i * 2 + 1]! / Scale > 107 ? 2 : 0);
		const { windows, balconies } = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 9.9 }], { balcony, getHeights });

		for (const { window, x, z, y, lift } of balconies) {
			assert.deepEqual([windows[window].x, windows[window].z], [x, z]);
			near(windows[window].lift - lift, (windows[window].y - y) / Scale);
		}
	});

	test('a pipe goes from the ground to the top of the wall, at its ends, clear of windows', async () => {
		const getHeights = async (p: Float64Array): Promise<Float64Array> => Float64Array.from({ length: p.length / 2 }, () => 0.4);
		const { windows, strips } = await ask([{ x: 100, z: 100, w: 12, d: 8, h: 9.9 }], { strip, getHeights });

		assert.ok(strips.length >= 6, `${strips.length}`);

		for (const s of strips) {
			near(s.y / Scale, 0.4);
			near(s.height, 9.5);

			for (const w of windows.filter((other: any) => sideOf(other) === sideOf(s))) {
				const along = ((w.x - s.x) * Math.cos(s.rotation) - (w.z - s.z) * Math.sin(s.rotation)) / Scale;
				assert.ok(along - w.width / 2 > 0.44 || along + w.width / 2 < -0.19);
			}
		}
	});

	test('no pipe behind a sign, in a gap, or where the wall ends in the air', async () => {
		const box = { x: 100, z: 100, w: 8, d: 8, h: 6.6, id: 1 };
		const gap = await ask([box, { x: 108.4, z: 100, w: 8, d: 8, h: 6.6, id: 2 }], { strip });
		assert.equal(gap.strips.filter((s: any) => s.piece === 0 && sideOf(s) === 'east').length, 0);
		assert.ok(gap.strips.length > 4);

		const sign = { x: 104 * Scale, y: 3.2 * Scale, z: 108.1 * Scale, width: 8, height: 0.5 };
		assert.equal((await ask([box], { strip, signs: [sign] })).strips.filter((s: any) => sideOf(s) === 'south').length, 0);

		const getHeights = async (p: Float64Array): Promise<Float64Array> => Float64Array.from({ length: p.length / 2 }, () => -2);
		assert.deepEqual((await ask([box], { strip, getHeights })).strips, []);
	});
});

const isShutter = (id: number, color: number): boolean => names[id] === 'roof_metal' && values.Colors.shutter.includes(color);

describe('shutters', () => {
	const box = { x: 100, z: 100, w: 12, d: 8, h: 9.9 };

	test('every painted shutter is given once, as large as it is drawn and before its wall', async () => {
		const { shutters, pieces } = await ask([box, { x: 130, z: 100, w: 5, d: 8, h: 3.3, id: 8, windows: false }, { x: 150, z: 100, w: 5, d: 8, h: 3.3, id: 9 }], { isShutter });
		let area = 0;

		for (const { positionBuffer: p, textureIdBuffer: t, colorBuffer: c } of pieces) {
			for (let i = 0; i < p.length; i += 9) {
				if (isShutter(t[i / 3], c[i] << 16 | c[i + 1] << 8 | c[i + 2])) {
					const [u, v] = [[3, 4, 5], [6, 7, 8]].map(ks => ks.map((k, n) => p[i + k] - p[i + n]));
					area += Math.hypot(u![1]! * v![2]! - u![2]! * v![1]!, u![2]! * v![0]! - u![0]! * v![2]!, u![0]! * v![1]! - u![1]! * v![0]!) / 2;
				}
			}
		}

		// Three homes side by side in the first
		assert.ok(shutters.filter(({ piece }: any) => piece === 0).length >= 3 && shutters.some(({ piece }: any) => piece === 2));
		near(shutters.reduce((sum: number, { width, height }: any) => sum + width * height, 0), area / Scale / Scale, 0.05);

		for (const { piece, x, z, y, rotation, width, height, rise, out, lift, isCrossed, color } of shutters.filter((s: any) => s.piece === 0)) {
			const [nx, nz] = [Math.sin(rotation), Math.cos(rotation)];

			assert.equal(piece, 0);
			near(nx * (x / Scale - 106) + nz * (z / Scale - 104), Math.abs(nx) > 0.5 ? 6.04 : 4.04);
			near(y / Scale, 0.08);
			near(lift, 0.08);
			near(rise, 0);
			assert.ok(width > 1.5 && width <= 3.61 && height > 1.8 && height <= 4 && out >= 1.19 && !isCrossed && values.Colors.shutter.includes(color));
		}
	});

	test('what is in the way is told, and nothing else changes', async () => {
		const plain = await ask([box]);
		const { shutters, ...others } = await ask([box], { isShutter });
		assert.deepEqual(plain.shutters, []);
		assert.deepEqual(others.windows, plain.windows);

		const [first] = shutters, front = { x: first.x, z: first.z, width: 2, height: 0.5 };
		const crossed = async (y: number): Promise<number> => (await ask([box], { isShutter, signs: [{ ...front, y }] })).shutters.filter((s: any) => s.isCrossed).length;
		assert.equal(await crossed(first.y + (first.height - 0.2) * Scale), 1);
		assert.equal(await crossed(first.y + first.height * Scale), 0);

		const before = [[-9, 1.04], [9, 1.04], [9, 5], [-9, 5]].map(([along, out]) => [
			first.x + (Math.cos(first.rotation) * along! + Math.sin(first.rotation) * (out! - 0.5)) * Scale,
			first.z + (Math.cos(first.rotation) * (out! - 0.5) - Math.sin(first.rotation) * along!) * Scale
		]);
		assert.ok((await ask([box], { isShutter, outlines: [before] })).shutters.every((s: any) => s.out < 0.6));
	});
});

/** Strictly, or with `slack` also on a seam between two triangles */
const Inside = (x: number, z: number, t: number[][], slack = -1e-3): boolean => {
	const sides = t.map((a, i) => { const b = t[(i + 1) % 3]!; return (b[0]! - a[0]!) * (z - a[2]!) - (b[2]! - a[2]!) * (x - a[0]!); });
	return sides.every(s => s > -slack) || sides.every(s => s < slack);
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
			const sizes = [{ width: 3.3, depth: 3.9 }, { width: 4.6, depth: 6 }];
			const options = { pieces, scale, isWindow, signs, getHeights, rooms: sizes, balcony: { half: 1.5, bottom: 0.03, top: 2.7, out: 1.8 }, strip: { left: 0.2, right: 0.45, out: 0.6 }, isShutter };
			const began = performance.now(), { windows, roofs, rooms, balconies, strips, shutters } = await api.findWallPlaces(options), took = performance.now() - began;

			console.log(tile, land, pieces.length, 'buildings', windows.length, 'windows', roofs.length, 'roofs', balconies.length, 'balconies', strips.length, 'strips', shutters.length, 'shutters', Math.round(took), 'ms');
			assert.ok(windows.length > 1000 && roofs.length > 50);
			assert.deepEqual(await api.findWallPlaces(options), { windows, roofs, rooms, balconies, strips, shutters });
			assert.ok(balconies.length > 100 && strips.length > 100);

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

			// As far out as they reach, at both ends, they are in no house
			for (const [b, ends, out] of [...balconies.filter((_: any, i: number) => i % 9 === 0).map((b: any) => [b, [-1.45, 0, 1.45], 1.2]), ...strips.filter((_: any, i: number) => i % 5 === 0).map((b: any) => [b, [-0.15, 0.4], 0.5])]) {
				for (const end of ends) {
					const [cos, sin] = [Math.cos(b.rotation), Math.sin(b.rotation)], [px, pz] = [b.x + (cos * end + sin * out) * scale, b.z + (cos * out - sin * end) * scale];
					lids.forEach((all: number[][][], i: number) => assert.ok(i === b.piece || !all.some(t => t[0]![1]! > b.y + 0.1 && Inside(px, pz, t)), `${JSON.stringify(b)} is in ${i}`));
				}
			}

			assert.ok(shutters.length > 100);

			for (const s of shutters) {
				assert.ok(s.width > 1 && s.width < 5.5 && s.height > 1.7 && s.height < 4.01 && s.rise < s.height, JSON.stringify(s));
			}

			const tell = (values: number[]): string => [0, 0.05, 0.25, 0.5, 0.75, 0.95, 1].map(q => [...values].sort((a, b) => a - b)[Math.round(q * (values.length - 1))]!.toFixed(2)).join(' ');
			console.log(shutters.filter((s: any) => s.isCrossed).length, 'crossed', shutters.filter((s: any) => s.out < 0.3).length, 'shut in', shutters.filter((s: any) => s.rise > 0.15).length, 'slanted'); console.log(['width', 'height', 'rise', 'out', 'lift'].map(k => `${k}: ${tell(shutters.map((s: any) => s[k]))}`).join('\n'));

			for (const r of roofs) {
				assert.ok(lids[r.piece].some((t: number[][]) => Math.abs(t[0]![1]! - r.y) < 0.1 && Inside(r.x, r.z, t)));
			}

			assert.ok(rooms.filter(({ room }: any) => room === 0).length > 40 && rooms.some(({ room }: any) => room === 1));

			for (const r of rooms) {
				for (const [px, pz] of getFoot({ ...r, x: 0, z: 0 }, sizes)) {
					const [at, to] = [r.x + px * scale / Scale * 0.98, r.z + pz * scale / Scale * 0.98];
					assert.ok(lids[r.piece].some((t: number[][]) => Math.abs(t[0]![1]! - r.y) < 0.1 && Inside(at, to, t, 0.1)), `a corner of ${JSON.stringify(r)} is off the roof`);
					lids.forEach((all: number[][][], i: number) => assert.ok(i === r.piece || !all.some(t => Math.min(...t.map(c => c[1]!)) > r.y + 0.1 && Inside(at, to, t)), `${JSON.stringify(r)} is in ${i}`));
				}
			}
		});
	}
});
