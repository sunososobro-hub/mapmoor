// No shop sign ends over its wall or hangs over a shutter (#143): told from the triangles of real tiles, and on plain blocks
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { askTown, buildingNumbers, Lands } from './buildingTile.mjs';
// @ts-ignore no types
import { readSkeletons } from './skeletons.mjs';

const api: any = load();
const { values } = inside("export * as values from '../test/buildings/tin/values.ts';");
/** The signs of tin-apocalypse: beside the board a blade of one to three letters. One of each kind is taller than a wall of two storeys */
const Letters = [1, 2, 2, 2, 3, 2, 2, 2, 2, 2, 2, 3, 2, 2, 2, 2];
const tops = Letters.map(n => 4 + n * 0.78 + 0.2);
const Signs = { ...values.Signs, tops };
const Scale = 1.1;

/** One block of `width` by 10 m, its front along a street; `levels` of `height` meters in all */
function ask(height: number, levels: number, signShape: object, id = 7, width = 18): any[] {
	const node = (x: number, y: number): any => ({ type: 'node', osmReference: null, descriptor: null, x: x * Scale, y: y * Scale, rotation: 0 });
	const area = {
		type: 'area', osmReference: { type: 0, id },
		descriptor: {
			type: 'building', buildingKind: 'retail', buildingLevels: levels, buildingHeight: height, buildingMinHeight: 0, buildingRoofHeight: 0,
			buildingRoofType: 'flat', buildingFacadeMaterial: 'tile', buildingFacadeColor: 0xffffff, buildingRoofMaterial: 'concrete',
			buildingRoofColor: 0x808080, buildingWindows: true, buildingFoundation: false
		},
		rings: [{ type: 1, nodes: [[100, 100], [100 + width, 100], [100 + width, 110], [100, 110], [100, 100]].map(([a, b]) => node(a!, b!)) }]
	};
	const road = { type: 'polyline', osmReference: { type: 0, id: 1 }, descriptor: { type: 'path', pathType: 'roadway', roadClass: 'residential', width: 6 }, nodes: [node(60, 92), node(180, 92)] };
	const part = api.createAreas({
		map: { areas: [area], polylines: [road] }, scale: Scale, isTaiwan: true, ground: { materialNumbers: {} },
		buildings: { materialNumbers: buildingNumbers(api), colors: values.Colors, houseWidth: values.House.width, signShape }
	});
	const asked = part.getRequestedHeightPositions();
	asked.callback(new Float64Array(asked.positions.length / 2));

	return part.getFeatures();
}

const signsOf = (features: any[]): any[] => features.filter(f => /^shopSign/.test(f.instanceType ?? ''));
const numberOf = (sign: any): number => Number(sign.instanceType.slice(8));
const Ids = Array.from({ length: 40 }, (_, i) => i + 1);

describe('blocks', () => {
	test('a shop of one storey has no sign: the blade would stand over its roof', () => {
		const older = Ids.flatMap(id => signsOf(ask(4, 1, values.Signs, id)));
		assert.ok(older.length > 50);
		assert.ok(older.some(s => s.y / Scale + tops[numberOf(s)]! * s.scale / Scale > 5), 'that was the fault');
		assert.deepEqual(Ids.flatMap(id => signsOf(ask(4, 1, Signs, id))), []);
	});

	test('nor has it one of boards alone, which would hang over the shutter; where the wall goes on above it, it has', () => {
		const boards = { ...Signs, tops: tops.map(() => 3.56) };
		assert.deepEqual(Ids.flatMap(id => signsOf(ask(4, 1, boards, id))), []);
		assert.ok(Ids.flatMap(id => signsOf(ask(5, 1, boards, id))).length > 50);
	});

	test('on two storeys the one that is too tall gives way to the next, the others stay as they were', () => {
		let changed = 0;

		for (const id of Ids) {
			const [before, after] = [values.Signs, Signs].map(shape => signsOf(ask(6.4, 2, shape, id)));
			assert.equal(after!.length, before!.length);

			after!.forEach((sign, i) => {
				const was = before![i];
				const isTall = was.y + tops[numberOf(was)]! * was.scale > 6.4 * Scale + 1e-3;

				changed += Number(isTall);
				assert.deepEqual(sign, isTall ? { ...was, instanceType: `shopSign${numberOf(was) + 1}` } : was);
				assert.ok(sign.y + tops[numberOf(sign)]! * sign.scale <= 6.4 * Scale + 1e-3);
			});
		}

		assert.ok(changed > 5, `${changed}`);
	});

	test('on three storeys nothing changes, and without `tops` nothing does anywhere', () => {
		for (const id of Ids) {
			assert.deepEqual(ask(9.6, 3, Signs, id), ask(9.6, 3, values.Signs, id));
		}

		// One that always fits is no limit either
		assert.deepEqual(ask(6.4, 2, { ...Signs, tops: tops.map(() => 3.56) }), ask(6.4, 2, values.Signs));
	});

	test('a list that is not one height for each sign is refused', () => {
		for (const wrong of [[], tops.slice(1), [...tops, 5], tops.map((top, i) => i === 3 ? NaN : top), tops.map(() => 3)]) {
			assert.throws(() => ask(6.4, 2, { ...Signs, tops: wrong }), /need 16 tops/);
		}
	});
});

/** How far each sign is over the wall behind it, and how deep its board hangs over a shutter, in meters */
function measure(features: any[], scale: number): { over: number; onShutter: number; at: string }[] {
	const pieces = features.filter(f => f.type === 'extruded');
	const shutters = new Set(values.Colors.shutter);
	const houses = new Set(features.filter(f => /^house\d/.test(f.instanceType ?? '')).map(f => `${f.x} ${f.z}`));

	return signsOf(features).filter(s => !houses.has(`${s.x} ${s.z}`)).map(s => {
		const [nx, nz] = [Math.sin(s.rotation), Math.cos(s.rotation)];
		let [top, shutter] = [-Infinity, -Infinity];

		for (const { positionBuffer: p, colorBuffer: c, boundingBox: b } of pieces) {
			if (b.min.x > s.x + 3 || b.max.x < s.x - 3 || b.min.z > s.z + 3 || b.max.z < s.z - 3) continue;

			for (let i = 0; i < p.length; i += 9) {
				// Along the wall, up, and out of it
				const t = [0, 3, 6].map(k => [(p[i + k] - s.x) * nz - (p[i + k + 2] - s.z) * nx, p[i + k + 1], (p[i + k] - s.x) * nx + (p[i + k + 2] - s.z) * nz]);
				if (t.some(v => Math.abs(v[2]!) > 0.12 * scale)) continue;

				// Behind the middle of the board, and behind the blade at its left end
				for (const at of [0.01, -2.05 * s.scale]) {
					t.forEach((v, k) => {
						const w = t[(k + 1) % 3]!;
						if (v[0]! > at === w[0]! > at) return;
						const y = v[1]! + (w[1]! - v[1]!) * (at - v[0]!) / (w[0]! - v[0]!);
						top = Math.max(top, y);
						if (shutters.has(c[i] << 16 | c[i + 1] << 8 | c[i + 2])) shutter = Math.max(shutter, y);
					});
				}
			}
		}

		return {
			over: (s.y + tops[numberOf(s)]! * s.scale - top) / scale, onShutter: (shutter - s.y - Signs.boardBottom * s.scale) / scale,
			at: `${s.instanceType} at ${Math.round(s.x)},${Math.round(s.z)}`
		};
	});
}

describe('real tiles', () => {
	for (const [tile, land] of [['54735_28238', 'flat'], ['54821_28082', 'slope'], ['54882_28049', 'flat'], ['54882_28049', 'slope']] as const) {
		test(`${tile} ${land}`, async () => {
			api.setSkeletonBuilder(readSkeletons('tiles'));
			const [x, y] = tile.split('_').map(Number);
			const scale = 1 / Math.cos(Math.atan(Math.sinh(Math.PI * (1 - 2 * y! / 65536))));
			const [before, after] = [await askTown(api, x, y, Lands[land], values), await askTown(api, x, y, Lands[land], { ...values, Signs })];
			const [was, is] = [measure(before, scale), measure(after, scale)];
			const isHigh = ({ over }: { over: number }): boolean => over > 0.01;

			console.log(tile, land, 'signs', was.length, '→', is.length, 'over the wall', was.filter(isHigh).length, '→', is.filter(isHigh).length);
			assert.ok(was.some(isHigh) && is.length > was.length / 2);
			assert.ok(was.every(s => Number.isFinite(s.over)) && is.every(s => Number.isFinite(s.over)));
			assert.deepEqual(is.filter(isHigh), []);
			assert.deepEqual(is.filter(s => s.onShutter > 0.01), []);
			// Walls, roofs, shutters and all that is no sign are the same to the last bit
			const others = (features: any[]): any[] => features.filter(f => !/^shopSign/.test(f.instanceType ?? ''));
			assert.deepEqual(others(after), others(before));
		});
	}
});
