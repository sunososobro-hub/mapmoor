import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { GroundPiece, MapObjects, RoadSpace, Thing } from '../src/roads.d.ts';
import type { GroundPoint } from '../src/earthworks.d.ts';
import type { VectorFeatureCollection, VectorPolyline } from '../src/vector.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { askAll, materialNumbers } from './roadTile.mjs';

// The public functions for roads (#5). The built code, as a game runs it
const api: typeof import('../src/roads.d.ts') & typeof import('../src/earthworks.d.ts') = load();
const { GroundMaterialNames } = inside("export {GroundMaterialNames} from './tile3d/groundMaterials.ts';");
const numbers = materialNumbers(api);
const node = (x: number, y: number, descriptor: object = {}): any => ({ type: 'node', osmReference: { type: 1, id: 3 }, descriptor, x, y, rotation: 0 });
const line = (points: GroundPoint[], descriptor: object): any => ({ type: 'polyline', osmReference: { type: 2, id: 9 }, descriptor, nodes: points.map(([x, y]) => node(x, y)) });
const street = (...points: GroundPoint[]): any => line(points, { type: 'path', pathType: 'roadway', roadClass: 'residential', pathMaterial: 'asphalt', width: 6, lanesForward: 1, lanesBackward: 1 });
const square = (x: number, y: number, side: number, type = 'building'): any => ({
	type: 'area', osmReference: { type: 2, id: 4 }, descriptor: { type }, rings: [{ type: 1, nodes: [[x, y], [x + side, y], [x + side, y + side], [x, y + side], [x, y]].map(([a, b]) => node(a!, b!)) }]
});
const town = (parts: Partial<VectorFeatureCollection>): VectorFeatureCollection => ({ nodes: [], polylines: [], areas: [], ...parts });
const objects = (map: VectorFeatureCollection, hasRoadSurface = false): MapObjects => api.createMapObjects({ map, scale: 1, ground: { materialNumbers: numbers }, hasRoadSurface });
const crossing = [street([100, 200], [200, 200]), street([200, 200], [300, 200]), street([200, 100], [200, 200]), street([200, 200], [200, 300])];

test('real tiles come out as they did in the game', async () =>
	assert.deepEqual(await askAll(load()), JSON.parse(readFileSync(new URL('fixtures/roads.json', import.meta.url), 'utf8'))));

test('the list of materials cannot be changed from outside', () => {
	assert.deepEqual(api.getGroundMaterials(), GroundMaterialNames);
	api.getGroundMaterials().pop();
	assert.equal(api.getGroundMaterials().length, GroundMaterialNames.length, 'the list is a copy');
});

describe('map objects', () => {
	test('an outline to pave where roads meet, or none when a road surface does that', () => {
		const [junction, ...others] = objects(town({ polylines: crossing })).junctions;

		assert.equal(others.length, 0);
		assert.equal(junction!.material, 'asphalt');
		assert.deepEqual(junction!.points[0], junction!.points.at(-1));
		assert.deepEqual(objects(town({ polylines: crossing }), true).junctions, []);
	});

	test('a bench looks at the nearest road, whether it or the roads are asked first', () => {
		// The roads are cut back at the junction, 5 m from the bench
		const map = town({ nodes: [node(204, 203, { type: 'bench' })], polylines: crossing });
		const [first, second] = [objects(map), objects(map)];

		for (const { points } of [first, second]) points.getRequestedHeightPositions()!.callback(new Float64Array([10]));
		const before = first.points.getFeatures();
		second.lines.getFeatures();
		assert.deepEqual(second.points.getFeatures(), before);
		assert.equal(before[0]!.y, 10);
	});

	test('a material without a number is told by its name, one that is not used does not matter', () => {
		const make = (missing: string): unknown => api.createMapObjects({
			map: town({ polylines: crossing }), scale: 1, ground: { materialNumbers: { ...numbers, [missing]: undefined } }
		}).lines.getFeatures();

		assert.throws(() => make('asphalt_unmarked_road'), /asphalt_unmarked_road/);
		assert.doesNotThrow(() => make('helipad'));
	});

	test('motorways and their ramps are marked in their U when the game asks for it, and nothing else changes', () => {
		const classes = ['motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'residential'];
		const polylines = classes.map((roadClass, i) => {
			const road = street([100, 100 + i * 50], [300, 100 + i * 50]);

			return { ...road, descriptor: { ...road.descriptor, roadClass, lanesForward: 2, lanesBackward: 0, isRoadwayMarked: true } };
		});
		const make = (more: object): GroundPiece[] => (api.createMapObjects({ map: town({ polylines }), scale: 1, ground: { materialNumbers: numbers }, ...more })
			.lines.getFeatures() as GroundPiece[]).filter(({ uvBuffer }) => uvBuffer);
		const [plain, marked] = [make({}), make({ markMotorways: true })];
		const getSeeds = (pieces: GroundPiece[]): number[][] => pieces.map(({ uvBuffer }) =>
			[...new Set([...uvBuffer].filter((_, i) => i % 2 === 0).map(u => Math.floor(Math.floor(u / 3) / 81)))]);

		assert.deepEqual(make({ markMotorways: false }), plain);
		assert.deepEqual(getSeeds(plain), [[1], [1], [1], [1], [1], [1]]);
		assert.deepEqual(getSeeds(marked), [[-1], [-1], [1], [1], [1], [1]]);
		assert.deepEqual(marked.slice(2), plain.slice(2));
		marked.forEach((piece, i) => assert.deepEqual({ ...piece, uvBuffer: null }, { ...plain[i], uvBuffer: null }));
	});

	test('the game picks the material of one road', () => {
		const { lines } = api.createMapObjects({ map: town({ polylines: crossing.slice(0, 1) }), scale: 1, ground: { materialNumbers: numbers, choices: { 'way/9': 'grass' } } });
		const [road] = lines.getFeatures() as GroundPiece[];

		assert.deepEqual([...new Set(road!.textureIdBuffer)], [numbers.grass]);
		assert.deepEqual(road!.ground, { object: 'way/9', choice: 'object' });
	});
});

describe('earthworks', () => {
	const hillside = (x: number, z: number): number => x * 0.6 + z * 0.05;
	const works = api.createEarthworks({ strips: api.getRoadStrips([{ points: [[300, 0], [300, 611]], halfWidth: 3 }], 611.4962158203125, hillside), getNatural: hillside });
	const lay = (): GroundPiece => {
		const builder = api.createGroundBuilder({ rings: [{ points: [[290, 100], [310, 100], [310, 300], [290, 300], [290, 100]] }], materialNumbers: numbers, zIndex: 7 });

		builder.addPolygon({ material: 'grass' });

		return builder.getGeometry();
	};

	test('what a game lays and what the roads are made of is cut to the same ones, only while it is asked to', () => {
		const flat = lay(), cut = api.useEarthworks(works, lay);
		const roads = (): number => objects(town({ polylines: [street([300, 0], [300, 611])] })).lines.getFeatures().reduce((sum, { type, ...f }) => sum + (type === 'projected' ? (f as GroundPiece).positionBuffer.length : 0), 0);

		assert.equal(flat.zIndex, 7);
		assert.ok(cut.positionBuffer.length > flat.positionBuffer.length);
		assert.deepEqual(cut.far?.positionBuffer.length, flat.positionBuffer.length);
		assert.ok(api.useEarthworks(works, roads) > roads());
		assert.equal(api.useEarthworks(works, () => api.isCellChanged(7, 3)), true);
		assert.equal(api.isCellChanged(7, 3), false);
		assert.deepEqual(lay(), flat);
	});

	test('they are gone after an error too', () => {
		assert.throws(() => api.useEarthworks(works, () => { throw new Error('no'); }), /no/);
		assert.equal(api.isCellChanged(7, 3), false);
	});
});

describe('ground builder', () => {
	const make = (ombb?: [number, number][]): GroundPiece => {
		const builder = api.createGroundBuilder({
			rings: [{ points: [[10, 10], [30, 10], [30, 18], [10, 18], [10, 10]] }, { points: [[15, 12], [18, 12], [18, 14], [15, 14], [15, 12]], isHole: true }],
			materialNumbers: numbers, ombb: ombb && ombb.map(([x, y]) => ({ x, y })) as any
		});

		builder.addPolygon({ material: 'football_pitch', isOriented: true, stretch: true });

		return builder.getGeometry();
	};
	const area = ({ positionBuffer: p }: GroundPiece): number => Array.from({ length: p.length / 9 }, (_, i) => i * 9)
		.reduce((sum, i) => sum + Math.abs((p[i + 3]! - p[i]!) * (p[i + 8]! - p[i + 2]!) - (p[i + 6]! - p[i]!) * (p[i + 5]! - p[i + 2]!)) / 2, 0);

	test('keeps holes open and tells the box around it in plain numbers', () => {
		const piece = make();

		assert.ok(Math.abs(area(piece) - (20 * 8 - 3 * 2)) < 0.01);
		assert.deepEqual({ ...piece.boundingBox.min }, { x: 10, y: 0, z: 10 });
		assert.deepEqual({ ...piece.boundingBox.max }, { x: 30, y: 0, z: 18 });
	});

	test('lays the picture along the box it is given', () =>
		assert.notDeepEqual(make([[0, 0], [40, 0], [40, 40], [0, 40]]).uvBuffer, make().uvBuffer));

	test('a path on one side of its line only', () => {
		const spread = (side?: 'both' | 'left' | 'right'): [number, number] => {
			const builder = api.createGroundBuilder({ rings: [{ points: [[100, 50], [100, 90]] }], materialNumbers: numbers });
			builder.addPath({ material: 'asphalt', width: 4, uvFollowRoad: true, side });
			const { min, max } = builder.getGeometry().boundingBox;
			return [min.x, max.x];
		};

		assert.deepEqual(spread(), [98, 102]);
		assert.deepEqual([spread('left'), spread('right')].sort((a, b) => a[0] - b[0]), [[98, 100], [100, 102]]);
	});
});

describe('road space', () => {
	const space: RoadSpace = api.createRoadSpace({ roads: [{ points: [[-50, 0], [50, 0]], halfWidth: 3 }] });

	test('tells how far a road is and where beside it a thing goes', () => {
		assert.equal(space.gap(0, 5), 2);
		assert.deepEqual(space.place(0, 5, 0.5), [0, 5]);
		assert.ok(Math.abs(space.place(0, 1, 0.5)![1]) >= 3.5);
		assert.deepEqual(space.nearest(7, 5)!.map(Math.round), [7, 0]);
	});

	test('things on a road step aside and take the height there, the others stay as they are', async () => {
		const tree = (x: number, z: number): Thing => ({ type: 'instance', instanceType: 'tree', x, y: 1, z });
		const getHeights = async (p: Float64Array): Promise<Float64Array> => p.filter((_, i) => i % 2 === 1);
		const [moved, stays] = await api.keepOffRoads({ things: [tree(0, 1), tree(20, 9)], space, scale: 1, getHeights });

		assert.ok(space.gap(moved!.x, moved!.z) >= 0.5);
		assert.ok(Math.abs(moved!.y - moved!.z) < 1e-9);
		assert.deepEqual(stays, tree(20, 9));
	});

	test('a pole of the map takes the ends of its wires along', () => {
		const wire: VectorPolyline = line([[200, 201], [400, 260]], { type: 'powerLine' });
		const map = town({ nodes: [node(200, 201, { type: 'utilityPole' }), node(250, 260, { type: 'utilityPole' }), node(200, 201, { type: 'trafficSignals' })], polylines: [street([100, 200], [300, 200]), wire] });

		api.movePolesOffRoads({ map, space: api.createMapRoadSpace({ map, scale: 1 }), scale: 1 });
		const [pole, other, signal] = map.nodes;
		assert.ok(Math.abs(pole!.y - 200) >= 3.3);
		assert.deepEqual([wire.nodes[0]!.x, wire.nodes[0]!.y], [pole!.x, pole!.y]);
		assert.deepEqual([other!.x, other!.y, signal!.x, signal!.y], [250, 260, 200, 201]);
	});

	test('walls and water of the map are no place to step to', () => {
		const map = town({ polylines: [street([100, 200], [300, 200])], areas: [square(150, 203.1, 100), square(150, 96.9, 100, 'water')] });

		assert.equal(api.createMapRoadSpace({ map, scale: 1 }).place(200, 200, 0.5), null);
	});
});

test('polygon tools count holes and pieces', () => {
	const t = api.getPolygonTools(), box = (x: number, side: number): GroundPoint[] => [[x, x], [x + side, x], [x + side, x + side], [x, x + side]];
	const [piece, ...others] = t.getPieces(t.subtract(t.getArea([box(0, 10)]), t.getArea([box(4, 2)])));

	assert.equal(others.length, 0);
	assert.equal(piece!.holes.length, 1);
	assert.equal(t.getPieces(t.unite(t.getArea([box(0, 2)]), t.getArea([box(5, 2)]))).length, 2);
	assert.deepEqual(t.getRings(t.getArea([box(0, 2)]))[0]!.length, 5);
});

test('Taiwan and its islands, not the coast across', () => {
	assert.ok(api.isInTaiwan(25.03, 121.56));
	assert.ok(api.isInTaiwan(22.66, 121.49));
	assert.ok(!api.isInTaiwan(24.5, 118.1));
	assert.ok(!api.isInTaiwan(35.5, 138.75));
});
