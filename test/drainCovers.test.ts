import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { layStreets, measure, measureEdgeLines } from './paintOnDrains.mjs';

// Concrete on the drains along a street, a grate every few meters, rows of grates only here and there (#196)
type Point = [number, number];
interface Cover { line: [Point, Point]; kind: 'cover' | 'inlet' | 'row'; u: Point; v: number }
const api: typeof import('../src/roads.d.ts') & typeof import('../src/placement.ts') & { getOccupant(name: string): string | null } = load();
const { covers, gutters } = inside("export * as covers from './tile3d/taiwan/drainCovers.ts'; export * as gutters from './tile3d/taiwan/gutters.ts';");
const rules = covers.DefaultDrainCovers, Size = 600;
const within = (x: number, z: number): boolean => x >= 0 && z >= 0 && x <= Size && z <= Size;
const road = (points: Point[], id = 1): object => ({ points, halfWidth: 3, roadClass: 'residential', id });
const getRuns = (roads: object[], isOpen: (x: number, z: number) => boolean = () => false): any[] => covers.getDrainRuns(gutters.getGutterPieces(roads, within, Size), Size, isOpen);
const lay = (run: any, { crossings = [], low = [], isParking = [false, false] }: { crossings?: Point[]; low?: { at: number; depth: number }[]; isParking?: boolean[] } = {}): Cover[] =>
	covers.getCovers(run, covers.layCells(run, crossings, low, isParking, rules), rules);
/** Along the first axis */
const getMiddles = (laid: Cover[], kind = 'inlet'): number[] => laid.filter(c => c.kind === kind).map(({ line: [a, b] }) => (a[0] + b[0]) / 2).sort((a, b) => a - b);
const getGaps = (xs: number[]): number[] => xs.slice(1).map((x, i) => x - xs[i]!);
const getLength = ({ line: [a, b] }: Cover): number => Math.hypot(b[0] - a[0], b[1] - a[1]);

describe('a grate every few meters', () => {
	const [run] = getRuns([road([[100, 300], [500, 300]])]);

	test('about six, not all the same, and the same again the next time', () => {
		const xs = getMiddles(lay(run)), gaps = getGaps(xs);

		assert.ok(Math.abs(gaps.reduce((a, b) => a + b) / gaps.length - 6) < 0.3, `${gaps}`);
		assert.ok(gaps.every(gap => gap > 3 && gap < 9), `${gaps}`);
		assert.ok(new Set(gaps.map(gap => gap.toFixed(1))).size > 2);
		assert.deepEqual(getMiddles(lay(run)), xs);
	});

	test('the strip is covered without a gap, in whole plates, each grate one plate of the last strip of the picture', () => {
		const laid = lay(run), { strips, plates, margin } = rules.sheet;

		assert.ok(Math.abs(laid.reduce((sum, c) => sum + getLength(c), 0) - 400) < 1e-6);
		laid.slice(1).forEach((c, i) => assert.ok(Math.abs(c.line[0][0] - laid[i]!.line[1][0]) < 1e-6));
		for (const c of laid) {
			assert.ok(Math.abs(c.v * plates - Math.round(c.v * plates)) < 1e-6);
			assert.equal(Math.floor(c.u[0] * strips) === rules.sheet.grate, c.kind !== 'cover');
			assert.ok(Math.abs((c.u[1] - c.u[0]) - (1 / strips - 2 * margin)) < 1e-9);
			if (c.kind === 'inlet') assert.ok(Math.abs(getLength(c) - rules.sheet.plate) < 1e-6);
		}
		assert.ok(new Set(laid.filter(c => c.kind === 'cover').map(c => c.u[0])).size === 3, 'all three kinds of plates');
	});

	test('what a game asks for: twice as far, all plates of one kind', () => {
		const own = covers.getDrainCoverRules({ spacing: 12, sheet: { concrete: [1] } });
		const laid: Cover[] = covers.getCovers(run, covers.layCells(run, [], [], [false, false], own), own), gaps = getGaps(getMiddles(laid));

		assert.ok(Math.abs(gaps.reduce((a, b) => a + b) / gaps.length - 12) < 0.6);
		assert.ok(laid.every(c => c.kind !== 'cover' || Math.floor(c.u[0] * 4) === 1));
		assert.deepEqual(api.getDrainCoverDefaults(), rules);
	});
});

describe('where there always is one', () => {
	test('at a corner', () => {
		const roads = [road([[100, 300], [500, 300]]), road([[300, 100], [300, 500]], 2)];
		const runs = getRuns(roads, (x, z) => Math.abs(x - 300) < 3 && Math.abs(z - 300) < 20 || Math.abs(z - 300) < 3 && Math.abs(x - 300) < 20);

		assert.equal(runs.length, 8);
		for (const run of runs) {
			assert.ok(run.ends.includes('open'));
			const end = covers.getPlace(run, run.ends[0] === 'open' ? 0 : run.length).point;
			assert.ok(lay(run).some(({ kind, line: [a] }) => kind === 'inlet' && Math.hypot(a[0] - end[0], a[1] - end[1]) < 2));
		}
	});

	const [run] = getRuns([road([[100, 300], [500, 300]])]);

	test('before a crossing and never under its bars', () => {
		const xs = getMiddles(lay(run, { crossings: [[200, 203]] })).map(x => x - 100);

		assert.ok(xs.every(x => x < 199.8 || x > 203.2));
		assert.ok(xs.some(x => x > 198.5 && x < 200) && xs.some(x => x > 203 && x < 204.5), 'on both sides, as cars come from both');

		const atCorner = { ...run, ends: ['plain', 'open'] }, near = getMiddles(lay(atCorner, { crossings: [[393, 396]] })).map(x => x - 100);
		assert.ok(near.some(x => x > 391.5 && x < 393) && !near.some(x => x > 393 && x < 396));
	});

	test('at the lowest place', () => {
		const heights = covers.getHeightPlaces(run).map(([x]: Point) => 10 + Math.abs(x - 320) * 0.01), low = covers.getLowPlaces(heights, run.length, rules);

		assert.equal(low.length, 1);
		assert.ok(Math.abs(low[0].at - 220) < 1e-6 && low[0].depth > 0.35);
		assert.ok(getMiddles(lay(run, { low })).some(x => Math.abs(x - 320) < 1));
		assert.deepEqual(covers.getLowPlaces(heights.map((_: number, i: number) => i * 0.1), run.length, rules), [], 'a slope has none');
		assert.deepEqual(covers.getLowPlaces(heights.map(() => 5), run.length, rules), [], 'nor has level ground');
	});
});

test('a row of grates lies only in a hollow and at the way into a car park', () => {
	const [run] = getRuns([road([[100, 300], [500, 300]])]);

	assert.equal(getMiddles(lay(run), 'row').length, 0);
	const [hollow, ...more] = lay(run, { low: [{ at: 220, depth: 1 }] }).filter(c => c.kind === 'row');
	assert.ok(more.length === 0 && Math.abs(getLength(hollow!) - rules.hollowRow) < 1e-6);
	const [mouth] = lay(run, { isParking: [false, true] }).filter(c => c.kind === 'row');
	assert.ok(Math.abs(getLength(mouth!) - rules.parkingRow) < 1e-6 && mouth!.line[1][0] === 500);

	const isOnStreet = (_: number, z: number): boolean => Math.abs(z - 300) < 3, isOnLot = (_: number, z: number): boolean => z > 320;
	const drive = (to: number): object => ({ points: [[300, to], [300, 300]], halfWidth: 2 });
	assert.deepEqual(covers.getParkingMouths([drive(330)], isOnStreet, isOnLot).map((m: any) => m.point), [[300, 300]]);
	assert.deepEqual(covers.getParkingMouths([drive(315)], isOnStreet, isOnLot), []);
});

test('round a bend the grates go on counting, and none lies over the corner', () => {
	const points = Array.from({ length: 12 }, (_, i): Point => [300 + 90 * Math.cos(i * 0.13), 200 + 90 * Math.sin(i * 0.13)]);
	const runs = getRuns([road(points)]);

	assert.equal(runs.length, 2);
	for (const run of runs) {
		const laid = lay(run), at = laid.map((c, i) => ({ c, from: laid.slice(0, i).reduce((sum, o) => sum + getLength(o), 0) })).filter(({ c }) => c.kind === 'inlet');

		assert.ok(at.every(({ c }) => Math.abs(getLength(c) - 0.5) < 1e-6), 'whole');
		assert.ok(getGaps(at.map(({ from }) => from)).every(gap => gap > 3 && gap < 9));
	}
	// The same where the map cuts the street in two, and draws the second part the other way round
	const halves = getRuns([road(points.slice(0, 6)), road(points.slice(5).reverse(), 2)]);
	assert.equal(halves.length, 2, 'joined where the two meet');
});

test('a street cut in two in a straight line is one', () => {
	assert.equal(getRuns([road([[100, 300], [250, 300]]), road([[400, 300], [250, 300]], 2)]).length, 2);
});

test('over the border of a tile the distance stays the same and a plate ends there', () => {
	// The same street in two tiles, each with some meters of the other one
	for (const [west, east] of [[[200, 650], [-50, 333]], [[97.3, 655], [-44.4, 250]]]) {
		const [left] = getRuns([road([[west![0]!, 300], [west![1]!, 300]])]), [right] = getRuns([road([[east![0]!, 300], [east![1]!, 300]])]);
		const [a, b] = [lay(left), lay(right)];
		const xs = [Math.max(...a.flatMap(c => c.line.map(p => p[0]))), Math.min(...b.flatMap(c => c.line.map(p => p[0])))];

		assert.ok(Math.abs(xs[0]! - Size) < 1e-3 && Math.abs(xs[1]!) < 1e-3, 'no gap');
		const gap = Size - getMiddles(a).at(-1)! + getMiddles(b)[0]!;
		assert.ok(gap > 5 && gap < 8, `${gap}`);
		for (const laid of [a, b]) {
			const start = laid[0]!.line[0][0];
			assert.ok(Math.min(Math.abs(start), Math.abs(start - Size)) < 1e-3, 'plates are counted from the border');
		}
	}
});

describe('real tiles', () => {
	for (const name of ['54735_28238', '54894_28055']) {
		test(`${name}: as much is covered as before, and no paint is seen on it`, async () => {
			const [x, y] = name.split('_').map(Number), before = measure(await layStreets(api, x, y));
			const pieces = await layStreets(api, x, y, undefined, false, {}, null, { drainCovers: true }), found = measure(pieces);

			// To the very border of the tile now, before up to two meters less
			assert.ok(found.covers > before.covers * 0.995 && found.covers < before.covers * 1.01, `${before.covers} ${found.covers}`);
			assert.deepEqual([found.redSeen, found.whiteSeen], [0, 0]);
			assert.ok(found.red > before.red * 0.995 && found.redOnCovers < 0.5 && found.redOnWhite < 0.05 && measureEdgeLines(pieces) < 0.5, JSON.stringify(found));
		});
	}

	test('nothing grows on concrete covers either', () => {
		for (const material of ['drain_grate', 'drain_cover', 'drain_inlet']) assert.equal(api.getOccupant(material), 'drainGrate');
	});
});
