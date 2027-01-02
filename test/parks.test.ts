// The ground, trees and benches of parks, and the street that keeps out of them (#173), from the public functions
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { load } from './built.ts';
// @ts-ignore no types
import { box, building, cut, Row, scale, Side, Size } from './places.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';

const api: any = load(), ground = { materialNumbers: materialNumbers(api) }, names: string[] = api.getGroundMaterials();
type Point = [number, number];
const walk = (id: number, points: number[][], more: object = {}) => ({ id, points, descriptor: { type: 'path', pathType: 'footway', width: 2, ...more } });
const road = (id: number, points: number[][], more: object = {}) =>
	({ id, points, descriptor: { type: 'path', pathType: 'roadway', roadClass: 'residential', width: 6, lanesForward: 1, lanesBackward: 1, pathMaterial: 'asphalt', ...more } });
const area = (id: number, type: string, points: number[][], more: object = {}) => ({ id, points, descriptor: { type, ...more } });
const thing = (id: number, type: string, at: number[]) => ({ id, at, descriptor: { type } });

/** Meters to the east and the south again, as the towns are made */
const back = ({ x, z }: { x: number, z: number }): Point => [z / scale, Side - x / scale];
const isIn = ([x, y]: Point, points: number[][], room = 0): boolean =>
	x > Math.min(...points.map(p => p[0]!)) - room && x < Math.max(...points.map(p => p[0]!)) + room && y > Math.min(...points.map(p => p[1]!)) - room && y < Math.max(...points.map(p => p[1]!)) + room;
const open = (map: any, rules?: object, at: Point = [54000, Row]) => api.createParks({ map, x: at[0], y: at[1], scale, rules });
function getThings(part: any, height = 0): any[] {
	const asked = part.getRequestedHeightPositions();
	asked?.callback(new Float64Array(asked.positions.length / 2).fill(height));
	return part.getFeatures().filter((f: any) => f.type === 'instance');
}
/** What lies on a place: the materials of the areas there, as `createAreas` draws them, the highest last */
function getGround(parks: any, map: any, [x, y]: Point): string[] {
	const features = api.createAreas({ map, drawnAreas: [...map.areas, ...parks.ground].filter(a => a.descriptor.type !== 'building'), scale, ground, buildings: { colors: Colors, signShape: { count: 1, boardBottom: 0, boardTop: 1 } } }).getFeatures();
	const [px, pz] = [(Side - y) * scale, x * scale];
	return features.filter((f: any) => f.type === 'projected').sort((a: any, b: any) => a.zIndex - b.zIndex).flatMap(({ positionBuffer: p, textureIdBuffer: ids }: any) => {
		const at = Array.from({ length: p.length / 9 }, (_, i) => i).find(i => {
			const c = [0, 3, 6].map(j => [p[i * 9 + j], p[i * 9 + j + 2]]), s = c.map(([ax, az], k) => { const [bx, bz] = c[(k + 1) % 3]!; return (bx! - ax!) * (pz - az!) - (bz! - az!) * (px - ax!); });
			return s.every(v => v > 0) || s.every(v => v < 0);
		});
		return at === undefined || ids[at * 3] >= 128 ? [] : [names[ids[at * 3]!]!];
	});
}
const Colors = Object.fromEntries(['iron', 'tile', 'brick', 'cement', 'shutter', 'factoryWall', 'schoolWall'].map(name => [name, [1]]).concat(
	['shutterWall', 'templeWall', 'templeRoof', 'templeRidge', 'courtyardWall', 'courtyardRoof', 'arcadePillar', 'arcadeCeiling'].map(name => [name, 1] as any)));

const Green = box(100, 100, 200);
const Pitch = area(1, 'pitch', box(120, 120, 30, 20), { pitchType: 'basketball' }), Pond = area(2, 'water', box(220, 220, 40)), Play = area(3, 'pitch', box(240, 120, 20), { pitchType: 'generic' });
const Path = walk(10, [[80, 200], [320, 200]]);
const Full = { parks: [{ id: 800, points: Green }], areas: [Pitch, Pond, Play], lines: [Path] };

test('a tile without parks has none of it', () => assert.equal(open(cut({ areas: [Pitch], lines: [Path] })), null));

describe('the ground', () => {
	const map = cut(Full), parks = open(map);
	test('is grass where the map says nothing, and trodden soil beside the paths', () => {
		assert.deepEqual([...new Set(parks.ground.map((a: any) => a.descriptor.material))], ['grass', 'soil']);
		assert.deepEqual(getGround(parks, map, [180, 150]), ['grass']);
		assert.deepEqual([getGround(parks, map, [180, 201.3]), getGround(parks, map, [180, 198.7])], [['grass', 'soil'], ['grass', 'soil']]);
		assert.deepEqual(getGround(parks, map, [180, 203]), ['grass']);
		assert.deepEqual([getGround(parks, map, [90, 150]), getGround(parks, map, [90, 201.3])], [[], []], 'nothing outside, beside the same path neither');
	});
	test('lies under the courts, playgrounds and water of the map', () => {
		assert.deepEqual(getGround(parks, map, [135, 130]), ['grass', 'basketball_pitch']);
		assert.deepEqual(getGround(parks, map, [250, 130]), ['grass', 'generic_pitch']);
		assert.deepEqual(getGround(parks, map, [240, 240]), ['water']);
		const all = api.createAreas({ map, drawnAreas: parks.ground, scale, ground, buildings: { colors: Colors, signShape: { count: 1, boardBottom: 0, boardTop: 1 } } }).getFeatures();
		assert.ok(all.every((f: any) => f.zIndex < 1), 'below the lawns of the map');
	});
	test('has the materials the game asks for', () => {
		const other = open(map, { material: 'soil', pathside: 'gravel', pathsideWidth: 1 });
		assert.deepEqual([getGround(other, map, [180, 150]), getGround(other, map, [180, 201.8])], [['soil'], ['soil', 'gravel']]);
		assert.deepEqual(open(map, { pathsideWidth: 0 }).ground.length > 0, true);
	});
	test('two parks over each other, and the hole in one', () => {
		const two = cut({ parks: [{ id: 800, points: Green }, { id: 801, points: box(150, 150, 300), holes: [box(350, 350, 20)] }] }), both = open(two);
		assert.deepEqual([getGround(both, two, [200, 200]), getGround(both, two, [360, 360]), getGround(both, two, [400, 400])], [['grass'], [], ['grass']]);
		const inside = ([x, y]: Point) => both.isInside((Side - y) * scale, x * scale);
		assert.deepEqual([inside([200, 200]), inside([360, 360]), inside([400, 400]), inside([50, 50])], [true, false, true, false]);
	});
	test('does not change the map', () => {
		const before = structuredClone(map);
		open(map);
		assert.deepEqual(map, before);
	});
});

describe('trees and benches', () => {
	const grow = (more: any = {}, rules?: object): { tree: Point[], bench: Point[], all: any[] } => {
		const all = getThings(open(cut({ ...Full, ...more, areas: [...Full.areas, ...more.areas ?? []], lines: [...Full.lines, ...more.lines ?? []] }), rules).things, 7);
		const get = (type: string) => all.filter(t => t.instanceType === type).map(back);
		return { tree: get('tree'), bench: get('bench'), all };
	};
	test('a park gets some by its size, clear of its courts, water, houses, paths and edge', () => {
		const House = { id: 5, points: box(150, 230, 20), descriptor: building() }, { tree, bench, all } = grow({ areas: [House], lines: [road(11, [[280, 90], [280, 310]])], nodes: [thing(20, 'statue', [200, 160])] });
		assert.ok(tree.length > 100 && tree.length < 200 * 200 / 180, `${tree.length} trees`);
		for (const at of tree) {
			assert.ok(isIn(at, Green, -1.49), 'in the park');
			for (const [points, room] of [[Pitch.points, 2.9], [Play.points, 2.9], [Pond.points, 1.9], [House.points, 2.9]] as const) assert.ok(!isIn(at, points, room / Math.SQRT2));
			assert.ok(Math.abs(at[1] - 200) >= 2.49 && Math.abs(at[0] - 280) >= 4.99 && Math.hypot(at[0] - 200, at[1] - 160) >= 1.49);
			assert.ok(tree.every(other => other === at || Math.hypot(other[0] - at[0], other[1] - at[1]) > 3));
		}
		assert.ok(bench.length >= 2 && bench.length <= 5, `${bench.length} benches`);
		for (const t of all) {
			assert.equal(t.y, 7 * scale);
			if (t.instanceType === 'bench') {
				const [, y] = back(t), toNorth = Math.sin(t.rotation), d = y - 200;
				assert.ok(Math.abs(Math.abs(d) - 1.6) < 0.05, 'beside the path');
				assert.ok(Math.abs(toNorth - Math.sign(d)) < 1e-6, 'and it looks at it');
			} else assert.ok([0, 2].includes(t.textureId) && t.scale >= 6 * scale && t.scale <= 10 * 1.2 * scale);
		}
	});
	test('the same every time, and others on another tile', () => {
		const map = cut(Full);
		assert.deepEqual(getThings(open(map).things), getThings(open(map).things));
		assert.notDeepEqual(getThings(open(map).things), getThings(open(map, undefined, [54001, Row]).things));
	});
	test('none where the map draws trees or woods, or has benches', () => {
		assert.deepEqual([grow({ nodes: [thing(20, 'tree', [150, 180])] }).tree, grow({ areas: [area(6, 'forest', box(100, 205, 100, 90))] }).tree], [[], []]);
		assert.ok(grow({ nodes: [thing(20, 'tree', [150, 180])] }, { leastMapped: 5 }).tree.length > 100);
		assert.ok(grow({ nodes: [thing(20, 'tree', [90, 90])] }).tree.length > 100, 'one beside the park is not in it');
		const few = grow({ areas: [area(6, 'forest', box(110, 210, 30, 30))] }).tree;
		assert.ok(few.length > 90 && few.every(at => !isIn(at, box(110, 210, 30, 30))), 'a small wood keeps its place');
		assert.deepEqual(grow({ nodes: [thing(20, 'bench', [150, 180])] }).bench, []);
	});
	test('as many as the game asks for', () => {
		const { tree, bench } = grow({}, { treeArea: 720, benchSpacing: 0 });
		assert.ok(tree.length > 20 && tree.length < 56 && bench.length === 0, `${tree.length}`);
		assert.equal(open(cut(Full), { treeArea: 0, benchSpacing: 0 }).things.getRequestedHeightPositions(), null);
		assert.ok(grow({}, { room: { path: 10 } }).tree.every(at => Math.abs(at[1] - 200) >= 10.9));
		const rules = api.getParkRules();
		rules.room.path = 99;
		assert.equal(api.getParkRules().room.path, 1.5, 'the rules are a copy');
	});
});

test('a park on two tiles: no gap, nothing twice, no two trees side by side', () => {
	const World = { parks: [{ id: 800, points: box(Side - 90, 100, 180) }], lines: [walk(10, [[Side - 200, 180], [Side + 200, 180]])] };
	const maps = [0, 1].map(i => cut(World, i)), both = maps.map((map, i) => open(map, undefined, [54000 + i, Row]));
	const things = both.map(({ things }, i) => getThings(things).map(t => ({ kind: t.instanceType, at: [back(t)[0] + i * Side, back(t)[1]] as Point })));
	things.forEach((list, i) => list.forEach(({ at }) => assert.ok(at[0] >= i * Side && at[0] < (i + 1) * Side)));
	const trees = things.flat().filter(t => t.kind === 'tree').map(t => t.at);
	assert.ok(things.every(list => list.filter(t => t.kind === 'tree').length > 50));
	assert.ok(trees.every((a, i) => trees.every((b, j) => i === j || Math.hypot(a[0] - b[0], a[1] - b[1]) > 3)));
	for (const y of [150, 181.3, 250]) assert.deepEqual(getGround(both[0], maps[0], [Side - 0.5, y]), getGround(both[1], maps[1], [0.5, y]));
});

describe('the street', () => {
	// Houses on one side of each road, the park on the other and a house in it
	const Block = box(203, 103, 94, 94);
	const streets = [road(20, [[200, 0], [200, 400]]), road(21, [[300, 0], [300, 400]]), road(22, [[0, 100], [400, 100]], { roadClass: 'secondary', width: 10 }), road(23, [[0, 200], [400, 200]]), road(24, [[205, 150], [295, 150]], { roadClass: 'residential' })];
	const houses = [...Array.from({ length: 12 }, (_, i) => ({ id: 30 + i, points: box(184, 10 + i * 30, 10, 20), descriptor: building() })), { id: 50, points: box(240, 156, 12), descriptor: building() }];
	const map = cut({ lines: streets, areas: houses, parks: [{ id: 800, points: Block }] });
	const make = (parks?: any, more: object = {}): any[] => {
		const roadSurface = api.createRoadSurface({ map, scale, materialNumbers: ground.materialNumbers });
		const part = api.createStreet({ map, x: 54000, y: Row, scale, ground, scooterColors: 6, houseWidth: 4.5, roadSurface, ...parks !== undefined && { parks }, ...more });
		const asked = part.getRequestedHeightPositions();
		asked.callback(new Float64Array(asked.positions.length / 2));
		return part.getFeatures();
	};
	const count = (features: any[]) => features.filter(f => f.type === 'instance' && !['utilityPole', 'wire', 'trafficLight'].includes(f.instanceType) && isIn(back(f), Block)).map(f => f.instanceType.replace(/\d+$/, ''));
	/** Square meters of it in the park */
	const paved = (features: any[], material: string): number => features.filter(f => f.type === 'projected').reduce((sum, { positionBuffer: p, textureIdBuffer: ids }) => {
		for (let i = 0; i < p.length; i += 9) {
			const middle = back({ x: (p[i] + p[i + 3] + p[i + 6]) / 3, z: (p[i + 2] + p[i + 5] + p[i + 8]) / 3 });
			if (names[ids[i / 3]] === material && isIn(middle, Block)) sum += Math.abs((p[i + 3] - p[i]) * (p[i + 8] - p[i + 2]) - (p[i + 5] - p[i + 2]) * (p[i + 6] - p[i])) / 2 / scale ** 2;
		}
		return sum;
	}, 0);

	test('leaves its scooters, trees, weeds, pots and litter out of the park, and its concrete too', () => {
		const before = make(), after = make(open(map));
		assert.ok(new Set(count(before)).size >= 3, [...new Set(count(before))].join());
		assert.deepEqual(count(after), []);
		assert.ok(paved(before, 'concrete') > 100, `${paved(before, 'concrete')}`);
		assert.equal(paved(after, 'concrete'), 0);
		const outside = (features: any[]) => features.filter(f => f.type === 'instance' && !isIn(back(f), Block, 12));
		assert.ok(outside(after).length > outside(before).length * 0.9, 'the rest of the street is as it was');
	});
	test('in a village too (#162)', () => {
		const village = { settlement: { getAt: () => 'village', getScore: () => 0 } }, before = make(null, village), after = make(open(map), village);
		assert.ok(paved(before, 'concrete') > 30, `${paved(before, 'concrete')}`);
		assert.deepEqual([paved(after, 'concrete'), count(after).filter(type => !type.startsWith('plainPole'))], [0, []]);
	});
	test('without parks it is the same to the last bit', () => {
		const before = make();
		assert.deepEqual(make(null), before);
		assert.deepEqual(make({ outlines: [], isInside: () => false }), before);
	});
});

test('a real tile: the park of Luzhou', async () => {
	const data = new Uint8Array(readFileSync(new URL('fixtures/places/54881_28048.pbf', import.meta.url)));
	const map = await api.createVectorTileReader(async () => data.slice().buffer, { extras: ['parks'] }).getCollection({ x: 54881, y: 28048, zoom: 16 });
	for (const n of [...map.nodes, ...map.polylines.flatMap((l: any) => l.nodes), ...[...map.areas, ...map.parks].flatMap((a: any) => a.rings.flatMap((r: any) => r.nodes))]) [n.x, n.y] = [Size - n.y, n.x];
	const parks = api.createParks({ map, x: 54881, y: 28048, scale: 1.1 }), things = getThings(parks.things);
	assert.ok(things.filter(t => t.instanceType === 'tree').length > 20 && things.some(t => t.instanceType === 'bench'));
	assert.ok(things.every(t => parks.isInside(t.x, t.z)));
	const playgrounds = map.areas.filter((a: any) => a.descriptor.type === 'pitch').map((a: any) => a.rings[0].nodes);
	const inside = ({ x, z }: any, ring: any[]) => ring.reduce((is, b, i) => { const a = ring[(i || ring.length) - 1]; return (a.y > z) !== (b.y > z) && x < (b.x - a.x) * (z - a.y) / (b.y - a.y) + a.x ? !is : is; }, false);
	assert.ok(playgrounds.length > 3 && things.every(t => playgrounds.every((ring: any[]) => !inside(t, ring))));
});
