import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { readFileSync } from 'node:fs';
import type { GroundPoint } from '../src/earthworks.d.ts';
import type { GroundPiece, RoadSurface, StandingPiece } from '../src/roads.d.ts';
import type { MappedPaint } from '../src/vector.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { getScale, layStreets, measure } from './paintOnDrains.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';
// @ts-ignore no types
import { TileSize, withKerbs } from './kerbTile.mjs';

// Red and yellow lines a city has mapped (#175, docs/kerb-paint.md). All of them here are made up
const api: typeof import('../src/roads.d.ts') & typeof import('../src/vector.d.ts') = load();
const { edgePaint, getRoadShape } = inside(`
	export * as edgePaint from './tile3d/taiwan/edgePaint.ts'; export {default as getRoadShape} from './tile3d/taiwan/roadShape.ts';
`);
type Line = { kind: 'red' | 'yellow'; points: GroundPoint[] };
type Street = { points: GroundPoint[]; halfWidth: number; roadClass?: string; lanesForward?: number; lanesBackward?: number };
const Size = 200;
const red = (...points: GroundPoint[]): Line => ({ kind: 'red', points });
const yellow = (...points: GroundPoint[]): Line => ({ kind: 'yellow', points });
const box = (x0: number, z0: number, x1: number, z1: number): GroundPoint[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
const sum = (points: GroundPoint[]): number => points.slice(1).reduce((s, [x, z], i) => s + Math.hypot(x - points[i]![0], z - points[i]![1]), 0);

/** Where the lines come to lie on the edges of these roads */
function lay(lines: Line[], streets: Street[], houses: GroundPoint[][] = [], rules = {}): { kind: string; points: GroundPoint[] }[] {
	const roads = streets.map(street => ({ roadClass: 'residential', lanesForward: 1, lanesBackward: 1, ...street }));
	const { outlines } = getRoadShape({ roads, walls: [], signals: [], middles: [], size: Size });
	const { painted } = edgePaint.default({ lines, edges: outlines, roads, houses, rules: { ...edgePaint.DefaultEdgePaintRules, ...rules }, size: Size });

	return painted.map(({ kind, edge, span }: any) => ({ kind, points: edgePaint.cut(outlines[edge], span) }));
}

/** Ends of a straight piece along x, in order */
const along = (points: GroundPoint[]): [number, number] => [Math.round(Math.min(...points.map(p => p[0]))), Math.round(Math.max(...points.map(p => p[0])))];
const isAt = (points: GroundPoint[], z: number): boolean => points.every(p => Math.abs(p[1] - z) < 0.01);

describe('which edge a mapped line belongs to', () => {
	// Six meters wide, along x
	const road: Street = { points: [[10, 100], [190, 100]], halfWidth: 3 };

	test('the one on its side of the road, over the stretch it has', () => {
		for (const off of [0.5, 2.5, 7, 12]) {
			const [line, ...rest] = lay([red([40, 103 + off], [90, 103 + off])], [road]);
			assert.equal(rest.length, 0);
			assert.ok(isAt(line!.points, 103), `${off} m beside it`);
			assert.deepEqual(along(line!.points), [40, 90]);
		}
		// Drawn on the road, for the road of the map is wider than the real one
		assert.ok(isAt(lay([red([40, 101.5], [90, 101.5])], [road])[0]!.points, 103));
		assert.ok(isAt(lay([red([40, 98.5], [90, 98.5])], [road])[0]!.points, 97));
	});

	test('both sides at once, each its own', () => {
		const lines = lay([red([40, 105], [90, 105]), yellow([60, 95], [120, 95])], [road]);
		assert.deepEqual(lines.map(({ kind, points }) => [kind, isAt(points, kind === 'red' ? 103 : 97), ...along(points)]).sort(), [['red', true, 40, 90], ['yellow', true, 60, 120]]);
	});

	test('both lines of a road drawn to the side of the real one', () => {
		// The real road lies 3.5 m further up: its lower line is on the upper half of the road of the map
		const lines = lay([red([40, 107], [90, 107]), red([40, 102], [90, 102])], [road]);
		assert.deepEqual(lines.map(({ points }) => points[0]![1]).sort(), [103, 97].sort());
	});

	test('not one too far off, across, or behind a house', () => {
		assert.deepEqual(lay([red([40, 120], [90, 120])], [road]), []);
		assert.deepEqual(lay([red([60, 104], [60, 130])], [road]), []);
		assert.deepEqual(lay([red([40, 112], [90, 112])], [road], [box(30, 104, 100, 110)]), []);
		// The line before an arcade, which the outline of the house takes in
		assert.equal(lay([red([40, 105], [90, 105])], [road], [box(30, 104, 100, 115)]).length, 1);
	});

	test('of two lanes side by side the one without another road between', () => {
		const lanes = [road, { ...road, points: [[10, 112], [190, 112]] as GroundPoint[] }];
		// Between the two, nearer to the first; beyond the second; and nothing for the first from there, though it is in reach
		assert.ok(isAt(lay([red([40, 104], [90, 104])], lanes)[0]!.points, 103));
		const beyond = lay([red([40, 116], [90, 116])], lanes);
		assert.equal(beyond.length, 1);
		assert.ok(isAt(beyond[0]!.points, 115));
	});

	test('a line on the middle of a divided road is that of neither outer edge', () => {
		// Two halves that meet: paved all over
		const halves = [{ ...road, halfWidth: 6, points: [[10, 94], [190, 94]] as GroundPoint[] }, { ...road, halfWidth: 6, points: [[10, 106], [190, 106]] as GroundPoint[] }];
		assert.deepEqual(lay([red([40, 100], [90, 100])], halves), []);
		// With open ground between them each half has an inner edge, and the line goes to the nearer one
		const apart = [{ ...road, points: [[10, 90], [190, 90]] as GroundPoint[] }, { ...road, points: [[10, 110], [190, 110]] as GroundPoint[] }];
		const inner = lay([red([40, 105], [90, 105])], apart);
		assert.equal(inner.length, 1);
		assert.ok(isAt(inner[0]!.points, 107));
	});

	test('round a corner in one piece, and not across the mouth of the side street', () => {
		const side: Street = { points: [[100, 100], [100, 180]], halfWidth: 3 };
		// Set back 5 m from both roads
		const [line, ...rest] = lay([red([50, 108], [92, 108], [92, 150])], [road, side]);
		assert.equal(rest.length, 0);
		assert.ok(Math.abs(sum(line!.points) - (42 + 42 + 10)) < 4, `${sum(line!.points)} m`);
		assert.ok(line!.points.every(([x, z]) => x < 97.01 && z > 102.99), 'on the edge of that corner only');

		const through = lay([red([50, 104], [150, 104])], [road, side]);
		assert.equal(through.length, 2, 'the mouth stays open');
		assert.ok(through.every(({ points }) => points.every(p => p[1] < 107)), 'and nothing runs into the side street');
	});

	test('in one piece over a rough edge, and not into a slit of the outline', () => {
		// The outline goes back a centimeter at x 70, and at x 100 runs 2 m into the road and out again
		const edge: GroundPoint[] = [[150, 103], [100.02, 103], [100.01, 101], [100, 103], [70, 103], [70.01, 103.001], [50, 103], [30, 103], [30, 97], [150, 97], [150, 103]];
		const { painted } = edgePaint.default({ lines: [red([40, 105], [140, 105])], edges: [edge], roads: [], houses: [], rules: edgePaint.DefaultEdgePaintRules, size: Size });
		const pieces: GroundPoint[][] = painted.map(({ span }: any) => edgePaint.cut(edge, span));
		assert.deepEqual(pieces.map(along).sort((a, b) => a[0] - b[0]), [[40, 100], [100, 140]]);
		assert.ok(pieces.every(points => isAt(points, 103)));
	});

	test('nothing across the end of a road', () => {
		const end: Street = { points: [[20, 100], [100, 100]], halfWidth: 3 };
		const lines = lay([red([60, 104], [101, 104], [101, 96], [60, 96])], [end]);
		assert.ok(lines.length > 0 && lines.every(({ points }) => points.slice(1).every(([x, z], i) => Math.abs(z - points[i]![1]) < 0.5 || Math.abs(x - 100) > 0.5)));
	});

	test('where both kinds lie on one edge the red one stays', () => {
		const lines = lay([red([60, 104], [90, 104]), yellow([40, 105], [120, 105])], [road]);
		assert.deepEqual(lines.map(({ kind, points }) => [kind, ...along(points)]).sort((a, b) => (a[1] as number) - (b[1] as number)), [['yellow', 40, 60], ['red', 60, 90], ['yellow', 90, 120]]);
	});
});

describe('a real tile with made-up lines', () => {
	const [x, y] = [54894, 28055];
	const scale = getScale(y);
	const bytes = readFileSync(new URL(`fixtures/${x}_${y}.pbf`, import.meta.url));
	const numbers = { ...materialNumbers(api), yellow_paint: 200 };
	const read = async (tile: Buffer, options = {}): Promise<any> => {
		const map = await api.createVectorTileReader(async () => new Uint8Array(tile).slice().buffer, options).getCollection({ x, y, zoom: 16 });
		for (const node of [...map.nodes, ...map.polylines.flatMap(p => p.nodes), ...map.areas.flatMap(a => a.rings.flatMap(r => r.nodes))]) [node.x, node.y] = [TileSize - node.y, node.x];
		return map;
	};
	const everywhere = { type: 'paintArea', points: [[-5, -5], [TileSize + 5, -5], [TileSize + 5, TileSize + 5], [-5, TileSize + 5], [-5, -5]] };
	const build = (map: any, mappedPaint = {}): { surface: RoadSurface; kerbs: StandingPiece; lines: GroundPiece[] } => {
		const surface = api.createRoadSurface({ map, scale, materialNumbers: numbers, mappedPaint });
		const street = api.createStreet({ map, x, y, scale, ground: { materialNumbers: numbers }, scooterColors: 8, houseWidth: 4.5, roadSurface: surface });
		for (const part of [surface, street]) { const asked = part.getRequestedHeightPositions(); asked?.callback(new Float64Array(asked.positions.length / 2)); }
		const kerbs = surface.getFeatures().filter((f): f is StandingPiece => f.type === 'hugging').at(-1)!;
		const lines = street.getFeatures().filter((f): f is GroundPiece => f.type === 'projected' && [numbers.red_paint, numbers.yellow_paint].includes(f.textureIdBuffer[0]));
		return { surface, kerbs, lines };
	};
	const getPaint = ({ textureIdBuffer, positionBuffer }: StandingPiece, material: string): number => {
		let area = 0;
		textureIdBuffer.forEach((id, i) => {
			if (id !== numbers[material] || i % 3) return;
			const [a, b, c] = [0, 3, 6].map(k => [0, 1, 2].map(j => positionBuffer[i * 3 + k + j]! / scale)) as [number[], number[], number[]];
			const [u, v] = [b, c].map(p => p.map((n, j) => n - a[j]!)) as [number[], number[]];
			area += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
		});
		return area;
	};
	/** Lines 3 m behind the longest straight kerbs, as a city has them */
	const makeUp = async (): Promise<{ type: string; points: GroundPoint[] }[]> => {
		const kerbs = api.createRoadSurface({ map: await read(bytes), scale, materialNumbers: numbers }).getKerbLines();
		const segments = kerbs.flatMap(line => line.slice(1).map((b, i) => [line[i]!, b] as const)).filter(line => sum([...line]) > 4.5).slice(0, 40);
		return segments.map(([[ax, az], [bx, bz]], i) => {
			const length = Math.hypot(bx - ax, bz - az), [nx, nz] = [(bz - az) / length * 3, -(bx - ax) / length * 3];
			return { type: i % 4 ? 'redLine' : 'yellowLine', points: [[(ax + nx) * scale, (az + nz) * scale], [(bx + nx) * scale, (bz + nz) * scale]] };
		});
	};

	test('only a reader that asks for them gets them; nothing else of the tile changes', async t => {
		// Trees along a line stand a little out of it, another way each time
		t.mock.method(Math, 'random', () => 0.5);
		const tile = withKerbs(bytes, [...await makeUp(), everywhere]);
		const [plain, without, asked] = await Promise.all([read(bytes, { filledWoods: true }), read(tile, { filledWoods: true }), read(tile, { filledWoods: true, kerbPaint: true })]);
		const { kerbPaint, ...rest } = asked as { kerbPaint: MappedPaint };
		assert.deepEqual(without, plain);
		assert.deepEqual(rest, plain);
		assert.equal(kerbPaint.lines.length, 40);
		assert.equal(kerbPaint.lines.filter(({ kind }) => kind === 'yellow').length, 10);
		assert.equal(kerbPaint.areas.length, 1);
		const [north, east] = (await makeUp())[1]!.points[0]!;
		const point = kerbPaint.lines[1]!.points[0]!;
		assert.ok(Math.abs(point[0] - north) < 0.3 && Math.abs(point[1] - east) < 0.3, `${point} for ${north},${east}: north and east of the corner, nothing to turn`);
		assert.equal('kerbPaint' in await read(bytes, { kerbPaint: true }), false, 'a tile from before');
	});

	test('a tile without any is laid as before', async () => {
		const [before, after] = [build(await read(bytes)), build(await read(bytes, { kerbPaint: true }))];
		assert.equal(after.surface.getEdgePaint(), null);
		assert.deepEqual([after.kerbs, after.lines], [before.kerbs, before.lines]);
		assert.ok(before.lines.length > 0);
	});

	test('on the front and the top of the stone, the rest of it as it was', async () => {
		const before = build(await read(bytes)), after = build(await read(withKerbs(bytes, [...await makeUp(), everywhere]), { kerbPaint: true }));
		const { onKerb, onRoad, report } = after.surface.getEdgePaint()!;
		const meters = (kind: string): number => onKerb.filter(line => line.kind === kind).reduce((s, { edge }) => s + sum(edge), 0);
		assert.ok(report.matched > 0.9 * (report.matched + report.noEdge + report.blocked + report.onRoad), JSON.stringify(report));
		assert.ok(meters('red') > 100 && meters('yellow') > 30);
		// 15 cm up and 15 cm deep
		for (const kind of ['red', 'yellow']) assert.ok(Math.abs(getPaint(after.kerbs, `${kind}_paint`) / (meters(kind) * 0.3) - 1) < 0.05, kind);
		const all = ({ kerbs }: typeof before): number => ['red_paint', 'yellow_paint', 'concrete'].reduce((s, name) => s + getPaint(kerbs, name), 0);
		assert.ok(Math.abs(all(after) / all(before) - 1) < 0.001, 'not a stone more or less');
		assert.ok(onRoad.reduce((s, { edge }) => s + sum(edge), 0) < 20, 'hardly any beside the stone');
		assert.ok(after.lines.length < before.lines.length / 2, 'and none is guessed where the city knows');
	});

	test('on the road everywhere if the game wants it so, and never on the covers of the drains', async () => {
		const tile = withKerbs(bytes, [...await makeUp(), everywhere]);
		const { surface, lines, kerbs } = build(await read(tile, { kerbPaint: true }), { onKerb: false });
		assert.deepEqual(surface.getEdgePaint()!.onKerb, []);
		assert.equal(getPaint(kerbs, 'red_paint') + getPaint(kerbs, 'yellow_paint'), 0);
		assert.ok(lines.some(line => line.textureIdBuffer[0] === numbers.yellow_paint) && lines.some(line => line.textureIdBuffer[0] === numbers.red_paint));
		const { redSeen, whiteSeen } = measure(await layStreets(api, x, y, undefined, false, { kerbPaint: true }, tile));
		assert.ok(redSeen < 0.1 && whiteSeen < 0.1, `${redSeen} m, ${whiteSeen} m²`);
	});

	test('over the border of the city the guess goes on', async () => {
		const half = TileSize / 2;
		const area = { type: 'paintArea', points: [[-5, -5], [half, -5], [half, TileSize + 5], [-5, TileSize + 5], [-5, -5]] };
		const before = build(await read(bytes)).lines, after = build(await read(withKerbs(bytes, [area]), { kerbPaint: true })).lines;
		const north = (lines: GroundPiece[], from: number, to: number): number => lines.filter(({ positionBuffer: p }) => p[0]! > from && p[0]! < to).length;
		assert.equal(north(after, 0, half - 6), 0);
		assert.ok(north(before, 0, half - 6) > 0);
		assert.ok(Math.abs(north(after, half + 6, TileSize) - north(before, half + 6, TileSize)) <= 2);
	});

	test('a game without a number for yellow draws it red', () => {
		assert.equal(api.getFinerMaterials().yellow_paint, 'red_paint');
	});
});
