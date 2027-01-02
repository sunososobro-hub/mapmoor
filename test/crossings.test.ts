import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { GroundPoint } from '../src/earthworks.d.ts';
import type { VectorFeatureCollection } from '../src/vector.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { layStreets, measure } from './paintOnDrains.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';
// @ts-ignore no types
import { readTile } from '../docs/crossings/tiles.mjs';

// Crossings where OpenStreetMap has them (#172). Roads here are made up, in meters: [north, east]; the last ones are a real place
const api: typeof import('../src/roads.d.ts') & typeof import('../src/vector.d.ts') = load();
const { getSaid } = inside("export {getSaid} from './tile3d/taiwan/mappedCrossings.ts';");

interface Paint { points: GroundPoint[]; width: number | null }
interface Row { x: number; z: number; bars: GroundPoint[] }
type Place = [north: number, east: number, tags?: { crossing?: string; crossingMarkings?: string }];
interface Town { roads: any[]; walks?: GroundPoint[][]; signals?: GroundPoint[]; crossings?: Place[] }

const node = (x: number, y: number, descriptor: object = {}): any => ({ type: 'node', osmReference: { type: 1, id: 3 }, descriptor, x, y, rotation: 0 });
const line = (points: GroundPoint[], descriptor: object): any => ({ type: 'polyline', osmReference: { type: 2, id: 9 }, descriptor, nodes: points.map(([x, y]) => node(x, y)) });
const road = (points: GroundPoint[], more: object = {}): any => line(points, {
	type: 'path', pathType: 'roadway', roadClass: 'secondary', pathMaterial: 'asphalt', isRoadwayMarked: true, width: 12, lanesForward: 2, lanesBackward: 2, ...more
});
const half = { width: 7, lanesBackward: 0 }, street = { roadClass: 'residential', width: 6, lanesForward: 1, lanesBackward: 1 };

const getMap = ({ roads, walks = [], signals = [], crossings }: Town): VectorFeatureCollection => ({
	nodes: signals.map(([x, y]) => node(x, y, { type: 'trafficSignals' })),
	polylines: [...roads, ...walks.map(points => line(points, { type: 'path', pathType: 'footway', width: 2 }))], areas: [],
	...(crossings && { crossings: crossings.map(([x, y, tags = { crossing: 'marked' }]) => node(x, y, { type: 'crossing', ...tags })) })
});
const paintOf = (map: VectorFeatureCollection, mappedCrossings: any = true, scale = 1): Paint[] =>
	(api.createRoadSurface({ map, scale, materialNumbers: materialNumbers(api), mappedCrossings }) as any).shape.paint;
const gap = ([ax, az]: GroundPoint, [bx, bz]: GroundPoint): number => Math.hypot(ax - bx, az - bz);
const isBar = ({ points, width }: Paint): boolean => width === 0.4 && points.length === 2 && Math.abs(gap(points[0]!, points[1]!) - 3) < 1e-6;
const middle = ({ points: [a, b] }: Paint): GroundPoint => [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2];

/** Bars side by side are one row */
function getRows(paint: Paint[]): Row[] {
	const left = new Set(paint.filter(isBar).map(middle)), rows: Row[] = [];
	for (const first of left) {
		const bars = [first];
		left.delete(first);
		for (const at of bars) for (const other of left) if (gap(at, other) < 1.25) { bars.push(other); left.delete(other); }
		rows.push({ bars, x: bars.reduce((s, b) => s + b[0], 0) / bars.length, z: bars.reduce((s, b) => s + b[1], 0) / bars.length });
	}
	return rows.sort((a, b) => a.x - b.x || a.z - b.z);
}
const places = (paint: Paint[]): number[][] => getRows(paint).map(({ x, z }) => [Math.round(x), Math.round(z)]);
/** Lines as wide as a stop line that are no bars: their middles */
const getStops = (paint: Paint[]): number[][] => paint.filter(p => p.width === 0.4 && !isBar(p)).map(middle).map(at => at.map(v => Math.round(v * 10) / 10)).sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);

const Cross = [road([[100, 300], [300, 300]]), road([[300, 300], [500, 300]]), road([[300, 100], [300, 300]]), road([[300, 300], [300, 500]])];
const Long = [road([[100, 300], [300, 300], [500, 300]])];
const AllFour: Place[] = [[285, 300], [315, 300], [300, 285], [300, 315]];

describe('what is not asked for', () => {
	test('without the option, or without crossings on the map, all is as it was', () => {
		const town = { roads: Cross, signals: [[300, 300]] as GroundPoint[] };
		const plain = paintOf(getMap(town), false);

		assert.equal(getRows(plain).length, 4);
		assert.deepEqual(paintOf(getMap({ ...town, crossings: [[200, 300], [285, 300]] }), false), plain);
		assert.deepEqual(paintOf(getMap(town)), plain, 'a tile from before');
		assert.deepEqual(paintOf(getMap({ ...town, crossings: [] })), plain);
		assert.deepEqual(api.createLaneGraph({ map: getMap({ ...town, crossings: AllFour }), scale: 1 }), api.createLaneGraph({ map: getMap(town), scale: 1 }));
	});

	test('what the map says of the paint', () => {
		const said = (crossing?: string, crossingMarkings?: string) => getSaid({ crossing, crossingMarkings });

		for (const value of ['marked', 'zebra', 'uncontrolled', 'traffic_signals']) assert.equal(said(value), 'painted');
		for (const value of ['no', 'unmarked', 'informal']) assert.equal(said(value), 'bare');
		assert.deepEqual([said(), said('traffic_signals', 'no'), said('marked', 'surface'), said(undefined, 'yes'), said('unmarked', 'zebra')], ['unsaid', 'bare', 'bare', 'painted', 'painted']);
	});
});

describe('junctions', () => {
	const signals: GroundPoint[] = [[300, 300]];

	test('each crossing lies where the map has it, with the stop line behind it', () => {
		const paint = paintOf(getMap({ roads: Cross, signals, crossings: [[283, 300], [315, 300], [300, 288], [300, 320]] }));

		assert.deepEqual(places(paint), [[283, 300], [300, 288], [300, 320], [315, 300]]);
		// Half of the bars, 1.5 m, and 1.2 m to the line; each in the half of the road of who comes in
		const far = getStops(paint).map(([x, z]) => Math.abs(x! - 300) > Math.abs(z! - 300) ? x! : z!).sort((a, b) => a - b);
		const near = getStops(paint).map(([x, z]) => Math.min(Math.abs(x! - 300), Math.abs(z! - 300)));

		assert.deepEqual(far, [280.3, 285.3, 317.7, 322.7]);
		assert.ok(near.every(side => Math.abs(side - 3) < 0.2), `${near}`);
	});

	test('it never lies on the road that crosses', () => {
		const [row] = getRows(paintOf(getMap({ roads: Cross, signals, crossings: [[304, 300], ...AllFour.filter(([x]) => x !== 315)] }))).slice(-1);

		assert.ok(row!.bars.every(([x]) => x >= 307.5 - 1e-6), `${row!.x}`);
	});

	test('the map has some of them: the others are not made up, but their stop lines stay', () => {
		const some = paintOf(getMap({ roads: Cross, signals, crossings: AllFour.slice(0, 2) })), plain = paintOf(getMap({ roads: Cross, signals }));

		assert.deepEqual(places(some), [[285, 300], [315, 300]]);
		assert.equal(getStops(some).length, 4);
		for (const stop of getStops(plain).filter(([x]) => Math.abs(x! - 300) < 6)) assert.ok(getStops(some).some(other => gap(other as GroundPoint, stop as GroundPoint) < 0.01));
	});

	test('only one of four: somebody began to draw, and the others are made up', () => {
		const map = getMap({ roads: Cross, signals, crossings: AllFour.slice(0, 1) });

		assert.equal(getRows(paintOf(map)).length, 4);
		assert.deepEqual(places(paintOf(map, { leastShare: 0 })), [[285, 300]]);
		assert.equal(getRows(paintOf(getMap({ roads: Cross, signals, crossings: AllFour.slice(0, 2) }), { leastShare: 1 })).length, 4);
	});

	test('where the map says that there is none there is none; of the others it says nothing', () => {
		for (const tags of [{ crossing: 'no' }, { crossing: 'unmarked' }, { crossingMarkings: 'no' }]) {
			const paint = paintOf(getMap({ roads: Cross, signals, crossings: [[285, 300, tags]] }));

			assert.equal(getRows(paint).length, 3);
			assert.ok(getRows(paint).every(({ x }) => x > 290));
			assert.equal(getStops(paint).length, 4);
		}
	});

	test('without signals too, where the rules would give none', () => {
		const roads = [road([[100, 300], [300, 300], [500, 300]], street), road([[300, 100], [300, 300], [300, 500]], street)];

		assert.equal(getRows(paintOf(getMap({ roads }))).length, 0);
		assert.deepEqual(places(paintOf(getMap({ roads, crossings: [[290, 300], [300, 311]] }))), [[290, 300], [300, 311]]);
	});

	test('lanes end at the stop line that is painted', () => {
		const map = getMap({ roads: Cross, signals, crossings: [[278, 300], ...AllFour.slice(1)] });
		const ends = (graph: any): number[] => graph.lanes.filter((l: any) => l.hasStopLine && l.points[0][0] < 200).map((l: any) => l.points[l.points.length - 1][0]);

		// A motorway far from it: the lanes are then made of other roads than the paint
		const motorway = road([[100, 520], [500, 520]], { roadClass: 'motorway', lanesBackward: 0 }), withMotorway = { ...map, polylines: [...map.polylines, motorway] };

		for (const options of [{ map }, { map, drivesLeft: true }, { map: withMotorway, motorways: true }]) {
			const found = ends(api.createLaneGraph({ scale: 1, mappedCrossings: true, ...options }));
			assert.ok(found.length === 2 && found.every(x => Math.abs(x - 275.3) < 0.01), `${found}`);
		}
	});
});

describe('between junctions', () => {
	test('bars across the road, and a stop line on each side for who comes from there', () => {
		const paint = paintOf(getMap({ roads: Long, crossings: [[300, 300]] })), [row] = getRows(paint), stops = getStops(paint);

		assert.deepEqual(places(paint), [[300, 300]]);
		assert.ok(row!.bars.every(([, z]) => Math.abs(z - 300) < 5.8));
		assert.deepEqual(stops.map(([x]) => x), [297.3, 302.7]);
		assert.ok((stops[0]![1]! - 300) * (stops[1]![1]! - 300) < 0, 'each on its own half');
	});

	test('no lane lines run through it', () => {
		const { shape } = api.createRoadSurface({ map: getMap({ roads: Long, crossings: [[300, 300]] }), scale: 1, materialNumbers: materialNumbers(api), mappedCrossings: true }) as any;
		const xs = shape.bare.flatMap(({ outer }: any) => outer.map(([x]: GroundPoint) => x));

		assert.ok(Math.min(...xs) < 297.2 && Math.max(...xs) > 302.8 && Math.min(...xs) > 296 && Math.max(...xs) < 304);
	});

	test('one way: one stop line', () => {
		assert.deepEqual(getStops(paintOf(getMap({ roads: [road([[100, 300], [300, 300], [500, 300]], half)], crossings: [[300, 300]] }))).map(([x]) => x), [297.3]);
	});

	test('nobody stops between two that are close', () => {
		assert.deepEqual(getStops(paintOf(getMap({ roads: Long, crossings: [[300, 300], [309, 300]] }))).map(([x]) => x), [297.3, 311.7]);
		assert.equal(getStops(paintOf(getMap({ roads: Long, crossings: [[300, 300], [330, 300]] }))).length, 4);
	});

	test('on a driveway without lines, and only where the map says that it is painted', () => {
		const roads = [road([[100, 300], [300, 300], [500, 300]], { roadClass: 'service', width: 5, lanesForward: 1, lanesBackward: 1 })];
		const marked = paintOf(getMap({ roads, crossings: [[300, 300]] })), unsaid = getMap({ roads, crossings: [[300, 300, {}]] });

		assert.deepEqual([getRows(marked).length, getStops(marked).length], [1, 0]);
		assert.equal(getRows(paintOf(unsaid)).length, 0);
		assert.equal(getRows(paintOf(unsaid, { unsaidRank: 1 })).length, 1);
		assert.equal(getRows(paintOf(getMap({ roads: Long, crossings: [[300, 300, {}]] }))).length, 1);
	});

	test('beside the roads there is none', () => {
		assert.equal(getRows(paintOf(getMap({ roads: Long, crossings: [[300, 304]] }))).length, 0);
	});
});

describe('which way people walk', () => {
	const slope = (degrees: number): GroundPoint[] => { const t = Math.tan(degrees * Math.PI / 180) * 20; return [[300 - t, 280], [300 + t, 320]]; };
	const lean = (paint: Paint[]): number => { const bars = getRows(paint)[0]!.bars.sort((a, b) => a[1] - b[1]), [a, b] = [bars[0]!, bars[bars.length - 1]!]; return Math.atan((b[0] - a[0]) / (b[1] - a[1])) * 180 / Math.PI; };
	const over = (degrees: number, rules: any = true) => paintOf(getMap({ roads: Long, walks: [slope(degrees)], crossings: [[300, 300]] }), rules);

	test('the bars follow the line of the map and stay along the road, and the stop lines make room', () => {
		for (const degrees of [20, -20]) {
			const paint = over(degrees), reach = 6 * Math.tan(20 * Math.PI / 180);

			assert.ok(Math.abs(lean(paint) - degrees) < 0.1, `${lean(paint)}`);
			assert.ok(paint.filter(isBar).every(({ points: [a, b] }) => Math.abs(a![1] - b![1]) < 1e-6));
			assert.ok(getStops(paint).every(([x]) => Math.abs(Math.abs(x! - 300) - reach - 2.7) < 0.1));
		}
	});

	test('too aslant: straight over the road', () => {
		assert.ok(Math.abs(lean(over(40))) < 0.01);
		assert.ok(Math.abs(lean(over(40, { greatestSkew: 45 })) - 40) < 0.1);
	});

	test('a walk that ends at the crossing, and one in two pieces', () => {
		const [a, b] = slope(15), ends = (walks: GroundPoint[][]) => lean(paintOf(getMap({ roads: Long, walks, crossings: [[300, 300]] })));

		assert.ok(Math.abs(ends([[a!, [300, 300]], [[300, 300], b!]]) - 15) < 0.1);
		assert.ok(Math.abs(ends([[[300, 300], b!]]) - 15) < 0.1);
	});
});

describe('divided roads', () => {
	const roads = [road([[500, 295], [300, 295], [100, 295]], half), road([[100, 305], [300, 305], [500, 305]], half)];

	test('one point on each half: one crossing, in line, nothing over anything', () => {
		const paint = paintOf(getMap({ roads, crossings: [[300, 295], [302, 305]] })), bars = paint.filter(isBar).map(middle).sort((a, b) => a[1] - b[1]);

		assert.equal(getRows(paint).length, 2);
		assert.equal(getStops(paint).length, 2);
		// All along the line from one point to the other
		assert.ok(bars.every(([x, z]) => Math.abs(x - 300 - (z - 295) * 0.2) < 0.01), `${bars}`);
	});

	test('halves drawn over each other do not get bars twice', () => {
		const close = [road([[500, 298], [300, 298], [100, 298]], half), road([[100, 302], [300, 302], [500, 302]], half)];
		const bars = paintOf(getMap({ roads: close, crossings: [[300, 298], [300, 302]] })).filter(isBar).map(middle);

		assert.ok(bars.length > 8 && bars.every((a, i) => bars.every((b, j) => i === j || gap(a, b) > 0.85)), `${bars.length}`);
	});

	test('a point on each side of an island, on one line: one crossing between them', () => {
		const map = getMap({ roads: Long, crossings: [[298, 300], [302, 300]] });

		assert.deepEqual(places(paintOf(map)), [[300, 300]]);
		assert.equal(getRows(paintOf(map, { samePlace: 2 })).length, 2);
	});
});

describe('a real place: Kaohsiung around 22.627, 120.302', () => {
	const folder = new URL('fixtures/crossings', import.meta.url).pathname;
	const read = (name: string): Promise<{ map: VectorFeatureCollection; scale: number; size: number }> => readTile(api, folder, name);

	test('every crossing is painted, no bars lie on others or beside the road', async () => {
		const { map, scale, size } = await read('54668_28537'), surface = api.createRoadSurface({ map, scale, materialNumbers: materialNumbers(api), mappedCrossings: true }) as any;
		const bars: Paint[] = surface.shape.paint.filter(isBar), middles = bars.map(middle), rows = getRows(bars);
		const wanted = map.crossings!.map(({ x, y }): GroundPoint => [x / scale, y / scale]).filter(at => at.every(v => v >= 0 && v < size));

		assert.equal(wanted.length, 69);
		for (const at of wanted) assert.ok(rows.some(row => row.bars.some(bar => gap(bar, at) < 7)), `${at}`);
		assert.ok(middles.every((a, i) => middles.every((b, j) => i === j || gap(a, b) > 0.41)));
		assert.ok(bars.every(({ points }) => points.every(([x, z]) => surface.shape.getDepth(x, z) > 0)));
	});

	test('two tiles that overlap paint the same', async () => {
		const [left, right] = [await read('54668_28537'), await read('54668.5_28537')], shift = left.size / 2;
		const [a, b] = [left, right].map(({ map, scale }, i) => paintOf(map, true, scale).filter(p => p.width === 0.4).map(middle)
			.map(([x, z]): GroundPoint => [x, z + i * shift]).filter(([x, z]) => x >= 0 && x < left.size && z >= shift && z < left.size));

		assert.ok(a!.length > 200);
		for (const [from, to] of [[a!, b!], [b!, a!]]) assert.deepEqual(from!.filter(p => !to!.some(q => gap(p, q) < 0.05)), []);
	});

	test('none of the paint is seen on the covers of the drains', async () => {
		const found = measure(await layStreets(api, 54668, 28537, new URL('fixtures/crossings/', import.meta.url), true));

		assert.ok(found.covers > 1000 && found.red > 1000);
		assert.deepEqual([found.whiteSeen, found.redSeen, found.redOnWhite], [0, 0, 0]);
	});
});
