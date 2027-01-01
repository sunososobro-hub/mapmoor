import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ParkingLot, ParkingLotOptions } from '../src/roads.d.ts';
import type { GroundPoint } from '../src/earthworks.d.ts';
import { load } from './built.ts';

// Bays on a parking lot (#112). Everything is checked with Clipper, which the layout does not use
const api: typeof import('../src/roads.d.ts') = load(), tools = api.getPolygonTools();
const size = (area: ReturnType<typeof tools.getArea>): number => tools.getPieces(area, 0).reduce((sum, { outer, holes }) => sum + getSize(outer) - holes.reduce((s, h) => s + getSize(h), 0), 0);
const getSize = (ring: GroundPoint[]): number => Math.abs(ring.reduce((sum, [x, z], i) => sum + x * ring[(i + 1) % ring.length]![1] - z * ring[(i + 1) % ring.length]![0], 0)) / 2;
const box = (x: number, z: number, w: number, d: number): GroundPoint[] => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
const turn = (points: GroundPoint[], angle: number): GroundPoint[] => points.map(([x, z]) => [300 + x * Math.cos(angle) - z * Math.sin(angle), 200 + x * Math.sin(angle) + z * Math.cos(angle)]);
const getBay = ({ bayWidth, bayDepth }: ParkingLot, { x, z, dx, dz }: ParkingLot['bays'][0], more = 0): GroundPoint[] => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => {
	const [along, aside] = [a! * (bayDepth / 2 + more), b! * (bayWidth / 2 + more)];
	return [x + dx * along - dz * aside, z + dz * along + dx * aside];
});
const toLine = ([x, z]: GroundPoint, [ax, az]: GroundPoint, [bx, bz]: GroundPoint): number => {
	const [dx, dz] = [bx - ax, bz - az], t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
	return Math.hypot(ax + dx * t - x, az + dz * t - z);
};

function check(options: ParkingLotOptions): ParkingLot {
	const lot = api.layoutParkingLot(options), { bays, aisles, islands } = lot, { outline, holes = [], gates = [] } = options;
	const ground = tools.subtract(tools.getArea([outline]), tools.getArea(holes)), bayAreas = bays.map(bay => tools.getArea([getBay(lot, bay, -0.02)]));
	const all = tools.unite(...bayAreas), roads = tools.unite(...aisles.map(({ points, width }) => tools.getStrip(points, width - 0.04)));

	assert.ok(size(tools.subtract(all, ground)) < 0.01, 'bays stay on the lot');
	// Clipper rounds to millimeters: a little more than the sum is no overlap, less would be one
	assert.ok(size(all) > bays.length * (lot.bayWidth - 0.04) * (lot.bayDepth - 0.04) - 0.05, 'no bay lies over another');
	assert.ok(size(tools.intersect(all, roads)) < 0.01, 'nobody parks where one drives');
	assert.ok(size(tools.subtract(roads, ground)) < 0.1, 'aisles stay on the lot');

	for (const island of islands) {
		const area = tools.grow(tools.getArea([island]), -0.02, false);

		assert.deepEqual(island[0], island.at(-1));
		assert.ok(size(tools.subtract(area, ground)) < 0.01 && size(tools.intersect(area, all)) < 0.01 && size(tools.intersect(area, roads)) < 0.01);
	}

	// From the gates on along the middle lines
	const meet = (a: GroundPoint[], b: GroundPoint[]): boolean => [[a, b], [b, a]].some(([p, q]) =>
		p!.some(point => q!.slice(1).some((end, i) => toLine(point, q![i]!, end) < 0.02)));
	const open = aisles.filter(({ points }) => gates.length === 0 ? points === aisles[0]?.points : gates.some(gate => Math.hypot(gate[0] - points[0]![0], gate[1] - points[0]![1]) < lot.aisles[0]!.width / 2 + 0.01));
	const reached = new Set(open);

	for (const { points } of reached) aisles.filter(other => meet(points, other.points)).forEach(other => reached.add(other));
	assert.equal(reached.size, aisles.length, 'every aisle can be driven to');

	// In front of its opening a bay has the edge of an aisle
	for (const { x, z, dx, dz } of bays) {
		const mouth: GroundPoint = [x - dx * (lot.bayDepth / 2 + 0.3), z - dz * (lot.bayDepth / 2 + 0.3)];
		assert.ok(Math.abs(Math.hypot(dx, dz) - 1) < 1e-9);
		assert.ok(aisles.some(({ points, width }) => points.slice(1).some((end, i) => toLine(mouth, points[i]!, end) < Math.hypot(width / 2, lot.bayWidth * 2))), 'every bay is at an aisle');
	}

	return lot;
}

const Ell: GroundPoint[] = [[0, 0], [60, 0], [60, 20], [24, 20], [24, 48], [0, 48]];

describe('parking lots', () => {
	test('a rectangle is filled with rows of Taiwanese bays', () => {
		const lot = check({ outline: box(0, 0, 60, 36), gates: [[30, 0]] });

		assert.deepEqual([lot.bayWidth, lot.bayDepth, lot.aisles[0]!.width], [2.5, 5.5, 6]);
		assert.ok(lot.bays.length >= 75, `${lot.bays.length}`);
		assert.equal(lot.islands.length, 2);
	});

	test('the same lot lies the same, whichever way it is turned and drawn', () => {
		const straight = check({ outline: box(0, 0, 60, 36), gates: [[30, 0]] }), turned = check({ outline: turn(box(0, 0, 60, 36), 0.6), gates: turn([[30, 0]], 0.6) });

		assert.equal(turned.bays.length, straight.bays.length);
		assert.equal(check({ outline: [...box(0, 0, 60, 36)].reverse(), gates: [[30, 0]] }).bays.length, straight.bays.length);
		assert.equal(check({ outline: [...box(0, 0, 60, 36), [0, 0]], gates: [[30, 0]] }).bays.length, straight.bays.length);
	});

	test('slanted sides', () => assert.ok(check({ outline: [[0, 0], [55, 8], [48, 45], [-6, 30]], gates: [[27, 4]] }).bays.length > 50));

	for (const angle of [30, 45, 60, 75]) {
		test(`bays at ${angle} degrees`, () => {
			const lot = check({ outline: box(0, 0, 60, 36), gates: [[30, 0]], angle });

			assert.ok(lot.bays.length > 30, `${lot.bays.length}`);
			assert.equal(lot.aisles[0]!.width, angle > 60 ? 6 : 5.5);
			assert.ok(lot.bays.every(({ dx, dz }) => [dx, dz].some(v => Math.abs(Math.abs(v) - Math.sin(angle * Math.PI / 180)) < 1e-9)));
		});
	}

	test('hollow shapes, from a gate at either end', () => {
		for (const gate of [[60, 10], [10, 48], [0, 20]] as GroundPoint[]) assert.ok(check({ outline: Ell, gates: [gate] }).bays.length > 40);
		assert.ok(check({ outline: [[0, 0], [70, 0], [70, 45], [50, 45], [50, 20], [20, 20], [20, 45], [0, 45]], gates: [[60, 45]] }).bays.length > 60);
	});

	test('around what stands on it', () => assert.ok(check({ outline: box(0, 0, 70, 50), holes: [box(25, 18, 20, 14)], gates: [[35, 0]] }).bays.length > 70));

	test('two halves with a neck too narrow to drive through: only the one with the gate', () => {
		const outline: GroundPoint[] = [[0, 0], [30, 0], [30, 9], [34, 9], [34, 0], [64, 0], [64, 20], [34, 20], [34, 11], [30, 11], [30, 20], [0, 20]];

		assert.ok(check({ outline, gates: [[0, 10]] }).bays.every(({ x }) => x < 30));
		assert.ok(check({ outline, gates: [[64, 10]] }).bays.every(({ x }) => x > 34));
		assert.ok(check({ outline, gates: [[0, 10], [64, 10]] }).bays.length > check({ outline, gates: [[0, 10]] }).bays.length);
	});

	test('too small, too thin or no shape at all: none', () => {
		for (const outline of [box(0, 0, 8, 8), box(0, 0, 80, 5), box(0, 0, 2, 2), [[0, 0], [9, 9]] as GroundPoint[], []]) {
			const { bays, aisles, islands } = api.layoutParkingLot({ outline, gates: outline.slice(0, 1) });
			assert.deepEqual([bays, aisles, islands], [[], [], []]);
		}
	});

	test('scooters, and sizes of one\'s own', () => {
		const scooters = check({ outline: box(0, 0, 20, 11), gates: [[0, 5]], kind: 'scooter' });

		assert.deepEqual([scooters.bayWidth, scooters.bayDepth], [0.9, 2.2]);
		assert.ok(scooters.bays.length > 45);
		const own = check({ outline: box(0, 0, 60, 36), gates: [[30, 0]], bayWidth: 3, bayDepth: 6, aisleWidth: 7, islandLength: 0 });
		assert.deepEqual([own.bayWidth, own.bayDepth, own.aisles[0]!.width, own.islands.length], [3, 6, 7, 0]);
	});

	test('without a gate it is still one lot', () => assert.ok(check({ outline: box(0, 0, 60, 36) }).bays.length > 75));

	test('sizes that make no sense are an error', () => {
		for (const wrong of [{ angle: 10 }, { angle: NaN }, { bayWidth: 0 }, { aisleWidth: -1 }]) assert.throws(() => api.layoutParkingLot({ outline: box(0, 0, 60, 36), ...wrong }), /No parking lot/);
	});

	test('shapes at random', () => {
		let seed = 7, filled = 0;
		const random = (): number => (seed = seed * 16807 % 2147483647) / 2147483647;

		for (let n = 0; n < 60; n++) {
			const count = 4 + Math.floor(random() * 6);
			const outline = Array.from({ length: count }, (_, i): GroundPoint => {
				const [angle, reach] = [(i + random() * 0.7) / count * Math.PI * 2, 12 + random() * 35];
				return [Math.cos(angle) * reach, Math.sin(angle) * reach];
			});
			const [a, b] = [outline[0]!, outline[1]!];

			if (check({ outline, gates: [[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]], angle: [90, 60, 45][n % 3]! }).bays.length > 0) filled++;
		}

		assert.ok(filled > 20, `${filled}`);
	});
});
