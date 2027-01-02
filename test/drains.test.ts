import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { GroundPiece } from '../src/roads.d.ts';
import type { GroundPoint } from '../src/earthworks.d.ts';
import type { VectorFeatureCollection } from '../src/vector.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { layStreets, measure, measureEdgeLines } from './paintOnDrains.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';

// Drains, red lines and white paint share the edge of the road (#153): nothing is painted on the covers
const api: typeof import('../src/roads.d.ts') & typeof import('../src/vector.d.ts') = load();
const { edge, gutters, redLines, zIndex } = inside(`
	export * as edge from './tile3d/taiwan/roadEdge.ts'; export * as gutters from './tile3d/taiwan/gutters.ts'; export * as redLines from './tile3d/taiwan/redLines.ts';
	export {ZIndexMap as zIndex} from './tile3d/features/Tile3DProjectedGeometry.ts';
`);
const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;

describe('places at the edge of the road', () => {
	const kerb: GroundPoint[] = [[0, 0], [40, 0]];
	const [halfLine, half] = [edge.RedLineWidth / 2, edge.EdgeLineWidth / 2];

	test('the red line lies between the covers and the white line', () => {
		const inset = edge.getRedLineInset();

		assert.ok(inset - halfLine > gutters.GutterWidth);
		assert.ok(inset + halfLine < edge.EdgeLineInset - half);
		assert.ok(inset + halfLine < edge.ClearInset, 'where stop lines end');

		const [line] = redLines.default([kerb], () => true);
		assert.ok(line.every(([, z]: GroundPoint) => near(z, inset)));

		// Two lanes to six: where the game draws the white line
		for (const lanes of [2, 3, 4, 5, 6]) {
			const { inset: white, width } = edge.getEdgeLine(lanes * 3, lanes);
			assert.ok(near(white, 0.7) && white - width / 2 > inset + halfLine, `${lanes} lanes`);
		}

		const single = edge.getEdgeLine(4, 1);
		assert.ok(single.inset - single.width / 2 > inset + halfLine);
	});

	test('wider covers push the red line in', () => {
		const at = (width: number): number => redLines.default([kerb], () => true, edge.getRedLineInset(width))[0][0][1];

		assert.ok(near(at(0.6) - at(gutters.GutterWidth), 0.6 - gutters.GutterWidth));
		assert.ok(at(0.6) - halfLine > 0.6);
	});

	test('a step or a short piece of the kerb leaves no spur beside the line', () => {
		const getTurn = ([a, b, c]: GroundPoint[]): number => {
			const [ux, uz, vx, vz] = [b![0] - a![0], b![1] - a![1], c![0] - b![0], c![1] - b![1]];
			return Math.abs(Math.atan2(ux * vz - uz * vx, ux * vx + uz * vz)) * 180 / Math.PI;
		};
		const kerbs: GroundPoint[][] = [
			[[0, 0], [20, 0], [20, 0.01], [40, 0.01]],
			// Round an inner corner, in pieces shorter than the line is off the kerb
			[[0, 0], [20, 0], [20.1, 0.02], [20.18, 0.08], [20.22, 0.16], [20.24, 0.3], [20.24, 20]]
		];

		for (const line of redLines.default(kerbs, () => true)) {
			const turns = line.slice(2).map((_: GroundPoint, i: number) => getTurn(line.slice(i, i + 3)));
			assert.ok(turns.every((turn: number) => turn <= 90.1), `${turns}`);
		}
		assert.equal(redLines.default(kerbs.slice(0, 1), () => true)[0].length, 2);
	});

	test('the line goes on where the outline of the road happens to begin', () => {
		const [line, ...more] = redLines.default([[[20, 0], [20, 30]], [[0, 0], [20, 0]]], () => true), inset = edge.getRedLineInset();

		assert.equal(more.length, 0);
		assert.ok(line.length === 3 && near(line[1][0], 20 - inset) && near(line[1][1], inset), `${line}`);
	});

	test('covers lie over all paint, manholes do not', () => {
		assert.ok(zIndex.DrainCover > zIndex.RoadPaint && zIndex.Drain < zIndex.RoadPaint);
		// Games have the same table
		assert.deepEqual([zIndex.Drain, zIndex.RoadPaint, zIndex.DrainCover], [30, 31, 32]);
	});
});

describe('leaving out', () => {
	const block = (...outlines: GroundPoint[][]): any => { const all = new edge.Outlines(); outlines.forEach(o => all.add(o)); return all; };
	const square = (x: number, z: number, side = 2): GroundPoint[] => [[x, z], [x + side, z], [x + side, z + side], [x, z + side]];
	const cut = (line: GroundPoint[], all: any, reach = 0.1, least = 0.5): GroundPoint[][] => edge.leaveOut(line, (a: GroundPoint, b: GroundPoint) => all.getTest(a, b, reach), least);

	test('a line nothing is near to stays the same one', () => {
		const line: GroundPoint[] = [[0, 0], [20, 0], [20, 30]];
		assert.equal(cut(line, block(square(5, 3)))[0], line);
	});

	test('a line over something has a gap there, a bit wider than the thing', () => {
		const [before, after, ...more] = cut([[0, 0], [50, 0]], block(square(20, -1)));

		assert.equal(more.length, 0);
		assert.deepEqual([before![0], after![1]], [[0, 0], [50, 0]]);
		assert.ok(Math.abs(before![1]![0] - 19.9) < 0.002 && before![1]![0] <= 19.9 && Math.abs(after![0]![0] - 22.1) < 0.002);
	});

	test('also at its ends, and short rests go', () => {
		assert.deepEqual(cut([[0, 0], [1, 0]], block(square(-1, -1, 4))), []);
		assert.equal(cut([[0, 0], [12, 0]], block(square(-1, -1), square(1.4, -1, 8))).length, 1);
		assert.equal(cut([[0, 0], [4, 0]], block(square(0.3, -1)))!.length, 1);
	});

	test('a ring goes on where it began', () => {
		const ring: GroundPoint[] = [[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]];
		const parts = cut(ring, block(square(9, -1)));

		assert.equal(parts.length, 1);
		assert.equal(parts[0]!.length, 6);
	});
});

/** A big road with a footway behind its kerbs, and houses beside it; `signals` with a crossing in the middle of it */
function town(hasCrossing: boolean, hasHouses = true, width = 12): VectorFeatureCollection {
	const node = (x: number, y: number, descriptor: object = {}): any => ({ type: 'node', osmReference: { type: 1, id: 3 }, descriptor, x, y, rotation: 0 });
	const line = (points: GroundPoint[], descriptor: object): any => ({ type: 'polyline', osmReference: { type: 2, id: 9 }, descriptor, nodes: points.map(([x, y]) => node(x, y)) });
	const road = (...points: GroundPoint[]): any => line(points, { type: 'path', pathType: 'roadway', roadClass: 'secondary', pathMaterial: 'asphalt', isRoadwayMarked: true, width, lanesForward: 2, lanesBackward: 2 });
	const walk = (...points: GroundPoint[]): any => line(points, { type: 'path', pathType: 'footway', width: 2 });
	const house = (x: number, y: number): any => ({
		type: 'area', osmReference: { type: 2, id: 4 }, descriptor: { type: 'building' }, rings: [{ type: 1, nodes: [[x, y], [x + 8, y], [x + 8, y + 8], [x, y + 8], [x, y]].map(([a, b]) => node(a!, b!)) }]
	});
	const beside = width / 2 + 1;

	return {
		nodes: hasCrossing ? [node(300, 300, { type: 'trafficSignals' })] : [],
		polylines: hasCrossing ?
			[road([100, 300], [300, 300]), road([300, 300], [500, 300]), road([300, 100], [300, 300]), road([300, 300], [300, 500]), ...[-1, 1].flatMap(s => [
				walk([100, 300 + s * beside], [300 - beside, 300 + s * beside]), walk([300 + beside, 300 + s * beside], [500, 300 + s * beside]),
				walk([300 + s * beside, 100], [300 + s * beside, 300 - beside]), walk([300 + s * beside, 300 + beside], [300 + s * beside, 500])
			])] :
			[road([100, 300], [500, 300]), walk([100, 300 - beside], [500, 300 - beside]), walk([100, 300 + beside], [500, 300 + beside])],
		areas: hasHouses ? [120, 160, 200, 240, 340, 380, 420, 460].flatMap(x => [house(x, 300 + width / 2 + 6), house(x, 300 - width / 2 - 14)]) : []
	};
}

interface Piece { material: string; zIndex: number; triangles: GroundPoint[][]; feature: GroundPiece }
/** As a game does it: heights first, for both */
function lay(map: VectorFeatureCollection, isTold = true): Piece[] {
	const numbers = materialNumbers(api), names = Object.fromEntries(Object.entries(numbers).map(([name, number]) => [number, name]));
	const roadSurface = api.createRoadSurface({ map, scale: 1, materialNumbers: numbers });
	const { shape } = roadSurface, known = isTold ? roadSurface : { shape, getKerbLines: () => roadSurface.getKerbLines() };
	const street = api.createStreet({ map, x: 54821, y: 28082, scale: 1, ground: { materialNumbers: numbers }, scooterColors: 8, houseWidth: 4.5, roadSurface: known });
	for (const part of [roadSurface, street]) { const asked = part.getRequestedHeightPositions(); asked?.callback(new Float64Array(asked.positions.length / 2)); }

	return [...roadSurface.getFeatures(), ...street.getFeatures()].filter(({ type }) => type === 'projected').map(f => {
		const feature = f as GroundPiece, p = feature.positionBuffer;
		return {
			feature, material: names[feature.textureIdBuffer[0]!]!, zIndex: feature.zIndex,
			triangles: Array.from({ length: p.length / 9 }, (_, i) => [0, 3, 6].map((k): GroundPoint => [p[i * 9 + k]!, p[i * 9 + k + 2]!]))
		};
	});
}
const getRange = (pieces: Piece[], k: 0 | 1): [number, number] => { const all = pieces.flatMap(({ triangles }) => triangles.flat().map(p => p[k])); return [Math.min(...all), Math.max(...all)]; };
const of = (pieces: Piece[], material: string): Piece[] => pieces.filter(piece => piece.material === material);

describe('a street', () => {
	test('has its red line at one place, with covers and without', () => {
		const map = town(false);
		// Two houses 36 m from the road, one on either side: covers reach less far along the road than the kerb does
		map.areas = [6, 7].map((i): any => { const area: any = map.areas[i]; area.rings[0].nodes.forEach((n: any) => { n.y += n.y > 300 ? 30 : -30; }); return area; });
		const pieces = lay(map), red = of(pieces, 'red_paint'), [from, to] = getRange(red, 0), [first, last] = getRange(of(pieces, 'drain_grate'), 0);
		const [low, high] = getRange(red, 1), inset = edge.getRedLineInset() - edge.RedLineWidth / 2;

		assert.ok(from < first - 5 && to > last + 5, `${from} ${first} ${last} ${to}`);
		assert.equal(red.length, 2, 'one line on each side');
		assert.ok(Math.abs(low - (294 + inset)) < 0.002 && Math.abs(high - (306 - inset)) < 0.002, `${low} ${high}`);
	});

	test('a crossing: the red line stops at the bars, stop lines end before it, no paint on the covers', () => {
		const pieces = lay(town(true)), found = measure(pieces);

		assert.ok(found.red > 500 && found.covers > 100, JSON.stringify(found));
		assert.deepEqual([found.redSeen, found.whiteSeen, found.redOnWhite], [0, 0, 0]);
		assert.equal(measureEdgeLines(pieces), 0);

		// Past the stop line and up to the crossing in one piece, on both sides of the two arms with houses
		const long = of(pieces, 'red_paint').filter(piece => Math.max(...([0, 1] as const).map(k => { const [a, b] = getRange([piece], k); return b - a; })) > 100);
		assert.equal(long.length, 4);

		// On the arm in the west who waits drives towards larger x
		const stops = of(pieces, 'road_paint').filter(piece => {
			const [[x0, x1], [z0, z1]] = [getRange([piece], 0), getRange([piece], 1)];
			return x1 < 290 && z1 - z0 > 5 && x1 - x0 < 0.5;
		});
		assert.ok(stops.length > 0);
		for (const stop of stops) { const [low, high] = getRange([stop], 1); assert.ok(low >= 294 + edge.ClearInset - 1e-3 && high <= 306 - edge.ClearInset + 1e-3, `${low} ${high}`); }
	});

	test('without drains and red lines the road is painted as before', () => {
		const map = town(true, false);
		const [told, untold] = [lay(map), lay(town(true, false), false)];

		assert.equal(of(told, 'red_paint').length + of(told, 'drain_grate').length, 0);
		assert.deepEqual(told.map(({ feature }) => feature), untold.map(({ feature }) => feature));
	});

	test('lanes too narrow for both lines: the white one stays alone', () => {
		const map = town(false, true, 8);
		assert.ok(of(lay(map), 'drain_grate').length > 0);
		assert.equal(of(lay(map), 'red_paint').length, 0);
	});
});

describe('real tiles', () => {
	/** Meters of red line; on the covers before #153: 2798, 1944, 813, 2562 */
	const Red: Record<string, number> = { '54735_28238': 2920, '54821_28082': 2050, '54882_28049': 870, '54894_28055': 2690 };

	for (const [name, least] of Object.entries(Red)) {
		test(`${name}: no paint is seen on the covers of the drains`, async () => {
			const pieces = await layStreets(api, ...name.split('_').map(Number)), found = measure(pieces);

			assert.ok(found.red > least && found.covers > 1500, JSON.stringify(found));
			assert.equal(found.redSeen, 0);
			assert.equal(found.whiteSeen, 0);
			// Nor does a red line hide below them, or lie on white paint
			assert.ok(found.redOnCovers < 0.5 && found.redOnWhite < 0.05 && measureEdgeLines(pieces) < 0.5, JSON.stringify(found));
		});
	}
});
