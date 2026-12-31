import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import type { BuildingPiece, BuildingSettings, TownPlan } from '../src/buildings.d.ts';
import type { GroundPiece, StandingPiece, Thing } from '../src/roads.d.ts';
import type { VectorFeatureCollection } from '../src/vector.d.ts';
import { inside, load } from './built.ts';
// @ts-ignore no types
import { askTown, buildingNumbers, Lands, readTown, sumUp } from './buildingTile.mjs';
// @ts-ignore no types
import { materialNumbers } from './roadTile.mjs';
// @ts-ignore no types
import { readSkeletons } from './skeletons.mjs';

// The public functions for buildings (#7). The built code, as a game runs it
const api: typeof import('../src/buildings.d.ts') = load();
const kept = JSON.parse(readFileSync(new URL('fixtures/buildings.json', import.meta.url), 'utf8'));
const { names, values, complete } = inside(`
	export {BuildingMaterialNames as names} from './tile3d/buildingMaterials.ts';
	export {completeBuildingColors as complete} from './tile3d/taiwan/gameValues.ts';
	export * as values from '../test/buildings/tin/values.ts';`);
const ground = { materialNumbers: materialNumbers(api) };
const buildings: BuildingSettings = { materialNumbers: buildingNumbers(api), colors: values.Colors, houseWidth: values.House.width, signShape: values.Signs };
const node = (x: number, y: number): any => ({ type: 'node', osmReference: null, descriptor: null, x, y, rotation: 0 });
const house = (more: object = {}): VectorFeatureCollection => ({
	nodes: [], polylines: [], areas: [{
		type: 'area', osmReference: { type: 2, id: 7 }, rings: [{ type: 1, nodes: [[100, 100], [112, 100], [112, 120], [100, 120], [100, 100]].map(([x, y]) => node(x!, y!)) }],
		descriptor: {
			type: 'building', buildingLevels: 2, buildingHeight: 8, buildingMinHeight: 0, buildingRoofHeight: 3, buildingRoofType: 'hipped', buildingFacadeMaterial: 'brick', buildingFacadeColor: 0xaabbcc,
			buildingRoofMaterial: 'tiles', buildingRoofColor: 0x884422, buildingWindows: true, buildingFoundation: true, ...more
		} as any
	}]
});

test('the materials are the ones inside, in the same order', () => {
	assert.deepEqual(api.getBuildingMaterials(), [...names]);
	api.getBuildingMaterials().pop();
	assert.equal(api.getBuildingMaterials().length, names.length, 'the list is a copy');
});

describe('real tiles', () => {
	for (const [at, { slope, flat }] of Object.entries<any>(kept.tiles)) {
		const [x, y] = at.split('_').map(Number);
		const { rows, instances, buildings: count, flagged, vertices } = slope;

		// Tin's rows also have the kinds of the roofs, which are not told outside; they are in the hashes
		test(`${at}: every building, house and sign is what Tin made`, async () => {
			api.setSkeletonBuilder(readSkeletons('tiles'));
			const made = sumUp(await askTown(api, x, y, Lands.slope, values));
			assert.deepEqual(made, { buildings: count, flagged, vertices, instances, rows: rows.map((row: string) => row.replace(/ \S+ (\w+)$/, ' $1')) });

			const level = sumUp(await askTown(api, x, y, Lands.flat, values));
			assert.deepEqual([level.buildings, level.vertices, level.instances], [flat.buildings, flat.vertices, flat.instances]);
		});
	}

	test('planning a town leaves the map as it is', async () => {
		const map = await readTown(api, 54821, 28082), before = structuredClone(map);
		const { areas, drawnAreas, lots }: TownPlan = api.planTown({ map, x: 54821, y: 28082, scale: 1.1, houseSize: values.House });

		assert.deepEqual(map, before);
		assert.ok(lots.length > 50 && drawnAreas.length < areas.length);
	});
});

describe('one house', () => {
	const make = (map = house(), more: object = {}): (BuildingPiece | { type: string })[] => {
		const part = api.createAreas({ map, scale: 2, ground, buildings, ...more });
		const { positions, callback } = part.getRequestedHeightPositions()!;
		callback(new Float64Array(positions.length / 2).fill(50));

		return part.getFeatures();
	};

	test('stands in Mercator meters', () => {
		api.setSkeletonBuilder(() => null);
		const [piece] = make(house({ buildingRoofType: 'flat', buildingRoofHeight: 0 })) as BuildingPiece[];
		const heights = piece!.positionBuffer.filter((_, i) => i % 3 === 1);

		assert.equal(Math.max(...heights), (50 + 8) * 2);
		assert.equal(piece!.boundingBox.max.y, (50 + 8) * 2);
	});

	test('without skeletons a hipped roof is flat, and that is told', t => {
		const errors = t.mock.method(console, 'error', () => {});
		api.setSkeletonBuilder(null);
		const [piece] = make() as BuildingPiece[];

		assert.ok(piece!.positionBuffer.length > 0);
		assert.ok(errors.mock.calls.length > 0);
	});

	test('one that is not drawn is not there, and asks for no heights', () => {
		const part = api.createAreas({ map: house(), drawnAreas: [], scale: 2, ground, buildings });

		assert.equal(part.getRequestedHeightPositions(), null);
		assert.deepEqual(part.getFeatures(), []);
	});

	test('a table without one of the colors is refused at once', () => {
		const { shutter: _, ...colors } = values.Colors;
		assert.throws(() => api.createAreas({ map: house(), scale: 2, ground, buildings: { ...buildings, colors } }), /lack shutter$/);
	});
});

describe('what stands near', () => {
	const area = (type: string, id: number, points: number[][], descriptor: object = {}): any => ({
		type: 'area', osmReference: { type: 2, id }, rings: [{ type: 1, nodes: [...points, points[0]!].map(([x, y]) => node(x!, y!)) }], descriptor: { type, ...descriptor }
	});
	const box = (x: number, y: number, width: number, depth = width): number[][] => [[x, y], [x + width, y], [x + width, y + depth], [x, y + depth]];
	const things = (areas: any[], drawnAreas = areas): Thing[] => {
		const part = api.createAreas({ map: { polylines: [], areas }, drawnAreas, scale: 1, ground, buildings, isTaiwan: true });
		const asked = part.getRequestedHeightPositions();
		asked?.callback(new Float64Array(asked.positions.length / 2));

		return part.getFeatures().filter((f): f is Thing => f.type === 'instance');
	};
	const isIn = ({ x, z }: Thing, margin = 0): boolean => x > 140 - margin && x < 170 + margin && z > 140 - margin && z < 170 + margin;

	test('no plant of an orchard stands in a house, drawn or not', () => {
		const shed = area('building', 3, box(140, 140, 30), house().areas[0]!.descriptor);
		const ids = Array.from({ length: 40 }, (_, i) => i + 1), fields = ids.map(id => area('farmland', id, box(100, 100, 100)));
		const id = fields.find(field => things([field]).filter(t => isIn(t)).length > 5)!;

		assert.ok(id, 'one of the fields is an orchard');
		assert.equal(things([id, shed], [id]).filter(t => isIn(t)).length, 0);
		assert.ok(things([id, shed], [id]).length > 5);
	});

	test('a building being built keeps its place next to a site, whichever is drawn first', () => {
		const site = area('construction', 8, box(200, 200, 60)), tower = area('buildingConstruction', 9, box(215, 215, 30));
		const where = (areas: any[]): string[] => things(areas).filter(({ instanceType }) => instanceType === 'steelTop').map(({ x, z }) => `${Math.round(x)} ${Math.round(z)}`).sort();

		assert.deepEqual(where([site, tower]), where([tower, site]));
		assert.ok(where([site, tower]).includes('230 230'));
	});
});

describe('a planned town', () => {
	const scale = 1.1, at = { x: 54821, y: 28082, scale, houseSize: values.House };

	test('the houses of a busy street are in the areas, for what keeps clear of them, and not among those to draw', async () => {
		const map = await readTown(api, 54894, 28055);
		const { areas, drawnAreas, lots } = api.planTown({ ...at, x: 54894, y: 28055, map });
		const shops = lots.filter(({ strip }) => strip !== undefined);

		assert.ok(shops.length > 0);
		// the middle of the house behind each front
		for (const { x, z, fx, fz } of shops) {
			const [px, pz] = [(x - fx * 6) * scale, (z - fz * 6) * scale];
			const covers = (list: typeof areas): boolean => list.some(({ descriptor, rings }) => /^building/.test(descriptor.type) && isInside(px, pz, rings[0]!.nodes));

			assert.ok(covers(areas) && !covers(drawnAreas), `${x} ${z}`);
		}
	});

	test('a farmhouse around a yard stays in one piece', () => {
		const map = house({ buildingRoofType: 'flat', buildingRoofMaterial: 'default', buildingRoofHeight: 0, buildingFacadeMaterial: 'plaster', buildingFacadeColor: 0xffffff });
		map.areas[0]!.rings[0]!.nodes = [[100, 200], [110, 200], [110, 212], [126, 212], [126, 200], [136, 200], [136, 220], [100, 220], [100, 200]].map(([x, y]) => node(x! * scale, y! * scale));
		map.polylines = [{ type: 'polyline', osmReference: { type: 2, id: 1 }, descriptor: { type: 'path', pathType: 'roadway', roadClass: 'residential', width: 6 }, nodes: [node(60, 190 * scale), node(200, 190 * scale)] }];

		assert.equal(api.planTown({ ...at, map }).drawnAreas.length, 1);

		// the same block without its yard is cut into houses
		map.areas[0]!.rings[0]!.nodes = [[100, 200], [136, 200], [136, 220], [100, 220], [100, 200]].map(([x, y]) => node(x! * scale, y! * scale));
		assert.ok(api.planTown({ ...at, map }).areas.length > 5);
	});
});

function isInside(x: number, y: number, ring: { x: number; y: number }[]): boolean {
	return ring.slice(1).reduce((is, b, i) => {
		const a = ring[i]!;
		return (a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x ? !is : is;
	}, false);
}

test('a color added later is optional: an older one stands in', () => {
	const added = { awning: 'iron', gutter: 'templeRoof' }, { iron, templeRoof } = values.Colors;

	assert.deepEqual(complete(values.Colors, added), { ...values.Colors, awning: iron, gutter: templeRoof });
	assert.deepEqual(complete({ ...values.Colors, awning: [1], gutter: 2 }, added), { ...values.Colors, awning: [1], gutter: 2 });
	assert.deepEqual(complete(values.Colors), values.Colors);
	// given, but wrong
	assert.throws(() => complete({ ...values.Colors, awning: [], gutter: -1 }, added), /lack awning, gutter$/);
});

test('junctions are paved in their material and ask for no heights', () => {
	const points: [number, number][] = [[0, 0], [0, 9], [9, 9], [9, 0], [0, 0]];
	const part = api.createJunctions({ junctions: [{ material: 'cobblestone', points }, { material: 'concrete', points }], ground });
	assert.equal(part.getRequestedHeightPositions(), null);
	const pieces = part.getFeatures().filter((f): f is GroundPiece => f.type === 'projected');

	assert.deepEqual(pieces.map(({ textureIdBuffer: [id] }) => id), [ground.materialNumbers.cobblestone, ground.materialNumbers.concrete_intersection]);
});

test('houses on lots: one model and one slab each, a sign only in a row of shops', () => {
	const lot = { id: 5, x: 100, z: 100, fx: 1, fz: 0 }, map = { nodes: [], polylines: [], areas: [] };
	const part = api.createHouses({ map, x: 54821, y: 28082, scale: 1, ground, size: values.House, floors: [1, 2, 3], signs: 4, lots: [lot, ...[1, 2, 3, 4, 5, 6].map(id => ({ ...lot, id, x: 200 + id * 5, strip: 2 }))] });
	const { positions, callback } = part.getRequestedHeightPositions()!;
	callback(new Float64Array(positions.length / 2).fill(3));
	const features = part.getFeatures() as (GroundPiece | StandingPiece | Thing)[], things = features.filter((f): f is Thing => f.type === 'instance');

	assert.equal(features.filter(f => f.type === 'projected').length, 7);
	assert.equal(things.filter(f => /^house[0-2]$/.test(f.instanceType)).length, 7);
	const signs = things.filter(f => /^shopSign[0-3]$/.test(f.instanceType));
	assert.ok(signs.length > 0 && signs.every(({ x }) => x > 200));
});
